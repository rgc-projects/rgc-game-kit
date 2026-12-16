import { describe, expect, it, vi } from 'vitest';
import { createCompositeCloudProvider } from '../src/clouds/composite.js';
import { createCustomHttpCloudProvider } from '../src/clouds/custom.js';
import { createLocalCloudProvider } from '../src/clouds/local.js';
import { createTapTapCloudProvider, type TapCloudRuntimeLike } from '../src/clouds/taptap.js';
import { createWeChatCloudProvider, type WxCloudRuntimeLike } from '../src/clouds/wechat.js';
import {
  DualSlotLocalStore,
  SyncCoordinator,
  type CloudSaveEnvelope,
  type KeyValueStorageLike,
} from '../src/sdk/index.js';

function createMemBackend(): KeyValueStorageLike & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    getItem: (k) => raw.get(k) ?? null,
    setItem: (k, v) => {
      raw.set(k, v);
    },
    removeItem: (k) => {
      raw.delete(k);
    },
  };
}

interface SampleSave {
  schemaVersion: 1;
  level: number;
  coins: number;
}

describe('DualSlotLocalStore & multi-cloud SyncCoordinator', () => {
  it.each([400001, 300001])('propagates minigame read failure %i without treating it as an empty slot', async code => {
    const rt: TapCloudRuntimeLike = {
      getFileSystemManager: () => ({}),
      getCloudSaveManager: () => ({ getArchiveList: () => Promise.reject({ code }) }),
    };
    const cloud = createTapTapCloudProvider({ runtimeProvider: () => rt });
    expect(await cloud.save.pull('main')).toMatchObject({
      envelope: null, rateLimited: code === 400001, authRequired: code === 300001,
    });
  });

  it('pulls before pushing a stale revision, merging locally even during the default cooldown', async () => {
    let now = 0;
    let local = [1];
    let remote = [2];
    const push = vi.fn(async () => ({ ok: true }));
    const sync = new SyncCoordinator<number[]>({
      gameId: 'demo', schemaVersion: 1, nowProvider: () => now, pullBeforePush: true,
      cloud: { id: 'local', save: { isSupported: () => true, push, pull: async () => ({
        envelope: { schemaVersion: 1, payload: remote }, revision: String(remote[0]),
      }) } } as never,
      readLocal: () => local, writeLocal: data => { local = data; }, isFreshEmpty: () => false,
      scoreProgress: a => a.length, merge: (a, b) => [...new Set([...a, ...b])],
    });
    expect(await sync.pullAndMerge()).toBe(true);
    remote = [3];
    now = 64999;
    expect(await sync.pullAndMerge()).toBe(false);
    expect(local).toEqual([1, 2, 3]);
    expect(push).toHaveBeenCalledOnce();
    remote = [4];
    now++;
    expect(await sync.push()).toBe(true);
    expect(push).toHaveBeenLastCalledWith('main', expect.objectContaining({ revision: '4', payload: [1, 2, 3, 4] }));
  });

  it('commits and pushes the domain merge, preserving dirty edits and rejecting bad pulls', async () => {
    const remote = { gameId:'demo', slot:'main', schemaVersion:1, updatedAtMs:1,
      progressScore:1, checksum:'remote', payload:{ level:3, coins:4 } };
    let local = { level:1, coins:10 };
    let generation = 0;
    const push = vi.fn(async () => { generation++; return { ok:true }; });
    const sync = new SyncCoordinator<typeof local>({
      gameId:'demo', schemaVersion:1,
      cloud: { id:'local', save:{ isSupported:()=>true, pull:async()=>({envelope:remote,revision:'r3'}), push } } as never,
      readLocal:()=>local, writeLocal:data=>{ local=data; generation++; },
      isFreshEmpty:()=>false, scoreProgress:data=>data.level, localGeneration:()=>generation,
      resolveConflict:()=>{ throw Error('resolver must not run'); },
      validateRemote:env=>{ if (env.slot!=='main') throw Error('slot'); return env; },
      merge:(a,b)=>({level:Math.max(a.level,b.level), coins:Math.max(a.coins,b.coins)}),
    });
    expect(await sync.push({force:true})).toBe(false);
    expect(await sync.pullAndMerge()).toBe(true);
    expect(local).toEqual({level:3, coins:10});
    expect(push).toHaveBeenCalledWith('main',expect.objectContaining({payload:local, revision:'r3'}));
    expect(sync.getSnapshot().hasDirtyChanges).toBe(true);
    remote.payload = local;
    expect(await sync.pullAndMerge()).toBe(true);
    remote.slot = 'other';
    expect(await sync.pullAndMerge()).toBe(false);
    expect(await sync.push({force:true})).toBe(false);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('DualSlotLocalStore recovers from corrupted primary slot and inherits legacy keys', () => {
    const backend = createMemBackend();
    backend.setItem('old_game_v1', JSON.stringify({ schemaVersion: 1, level: 7, coins: 420 }));

    const store = new DualSlotLocalStore<SampleSave>({
      storageKey: 'rgc_new_save',
      legacyStorageKeys: ['old_game_v1'],
      createDefault: () => ({ schemaVersion: 1, level: 1, coins: 0 }),
      migrate: (r) => {
        const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
        return {
          schemaVersion: 1,
          level: typeof o.level === 'number' ? o.level : 1,
          coins: typeof o.coins === 'number' ? o.coins : 0,
        };
      },
      backend,
    });

    // Seamlessly inherits old save without data loss
    expect(store.load()).toEqual({ schemaVersion: 1, level: 7, coins: 420 });

    // Corrupt primary slot -> self-heals from __bak
    backend.setItem('rgc_new_save', '{"checksum":"bad","data":{"level":999}}');
    expect(store.load()).toEqual({ schemaVersion: 1, level: 7, coins: 420 });
  });

  it('SyncCoordinator enforces fresh-empty zero-overwrite iron rule and TapTap rate-limit backoff', async () => {
    let now = 1_000_000;
    const files = new Map<string, string>();
    let cloudArchive: string | null = null;
    let simulateRateLimit = false;

    const tapRt: TapCloudRuntimeLike = {
      env: { USER_DATA_PATH: 'tapfile://usr' },
      getFileSystemManager: () => ({
        writeFile: ({ filePath, data, success }: Record<string, unknown>) => {
          files.set(String(filePath), String(data));
          (success as () => void)?.();
        },
        readFileSync: (filePath: string) => files.get(filePath) ?? '',
      }),
      getCloudSaveManager: () => ({
        getArchiveList: ({ success }: Record<string, unknown>) => {
          (success as (r: unknown) => void)?.({
            archives: cloudArchive ? [{ uuid: 'arch-1', name: 'demo_main_v1' }] : [],
          });
        },
        getArchiveData: ({ filePath, success }: Record<string, unknown>) => {
          if (cloudArchive) files.set(String(filePath), cloudArchive);
          (success as (r: unknown) => void)?.({ data: cloudArchive ?? '' });
        },
        createArchive: ({ filePath, success, fail }: Record<string, unknown>) => {
          if (simulateRateLimit) {
            (fail as (e: unknown) => void)?.({ code: 400001, errMsg: 'rate limit exceeded' });
            return;
          }
          cloudArchive = files.get(String(filePath)) ?? null;
          (success as (r: unknown) => void)?.({ uuid: 'arch-1' });
        },
        updateArchive: ({ filePath, success, fail }: Record<string, unknown>) => {
          if (simulateRateLimit) {
            (fail as (e: unknown) => void)?.({ code: 400001, errMsg: 'rate limit exceeded' });
            return;
          }
          cloudArchive = files.get(String(filePath)) ?? null;
          (success as (r: unknown) => void)?.({ uuid: 'arch-1' });
        },
      }),
    };

    const tapCloud = createTapTapCloudProvider({ runtimeProvider: () => tapRt });
    await tapCloud.init({
      gameId: 'demo',
      platformId: 'taptap',
      getPlayer: () => ({ id: 'u1', nickname: 'P1', provider: 'taptap', isAuthorized: true }),
    });

    // Seed cloud with rich existing save
    const existingEnvelope: CloudSaveEnvelope<SampleSave> = {
      gameId: 'demo',
      slot: 'main',
      schemaVersion: 1,
      updatedAtMs: now - 5000,
      progressScore: 500,
      checksum: 'abc',
      payload: { schemaVersion: 1, level: 12, coins: 900 },
    };
    cloudArchive = JSON.stringify(existingEnvelope);

    // New device starts empty
    let local: SampleSave = { schemaVersion: 1, level: 1, coins: 0 };
    const sync = new SyncCoordinator<SampleSave>({
      gameId: 'demo',
      schemaVersion: 1,
      cloud: tapCloud,
      readLocal: () => local,
      writeLocal: (next) => {
        local = next;
      },
      isFreshEmpty: (s) => s.level === 1 && s.coins === 0,
      scoreProgress: (s) => s.level * 100 + s.coins,
      autoUploadCooldownMs: 65_000,
      nowProvider: () => now,
    });

    // Attempting push before initial pull with fresh empty save MUST be blocked
    expect(await sync.push()).toBe(false);
    expect(JSON.parse(cloudArchive!).payload.level).toBe(12);

    // Pull & merge restores cloud save into fresh device
    expect(await sync.pullAndMerge()).toBe(true);
    expect(local).toEqual({ schemaVersion: 1, level: 12, coins: 900 });

    // Local progresses -> push hits 400001 rate limit -> enters backoff
    local = { schemaVersion: 1, level: 13, coins: 950 };
    simulateRateLimit = true;
    expect(await sync.push()).toBe(false);
    expect(sync.getSnapshot().status).toBe('pending');
    expect(sync.getSnapshot().nextAutoSyncAtMs).toBeGreaterThan(now);

    // After backoff expires, push succeeds
    simulateRateLimit = false;
    now += 80_000;
    expect(await sync.push()).toBe(true);
    expect(sync.getSnapshot().status).toBe('synced');
    expect(JSON.parse(cloudArchive!).payload.level).toBe(13);
  });

  it('CompositeCloudProvider cleanly mixes WeChat Cloud saves with Custom HTTP remoteConfig & telemetry', async () => {
    const wxDocs: Array<Record<string, unknown>> = [];
    const wxRt: WxCloudRuntimeLike = {
      cloud: {
        init: vi.fn(),
        database: () => ({
          collection: () => ({
            where: () => ({
              limit: () => ({
                get: async () => ({ data: wxDocs }),
              }),
            }),
            doc: (id: string) => ({
              get: async () => ({ data: wxDocs.find((d) => d._id === id) }),
              set: async ({ data }) => {
                const idx = wxDocs.findIndex((d) => d._id === id);
                if (idx >= 0) wxDocs[idx] = { _id: id, ...data };
              },
            }),
            add: async ({ data }) => {
              const _id = `wx_${wxDocs.length + 1}`;
              wxDocs.push({ _id, ...data });
              return { _id };
            },
          }),
        }),
        callFunction: async () => ({ result: {} }),
      },
    };

    const customRequests: string[] = [];
    const customCloud = createCustomHttpCloudProvider({
      endpoint: 'https://cloud.rgc.test',
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = String(input);
        customRequests.push(url);
        if (url.endsWith('/config')) {
          return new Response(JSON.stringify({ config: { adsEnabled: false, eventBanner: 'winter' } }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    });

    const wxCloud = createWeChatCloudProvider({ envId: 'prod-env', runtimeProvider: () => wxRt });
    const composite = createCompositeCloudProvider({
      save: wxCloud,
      remoteConfig: customCloud,
      telemetry: customCloud,
      leaderboard: createLocalCloudProvider(),
    });

    await composite.init({
      gameId: 'mix-game',
      platformId: 'wechat',
      getPlayer: () => ({ id: 'wx_openid_1', nickname: 'W', provider: 'wechat', isAuthorized: true }),
    });

    // Save routes to WeChat Cloud
    const pushRes = await composite.save!.push('main', {
      gameId: 'mix-game',
      slot: 'main',
      schemaVersion: 1,
      updatedAtMs: 1234,
      progressScore: 42,
      checksum: 'chk',
      payload: { level: 5 },
    });
    expect(pushRes.ok).toBe(true);
    expect(wxDocs.length).toBe(1);

    // RemoteConfig & Telemetry route to Custom HTTP Cloud
    const cfg = await composite.remoteConfig!.fetchAll();
    expect(cfg).toEqual({ adsEnabled: false, eventBanner: 'winter' });
    expect(await composite.telemetry!.flush([{ name: 'wave_clear', ts: 1, gameId: 'mix-game' }])).toBe(true);
    expect(customRequests).toEqual([
      'https://cloud.rgc.test/v1/games/mix-game/config',
      'https://cloud.rgc.test/v1/games/mix-game/telemetry',
    ]);
  });
});
