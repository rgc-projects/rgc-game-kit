import type { AdUnitConfig } from '../config/types.js';
import type { AdFailureReason, AdHooks, AdResult, AdState, IPlatformAdapter } from './types.js';

export function isPlaceholderAdUnit(adUnitId: string | undefined): boolean {
  if (!adUnitId) return true;
  const trimmed = adUnitId.trim();
  return !trimmed || trimmed.startsWith('REPLACE_WITH_') || trimmed === 'TODO';
}

export interface AdControllerOptions {
  units?: AdUnitConfig;
  loadShowTimeoutMs?: number;
  showingSafetyTimeoutMs?: number;
  resumeGraceTimeoutMs?: number;
  minIntervalMs?: number;
  postClosePreloadDelayMs?: number;
  /** Optional remote config check (e.g. kill-switch during store review). */
  isAdsEnabled?: () => boolean;
  /** Optional callback for telemetry tracking. */
  onEvent?: (name: string, data: Record<string, unknown>) => void;
}

/**
 * Production-hardened Ad state machine shared across all platforms:
 * 1. Strict state machine (idle -> loading -> showing -> idle) + cooldown anti-mash
 * 2. Guaranteed onLoadingChange / onBeforeShow / onAfterClose audio & UI mask hooks
 * 3. Automatic portrait/landscape unit selection + placeholder ID safety block
 * 4. Load timeout circuit breaker (15s) + showing safety watchdog (180s) + pause-cancellable resume grace recovery (8s)
 * 5. Remote-config kill-switch support for review periods
 */
export class AdController {
  private state: AdState = 'idle';
  private lastFinishAtMs = 0;
  private lastFailureReason: AdFailureReason = 'none';
  private hooks: AdHooks = {};
  private activeResumeRecover: (() => void) | null = null;
  private activeResumeCancel: (() => void) | null = null;
  private postClosePreloadTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly platform: IPlatformAdapter;
  private readonly units: AdUnitConfig;
  private readonly loadShowTimeoutMs: number;
  private readonly showingSafetyTimeoutMs: number;
  private readonly resumeGraceTimeoutMs: number;
  private readonly minIntervalMs: number;
  private readonly postClosePreloadDelayMs: number;
  private readonly isAdsEnabledFn: () => boolean;
  private readonly onEvent?: (name: string, data: Record<string, unknown>) => void;

  constructor(platform: IPlatformAdapter, options: AdControllerOptions = {}) {
    this.platform = platform;
    this.units = options.units ?? {};
    this.loadShowTimeoutMs = options.loadShowTimeoutMs ?? 15_000;
    this.showingSafetyTimeoutMs = options.showingSafetyTimeoutMs ?? 180_000;
    this.resumeGraceTimeoutMs = options.resumeGraceTimeoutMs ?? 8_000;
    this.minIntervalMs = options.minIntervalMs ?? 450;
    // Disabled by default so post-revive combat frames are never hit by background video preloads
    this.postClosePreloadDelayMs = options.postClosePreloadDelayMs ?? 0;
    this.isAdsEnabledFn = options.isAdsEnabled ?? (() => true);
    this.onEvent = options.onEvent;
  }

  setHooks(hooks: AdHooks): void {
    this.hooks = hooks;
  }

  getState(): AdState {
    return this.state;
  }

  isBusy(): boolean {
    return this.state !== 'idle';
  }

  getLastFailureReason(): AdFailureReason {
    return this.lastFailureReason;
  }

  resolveRewardedUnitId(scene: string, overrideAdUnitId?: string): string {
    if (overrideAdUnitId) return overrideAdUnitId;
    const byScene = this.units.rewardedByScene?.[scene];
    const base = byScene ?? this.units.rewardedDefault ?? '';
    if (
      !byScene &&
      this.units.rewardedLandscape &&
      typeof window !== 'undefined' &&
      window.innerWidth > window.innerHeight &&
      window.innerWidth > 0 &&
      window.innerHeight > 0
    ) {
      return this.units.rewardedLandscape;
    }
    return base;
  }

  isConfigured(scene = 'default', overrideAdUnitId?: string): boolean {
    if (this.platform.id === 'web') return true;
    return !isPlaceholderAdUnit(this.resolveRewardedUnitId(scene, overrideAdUnitId));
  }

  preload(scene = 'default', overrideAdUnitId?: string): void {
    if (this.state !== 'idle') return;
    if (!this.isAdsEnabledFn()) return;
    if (!this.platform.preloadRewardedAd) return;
    const adUnitId = this.resolveRewardedUnitId(scene, overrideAdUnitId);
    if (this.platform.id !== 'web' && isPlaceholderAdUnit(adUnitId)) return;
    void this.platform.preloadRewardedAd(adUnitId).catch(() => {
      // Never leak unhandled rejection from silent preload
    });
  }

