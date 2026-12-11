export type PlatformId = 'web' | 'taptap' | 'wechat' | 'capacitor';

export type CloudProviderId = 'local' | 'taptap-cloud' | 'wechat-cloud' | 'custom-http';

export type ShellId = 'web' | 'minigame' | (string & {});

export type ScreenOrientationMode = 'portrait' | 'landscape' | 'auto';

export interface CloudCapabilitySelection {
  save?: CloudProviderId;
  remoteConfig?: CloudProviderId;
  leaderboard?: CloudProviderId;
  telemetry?: CloudProviderId;
}

export type CloudSelection = CloudProviderId | CloudCapabilitySelection;

export interface AdUnitConfig {
  /** Default rewarded video unit ID (or portrait unit ID). */
  rewardedDefault?: string;
  /** Optional landscape rewarded video unit ID (auto-selected on wide containers). */
  rewardedLandscape?: string;
  /** Per-scene unit overrides, e.g. { revive: '1065042' }. */
  rewardedByScene?: Record<string, string>;
  /** Optional interstitial ad unit ID. */
  interstitial?: string;
  /** Optional banner ad unit ID. */
  banner?: string;
}

export interface CustomCloudOptions {
  /** Base URL of your custom backend (e.g. Cloudflare Worker / Hono API). */
  endpoint: string;
  /** Optional static public API key or client header token. */
  apiKey?: string;
  /** Request timeout in milliseconds (default 10000). */
  timeoutMs?: number;
}

export interface WechatCloudOptions {
  /** WeChat Cloud environment ID (`wx.cloud.init({ env })`). */
  envId?: string;
  /** Database collection name for saves (default `rgc_saves`). */
  saveCollection?: string;
  /** Cloud function name for remote config / leaderboards / telemetry. */
  gatewayFunction?: string;
}

export interface TapTapCloudOptions {
  /** Override TapTap archive name (defaults to `<gameId>_main_v1`). */
  archiveName?: string;
  /** Auto-upload cooldown in ms (default 65000 for TapTap 1/min rate limit). */
  autoUploadCooldownMs?: number;
}

export interface TargetCloudOptions {
  custom?: CustomCloudOptions;
  wechat?: WechatCloudOptions;
  taptap?: TapTapCloudOptions;
}

export interface BundleGateConfig {
  /** Maximum total dist/ or package size in MB (e.g. 5 for TapTap H5, 4 for WeChat main pkg). */
  maxBundleMB?: number;
  /** Require `./` relative asset paths in index.html (true by default for H5/TapTap). */
  requireRelativeBase?: boolean;
  /** Extra forbidden tokens that must never appear in production output. */
  extraForbiddenTokens?: string[];
  /** Directories stripped from dist/ when packaging this target (e.g. ['official']). */
  excludeDirs?: string[];
  /** Optional custom output ZIP filename for H5 targets (defaults to `<gameId>-<target>-h5.zip`). */
  zipFileName?: string;
}

export interface RgcTargetConfig {
  /** Which UI/runtime shell entry to bundle (`web` or `minigame`). Defaults to `web`. */
  shell?: ShellId;
  /** Platform adapter compiled into this target. */
  platform: PlatformId;
  /** Cloud provider(s) compiled into this target. Supports single ID or per-capability mix. */
  cloud?: CloudSelection;
  /** Platform app ID (TapTap app_id, WeChat appid, Android packageId, etc.). */
  appId?: string;
  /** Screen orientation preference for manifest generation. */
  orientation?: ScreenOrientationMode;
  /** Ad unit IDs for this target. */
  ads?: AdUnitConfig;
  /** Cloud provider options (endpoint, envId, archiveName, etc.). */
  cloudOptions?: TargetCloudOptions;
  /** Default remote config values before cloud fetch resolves. */
  defaultRemoteConfig?: Record<string, unknown>;
  /** Build & packaging quality gates for this target. */
  gate?: BundleGateConfig;
  /** Explicit Vite entry file override for this shell (relative to project root). */
  entry?: string;
}

export interface RgcGameConfig {
  /** Globally unique snake/kebab game ID used for storage keys, cloud isolation & release zips. */
  gameId: string;
  /** Human-readable display title (used in manifests and compliance templates). */
  displayName?: string;
  /** Default target name when --target / RGC_TARGET is not provided. */
  defaultTarget?: string;
  /** Default screen orientation across targets. */
  orientation?: ScreenOrientationMode;
  /** Optional shell entry map, e.g. { web: 'index.html', minigame: 'src/shells/minigame/game.ts' }. */
  shells?: Record<string, string>;
  /** Named distribution targets (web, taptap, wechat, android, etc.). */
  targets: Record<string, RgcTargetConfig>;
}

export interface ResolvedCloudSelection {
  save: CloudProviderId;
  remoteConfig: CloudProviderId;
  leaderboard: CloudProviderId;
  telemetry: CloudProviderId;
  /** Deduplicated list of distinct providers actually needed by this target. */
  providers: CloudProviderId[];
  /** True if capabilities span multiple distinct cloud providers. */
  isComposite: boolean;
}

export interface ResolvedRgcTarget {
  gameId: string;
  displayName: string;
  targetName: string;
  shell: ShellId;
  platform: PlatformId;
  cloud: ResolvedCloudSelection;
  appId: string;
  orientation: ScreenOrientationMode;
  ads: AdUnitConfig;
  cloudOptions: TargetCloudOptions;
  defaultRemoteConfig: Record<string, unknown>;
  gate: Required<BundleGateConfig>;
  entry?: string;
}
