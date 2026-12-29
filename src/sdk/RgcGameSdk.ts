import { AdController, type AdControllerOptions } from './AdController.js';
import {
  createComplianceNotices,
  HEALTH_GAME_NOTICE,
  type ComplianceDocument,
  type ComplianceNoticeOptions,
} from './compliance.js';
import { DualSlotLocalStore, type DualSlotStoreOptions } from './LocalStorageStore.js';
import { RemoteConfigManager } from './RemoteConfig.js';
import { SyncCoordinator, type SyncCoordinatorOptions } from './SyncCoordinator.js';
import { TelemetryClient } from './TelemetryClient.js';
import type {
  GameSdkOptions,
  HapticLevel,
  ICloudProvider,
  IPlatformAdapter,
  LeaderboardEntry,
  LeaderboardMode,
  PlatformLifecycleHandlers,
  PlayerIdentity,
  SafeInsets,
  SharePayload,
} from './types.js';

/**
 * Unified facade for RGC games.
 * Gameplay & UI code interact ONLY with `sdk.*`, staying 100% decoupled from
 * TapTap, WeChat, Capacitor, Web, or any specific Cloud provider.
 */
export class RgcGameSdk {
  readonly gameId: string;
  readonly displayName: string;
  readonly targetName: string;

  private readonly platformAdapter: IPlatformAdapter;
  private readonly cloudProvider: ICloudProvider;
  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private readonly defaultAdUnits: GameSdkOptions['ads'];
  private readonly extraAdControllers = new Set<AdController>();
  private currentPlayer: PlayerIdentity;
  private unbindLifecycle: (() => void) | null = null;
  private readonly pauseListeners = new Set<() => void>();
  private readonly resumeListeners = new Set<() => void>();
  private readonly backListeners = new Set<() => boolean>();

  readonly ads: AdController;
  readonly config: RemoteConfigManager;
  readonly telemetry: TelemetryClient;

  readonly platform: {
    readonly id: IPlatformAdapter['id'];
    readonly displayName: string;
    readonly cloudProviderId: ICloudProvider['id'];
    getLanguage: () => string;
    isTouchDevice: () => boolean;
    getSafeInsets: () => SafeInsets;
    vibrate: (level?: HapticLevel) => void;
    showToast: (message: string, durationMs?: number) => void;
    signalGameReady: () => void;
    onPause: (cb: () => void) => () => void;
    onResume: (cb: () => void) => () => void;
    onBackButton: (cb: () => boolean) => () => void;
    bindLifecycle: (handlers: PlatformLifecycleHandlers) => () => void;
    exitApp: () => void;
  };

  readonly player: {
    readonly current: PlayerIdentity;
    login: (options?: { interactive?: boolean }) => Promise<PlayerIdentity>;
    logout: () => Promise<void>;
  };

  readonly storage: {
    createLocalStore: <T>(
      options: Omit<DualSlotStoreOptions<T>, 'storageKey'> & { storageKey?: string },
    ) => DualSlotLocalStore<T>;
    createCloudSync: <T>(
      options: Omit<SyncCoordinatorOptions<T>, 'gameId' | 'cloud'>,
    ) => SyncCoordinator<T>;
  };

  readonly leaderboard: {
    readonly mode: LeaderboardMode;
    submit: (boardId: string, score: number, meta?: Record<string, unknown>) => Promise<boolean>;
    getEntries: (
      boardId: string,
      options?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
    ) => Promise<LeaderboardEntry[]>;
    openNativeUI: (
      boardId: string,
      options?: { collection?: 'PUBLIC' | 'FRIENDS' },
    ) => Promise<boolean>;
  };

  readonly achievements: {
    isSupported: () => boolean;
    unlock: (displayId: string) => Promise<boolean>;
    increment: (displayId: string, steps?: number) => Promise<boolean>;
    openNativeUI: () => Promise<boolean>;
  };

  readonly share: {
    invite: (payload: SharePayload) => Promise<boolean>;
  };

  readonly compliance: {
    readonly healthNotice: string;
    createNotices: (
      options: Omit<ComplianceNoticeOptions, 'gameTitle'> & { gameTitle?: string },
    ) => ComplianceDocument;
  };

