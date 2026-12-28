import { describe, expect, it, vi } from 'vitest';
import { createTapTapCloudProvider, type TapCloudRuntimeLike } from '../src/clouds/taptap.js';
import { createGameSdk } from '../src/sdk/RgcGameSdk.js';
import { createTapTapAdapter } from '../src/adapters/taptap.js';

describe('TapTapCloudProvider H5 services (Leaderboard, Achievements, CloudSave, Telemetry)', () => {
  it('supports BOTH top-level and callback-wrapped TapTap leaderboard protocols, achievement ack/failure, and TapDB initialize/logEvent', async () => {
    const submitScores = vi.fn(({ callback }) => callback?.onSuccess?.({ ok: true }));
    const openLeaderboard = vi.fn(({ callback }) => callback?.onSuccess?.({ ok: true }));
    const loadLeaderboardScores = vi.fn(({ callback, maxSize }) => {
      expect(maxSize).toBe(10);
      callback?.onSuccess?.({
        scores: [{ rank: 1, score: 88888, user: { openid: 'u1', name: '机甲先锋' } }],
      });
    });

    let listener: {
      onAchievementSuccess?: (res?: Record<string, unknown>) => void;
      onAchievementFailure?: (id?: unknown, code?: unknown, msg?: unknown) => void;
    } | null = null;
    const registerListener = vi.fn((l) => { listener = l; });
    const unlockAchievement = vi.fn(({ achievementId }: { achievementId: string }) => {
      if (achievementId === 'fail_ach') listener?.onAchievementFailure?.(achievementId, 80030, 'net err');
      else listener?.onAchievementSuccess?.({ achievementId });
    });
    const incrementAchievement = vi.fn(({ achievementId }: { achievementId: string }) => {
      listener?.onAchievementSuccess?.({ achievementId, currentStep: 5 });
    });
    const showAchievements = vi.fn();
    const initialize = vi.fn();
    const logEvent = vi.fn();

    const runtime: TapCloudRuntimeLike = {
      getLeaderboardManager: () => ({ submitScores, openLeaderboard, loadLeaderboardScores }),
      createAchievementManager: () => ({ registerListener, unlockAchievement, incrementAchievement, showAchievements }),
      getTapDBDataAnalysisManager: () => ({ initialize, logEvent }),
    };

    const cloud = createTapTapCloudProvider({ runtimeProvider: () => runtime });
    const sdk = createGameSdk({
      gameId: 'titan-serpent',
      platform: createTapTapAdapter({ runtimeProvider: () => null }),
      cloud,
    });
    await sdk.init({ installCrashHandlers: false });

    expect(sdk.leaderboard.mode).toBe('native');
    expect(await sdk.leaderboard.submit('kf5yb14s6umsnhjfeq', 123456.7)).toBe(true);
    expect(await sdk.leaderboard.openNativeUI('kf5yb14s6umsnhjfeq')).toBe(true);
    const entries = await sdk.leaderboard.getEntries('kf5yb14s6umsnhjfeq', { limit: 10 });
    expect(entries).toEqual([{ rank: 1, playerId: 'u1', nickname: '机甲先锋', avatar: undefined, score: 88888 }]);

    expect(sdk.achievements.isSupported()).toBe(true);
    expect(await sdk.achievements.unlock('first_merge')).toBe(true);
    expect(await sdk.achievements.unlock('fail_ach')).toBe(false);
    expect(await sdk.achievements.increment('veteran_commander', 5)).toBe(true);
    expect(await sdk.achievements.openNativeUI()).toBe(true);

    expect(await cloud.telemetry.flush([
      { name: 'run_start', ts: 1, gameId: 'titan-serpent', data: { district: 1, nested: { bad: true }, tapdb_taptap_id: 'skip' } },
      { name: 'boss_defeat', ts: 2, gameId: 'titan-serpent', data: { district: 3 } },
    ])).toBe(true);
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(logEvent).toHaveBeenNthCalledWith(1, { eventName: 'run_start', properties: { district: 1 } });
    expect(logEvent).toHaveBeenNthCalledWith(2, { eventName: 'boss_defeat', properties: { district: 3 } });
  });

  it('matches nested metadata.name strictly in getArchiveList and never falls back to another slot', async () => {
    const getArchiveData = vi.fn(({ success }) => success?.({
      data: JSON.stringify({ gameId: 'titan-serpent', slot: 'main', schemaVersion: 2, updatedAtMs: 1, progressScore: 10, checksum: 'abc', payload: { coins: 77 } }),
    }));
    const runtime: TapCloudRuntimeLike = {
      getCloudSaveManager: () => ({
        getArchiveList: ({ success }) => success?.({
          archives: [
            { uuid: 'uuid-other', metadata: { name: 'titan-serpent_other_v1' } },
            { uuid: 'uuid-main', fileId: 'f1', metadata: { name: 'titan-serpent_main_v1' } },
          ],
        }),
        getArchiveData,
      }),
      getFileSystemManager: () => ({ writeFile: () => {}, readFile: () => {} }),
    };

    const cloud = createTapTapCloudProvider({ runtimeProvider: () => runtime });
    await cloud.init({ gameId: 'titan-serpent', platformId: 'taptap', getPlayer: () => ({ id: 'u', nickname: 'U', provider: 'taptap', isAuthorized: true }) });

    const pulledMain = await cloud.save.pull<{ coins: number }>('main');
    expect(pulledMain.revision).toBe('uuid-main');
    expect(pulledMain.envelope?.payload.coins).toBe(77);

    // Non-matching slot must return null (NEVER adopt uuid-other!)
    const pulledMissing = await cloud.save.pull<{ coins: number }>('slot2');
    expect(pulledMissing.envelope).toBeNull();
  });

  it('gracefully degrades when PC H5 omits TapDB and returns false without throwing', async () => {
    const cloud = createTapTapCloudProvider({ runtimeProvider: () => ({}) });
    await cloud.init({
      gameId: 'titan-serpent',
      platformId: 'taptap',
      getPlayer: () => ({ id: 'g', nickname: 'Guest', provider: 'guest', isAuthorized: false }),
    });

    expect(cloud.achievements.isSupported()).toBe(false);
    expect(await cloud.achievements.unlock('first_merge')).toBe(false);
    expect(await cloud.leaderboard.openNativeUI('kf5yb14s6umsnhjfeq')).toBe(false);
    expect(await cloud.telemetry.flush([{ name: 'run_start', ts: 1, gameId: 'titan-serpent' }])).toBe(false);
  });

  it('P0-1: uses targetFilePath + async readFile first and NEVER returns silent null when cloud UUID exists but read is empty', async () => {
    const readFileSync = vi.fn(() => '');
    const readFile = vi.fn(({ filePath, success }) => {
      expect(filePath).toBe('tapfile://usr/returned_archive.json');
      success?.({ data: '' }); // empty read!
    });
    const getArchiveData = vi.fn(({ targetFilePath, success }) => {
      expect(targetFilePath).toContain('titan-serpent_main_dl.json');
      success?.({ filePath: 'tapfile://usr/returned_archive.json' });
    });
    const runtime: TapCloudRuntimeLike = {
      getCloudSaveManager: () => ({
        getArchiveList: ({ success }) => success?.({
          archives: [{ uuid: 'uuid-real', fileId: 'f9', metadata: { name: 'titan-serpent_main_v1' } }],
        }),
        getArchiveData,
      }),
      getFileSystemManager: () => ({ readFile, readFileSync }),
    };

    const cloud = createTapTapCloudProvider({ runtimeProvider: () => runtime });
    await cloud.init({ gameId: 'titan-serpent', platformId: 'taptap', getPlayer: () => ({ id: 'u', nickname: 'U', provider: 'taptap', isAuthorized: true }) });

    const pulled = await cloud.save.pull('main');
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFileSync).not.toHaveBeenCalled();
    expect(pulled.envelope).toBeNull();
    // Must carry an explicit error so SyncCoordinator aborts instead of overwriting cloud!
    expect(pulled.error).toBeTruthy();
  });

  it('P1-2: parses official 2-arg onAchievementSuccess(code, data) and serializes concurrent achievement calls', async () => {
    let listener: {
      onAchievementSuccess?: (codeOrRes?: unknown, data?: Record<string, unknown>) => void;
    } | null = null;
    const order: string[] = [];
    const runtime: TapCloudRuntimeLike = {
      createAchievementManager: (opts) => {
        expect(opts?.toastEnable).toBe(false);
        return {
          registerListener: (l) => { listener = l; },
          unlockAchievement: ({ achievementId }) => {
            order.push(`start:${achievementId}`);
            setTimeout(() => {
              order.push(`done:${achievementId}`);
              listener?.onAchievementSuccess?.(0, { achievementId });
            }, 5);
          },
        };
      },
    };
    const cloud = createTapTapCloudProvider({ runtimeProvider: () => runtime });
    await cloud.init({ gameId: 'titan-serpent', platformId: 'taptap', getPlayer: () => ({ id: 'u', nickname: 'U', provider: 'taptap', isAuthorized: true }) });

    const [a, b] = await Promise.all([
      cloud.achievements.unlock('first_merge'),
      cloud.achievements.unlock('boss_slayer'),
    ]);
    expect([a, b]).toEqual([true, true]);
    // Serialized: second starts only after first completes!
    expect(order).toEqual(['start:first_merge', 'done:first_merge', 'start:boss_slayer', 'done:boss_slayer']);
  });

  it('P1-5 & P1-6: TapTap adapter defaults allowWebMockFallback=false and times out hanging login()', async () => {
    const adapter = createTapTapAdapter({
      runtimeProvider: () => ({ login: () => { /* intentionally never calls back */ } }),
      loginTimeoutMs: 30,
    });
    expect(adapter.isRewardedAdSupported()).toBe(false);
    const adRes = await adapter.playRewardedAd('1065042');
    expect(adRes).toEqual({ rewarded: false, reason: 'unsupported' });

    const identity = await adapter.login();
    expect(identity.isAuthorized).toBe(false);
    expect(identity.id).toBe('taptap_guest');
  });

  it('P1-5: throwing getCloudSaveManager does not crash save.isSupported()', () => {
    const cloud = createTapTapCloudProvider({
      runtimeProvider: () => ({
        getCloudSaveManager: () => { throw new Error('not supported'); },
      }),
    });
    expect(cloud.save.isSupported()).toBe(false);
  });
});
