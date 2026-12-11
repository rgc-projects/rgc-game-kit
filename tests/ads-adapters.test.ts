import { describe, expect, it, vi } from 'vitest';
import { createTapTapAdapter } from '../src/adapters/taptap.js';
import { createWebAdapter } from '../src/adapters/web.js';
import { createLocalCloudProvider } from '../src/clouds/local.js';
import { AdController, createGameSdk } from '../src/sdk/index.js';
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
});
