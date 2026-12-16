import { afterEach, expect, it, vi } from 'vitest';
import { CapacitorPlatformAdapter, type TapSdkPlugin } from '../src/adapters/capacitor.js';
import { TapTapCloudProvider } from '../src/clouds/taptap.js';
import { SyncCoordinator } from '../src/sdk/SyncCoordinator.js';

afterEach(() => vi.unstubAllGlobals());
const account = { loggedIn: true, openId: 'a', name: '夜星', avatar: 'avatar' };
const env = { gameId: 'neon-apex', slot: 'main', schemaVersion: 1, updatedAtMs: 1,
  progressScore: 1, checksum: 'abc', payload: ['夜星'] };
const archive = { name: 'neon_apex_main', uuid: 'u', fileId: 'f', modifiedTime: 2 };
async function setup(configured = true, cooldown = 65_000) {
  const tap = {
    isConfigured: vi.fn(async () => ({ configured })),
    getCurrentAccount: vi.fn<TapSdkPlugin['getCurrentAccount']>().mockResolvedValue(account),
    login: vi.fn(async () => account), logout: vi.fn(async () => ({ loggedIn: false as const })),
    getArchiveList: vi.fn<TapSdkPlugin['getArchiveList']>().mockResolvedValue({ archives: [] }),
    getArchiveData: vi.fn(async () => ({ dataBase64: Buffer.from(JSON.stringify(env)).toString('base64') })),
    saveArchive: vi.fn<TapSdkPlugin['saveArchive']>().mockResolvedValue(archive), deleteArchive: vi.fn(),
  } satisfies TapSdkPlugin;
  vi.stubGlobal('Capacitor', { Plugins: { TapSdk: tap } });
  const cloud = new TapTapCloudProvider();
  await cloud.init({ gameId: env.gameId, platformId: 'capacitor',
    getPlayer: () => ({ id: 'a', nickname: 'A', provider: 'taptap', isAuthorized: true }) });
  let now = 500;
  let local = ['device'];
  const sync = new SyncCoordinator<string[]>({ cloud, gameId: env.gameId, schemaVersion: 1,
    autoUploadCooldownMs: cooldown, manualUploadCooldownMs: cooldown,
    readLocal: () => local, writeLocal: v => { local = v; }, isFreshEmpty: () => false,
    scoreProgress: v => v.length, nowProvider: () => now, merge: (a, b) => [...new Set([...a, ...b])],
  });
  return { tap, cloud, sync, local: () => local, advance: (ms = 65_000) => { now += ms; } };
}

it('shares the native six-second gate across forced, manual and implicit uploads', async () => {
  const { tap, sync, advance } = await setup(true, 6000);
  expect(await sync.pullAndMerge()).toBe(true);
  advance(5999);
  expect(await sync.push({ force: true })).toBe(false);
  expect(await sync.push({ manual: true })).toBe(false);
  expect(await sync.pullAndMerge()).toBe(false);
  expect(sync.getSnapshot()).toMatchObject({ hasDirtyChanges: true, nextAutoSyncAtMs: 6500 });
  expect(tap.saveArchive).toHaveBeenCalledOnce();
  advance(1);
  expect(await sync.push()).toBe(true);
  expect(tap.saveArchive).toHaveBeenCalledTimes(2);
});

it('does not reset exponential upload backoff on an intervening successful read', async () => {
  const { tap, sync, advance } = await setup(true, 6000);
  let now = 500;
  for (const delay of [65000, 130000, 260000, 300000, 300000]) {
    tap.saveArchive.mockRejectedValueOnce({ code: 400001 });
    expect(await sync.pullAndMerge()).toBe(false);
    now += delay;
    expect(sync.getSnapshot().nextAutoSyncAtMs).toBe(now);
    advance(delay - 1);
    expect(await sync.push({ force: true })).toBe(false);
    advance(1);
  }
  expect(await sync.pullAndMerge()).toBe(true);
  tap.getArchiveList.mockRejectedValueOnce({ code: 400001 });
  expect(await sync.pullAndMerge()).toBe(false);
  expect(sync.getSnapshot().nextAutoSyncAtMs).toBe(now + 65000);
});