  constructor(options: GameSdkOptions) {
    this.gameId = options.gameId;
    this.displayName = options.displayName ?? options.gameId;
    this.targetName = options.targetName ?? options.platform.id;
    this.platformAdapter = options.platform;
    this.cloudProvider = options.cloud;

    this.currentPlayer = {
      id: `guest_${this.gameId}`,
      nickname: 'Guest',
      provider: 'guest',
      isAuthorized: false,
    };

    this.config = new RemoteConfigManager(
      this.gameId,
      this.cloudProvider,
      options.defaultRemoteConfig,
    );

    this.telemetry = new TelemetryClient({
      gameId: this.gameId,
      targetName: this.targetName,
      cloud: this.cloudProvider,
      getPlayerId: () => this.currentPlayer.id,
    });

    this.defaultAdUnits = options.ads;
    this.ads = new AdController(this.platformAdapter, {
      units: this.defaultAdUnits,
      minIntervalMs: options.adMinIntervalMs ?? 450,
      isAdsEnabled: () => this.config.getBoolean('adsEnabled', true),
      onEvent: (name, data) => this.telemetry.track(name, data),
    });

    const self = this;

    this.platform = {
      get id() {
        return self.platformAdapter.id;
      },
      get displayName() {
        return self.platformAdapter.displayName;
      },
      get cloudProviderId() {
        return self.cloudProvider.id;
      },
      getLanguage: () => self.platformAdapter.getLanguage(),
      isTouchDevice: () => self.platformAdapter.isTouchDevice(),
      getSafeInsets: () => self.platformAdapter.getSafeInsets(),
      vibrate: (level: HapticLevel = 'light') => self.platformAdapter.vibrate(level),
      showToast: (message: string, durationMs?: number) =>
        self.platformAdapter.showToast(message, durationMs),
      signalGameReady: () => {
        self.platformAdapter.signalGameReady();
        self.telemetry.track('game_ready');
      },
      onPause: (cb: () => void) => {
        self.pauseListeners.add(cb);
        return () => self.pauseListeners.delete(cb);
      },
      onResume: (cb: () => void) => {
        self.resumeListeners.add(cb);
        return () => self.resumeListeners.delete(cb);
      },
      onBackButton: (cb: () => boolean) => {
        self.backListeners.add(cb);
        return () => self.backListeners.delete(cb);
      },
      bindLifecycle: (handlers: PlatformLifecycleHandlers) => {
        const unsubs: Array<() => void> = [];
        if (handlers.onPause) unsubs.push(self.platform.onPause(handlers.onPause));
        if (handlers.onResume) unsubs.push(self.platform.onResume(handlers.onResume));
        if (handlers.onBackButton) unsubs.push(self.platform.onBackButton(handlers.onBackButton));
        return () => {
          for (const fn of unsubs) fn();
        };
      },
      exitApp: () => self.platformAdapter.exitApp(),
    };

    this.player = {
      get current() {
        return self.currentPlayer;
      },
      login: async (options) => {
        const identity = await self.platformAdapter.login(options);
        self.currentPlayer = identity;
        self.telemetry.track('player_login', {
          provider: identity.provider,
          authorized: identity.isAuthorized,
        });
        return identity;
      },
      logout: async () => {
        await self.platformAdapter.logout?.();
        self.currentPlayer = { id: 'guest', nickname: 'Player', provider: 'guest', isAuthorized: false };
      },
    };

    this.storage = {
      createLocalStore: <T>(
        storeOptions: Omit<DualSlotStoreOptions<T>, 'storageKey'> & { storageKey?: string },
      ) =>
        new DualSlotLocalStore<T>({
          ...storeOptions,
          storageKey: storeOptions.storageKey ?? `rgc_${self.gameId}_save`,
        }),
      createCloudSync: <T>(
        syncOptions: Omit<SyncCoordinatorOptions<T>, 'gameId' | 'cloud'>,
      ) =>
        new SyncCoordinator<T>({
          autoUploadCooldownMs: options.cloudAutoUploadCooldownMs,
          ...syncOptions,
          gameId: self.gameId,
          cloud: self.cloudProvider,
        }),
    };

    this.leaderboard = {
      get mode() {
        return self.cloudProvider.leaderboard?.mode ?? 'not_available';
      },
      submit: async (boardId: string, score: number, meta?: Record<string, unknown>) => {
        if (!self.cloudProvider.leaderboard) return false;
        try {
          return await self.cloudProvider.leaderboard.submit(boardId, score, meta);
        } catch {
          return false;
        }
      },
      getEntries: async (
        boardId: string,
        opts?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
      ) => {
        if (!self.cloudProvider.leaderboard) return [];
        try {
          return await self.cloudProvider.leaderboard.getEntries(boardId, opts);
        } catch {
          return [];
        }
      },
      openNativeUI: async (
        boardId: string,
        opts?: { collection?: 'PUBLIC' | 'FRIENDS' },
      ) => {
        if (!self.cloudProvider.leaderboard?.openNativeUI) return false;
        try {
          return await self.cloudProvider.leaderboard.openNativeUI(boardId, opts);
        } catch {
          return false;
        }
      },
    };

    this.achievements = {
      isSupported: () => Boolean(self.cloudProvider.achievements?.isSupported()),
      unlock: async (displayId: string) => {
        if (!self.cloudProvider.achievements) return false;
        try {
          return await self.cloudProvider.achievements.unlock(displayId);
        } catch {
          return false;
        }
      },
      increment: async (displayId: string, steps = 1) => {
        if (!self.cloudProvider.achievements) return false;
        try {
          return await self.cloudProvider.achievements.increment(displayId, steps);
        } catch {
          return false;
        }
      },
      openNativeUI: async () => {
        if (!self.cloudProvider.achievements) return false;
        try {
          return await self.cloudProvider.achievements.openNativeUI();
        } catch {
          return false;
        }
      },
    };

    this.share = {
      invite: (payload: SharePayload) => self.platformAdapter.share(payload),
    };

    this.compliance = {
      healthNotice: HEALTH_GAME_NOTICE,
      createNotices: (noticeOptions) =>
        createComplianceNotices({
          ...noticeOptions,
          gameTitle: noticeOptions.gameTitle ?? self.displayName,
        }),
    };
  }

