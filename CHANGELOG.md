# Changelog

## [0.1.8] - 2026-12-29

### Fixed
- WeChat and TapTap rewarded ads now accept only boolean `isEnded` or `is_ended` flags, plus the legacy `undefined` completion signal. Malformed close events return `error` without granting a reward.
- Timed-out ad instances are destroyed and evicted when possible. Singleton hosts filter outstanding late closes before playback and during the first 1,500 ms of a new video.
- Concurrent requests for the same ad slot return `busy`. Preload and cold-show recovery share a pending load. Transient errors during either show attempt no longer override a successful display.
- Throwing telemetry callbacks no longer interrupt ad settlement. Additional controllers inherit default units and receive pause/resume events. Concurrent SDK initialization shares one attempt and can be retried after failure.

## [0.1.7] - 2026-12-29

### Fixed
- `MiniGameRewardedDriver` (`src/adapters/_minigameShared.ts`): switched to official WeChat/TapTap single-bind singleton listener pattern (`onClose` / `onError` bound once per `(runtime, adUnitId)` slot and routed to the active session), eliminating repeated `onClose`/`offClose` churn on containers without reliable `offClose`; ignores background auto-preload `onError` emitted while a video is already in `'playing'` phase; supports both `isEnded` and `is_ended` close payloads.
- `AdController` (`src/sdk/AdController.ts`) & `RgcGameSdk` (`src/sdk/RgcGameSdk.ts`): added `handleAppPause()` wired into lifecycle `onPause` to cancel pending resume grace timers during mid-ad redirects/returns; ignores `handleAppResume()` when `document.hidden === true`; relaxed default `loadShowTimeoutMs` (`9s` -> `15s`) and `resumeGraceTimeoutMs` (`2.5s` -> `8s`) so slow-network reward callbacks are never dropped prematurely.
- `createAdLoadingOverlay` (`src/sdk/adUiHelpers.ts`): replaced CSS `inset:0` with `top:0;right:0;bottom:0;left:0` for Chromium 70–86 WebView compatibility and tightened `formatAdFailureMessage()` copy.

## [0.1.6] - 2026-12-28

### Fixed
- `TapTapCloudProvider` (`src/clouds/taptap.ts`): explicitly passes `targetFilePath`, prefers async `readFile` when downloading archives, and enforces strict zero-overwrite error guards so read/parse failures never overwrite remote saves with empty local data.
- TapTap achievements: supports dual-arg `(code, data)` callbacks, serializes unlock/step acknowledgements, and disables duplicate native toast notifications (`toastEnable: false`) by default.
- `TapTapPlatformAdapter` (`src/adapters/taptap.ts`): adds a 5-second `login()` timeout degradation guard so stalled host auth never blocks game boot.
- `AdController` (`src/sdk/AdController.ts`) & Vite plugin (`src/vite/index.ts`): defaults `postClosePreloadDelayMs` to `0` (disabling immediate post-close preload during active combat recovery) and blocks web mock-ad fallback in production builds (`allowWebMockFallback: false`).
- `TelemetryClient` (`src/sdk/TelemetryClient.ts`): adds failure backoff cooldown to avoid tight retry loops on unreachable hosts.

## [0.1.5] - 2026-12-28

### Added
- `TapTapCloudProvider` & `RgcGameSdk`: H5 dual-protocol leaderboard submit/query, achievement unlock/step acknowledgement queue, strict slot/archive matching for cloud saves, and TapDB `logEvent` telemetry forwarding.

## [0.1.4] - 2026-12-27

### Added
- `createAdLoadingOverlay()` (zero-`backdrop-filter` full-screen input-blocking shield, Node/SSR-safe) and `formatAdFailureMessage()` exported from `@rgc/game-kit` / `@rgc/game-kit/sdk`.
- `RewardedAdPlayCallbacks.onAbort` hook allowing `AdController` watchdogs to detach singleton ad listeners (`offClose` / `offError`) immediately on timeout or resume recovery.
- `templates/game-starter` now pre-wires `createAdLoadingOverlay()`, `sdk.ads.setHooks(...)`, and `sdk.ads.preload()` out of the box.

