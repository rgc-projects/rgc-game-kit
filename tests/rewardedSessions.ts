import { afterEach, expect, it, vi } from 'vitest';
import type { MiniRuntimeLike } from '../src/adapters/_minigameShared.js';
import { createTapTapAdapter } from '../src/adapters/taptap.js';
import { createLocalCloudProvider } from '../src/clouds/local.js';
import { AdController, createGameSdk } from '../src/sdk/index.js';

export function createRewardedHost(destroy?: () => void) {
  const load = vi.fn(async () => {});
  const show = vi.fn(async () => {});
  let close!: (payload: unknown) => void;
  let error!: (err: unknown) => void;
  const create = vi.fn<NonNullable<MiniRuntimeLike['createRewardedVideoAd']>>(() => ({
    load, show, destroy,
    // Exercise untyped native payloads without widening the public host contract.
    onClose: (cb) => { close = cb as (payload: unknown) => void; },
    onError: (cb) => { error = cb; },
  }));
  const runtime: MiniRuntimeLike = { createRewardedVideoAd: create };
  const platform = createTapTapAdapter({ runtimeProvider: () => runtime });
  return {
    platform, runtime, create, load, show,
    get close() { return close; },
    get error() { return error; },
  };
}

const units = { rewardedDefault: 'unit' };