  /**
   * Called automatically when the app moves to background (including mid-ad redirects
   * to app stores / landing pages or returning to the native video player):
   * cancels any pending resume grace timer so active ads are never prematurely aborted.
   */
  handleAppPause(): void {
    this.activeResumeCancel?.();
  }

  /**
   * Called automatically when the app resumes from background:
   * if native ad runtime dropped onClose, unlocks state & audio after grace window.
   */
  handleAppResume(): void {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.state === 'showing') {
      this.activeResumeRecover?.();
    }
  }

  async showRewarded(scene: string, overrideAdUnitId?: string): Promise<AdResult> {
    const adUnitId = this.resolveRewardedUnitId(scene, overrideAdUnitId);

    if (!this.isAdsEnabledFn()) {
      this.lastFailureReason = 'disabled_by_config';
      return { rewarded: false, reason: 'disabled_by_config', scene, adUnitId };
    }
    if (this.state !== 'idle') {
      this.lastFailureReason = 'busy';
      return { rewarded: false, reason: 'busy', scene, adUnitId };
    }
    const now = Date.now();
    if (this.minIntervalMs > 0 && this.lastFinishAtMs > 0 && now - this.lastFinishAtMs < this.minIntervalMs) {
      this.lastFailureReason = 'cooldown';
      return { rewarded: false, reason: 'cooldown', scene, adUnitId };
    }

    if (this.postClosePreloadTimer !== null) {
      clearTimeout(this.postClosePreloadTimer);
      this.postClosePreloadTimer = null;
    }

    if (!this.platform.isRewardedAdSupported()) {
      this.lastFailureReason = 'unsupported';
      return { rewarded: false, reason: 'unsupported', scene, adUnitId };
    }
    if (this.platform.id !== 'web' && isPlaceholderAdUnit(adUnitId)) {
      this.lastFailureReason = 'not_configured';
      return { rewarded: false, reason: 'not_configured', scene, adUnitId };
    }

    this.state = 'loading';
    this.lastFailureReason = 'none';
    this.safeCall(() => this.hooks.onLoadingChange?.(true));
    this.safeCall(() => this.hooks.onBeforeShow?.());
    this.safeCall(() => this.onEvent?.('ad_request', { scene, platform: this.platform.id, adUnitId }));

    let result: { rewarded: boolean; reason: AdFailureReason } = { rewarded: false, reason: 'error' };
    try {
      result = await this.playWithWatchdogs(adUnitId);
      this.lastFailureReason = result.reason;
    } catch {
      this.lastFailureReason = 'error';
      result = { rewarded: false, reason: 'error' };
    } finally {
      this.activeResumeRecover = null;
      this.activeResumeCancel = null;
      this.state = 'idle';
      this.lastFinishAtMs = Date.now();
      this.safeCall(() => this.hooks.onLoadingChange?.(false));
      this.safeCall(() => this.hooks.onAfterClose?.());
      if (this.postClosePreloadDelayMs > 0) {
        this.postClosePreloadTimer = setTimeout(() => {
          this.postClosePreloadTimer = null;
          this.preload(scene, overrideAdUnitId);
        }, this.postClosePreloadDelayMs);
      }
    }

    this.safeCall(() =>
      this.onEvent?.(result.rewarded ? 'ad_rewarded' : 'ad_closed_unrewarded', {
        scene,
        platform: this.platform.id,
        reason: result.reason,
      }),
    );

    return { rewarded: result.rewarded, reason: result.reason, scene, adUnitId };
  }

  async showInterstitial(overrideAdUnitId?: string): Promise<boolean> {
    if (!this.isAdsEnabledFn() || this.state !== 'idle') return false;
    if (!this.platform.showInterstitialAd) return false;
    const unitId = overrideAdUnitId ?? this.units.interstitial ?? '';
    if (this.platform.id !== 'web' && isPlaceholderAdUnit(unitId)) return false;

    this.state = 'showing';
    this.safeCall(() => this.hooks.onBeforeShow?.());
    try {
      const timeoutMs = this.loadShowTimeoutMs > 0 ? this.loadShowTimeoutMs + 15_000 : 0;
      return await new Promise<boolean>((resolve) => {
        let settled = false;
        let safetyTimer: ReturnType<typeof setTimeout> | null = null;
        let resumeTimer: ReturnType<typeof setTimeout> | null = null;

        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          if (safetyTimer !== null) clearTimeout(safetyTimer);
          if (resumeTimer !== null) clearTimeout(resumeTimer);
          resolve(ok);
        };

        if (timeoutMs > 0) {
          safetyTimer = setTimeout(() => finish(false), timeoutMs);
        }
        this.activeResumeRecover = () => {
          if (settled || resumeTimer !== null) return;
          resumeTimer = setTimeout(() => finish(false), this.resumeGraceTimeoutMs);
        };
        this.activeResumeCancel = () => {
          if (resumeTimer !== null) {
            clearTimeout(resumeTimer);
            resumeTimer = null;
          }
        };

        void Promise.resolve(this.platform.showInterstitialAd!(unitId))
          .then((ok) => finish(Boolean(ok)))
          .catch(() => finish(false));
      });
    } catch {
      return false;
    } finally {
      this.activeResumeRecover = null;
      this.activeResumeCancel = null;
      this.state = 'idle';
      this.lastFinishAtMs = Date.now();
      this.safeCall(() => this.hooks.onAfterClose?.());
    }
  }

  async showBanner(overrideAdUnitId?: string): Promise<boolean> {
    if (!this.isAdsEnabledFn() || !this.platform.showBannerAd) return false;
    const unitId = overrideAdUnitId ?? this.units.banner ?? '';
    if (this.platform.id !== 'web' && isPlaceholderAdUnit(unitId)) return false;
    try {
      return await this.platform.showBannerAd(unitId);
    } catch {
      return false;
    }
  }

  hideBanner(): void {
    this.safeCall(() => this.platform.hideBannerAd?.());
  }

  private playWithWatchdogs(adUnitId: string): Promise<{ rewarded: boolean; reason: AdFailureReason }> {
    return new Promise((resolve) => {
      let settled = false;
      let loadTimer: ReturnType<typeof setTimeout> | null = null;
      let showingTimer: ReturnType<typeof setTimeout> | null = null;
      let resumeTimer: ReturnType<typeof setTimeout> | null = null;
      const abortListeners: Array<() => void> = [];

      const clearAllTimers = () => {
        if (loadTimer !== null) clearTimeout(loadTimer);
        if (showingTimer !== null) clearTimeout(showingTimer);
        if (resumeTimer !== null) clearTimeout(resumeTimer);
        loadTimer = null;
        showingTimer = null;
        resumeTimer = null;
      };

      const finish = (res: { rewarded: boolean; reason: AdFailureReason }, notifyAbort = false) => {
        if (settled) return;
        settled = true;
        clearAllTimers();
        if (notifyAbort) {
          for (const cb of abortListeners) {
            this.safeCall(cb);
          }
        }
        abortListeners.length = 0;
        resolve(res);
      };

      if (this.loadShowTimeoutMs > 0) {
        loadTimer = setTimeout(() => {
          finish({ rewarded: false, reason: 'timeout' }, true);
        }, this.loadShowTimeoutMs);
      }

      this.activeResumeRecover = () => {
        if (settled || resumeTimer !== null) return;
        resumeTimer = setTimeout(() => {
          finish({ rewarded: false, reason: 'timeout' }, true);
        }, this.resumeGraceTimeoutMs);
      };
      this.activeResumeCancel = () => {
        if (resumeTimer !== null) {
          clearTimeout(resumeTimer);
          resumeTimer = null;
        }
      };

      const callbacks = {
        isAborted: () => settled,
        onAbort: (cb: () => void) => {
          if (settled) {
            this.safeCall(cb);
            return;
          }
          abortListeners.push(cb);
        },
        onShowing: () => {
          if (settled) return;
          this.state = 'showing';
          this.safeCall(() => this.hooks.onLoadingChange?.(false));
          if (loadTimer !== null) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
          if (resumeTimer !== null) {
            clearTimeout(resumeTimer);
            resumeTimer = null;
          }
          if (this.showingSafetyTimeoutMs > 0) {
            showingTimer = setTimeout(() => {
              finish({ rewarded: false, reason: 'timeout' }, true);
            }, this.showingSafetyTimeoutMs);
          }
        },
      };

      void Promise.resolve(this.platform.playRewardedAd(adUnitId, callbacks))
        .then((res) => finish(res))
        .catch(() => finish({ rewarded: false, reason: 'error' }));
    });
  }

  private safeCall(fn: () => void): void {
    try {
      fn();
    } catch {
      // UI, audio and telemetry callbacks must not affect playback or settlement.
    }
  }
}