### Fixed
- `MiniGameRewardedDriver.play()` now uses explicit phases (`initial_show` → `reloading` → `retry_show` → `playing`) so cold-show `onError(1004)` retries cleanly while reload-phase `onError` fails fast instead of hanging until timeout, and immediately detaches listeners on abort.
- `AdController.showInterstitial()` now enforces a safety timeout and `handleAppResume()` grace recovery so hung interstitials cannot permanently deadlock audio or ad state.

## [0.1.3] - 2026-12-16

### Changed
- Shared upload cooldown across `push()` and `pullAndMerge()`, optional `pullBeforePush` revision refresh, schema upgrade handling, and exponential `400001` rate-limit recovery. Auth failures cleanly stop the active coordinator.

## [0.1.2] - 2026-12-16

### Added
- Optional domain `merge`, `validateRemote`, and `localGeneration` hooks on `SyncCoordinator` (retains pending edits during upload, requires fresh pull after conflicts, and honors provider `retryAfterMs` hints).
- Capacitor native `TapSdk` plugin bridge in `CapacitorPlatformAdapter` (`login({ interactive })`, `logout()`) and `TapTapCloudProvider` (native archive list/read/create/update plus `400001` rate-limit backoff and `300001` auth-required handling).

All notable changes to `@rgc/game-kit` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-11

### Added
- `RgcGameSdk.createAdController()` helper for isolated per-controller ad state machines bound to the active compile-time platform adapter.
- `BundleGateConfig.zipFileName` custom H5 ZIP naming option and filename scanning for `extraForbiddenTokens`.
- Complete enterprise engineering documentation suite (`AGENTS.md`, `LICENSE`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`, `docs/PROTOCOLS.md`, `docs/DEVELOPMENT_GUIDE.md`, `docs/TESTING_AND_QA.md`, `docs/HANDOFF.md`, `docs/COMPLIANCE_AND_SECURITY.md`).
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) enforcing typecheck, unit tests, and build on push/PR.
- Starter template `AGENTS.md` automatically provisioned by `rgc init`.

### Fixed
- Backported `cat-blade-brawl` V1.52 safeguards: `isAborted` late-ghost-`show()` prevention in `AdController` / `MiniGameRewardedDriver`, and `Promise.resolve(undefined)` native TapTap bridge tolerance in `TapTapCloudProvider`.

## [0.1.0] - 2026-12-11

### Added
- **Core Primitives (`@rgc/game-kit/core`)**: `TypedEventBus`, `FixedStepAccumulator`, `SeededRng`, `ObjectPool`, `createMigrationPipeline`, `encodeSaveCode` / `decodeSaveCode` (with FNV-1a checksum).
- **Unified SDK (`@rgc/game-kit/sdk`)**: `RgcGameSdk` facade, hardened `AdController` state machine, `DualSlotLocalStore` (with backup recovery & `legacyStorageKeys`), `SyncCoordinator` (zero-overwrite iron rule + cooldown/backoff), `RemoteConfigManager`, `TelemetryClient`, and CN compliance notice builders.
- **Platform Adapters**: `web`, `taptap` (with iPad safe-area circuit breakers & PC portrait pointer detection), `wechat`, and `capacitor`.
- **Pluggable Cloud Providers**: `local`, `taptap-cloud`, `wechat-cloud`, `custom-http`, and `composite` mix-and-match router.
- **Vite Plugin (`@rgc/game-kit/vite`)**: Compile-time `virtual:rgc-sdk` generator with 100% tree-shaking of unselected platforms & clouds and automatic `./` base & non-HTML shell entry handling.
- **CLI (`rgc`)**: `init`, `doctor`, `dev`, `build`, `pack` (TapTap H5 POSIX-ZIP, WeChat `game.json` & `project.config.json`, Capacitor sync, Web), and `check` production bundle gatekeeper.
- **Templates**: `templates/game-starter` (1-Core + Multi-Shell Day-1 starter) and `templates/cloud-worker` (multi-game Cloudflare Workers + KV backend).