  /** Idempotent SDK initialization. Safe to call multiple times. */
  init(options: { autoLogin?: boolean; installCrashHandlers?: boolean } = {}): Promise<void> {
    if (this.initPromise) return this.initPromise;
    if (this.initialized) return Promise.resolve();

    // Publish the shared promise before invoking host code. dispose() invalidates the attempt.
    const pending = Promise.resolve().then(async () => {
      if (this.initPromise !== pending) return;
      try {
        await this.platformAdapter.init();
        if (this.initPromise !== pending) return;
        await this.cloudProvider.init({
          gameId: this.gameId,
          platformId: this.platformAdapter.id,
          getPlayer: () => this.currentPlayer,
        });
        if (this.initPromise !== pending) return;
        if (options.installCrashHandlers !== false) this.telemetry.installGlobalHandlers();
        this.bindLifecycle();
        if (options.autoLogin) await this.player.login();
        if (this.initPromise !== pending) return;
        void this.config.refresh();
        this.telemetry.track('sdk_init', { platform: this.platformAdapter.id, cloud: this.cloudProvider.id });
        this.initialized = true;
      } catch (error) {
        if (this.initPromise === pending) {
          this.initialized = false;
          this.unbindLifecycle?.();
          this.unbindLifecycle = null;
        }
        throw error;
      } finally {
        if (this.initPromise === pending) this.initPromise = null;
      }
    });
    this.initPromise = pending;
    return pending;
  }

  private bindLifecycle(): void {
    this.unbindLifecycle = this.platformAdapter.bindLifecycle({
      onPause: () => {
        this.ads.handleAppPause();
        for (const ads of this.extraAdControllers) ads.handleAppPause();
        void this.telemetry.flush();
        for (const cb of this.pauseListeners) cb();
      },
      onResume: () => {
        this.ads.handleAppResume();
        for (const ads of this.extraAdControllers) ads.handleAppResume();
        for (const cb of this.resumeListeners) cb();
      },
      onBackButton: () => {
        const list = [...this.backListeners];
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i]!()) return true;
        }
        return false;
      },
    });
  }

  /** Creates an isolated AdController bound to the active compile-time platform adapter. */
  createAdController(options: AdControllerOptions = {}): AdController {
    const controller = new AdController(this.platformAdapter, {
      isAdsEnabled: () => this.config.getBoolean('adsEnabled', true),
      onEvent: (name, data) => this.telemetry.track(name, data),
      ...options,
      units: options.units ?? this.defaultAdUnits,
    });
    this.extraAdControllers.add(controller);
    return controller;
  }

  dispose(): void {
    this.unbindLifecycle?.();
    this.unbindLifecycle = null;
    this.pauseListeners.clear();
    this.resumeListeners.clear();
    this.backListeners.clear();
    this.extraAdControllers.clear();
    this.initPromise = null;
    this.initialized = false;
  }
}

export function createGameSdk(options: GameSdkOptions): RgcGameSdk {
  return new RgcGameSdk(options);
}