it('keeps optional native sign-in silent, supports explicit login, restore and logout', async () => {
  const { tap } = await setup();
  const platform = new CapacitorPlatformAdapter();
  tap.getCurrentAccount.mockResolvedValue({ loggedIn: false });
  expect((await platform.login()).isAuthorized).toBe(false);
  expect(tap.login).not.toHaveBeenCalled();
  expect(await platform.login({ interactive: true })).toMatchObject({
    id: 'a', nickname: '夜星', avatarUrl: 'avatar', provider: 'taptap', isAuthorized: true });
  tap.getCurrentAccount.mockResolvedValue(account);
  expect((await platform.login({ interactive: true })).id).toBe('a');
  expect(tap.login).toHaveBeenCalledTimes(1);
  await platform.logout();
  expect(tap.logout).toHaveBeenCalledOnce();
});

it('leaves unconfigured Capacitor apps offline', async () => {
  const { tap, cloud } = await setup(false);
  expect(cloud.save.isSupported()).toBe(false);
  expect((await new CapacitorPlatformAdapter().login()).provider).toBe('capacitor');
  expect(tap.getCurrentAccount).not.toHaveBeenCalled();
});

it('creates once and updates the cached UUID, round-tripping UTF-8', async () => {
  const { cloud, tap } = await setup();
  expect(await cloud.save.pull('main')).toEqual({ envelope: null });
  expect(await cloud.save.push('main', env)).toEqual({ ok: true, revision: 'u:f' });
  expect(tap.saveArchive.mock.calls[0][0]).toMatchObject({ uuid: undefined, name: archive.name });
  expect(JSON.parse(Buffer.from(tap.saveArchive.mock.calls[0][0].dataBase64, 'base64').toString())).toEqual(env);
  await cloud.save.push('main', env);
  expect(tap.saveArchive.mock.calls[1][0].uuid).toBe('u');
  expect(tap.getArchiveList).toHaveBeenCalledOnce();
});

it('merges only the newest matching archive and pushes the merged revision', async () => {
  const { tap, sync, local } = await setup();
  tap.getArchiveList.mockResolvedValue({ archives: [
    { ...archive, uuid: 'old', modifiedTime: 1 }, { ...archive, name: 'other', modifiedTime: 9 }, archive,
  ] });
  expect(await sync.pullAndMerge()).toBe(true);
  expect(tap.getArchiveData).toHaveBeenCalledWith({ uuid: 'u', fileId: 'f' });
  expect(local()).toEqual(['device', '夜星']);
  const pushed = tap.saveArchive.mock.calls[0][0];
  expect(pushed.uuid).toBe('u');
  expect(JSON.parse(Buffer.from(pushed.dataBase64, 'base64').toString())).toMatchObject({
    revision: 'u:f', payload: local(),
  });
});

it.each(['pull', 'push'])('backs off on 400001 during %s including manual retries', async stage => {
  const { tap, sync, advance } = await setup();
  const request = stage === 'pull' ? tap.getArchiveList : tap.saveArchive;
  request.mockRejectedValueOnce(Object.assign(Error('slow down'), { code: '400001' }));
  expect(await sync.pullAndMerge()).toBe(false);
  expect(sync.getSnapshot()).toMatchObject({ status: 'pending', nextAutoSyncAtMs: 65500 });
  expect(await sync.pullAndMerge()).toBe(false);
  expect(await sync.push({ manual: true })).toBe(false);
  expect(request).toHaveBeenCalledOnce();
  advance();
  expect(await sync.pullAndMerge()).toBe(true);
});

it.each(['pull', 'push', 'logged-out', 'switched'])('stops sync on auth failure: %s', async stage => {
  const { tap, sync, local } = await setup();
  if (stage === 'pull') tap.getArchiveList.mockRejectedValueOnce({ code: 300001 });
  if (stage === 'push') tap.saveArchive.mockRejectedValueOnce({ code: 300001 });
  if (stage === 'logged-out') tap.getCurrentAccount.mockResolvedValue({ loggedIn: false });
  if (stage === 'switched') tap.getCurrentAccount.mockResolvedValue({ ...account, openId: 'b' });
  expect(await sync.pullAndMerge()).toBe(false);
  expect(sync.getSnapshot()).toMatchObject({ status: 'auth-required', initialPullCompleted: false });
  expect(await sync.pullAndMerge()).toBe(false);
  expect(await sync.push({ force: true })).toBe(false);
  expect(local()).toEqual(['device']);
  expect(tap.saveArchive).toHaveBeenCalledTimes(stage === 'push' ? 1 : 0);
});
