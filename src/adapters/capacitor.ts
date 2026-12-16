import type { ScreenOrientationMode } from '../config/types.js';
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

export interface TapAccount {
  configured?: boolean;
  loggedIn: boolean;
  cancelled?: boolean;
  openId?: string;
  unionId?: string;
  name?: string;
  avatar?: string;
}

export interface TapArchive {
  uuid: string;
  fileId: string;
  name: string;
  modifiedTime: number;
  createdTime?: number;
  summary?: string;
}

export interface TapSdkPlugin {
  isConfigured(): Promise<{ configured: boolean }>;
  getCurrentAccount(): Promise<TapAccount>;
  login(): Promise<TapAccount>;
  logout(): Promise<{ loggedIn: false }>;
  getArchiveList(): Promise<{ archives: TapArchive[] }>;
  getArchiveData(options: { uuid: string; fileId: string }): Promise<{ dataBase64: string }>;
  saveArchive(options: {
    uuid?: string; name: string; summary: string; extra: string; playtime: number; dataBase64: string;
  }): Promise<Pick<TapArchive, 'uuid' | 'fileId' | 'modifiedTime'>>;
  deleteArchive(options: { uuid: string }): Promise<void>;
  addListener?(event: 'cloudSaveStatus', cb: (event: { code: number }) => void): Promise<{ remove(): void }>;
}

export interface CapacitorPluginRegistry {
  isNativePlatform?(): boolean;
  getPlatform?(): string;
  Plugins?: {
    TapSdk?: TapSdkPlugin;
    App?: {
      addListener?(event: string, cb: (payload: Record<string, unknown>) => void): Promise<{ remove?: () => void }>;
      minimizeApp?(): Promise<void>;
      exitApp?(): Promise<void>;
    };
    Haptics?: {
      impact?(opts: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }): Promise<void>;
      vibrate?(opts: { duration: number }): Promise<void>;
    };
    StatusBar?: {
      setOverlaysWebView?(opts: { overlay: boolean }): Promise<void>;
      setStyle?(opts: { style: 'DARK' | 'LIGHT' }): Promise<void>;
      hide?(): Promise<void>;
    };
    ScreenOrientation?: {
      lock?(opts: { orientation: 'portrait' | 'landscape' }): Promise<void>;
    };
    Share?: {
      share?(opts: { title?: string; text?: string; url?: string }): Promise<void>;
    };
    RgcAds?: {
      preloadRewarded?(opts: { adUnitId: string }): Promise<void>;
      showRewarded?(opts: { adUnitId: string }): Promise<{ rewarded: boolean }>;
      showInterstitial?(opts: { adUnitId: string }): Promise<{ shown: boolean }>;
    };
  };
}

export interface CapacitorAdapterOptions {
  tapSdk?: TapSdkPlugin;
  orientation?: ScreenOrientationMode;
  immersiveFullscreen?: boolean;
  /** Optional custom native ad bridge override (e.g. AdMob / TopOn / TapSDK Android plugin). */
  nativeAdBridge?: {
    preloadRewarded?: (adUnitId: string) => Promise<void>;
    showRewarded: (adUnitId: string) => Promise<boolean>;
    showInterstitial?: (adUnitId: string) => Promise<boolean>;
  };
}

/**
 * Capacitor (Android / iOS) native shell adapter.
 * Uses `globalThis.Capacitor` plugin registry directly so web-only builds require
 * zero `@capacitor/*` dependencies while native builds unlock full edge-to-edge fullscreen,
 * orientation lock, hardware Back button stack, and native haptics.
 */
export class CapacitorPlatformAdapter implements IPlatformAdapter {
  readonly id = 'capacitor' as const;
  readonly displayName = 'Capacitor Native';

  private readonly orientation: ScreenOrientationMode;
  private readonly immersiveFullscreen: boolean;
  private readonly nativeAdBridge?: CapacitorAdapterOptions['nativeAdBridge'];
  private lastVibrateMs = 0;
  private readonly tapSdk?: TapSdkPlugin;

  constructor(options: CapacitorAdapterOptions = {}) {
    this.tapSdk = options.tapSdk;
    this.orientation = options.orientation ?? 'landscape';
    this.immersiveFullscreen = options.immersiveFullscreen ?? true;
    this.nativeAdBridge = options.nativeAdBridge;
  }

  private getCap(): CapacitorPluginRegistry | null {
    const g = globalThis as unknown as { Capacitor?: CapacitorPluginRegistry };
    return g.Capacitor ?? null;
  }

  isNative(): boolean {
    try {
      return Boolean(this.getCap()?.isNativePlatform?.());
    } catch {
      return false;
    }
  }

  async init(): Promise<void> {
    if (!this.isNative()) return;
    const cap = this.getCap();
    const nativePlatform = cap?.getPlatform?.() ?? 'android';

    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('native-app', `native-${nativePlatform}`);
    }

    if (this.immersiveFullscreen) {
      const statusBar = cap?.Plugins?.StatusBar;
      void statusBar?.setOverlaysWebView?.({ overlay: true }).catch(() => {});
      void statusBar?.setStyle?.({ style: 'DARK' }).catch(() => {});
      void statusBar?.hide?.().catch(() => {});
    }

