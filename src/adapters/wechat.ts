import {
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

export interface WeChatAdapterOptions {
  runtimeProvider?: () => MiniRuntimeLike | null;
  allowWebMockFallback?: boolean;
}

/**
 * WeChat MiniGame platform adapter (`globalThis.wx`).
 * Designed for DOM-free Canvas/WebGL shells as well as dev-browser previews.
 */
export class WeChatPlatformAdapter implements IPlatformAdapter {
  readonly id = 'wechat' as const;
  readonly displayName = 'WeChat MiniGame';

  private readonly getRuntime: () => MiniRuntimeLike | null;
  private readonly allowWebMockFallback: boolean;
  private readonly adDriver = new MiniGameRewardedDriver();
  private lastVibrateMs = 0;

  constructor(options: WeChatAdapterOptions = {}) {
    this.getRuntime =
      options.runtimeProvider ??
      (() => {
        const g = globalThis as unknown as { wx?: MiniRuntimeLike };
        return g.wx ?? null;
      });
    this.allowWebMockFallback = options.allowWebMockFallback ?? false;
  }

  async init(): Promise<void> {
    // WeChat MiniGame runtime is initialized globally by host
  }

  getLanguage(): string {
    const rt = this.getRuntime();
    const info = rt?.getWindowInfo?.() ?? rt?.getSystemInfoSync?.();
    return info?.language ?? 'zh_CN';
  }

  isTouchDevice(): boolean {
    return detectTouchDevice(this.getRuntime() !== null);
  }

  getSafeInsets(): SafeInsets {
    return computeMiniGameSafeInsets(this.getRuntime());
  }

  vibrate(level: HapticLevel): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastVibrateMs < 45) return;
    this.lastVibrateMs = now;
    try {
      this.getRuntime()?.vibrateShort?.({ type: level });
    } catch {
      // ignore
    }
  }

  showToast(message: string, durationMs = 1800): void {
    try {
      this.getRuntime()?.showToast?.({ title: message, icon: 'none', duration: durationMs });
    } catch {
      // ignore
    }
  }

  signalGameReady(): void {
    // No-op for WeChat MiniGame
  }

  async login(): Promise<PlayerIdentity> {
    const rt = this.getRuntime();
    if (!rt?.login) {
      return {
        id: 'wx_local_dev',
        nickname: '微信本地测试',
        provider: 'wechat',
        isAuthorized: false,
      };
    }
    return new Promise((resolve) => {
      try {
        rt.login?.({
          success: (res) =>
            resolve({
              id: res.code ?? 'wx_user',
              nickname: '微信玩家',
              provider: 'wechat',
              isAuthorized: Boolean(res.code),
              authCode: res.code,
            }),
          fail: () =>
            resolve({
              id: 'wx_guest',
              nickname: '微信访客',
              provider: 'wechat',
              isAuthorized: false,
            }),
        });
      } catch {
        resolve({
          id: 'wx_guest',
          nickname: '微信访客',
          provider: 'wechat',
          isAuthorized: false,
        });
      }
    });
  }

  bindLifecycle(handlers: PlatformLifecycleHandlers): () => void {
    const rt = this.getRuntime();
    const onHide = () => handlers.onPause?.();
    const onShow = () => handlers.onResume?.();
    rt?.onHide?.(onHide);
    rt?.onShow?.(onShow);
    return () => {
      rt?.offHide?.(onHide);
      rt?.offShow?.(onShow);
    };
  }

  async share(payload: SharePayload): Promise<boolean> {
    const rt = this.getRuntime();
    if (!rt?.shareAppMessage) return false;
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

  exitApp(): void {
    try {
      this.getRuntime()?.exitMiniProgram?.();
    } catch {
      // ignore
    }
  }

  isRewardedAdSupported(): boolean {
    return Boolean(this.getRuntime()?.createRewardedVideoAd) || this.allowWebMockFallback;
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

  async showInterstitialAd(adUnitId: string): Promise<boolean> {
    const rt = this.getRuntime();
    if (!rt?.createInterstitialAd) return false;
    try {
      const ad = rt.createInterstitialAd({ adUnitId });
      await ad.show();
      return true;
    } catch {
      return false;
    }
  }
}

export function createWeChatAdapter(options?: WeChatAdapterOptions): WeChatPlatformAdapter {
  return new WeChatPlatformAdapter(options);
}