export function rewardedSessionTests() {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    [true, true, 'playing'],
    [true, false, 'initial_show'],
    [false, true, 'initial_show'],
    [false, false, 'playing'],
    [false, true, 'playing'],
    [false, false, 'reloading'],
    [false, true, 'retry_show'],
    [false, false, 'idle'],
  ] as const)('isolates A from B with destroy=%s, A.isEnded=%s during %s', async (canDestroy, ended, phase) => {
    vi.useFakeTimers();
    const destroy = vi.fn(() => {
      if (!ended) throw new Error('native destroy failed');
    });
    const host = createRewardedHost(canDestroy ? destroy : undefined);
    const ads = new AdController(host.platform, { units, minIntervalMs: 0, showingSafetyTimeoutMs: 2_000 });
    const a = ads.showRewarded('A');
    const closeA = host.close;
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(a).resolves.toMatchObject({ rewarded: false, reason: 'timeout' });
    expect(destroy).toHaveBeenCalledTimes(canDestroy ? 1 : 0);

    const lateClose = () => closeA({ isEnded: ended });
    if (phase === 'idle') lateClose();
    if (phase === 'reloading' || phase === 'retry_show') {
      host.show.mockRejectedValueOnce(new Error('cold'));
      const duringRetry = async () => { lateClose(); };
      if (phase === 'reloading') host.load.mockImplementationOnce(duringRetry);
      else host.show.mockImplementationOnce(duringRetry);
    }
    const b = ads.showRewarded('B');
    expect(host.create).toHaveBeenCalledTimes(canDestroy ? 2 : 1);
    if (phase === 'initial_show') lateClose();
    if (phase === 'playing') {
      await vi.advanceTimersByTimeAsync(1_499);
      expect(ads.getState()).toBe('showing');
      lateClose();
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(ads.getState()).toBe('showing');
    host.close({ isEnded: !ended });
    await expect(b).resolves.toMatchObject({ rewarded: !ended, reason: ended ? 'incomplete' : 'none' });
  });

  it('accepts B at 1500ms even if the singleton never closes A', async () => {
    vi.useFakeTimers();
    const host = createRewardedHost();
    const ads = new AdController(host.platform, { units, minIntervalMs: 0, showingSafetyTimeoutMs: 2_000 });
    const a = ads.showRewarded('A');
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(a).resolves.toMatchObject({ reason: 'timeout' });
    const b = ads.showRewarded('B');
    await vi.advanceTimersByTimeAsync(1_500);
    host.close({ isEnded: true });
    await expect(b).resolves.toMatchObject({ rewarded: true });
  });

  it('counts only started shows and ignores duplicate aborts and late show resolutions', async () => {
    const host = createRewardedHost();
    const onShowing = vi.fn();
    const skipped = host.platform.playRewardedAd('unit', { onAbort: (abort) => abort() });
    await expect(skipped).resolves.toMatchObject({ reason: 'timeout' });
    expect(host.show).not.toHaveBeenCalled();

    for (let i = 0; i < 2; i++) {
      let abort!: () => void;
      const play = host.platform.playRewardedAd('unit', { onAbort: (cb) => { abort = cb; }, onShowing });
      abort();
      abort();
      await expect(play).resolves.toMatchObject({ reason: 'timeout' });
    }
    expect(onShowing).not.toHaveBeenCalled();
    const current = host.platform.playRewardedAd('unit');
    host.close({ isEnded: false });
    host.close({ isEnded: false });
    host.close({ isEnded: true });
    await expect(current).resolves.toEqual({ rewarded: true, reason: 'none' });
  });

  it('shares a pending preload with cold play and keeps the slot exclusive', async () => {
    let loaded!: () => void;
    const host = createRewardedHost();
    host.load.mockReturnValueOnce(new Promise<void>((resolve) => { loaded = resolve; }));
    host.show.mockRejectedValueOnce(new Error('cold')).mockImplementationOnce(async () => {
      host.close({ isEnded: true });
    });
    const preload = host.platform.preloadRewardedAd('unit');
    const play = host.platform.playRewardedAd('unit');
    await expect(host.platform.playRewardedAd('unit')).resolves.toEqual({ rewarded: false, reason: 'busy' });
    await host.platform.preloadRewardedAd('unit');
    expect(host.show).toHaveBeenCalledTimes(1);
    loaded();
    await preload;
    await expect(play).resolves.toEqual({ rewarded: true, reason: 'none' });
    expect(host.load).toHaveBeenCalledTimes(1);
    expect(host.show).toHaveBeenCalledTimes(2);
  });

  it('releases a shared load on reload error even when the native promise hangs', async () => {
    const host = createRewardedHost();
    host.load.mockReturnValueOnce(new Promise<void>(() => {}));
    host.show.mockRejectedValueOnce(new Error('cold'));
    const preload = host.platform.preloadRewardedAd('unit');
    const play = host.platform.playRewardedAd('unit');
    await Promise.resolve();
    host.error({ errCode: 1005 });
    await expect(play).resolves.toEqual({ rewarded: false, reason: 'error' });
    await preload;
    await host.platform.preloadRewardedAd('unit');
    expect(host.load).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])('uses retry show settlement despite transient onError(1004), success=%s', async (ok) => {
    const host = createRewardedHost();
    host.show.mockRejectedValueOnce(new Error('cold')).mockImplementationOnce(async () => {
      host.error({ errCode: 1004 });
      if (!ok) throw new Error('retry failed');
    });
    const onShowing = vi.fn(() => host.close({ isEnded: true }));
    const result = await host.platform.playRewardedAd('unit', { onShowing });
    expect(onShowing).toHaveBeenCalledTimes(ok ? 1 : 0);
    expect(result).toEqual({ rewarded: ok, reason: ok ? 'none' : 'error' });
  });

  it('preserves rewards, failures and idle state when telemetry throws', async () => {
    const host = createRewardedHost();
    const events: string[] = [];
    const ads = new AdController(host.platform, {
      units, minIntervalMs: 0,
      onEvent: (name) => {
        events.push(name);
        throw new Error('telemetry unavailable');
      },
    });
    for (const isEnded of [true, false]) {
      const play = ads.showRewarded('revive');
      host.close({ isEnded });
      await expect(play).resolves.toMatchObject({ rewarded: isEnded, reason: isEnded ? 'none' : 'incomplete' });
      expect(ads.getState()).toBe('idle');
    }
    expect(events).toEqual(['ad_request', 'ad_rewarded', 'ad_request', 'ad_closed_unrewarded']);
  });

  it('inherits units and forwards pause/resume to all controllers until dispose', async () => {
    const { runtime, platform } = createRewardedHost();
    let pause!: () => void;
    let resume!: () => void;
    runtime.onHide = (cb) => { pause = cb; };
    runtime.onShow = (cb) => { resume = cb; };
    const sdk = createGameSdk({ gameId: 'ads', ads: units, platform, cloud: createLocalCloudProvider() });
    const extra = sdk.createAdController();
    await sdk.init();
    const custom = sdk.createAdController({ units: { rewardedDefault: 'custom' } });
    expect(extra.resolveRewardedUnitId('revive')).toBe('unit');
    expect(custom.resolveRewardedUnitId('revive')).toBe('custom');
    const spies = [sdk.ads, extra, custom].map((ads) => ({
      paused: vi.spyOn(ads, 'handleAppPause'),
      resumed: vi.spyOn(ads, 'handleAppResume'),
    }));
    pause();
    resume();
    for (const { paused, resumed } of spies) {
      expect(paused).toHaveBeenCalledTimes(1);
      expect(resumed).toHaveBeenCalledTimes(1);
    }
    sdk.dispose();
    await sdk.init();
    pause();
    resume();
    for (const { paused, resumed } of spies.slice(1)) {
      expect(paused).toHaveBeenCalledTimes(1);
      expect(resumed).toHaveBeenCalledTimes(1);
    }
    sdk.dispose();
  });

  it('shares concurrent initialization and unbinds a failed attempt before retry', async () => {
    const { platform } = createRewardedHost();
    const init = vi.spyOn(platform, 'init');
    const unbind = vi.fn();
    vi.spyOn(platform, 'bindLifecycle').mockReturnValue(unbind);
    vi.spyOn(platform, 'login').mockRejectedValueOnce(new Error('login failed'));
    const sdk = createGameSdk({ gameId: 'ads', platform, cloud: createLocalCloudProvider() });
    const first = sdk.init({ autoLogin: true });
    expect(sdk.init()).toBe(first);
    await expect(first).rejects.toThrow('login failed');
    expect(unbind).toHaveBeenCalledTimes(1);
    await Promise.all([sdk.init(), sdk.init()]);
    await sdk.init();
    expect(init).toHaveBeenCalledTimes(2);
    sdk.dispose();
    expect(unbind).toHaveBeenCalledTimes(2);
  });
}