    if (this.orientation === 'landscape' || this.orientation === 'portrait') {
      void cap?.Plugins?.ScreenOrientation?.lock?.({ orientation: this.orientation }).catch(() => {});
    }
  }

  getLanguage(): string {
    return typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'zh-CN';
  }

  isTouchDevice(): boolean {
    return this.isNative() || detectTouchDevice(false);
  }

  getSafeInsets(): SafeInsets {
    return { ...ZERO_SAFE_INSETS };
  }

  vibrate(level: HapticLevel): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastVibrateMs < 45) return;
    this.lastVibrateMs = now;

    if (this.isNative()) {
      const haptics = this.getCap()?.Plugins?.Haptics;
      const style = level === 'heavy' ? 'HEAVY' : level === 'medium' ? 'MEDIUM' : 'LIGHT';
      const duration = level === 'heavy' ? 28 : level === 'medium' ? 16 : 9;
      if (haptics?.impact) {
        void haptics.impact({ style }).catch(() => {
          void haptics.vibrate?.({ duration }).catch(() => {});
        });
        return;
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(level === 'heavy' ? 28 : level === 'medium' ? 16 : 9);
      } catch {
        // ignore
      }
    }
  }

  showToast(message: string): void {
    if (typeof console !== 'undefined') {
      console.info(`[rgc:capacitor] ${message}`);
    }
  }

  signalGameReady(): void {
    // No-op
  }

  async logout(): Promise<void> {
    const tap = this.tapSdk ?? this.getCap()?.Plugins?.TapSdk;
    if (tap && (await tap.isConfigured()).configured) await tap.logout();
  }

  async login(options: { interactive?: boolean } = {}): Promise<PlayerIdentity> {
    const tap = this.tapSdk ?? this.getCap()?.Plugins?.TapSdk;
    if (tap && (await tap.isConfigured()).configured) {
      let account = await tap.getCurrentAccount();
      if (!account.loggedIn && options.interactive) account = await tap.login();
      if (account.loggedIn && account.openId) {
        return {
          id: account.openId, nickname: account.name || 'Player', avatarUrl: account.avatar,
          provider: 'taptap', isAuthorized: true,
        };
      }
    }
    const platformName = this.getCap()?.getPlatform?.() ?? 'android';
    let id = '';
    try {
      id = globalThis.localStorage?.getItem('rgc_cap_device_id') ?? '';
      if (!id) {
        id = `${platformName}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        globalThis.localStorage?.setItem('rgc_cap_device_id', id);
      }
    } catch {
      id = `${platformName}_guest`;
    }
    return {
      id,
      nickname: 'Player',
      provider: 'capacitor',
      isAuthorized: false,
    };
  }

  bindLifecycle(handlers: PlatformLifecycleHandlers): () => void {
    const cleanups: Array<() => void> = [];
    const cap = this.getCap();
    const appPlugin = cap?.Plugins?.App;

    if (this.isNative() && appPlugin?.addListener) {
      void appPlugin
        .addListener('backButton', () => {
          const handled = handlers.onBackButton?.() ?? false;
          if (!handled) {
            void appPlugin.minimizeApp?.().catch(() => {});
          }
        })
        .then((handle) => {
          if (handle?.remove) cleanups.push(() => handle.remove?.());
        })
        .catch(() => {});

      void appPlugin
        .addListener('appStateChange', (state) => {
          if (!state.isActive) {
            handlers.onPause?.();
          } else {
            if (this.immersiveFullscreen) {
              void cap?.Plugins?.StatusBar?.hide?.().catch(() => {});
            }
            handlers.onResume?.();
          }
        })
        .then((handle) => {
          if (handle?.remove) cleanups.push(() => handle.remove?.());
        })
        .catch(() => {});
    } else if (typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.hidden) handlers.onPause?.();
        else handlers.onResume?.();
      };
      document.addEventListener('visibilitychange', onVisibility);
      cleanups.push(() => document.removeEventListener('visibilitychange', onVisibility));
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }

  async share(payload: SharePayload): Promise<boolean> {
    try {
      const sharePlugin = this.getCap()?.Plugins?.Share;
      if (sharePlugin?.share) {
        await sharePlugin.share({ title: payload.title, text: payload.desc });
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  exitApp(): void {
    if (!this.isNative()) return;
    const appPlugin = this.getCap()?.Plugins?.App;
    void appPlugin?.exitApp?.().catch(() => {
      void appPlugin?.minimizeApp?.().catch(() => {});
    });
  }

  isRewardedAdSupported(): boolean {
    return Boolean(this.nativeAdBridge || this.getCap()?.Plugins?.RgcAds?.showRewarded || !this.isNative());
  }

  async preloadRewardedAd(adUnitId: string): Promise<void> {
    if (this.nativeAdBridge?.preloadRewarded) {
      await this.nativeAdBridge.preloadRewarded(adUnitId);
      return;
    }
    await this.getCap()?.Plugins?.RgcAds?.preloadRewarded?.({ adUnitId });
  }

  async playRewardedAd(
    adUnitId: string,
    callbacks?: RewardedAdPlayCallbacks,
  ): Promise<{ rewarded: boolean; reason: AdFailureReason }> {
    if (this.nativeAdBridge) {
      callbacks?.onShowing?.();
      const ok = await this.nativeAdBridge.showRewarded(adUnitId);
      return ok ? { rewarded: true, reason: 'none' } : { rewarded: false, reason: 'incomplete' };
    }
    const plugin = this.getCap()?.Plugins?.RgcAds;
    if (plugin?.showRewarded) {
      callbacks?.onShowing?.();
      const res = await plugin.showRewarded({ adUnitId });
      return res.rewarded ? { rewarded: true, reason: 'none' } : { rewarded: false, reason: 'incomplete' };
    }
    if (!this.isNative()) {
      callbacks?.onShowing?.();
      return { rewarded: true, reason: 'none' };
    }
    return { rewarded: false, reason: 'unsupported' };
  }
}

export function createCapacitorAdapter(options?: CapacitorAdapterOptions): CapacitorPlatformAdapter {
  return new CapacitorPlatformAdapter(options);
}
