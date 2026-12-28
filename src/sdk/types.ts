import type { AdUnitConfig, CloudProviderId, PlatformId } from '../config/types.js';

export type HapticLevel = 'light' | 'medium' | 'heavy';

export interface SafeInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
  capsuleRight: number;
  capsuleTop: number;
  capsuleBottom: number;
  hasCapsule: boolean;
}

export interface PlayerIdentity {
  id: string;
  nickname: string;
  avatar?: string;
  avatarUrl?: string;
  provider: PlatformId | 'guest';
  isAuthorized: boolean;
  /** Optional platform login code/token used to exchange for a custom backend session. */
  authCode?: string;
}

export type AdState = 'idle' | 'loading' | 'showing';

export type AdFailureReason =
  | 'none'
  | 'disabled_by_config'
  | 'busy'
  | 'cooldown'
  | 'not_configured'
  | 'unsupported'
  | 'incomplete'
  | 'timeout'
  | 'error';

export interface AdResult {
  rewarded: boolean;
  reason: AdFailureReason;
  scene: string;
  adUnitId: string;
}

export interface AdHooks {
  /** True while loading an ad; UI should render an input-blocking overlay to prevent stray clicks. */
  onLoadingChange?: (loading: boolean) => void;
  /** Guaranteed before entering ad flow (pause game loop / mute audio). */
  onBeforeShow?: () => void;
  /** Guaranteed on close, failure, or timeout (resume game loop / restore audio). */
  onAfterClose?: () => void;
}

export interface RewardedAdPlayCallbacks {
  onShowing?: () => void;
  /** Returns true once AdController has aborted (e.g. timeout), preventing late ghost show() calls. */
  isAborted?: () => boolean;
  /** Registers a cleanup callback invoked immediately if AdController aborts (timeout / resume recovery). */
  onAbort?: (cb: () => void) => void;
}

export interface SharePayload {
  title: string;
  desc?: string;
  imageUrl?: string;
  query?: string;
}

export interface PlatformLifecycleHandlers {
  onPause?: () => void;
  onResume?: () => void;
  onBackButton?: () => boolean;
}

/**
 * Low-level platform adapter contract implemented once per distribution platform
 * (`web`, `taptap`, `wechat`, `capacitor`).
 */
export interface IPlatformAdapter {
  readonly id: PlatformId;
  readonly displayName: string;

  init(): Promise<void>;
  getLanguage(): string;
  isTouchDevice(): boolean;
  getSafeInsets(): SafeInsets;
  vibrate(level: HapticLevel): void;
  showToast(message: string, durationMs?: number): void;
  signalGameReady(): void;

  login(options?: { interactive?: boolean }): Promise<PlayerIdentity>;
  logout?(): Promise<void>;
  bindLifecycle(handlers: PlatformLifecycleHandlers): () => void;
  share(payload: SharePayload): Promise<boolean>;
  exitApp(): void;

  /** Low-level ad driver methods orchestrated by AdController's state machine. */
  isRewardedAdSupported(): boolean;
  preloadRewardedAd?(adUnitId: string): Promise<void>;
  playRewardedAd(adUnitId: string, callbacks?: RewardedAdPlayCallbacks): Promise<{
    rewarded: boolean;
    reason: AdFailureReason;
  }>;
  showInterstitialAd?(adUnitId: string): Promise<boolean>;
  showBannerAd?(adUnitId: string): Promise<boolean>;
  hideBannerAd?(): void;
}

/**
 * Standard cloud save envelope stored identically across all cloud providers
 * (TapTap Cloud, WeChat Cloud, Custom Cloudflare HTTP, Local).
 */
export interface CloudSaveEnvelope<T = unknown> {
  gameId: string;
  slot: string;
  schemaVersion: number;
  updatedAtMs: number;
  /** Monotonic progress heuristic (e.g. total playTime / score / level) for conflict resolution. */
  progressScore: number;
  checksum: string;
  revision?: string;
  payload: T;
}

export interface CloudPullResult<T = unknown> {
  envelope: CloudSaveEnvelope<T> | null;
  /** A failed pull must never be treated as a verified empty slot. */
  error?: string;
  authRequired?: boolean;
  rateLimited?: boolean;
  retryAfterMs?: number;
  revision?: string;
  summary?: string;
}

export interface CloudPushResult {
  ok: boolean;
  conflict?: boolean;
  retryAfterMs?: number;
  revision?: string;
  rateLimited?: boolean;
  authRequired?: boolean;
  error?: string;
}

export interface LeaderboardEntry {
  rank: number;
  playerId: string;
  nickname: string;
  avatar?: string;
  score: number;
  meta?: Record<string, unknown>;
}

export type LeaderboardMode = 'not_available' | 'in_game' | 'native';

export interface TelemetryEvent {
  name: string;
  ts: number;
  gameId: string;
  target?: string;
  playerId?: string;
  data?: Record<string, unknown>;
}

export interface CloudInitContext {
  gameId: string;
  platformId: PlatformId;
  getPlayer: () => PlayerIdentity;
}

/**
 * Orthogonal pluggable cloud provider contract.
 * Any game can freely switch between `local`, `taptap-cloud`, `wechat-cloud`,
 * `custom-http`, or mix capabilities via `CompositeCloudProvider`.
 */
export interface ICloudProvider {
  readonly id: CloudProviderId | 'composite';
  init(ctx: CloudInitContext): Promise<void>;

  save?: {
    isSupported(): boolean;
    pull<T = unknown>(slot: string): Promise<CloudPullResult<T>>;
    push<T = unknown>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult>;
  };

  remoteConfig?: {
    fetchAll(): Promise<Record<string, unknown>>;
  };

  leaderboard?: {
    readonly mode: LeaderboardMode;
    submit(boardId: string, score: number, meta?: Record<string, unknown>): Promise<boolean>;
    getEntries(
      boardId: string,
      options?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
    ): Promise<LeaderboardEntry[]>;
    openNativeUI?(
      boardId: string,
      options?: { collection?: 'PUBLIC' | 'FRIENDS' },
    ): Promise<boolean>;
  };

  achievements?: {
    isSupported(): boolean;
    unlock(displayId: string): Promise<boolean>;
    increment(displayId: string, steps?: number): Promise<boolean>;
    openNativeUI(): Promise<boolean>;
  };

  telemetry?: {
    flush(events: TelemetryEvent[]): Promise<boolean>;
  };
}

export type CloudSyncStatus = 'unsupported' | 'idle' | 'syncing' | 'synced' | 'pending' | 'auth-required' | 'error';

export interface CloudSyncSnapshot {
  supported: boolean;
  providerId: string;
  status: CloudSyncStatus;
  lastSyncedAtMs: number;
  lastError: string;
  hasDirtyChanges: boolean;
  nextAutoSyncAtMs: number;
  initialPullCompleted: boolean;
}

export type SaveConflictResolution = 'use_local' | 'use_cloud';

export type SaveConflictResolver<T> = (args: {
  local: CloudSaveEnvelope<T>;
  cloud: CloudSaveEnvelope<T>;
}) => SaveConflictResolution | Promise<SaveConflictResolution>;

export interface GameSdkOptions {
  gameId: string;
  displayName?: string;
  targetName?: string;
  platform: IPlatformAdapter;
  cloud: ICloudProvider;
  ads?: AdUnitConfig;
  defaultRemoteConfig?: Record<string, unknown>;
  /** Optional cooldown between rewarded ad shows in ms (default 450). */
  adMinIntervalMs?: number;
  /** Optional auto-upload cooldown for cloud saves in ms (default 65000). */
  cloudAutoUploadCooldownMs?: number;
}
