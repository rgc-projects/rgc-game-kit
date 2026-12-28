import {
  applySafeInsetsToDocument,
  computeMiniGameSafeInsets,
  detectTouchDevice,
  MiniGameRewardedDriver,
  type MiniRuntimeLike,
} from './_minigameShared.js';
import type {
  AdFailureReason,
  HapticLevel,
  IPlatformAdapter,
  PlatformLifecycleHandlers,
  PlayerIdentity,
  RewardedAdPlayCallbacks,
  SafeInsets,
  SharePayload,
} from '../sdk/types.js';

export interface TapTapAdapterOptions {
  /** Override runtime lookup (useful in unit tests). */
  runtimeProvider?: () => MiniRuntimeLike | null;
  /** When running in local browser without `globalThis.tap`, allow mock ad playback (default false for prod safety). */
  allowWebMockFallback?: boolean;
  /** Maximum time to wait for `tap.login()` before falling back to guest identity (default 5000ms). */
  loginTimeoutMs?: number;
}

/**
 * TapTap MiniGame / H5 platform adapter (`globalThis.tap ?? globalThis.wx`).
 * Includes production-verified iPad safe-area circuit breakers, PC portrait pointer detection,
 * and singleton rewarded video ad recovery.
 */
export class TapTapPlatformAdapter implements IPlatformAdapter {
  readonly id = 'taptap' as const;
  readonly displayName = 'TapTap';

  private readonly getRuntime: () => MiniRuntimeLike | null;
  private readonly allowWebMockFallback: boolean;
  private readonly loginTimeoutMs: number;
  private readonly adDriver = new MiniGameRewardedDriver();
  private lastVibrateMs = 0;

  constructor(options: TapTapAdapterOptions = {}) {
    this.getRuntime =
      options.runtimeProvider ??
      (() => {
        const g = globalThis as unknown as { tap?: MiniRuntimeLike; wx?: MiniRuntimeLike };
        return g.tap ?? g.wx ?? null;
      });
    this.allowWebMockFallback = options.allowWebMockFallback ?? false;
    this.loginTimeoutMs = options.loginTimeoutMs ?? 5_000;
  }

  async init(): Promise<void> {
    applySafeInsetsToDocument(this.getSafeInsets());
  }

  getLanguage(): string {
    const rt = this.getRuntime();
    const info = rt?.getWindowInfo?.() ?? rt?.getSystemInfoSync?.();
    if (info?.language) return info.language;
    if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
    return 'zh-CN';
  }

  isTouchDevice(): boolean {
    const isHost =
      this.getRuntime() !== null ||
      (typeof navigator !== 'undefined' && /TapTap|MiniGame/i.test(navigator.userAgent ?? ''));
    return detectTouchDevice(isHost);
  }

  getSafeInsets(): SafeInsets {
    return computeMiniGameSafeInsets(this.getRuntime());
  }

  vibrate(level: HapticLevel): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastVibrateMs < 45) return;
    this.lastVibrateMs = now;

    const rt = this.getRuntime();
    if (rt?.vibrateShort) {
      try {
        rt.vibrateShort({ type: level });
        return;
      } catch {
        // fall through
      }
    }
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function' &&
      this.isTouchDevice()
    ) {
      try {
        navigator.vibrate(level === 'heavy' ? 28 : level === 'medium' ? 16 : 9);
      } catch {
        // ignore
      }
    }
  }

  showToast(message: string, durationMs = 1800): void {
    const rt = this.getRuntime();
    if (rt?.showToast) {
      try {
        rt.showToast({ title: message, icon: 'none', duration: durationMs });
        return;
      } catch {
        // ignore
      }
    }
    if (typeof console !== 'undefined') {
      console.info(`[rgc:taptap] ${message}`);
    }
  }

  signalGameReady(): void {
    applySafeInsetsToDocument(this.getSafeInsets());
  }

  async login(): Promise<PlayerIdentity> {
    const rt = this.getRuntime();
    if (!rt?.login) {
      return {
        id: 'taptap_local_dev',
        nickname: '本地测试玩家',
        provider: 'taptap',
        isAuthorized: false,
      };
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (identity: PlayerIdentity) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(identity);
      };
      const timer =
        this.loginTimeoutMs > 0
          ? setTimeout(() => {
              done({
                id: 'taptap_guest',
                nickname: '访客玩家',
                provider: 'taptap',
                isAuthorized: false,
              });
            }, this.loginTimeoutMs)
          : null;
      try {
        rt.login?.({
          success: (res) =>
            done({
              id: res.code ?? 'taptap_user',
              nickname: 'TapTap 玩家',
              provider: 'taptap',
              isAuthorized: true,
              authCode: res.code,
            }),
          fail: () =>
            done({
              id: 'taptap_guest',
              nickname: '访客玩家',
              provider: 'taptap',
              isAuthorized: false,
            }),
        });
      } catch {
        done({
          id: 'taptap_guest',
          nickname: '访客玩家',
          provider: 'taptap',
          isAuthorized: false,
        });
      }
    });
  }

  bindLifecycle(handlers: PlatformLifecycleHandlers): () => void {
    const rt = this.getRuntime();
    const onHide = () => handlers.onPause?.();
    const onShow = () => {
      applySafeInsetsToDocument(this.getSafeInsets());
      handlers.onResume?.();
    };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) onHide();
      else onShow();
    };

    rt?.onHide?.(onHide);
    rt?.onShow?.(onShow);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      rt?.offHide?.(onHide);
      rt?.offShow?.(onShow);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }

  async share(payload: SharePayload): Promise<boolean> {
    const rt = this.getRuntime();
    if (rt?.shareAppMessage) {
      try {
        rt.shareAppMessage({
          title: payload.title,
          imageUrl: payload.imageUrl,
          query: payload.query,
        });
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  exitApp(): void {
    try {
      this.getRuntime()?.exitMiniProgram?.();
    } catch {
      // ignore
    }
  }

  isRewardedAdSupported(): boolean {
    const rt = this.getRuntime();
    return Boolean(rt?.createRewardedVideoAd) || this.allowWebMockFallback;
  }

  async preloadRewardedAd(adUnitId: string): Promise<void> {
    await this.adDriver.preload(this.getRuntime(), adUnitId);
  }

  async playRewardedAd(
    adUnitId: string,
    callbacks?: RewardedAdPlayCallbacks,
  ): Promise<{ rewarded: boolean; reason: AdFailureReason }> {
    const rt = this.getRuntime();
    if (!rt?.createRewardedVideoAd) {
      if (this.allowWebMockFallback) {
        callbacks?.onShowing?.();
        return { rewarded: true, reason: 'none' };
      }
      return { rewarded: false, reason: 'unsupported' };
    }
    return this.adDriver.play(rt, adUnitId, callbacks);
  }
}

export function createTapTapAdapter(options?: TapTapAdapterOptions): TapTapPlatformAdapter {
  return new TapTapPlatformAdapter(options);
}
