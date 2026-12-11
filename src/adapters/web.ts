import { detectTouchDevice, ZERO_SAFE_INSETS } from './_minigameShared.js';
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

export interface WebAdapterOptions {
  /** Simulated rewarded ad duration in ms for local browser testing (default 0 = instant). */
  mockAdDelayMs?: number;
  /** Whether mock rewarded ad resolves as rewarded (default true). */
  mockAdRewarded?: boolean;
  /** Optional custom guest ID storage key. */
  guestIdKey?: string;
}

/**
 * Standard Browser / Cloudflare Web / Local Dev platform adapter.
 * Zero external runtime dependencies; safe in desktop browsers, mobile browsers, and Node/Vitest.
 */
export class WebPlatformAdapter implements IPlatformAdapter {
  readonly id = 'web' as const;
  readonly displayName = 'Web Browser';

  private readonly mockAdDelayMs: number;
  private readonly mockAdRewarded: boolean;
  private readonly guestIdKey: string;
  private lastVibrateMs = 0;

  constructor(options: WebAdapterOptions = {}) {
    this.mockAdDelayMs = Math.max(0, options.mockAdDelayMs ?? 0);
    this.mockAdRewarded = options.mockAdRewarded ?? true;
    this.guestIdKey = options.guestIdKey ?? 'rgc_web_guest_id';
  }

  async init(): Promise<void> {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.classList.remove('has-capsule');
    }
  }

  getLanguage(): string {
    if (typeof navigator !== 'undefined' && navigator.language) {
      return navigator.language;
    }
    return 'zh-CN';
  }

  isTouchDevice(): boolean {
    return detectTouchDevice(false);
  }

  getSafeInsets(): SafeInsets {
    return { ...ZERO_SAFE_INSETS };
  }

  vibrate(level: HapticLevel): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastVibrateMs < 45) return;
    this.lastVibrateMs = now;
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function' &&
      this.isTouchDevice()
    ) {
      try {
        navigator.vibrate(level === 'heavy' ? 28 : level === 'medium' ? 16 : 9);
      } catch {
        // Ignore browser vibration restrictions
      }
    }
  }

  showToast(message: string): void {
    if (typeof console !== 'undefined') {
      console.info(`[rgc:web] ${message}`);
    }
  }

  signalGameReady(): void {
    // No-op on standard web
  }

  async login(): Promise<PlayerIdentity> {
    let guestId = '';
    try {
      guestId = globalThis.localStorage?.getItem(this.guestIdKey) ?? '';
      if (!guestId) {
        guestId = `web_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        globalThis.localStorage?.setItem(this.guestIdKey, guestId);
      }
    } catch {
      guestId = 'web_guest_ephemeral';
    }
    return {
      id: guestId,
      nickname: 'Web Player',
      provider: 'web',
      isAuthorized: false,
    };
  }

  bindLifecycle(handlers: PlatformLifecycleHandlers): () => void {
    if (typeof document === 'undefined') return () => {};
    const onVisibility = () => {
      if (document.hidden) {
        handlers.onPause?.();
      } else {
        handlers.onResume?.();
      }
    };
    const onBlur = () => handlers.onPause?.();
    const onFocus = () => handlers.onResume?.();

    document.addEventListener('visibilitychange', onVisibility);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', onBlur);
      window.addEventListener('focus', onFocus);
    }
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', onBlur);
        window.removeEventListener('focus', onFocus);
      }
    };
  }

  async share(payload: SharePayload): Promise<boolean> {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: payload.title,
          text: payload.desc,
          url: typeof location !== 'undefined' ? location.href : undefined,
        });
        return true;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof location !== 'undefined') {
        await navigator.clipboard.writeText(`${payload.title} ${location.href}`.trim());
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  exitApp(): void {
    // Browsers cannot programmatically close arbitrary tabs
  }

  isRewardedAdSupported(): boolean {
    return true;
  }

  async playRewardedAd(
    _adUnitId: string,
    callbacks?: RewardedAdPlayCallbacks,
  ): Promise<{ rewarded: boolean; reason: AdFailureReason }> {
    callbacks?.onShowing?.();
    if (this.mockAdDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.mockAdDelayMs));
    }
    return this.mockAdRewarded
      ? { rewarded: true, reason: 'none' }
      : { rewarded: false, reason: 'incomplete' };
  }
}

export function createWebAdapter(options?: WebAdapterOptions): WebPlatformAdapter {
  return new WebPlatformAdapter(options);
}
