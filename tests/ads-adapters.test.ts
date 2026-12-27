import { describe, expect, it, vi } from 'vitest';
import { createTapTapAdapter } from '../src/adapters/taptap.js';
import { createWebAdapter } from '../src/adapters/web.js';
import { createLocalCloudProvider } from '../src/clouds/local.js';
import { AdController, createAdLoadingOverlay, createGameSdk, formatAdFailureMessage } from '../src/sdk/index.js';
import type { MiniRuntimeLike } from '../src/adapters/_minigameShared.js';

describe('AdController state machine & platform adapters', () => {
  it('blocks placeholder IDs, enforces cooldown, respects remote kill-switch, and always invokes audio hooks', async () => {
    const events: string[] = [];
    const tapAdapter = createTapTapAdapter({
      runtimeProvider: () => ({
        createRewardedVideoAd: () => ({
          load: async () => {},
          show: async () => {},
          onClose: (cb) => setTimeout(() => cb({ isEnded: true }), 5),
          onError: () => {},
        }),
      }),
    });

    let adsEnabled = true;
    const ads = new AdController(tapAdapter, {
      units: { rewardedDefault: 'REPLACE_WITH_UNIT', rewardedByScene: { revive: '1065042' } },
      minIntervalMs: 500,
      postClosePreloadDelayMs: 0,
      isAdsEnabled: () => adsEnabled,
    });
    ads.setHooks({
      onLoadingChange: (v) => events.push(`loading:${v}`),
      onBeforeShow: () => events.push('before'),
      onAfterClose: () => events.push('after'),
    });

    // Placeholder blocked safely
    const r0 = await ads.showRewarded('shop_refresh');
    expect(r0.rewarded).toBe(false);
    expect(r0.reason).toBe('not_configured');

    // Configured scene succeeds & fires lifecycle hooks cleanly
    const r1 = await ads.showRewarded('revive');
    expect(r1.rewarded).toBe(true);
    expect(events).toContain('before');
    expect(events).toContain('after');
    expect(ads.getState()).toBe('idle');

    // Immediate mash blocked by cooldown
    const r2 = await ads.showRewarded('revive');
    expect(r2.rewarded).toBe(false);
    expect(r2.reason).toBe('cooldown');

    // Remote config kill-switch disables ads immediately
    adsEnabled = false;
    const r3 = await ads.showRewarded('revive');
    expect(r3.rewarded).toBe(false);
    expect(r3.reason).toBe('disabled_by_config');
  });

  it('recovers from hung native ad on app resume without permanent audio deadlock', async () => {
    let beforeCount = 0;
    let afterCount = 0;

    const hungTapAdapter = createTapTapAdapter({
      runtimeProvider: () => ({
        createRewardedVideoAd: () => ({
          load: async () => {},
          show: async () => {}, // resolves into showing, but NEVER fires onClose
          onClose: () => {},
          onError: () => {},
        }),
      }),
    });

    const ads = new AdController(hungTapAdapter, {
      units: { rewardedDefault: '1065042' },
      minIntervalMs: 0,
      postClosePreloadDelayMs: 0,
      resumeGraceTimeoutMs: 25,
      showingSafetyTimeoutMs: 5000,
    });
    ads.setHooks({
      onBeforeShow: () => beforeCount++,
      onAfterClose: () => afterCount++,
    });

    const pending = ads.showRewarded('revive');
    await new Promise((r) => setTimeout(r, 10));
    expect(ads.getState()).toBe('showing');

    // Simulate returning to foreground -> grace timer releases lock & restores audio
    ads.handleAppResume();
    const res = await pending;
    expect(res.rewarded).toBe(false);
    expect(res.reason).toBe('timeout');
    expect(ads.getState()).toBe('idle');
    expect(beforeCount).toBe(1);
    expect(afterCount).toBe(1);
  });

  it('TapTapPlatformAdapter defends against corrupted iPad safeArea rects and clamps insets', () => {
    const dirtyRt: MiniRuntimeLike = {
      getWindowInfo: () => ({
        windowWidth: 1024,
        windowHeight: 768,
        statusBarHeight: 24,
        // Corrupted safeArea covering only 25% of width (would squeeze UI to left strip without guard!)
        safeArea: { left: 0, right: 250, top: 0, bottom: 768, width: 250, height: 768 },
      }),
      getMenuButtonBoundingClientRect: () => ({
        left: 920,
        right: 1008,
        top: 28,
        bottom: 60,
        width: 88,
        height: 32,
      }),
    };

    const adapter = createTapTapAdapter({ runtimeProvider: () => dirtyRt });
    const insets = adapter.getSafeInsets();
    expect(insets.right).toBe(0); // Dirty safeArea rejected -> did NOT produce 774px right inset!
    expect(insets.top).toBe(24);
    expect(insets.hasCapsule).toBe(true);
    expect(insets.capsuleRight).toBe(112); // (1024 - 920) + 8
  });

  it('RgcGameSdk initializes idempotently and wires web fallback cleanly', async () => {
    const sdk = createGameSdk({
      gameId: 'smoke-game',
      displayName: 'Smoke Game',
      platform: createWebAdapter(),
      cloud: createLocalCloudProvider(),
      defaultRemoteConfig: { adsEnabled: true, maxWave: 15 },
    });

    const spy = vi.fn();
    sdk.platform.onPause(spy);
    await sdk.init({ autoLogin: true, installCrashHandlers: false });
    expect(sdk.platform.id).toBe('web');
    expect(sdk.player.current.id.startsWith('web_')).toBe(true);
    expect(sdk.config.getNumber('maxWave')).toBe(15);

    const adRes = await sdk.ads.showRewarded('revive');
    expect(adRes.rewarded).toBe(true);
    sdk.dispose();
  });

  it('ignores cold-show onError(1004), retries load()->show(), and fails fast on reload-phase onError', async () => {
    let closeCb: ((res?: { isEnded?: boolean }) => void) | null = null;
    let errCb: ((err: unknown) => void) | null = null;
    let showCalls = 0;
    let loadCalls = 0;
    let failOnReload = false;

    const tapAdapter = createTapTapAdapter({
      runtimeProvider: () => ({
        createRewardedVideoAd: () => ({
          load: async () => {
            loadCalls++;
            if (failOnReload) {
              // SDK fires onError during reload without rejecting load() promise
              errCb?.({ errCode: 1005 });
              await new Promise(() => {});
            }
          },
          show: async () => {
            showCalls++;
            if (showCalls === 1 || failOnReload) {
              errCb?.({ errCode: 1004 });
              throw new Error('not ready');
            }
            queueMicrotask(() => closeCb?.({ isEnded: true }));
          },
          onClose: (cb) => {
            closeCb = cb;
          },
          offClose: (cb) => {
            if (closeCb === cb) closeCb = null;
          },
          onError: (cb) => {
            errCb = cb;
          },
          offError: (cb) => {
            if (errCb === cb) errCb = null;
          },
        }),
      }),
    });

    const ads = new AdController(tapAdapter, {
      units: { rewardedDefault: '1065042' },
      minIntervalMs: 0,
      postClosePreloadDelayMs: 0,
      loadShowTimeoutMs: 2000,
    });

    // 1. Cold show emits onError(1004) then rejects -> load() -> show() succeeds
    const r1 = await ads.showRewarded('shop_refresh');
    expect(r1.rewarded).toBe(true);
    expect(loadCalls).toBe(1);
    expect(showCalls).toBe(2);
    expect(closeCb).toBeNull();
    expect(errCb).toBeNull();

    // 2. Reload-phase onError fails fast without waiting for 2s timeout
    failOnReload = true;
    const started = Date.now();
    const r2 = await ads.showRewarded('shop_refresh');
    expect(r2.rewarded).toBe(false);
    expect(r2.reason).toBe('error');
    expect(Date.now() - started).toBeLessThan(500);
    expect(closeCb).toBeNull();
    expect(errCb).toBeNull();
  });

  it('detaches singleton ad listeners immediately on load timeout and suppresses late ghost show()', async () => {
    const closeListeners = new Set<(res?: { isEnded?: boolean }) => void>();
    const errListeners = new Set<(err: unknown) => void>();
    let resolveLoad!: () => void;
    let showCalls = 0;

    const tapAdapter = createTapTapAdapter({
      runtimeProvider: () => ({
        createRewardedVideoAd: () => ({
          load: () =>
            new Promise<void>((resolve) => {
              resolveLoad = resolve;
            }),
          show: async () => {
            showCalls++;
            if (showCalls === 1) throw new Error('cold');
          },
          onClose: (cb) => closeListeners.add(cb),
          offClose: (cb) => closeListeners.delete(cb),
          onError: (cb) => errListeners.add(cb),
          offError: (cb) => errListeners.delete(cb),
        }),
      }),
    });

    const ads = new AdController(tapAdapter, {
      units: { rewardedDefault: '1065042' },
      minIntervalMs: 0,
      postClosePreloadDelayMs: 0,
      loadShowTimeoutMs: 40,
    });

    const p1 = ads.showRewarded('shop_refresh');
    // Concurrent fast tap blocked cleanly
    const rBusy = await ads.showRewarded('shop_refresh');
    expect(rBusy.rewarded).toBe(false);
    expect(rBusy.reason).toBe('busy');

    const r1 = await p1;
    expect(r1.rewarded).toBe(false);
    expect(r1.reason).toBe('timeout');
    // Listeners must already be detached immediately on abort
    expect(closeListeners.size).toBe(0);
    expect(errListeners.size).toBe(0);

    // Late load() completion must NOT trigger a ghost show()
    resolveLoad();
    await new Promise((r) => setTimeout(r, 15));
    expect(showCalls).toBe(1);
  });

  it('recovers hung interstitial on handleAppResume and provides safe ad UI helpers', async () => {
    let afterCount = 0;
    const baseWeb = createWebAdapter();
    const adapterWithHungInterstitial = Object.assign(baseWeb, {
      showInterstitialAd: () => new Promise<boolean>(() => {}),
    });

    const ads = new AdController(adapterWithHungInterstitial, {
      units: { interstitial: 'inter_1' },
      minIntervalMs: 0,
      resumeGraceTimeoutMs: 25,
    });
    ads.setHooks({ onAfterClose: () => afterCount++ });

    const pending = ads.showInterstitial();
    expect(ads.getState()).toBe('showing');
    ads.handleAppResume();
    expect(await pending).toBe(false);
    expect(ads.getState()).toBe('idle');
    expect(afterCount).toBe(1);

    // Helpers work cleanly in Node (non-DOM) environment
    const overlay = createAdLoadingOverlay();
    expect(overlay.isVisible()).toBe(false);
    overlay.setVisible(true);
    expect(overlay.isVisible()).toBe(true);
    overlay.destroy();
    expect(overlay.isVisible()).toBe(false);

    expect(formatAdFailureMessage('busy')).toBeNull();
    expect(formatAdFailureMessage('cooldown')).toBeNull();
    expect(formatAdFailureMessage('incomplete')).toContain('完整观看');
    expect(formatAdFailureMessage('timeout')).toContain('超时');
    expect(formatAdFailureMessage('error')).toContain('暂未就绪');
  });
});
