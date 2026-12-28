import type { CapacitorPluginRegistry, TapSdkPlugin } from '../adapters/capacitor.js';
import type {
  CloudInitContext,
  CloudPullResult,
  CloudPushResult,
  CloudSaveEnvelope,
  ICloudProvider,
  LeaderboardEntry,
  TelemetryEvent,
} from '../sdk/types.js';

export interface TapCloudSaveManagerLike {
  getArchiveList?(opts: Record<string, unknown>): unknown;
  createArchive?(opts: Record<string, unknown>): unknown;
  updateArchive?(opts: Record<string, unknown>): unknown;
  getArchiveData?(opts: Record<string, unknown>): unknown;
}

export interface TapFileSystemManagerLike {
  writeFile?(opts: Record<string, unknown>): unknown;
  readFile?(opts: Record<string, unknown>): unknown;
  readFileSync?(filePath: string, encoding?: string): unknown;
}

export interface TapLeaderboardCallbackLike {
  onSuccess?: (res?: unknown) => void;
  onFailure?: (code?: unknown, message?: unknown) => void;
}

export interface TapLeaderboardManagerLike {
  submitScores?(opts: {
    scores: Array<{ leaderboardId: string; score: number }>;
    onSuccess?: (res?: unknown) => void;
    onFailure?: (code?: unknown, message?: unknown) => void;
    callback?: TapLeaderboardCallbackLike;
  }): void;
  openLeaderboard?(opts: {
    leaderboardId: string;
    collection?: 'PUBLIC' | 'FRIENDS';
    onSuccess?: (res?: unknown) => void;
    onFailure?: (code?: unknown, message?: unknown) => void;
    callback?: TapLeaderboardCallbackLike;
  }): void;
  loadLeaderboardScores?(opts: {
    leaderboardId: string;
    collection?: 'PUBLIC' | 'FRIENDS';
    nextPage?: string;
    continuationToken?: string;
    maxCount?: number;
    maxSize?: number;
    onSuccess?: (res?: { scores?: Array<Record<string, unknown>>; continuationToken?: string }) => void;
    onFailure?: (code?: unknown, message?: unknown) => void;
    callback?: {
      onSuccess?: (res?: { scores?: Array<Record<string, unknown>>; continuationToken?: string }) => void;
      onFailure?: (code?: unknown, message?: unknown) => void;
    };
  }): void;
}

export interface TapAchievementManagerLike {
  registerListener?(listener: {
    onAchievementSuccess?: (codeOrRes?: unknown, data?: Record<string, unknown>) => void;
    onAchievementFailure?: (achievementId?: unknown, errorCode?: unknown, errorMessage?: unknown) => void;
  }): void;
  unlockAchievement?(opts: { achievementId: string }): void;
  incrementAchievement?(opts: { achievementId: string; steps: number }): void;
  showAchievements?(): void;
}

export interface TapDBDataAnalysisManagerLike {
  initialize?(opts?: { channel?: string; gameVersion?: string; success?: (res?: unknown) => void; fail?: (err?: unknown) => void }): void;
  logEvent?(opts: { eventName: string; properties?: Record<string, string | number | boolean>; success?: (res?: unknown) => void; fail?: (err?: unknown) => void }): void;
  trackEvent?(opts: { eventName: string; properties?: Record<string, unknown> }): void;
  reportEvent?(eventName: string, properties?: Record<string, unknown>): void;
}

export interface TapCloudRuntimeLike {
  env?: { USER_DATA_PATH?: string };
  getCloudSaveManager?(): TapCloudSaveManagerLike | null | undefined;
  getFileSystemManager?(): TapFileSystemManagerLike | null | undefined;
  getLeaderboardManager?(): TapLeaderboardManagerLike | null | undefined;
  createAchievementManager?(opts?: { toastEnable?: boolean }): TapAchievementManagerLike | null | undefined;
  getTapDBDataAnalysisManager?(): TapDBDataAnalysisManagerLike | null | undefined;
  setUserCloudStorage?(opts: {
    KVDataList: Array<{ key: string; value: string }>;
    success?: () => void;
    fail?: (err?: unknown) => void;
  }): void;
}

export interface TapTapCloudProviderOptions {
  tapSdk?: TapSdkPlugin;
  archiveName?: string;
  apiTimeoutMs?: number;
  runtimeProvider?: () => TapCloudRuntimeLike | null;
}

function defaultTapRuntime(): TapCloudRuntimeLike | null {
  const g = globalThis as unknown as { tap?: TapCloudRuntimeLike };
  return g.tap ?? null;
}

function unwrapObj(val: unknown): Record<string, unknown> | null {
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
    return null;
  }
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function extractField(item: unknown, keys: string[], depth = 0): string {
  if (depth > 3) return '';
  const obj = unwrapObj(item);
  if (!obj) return '';
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  }
  for (const nested of ['archive', 'data', 'result', 'meta', 'metadata', 'archiveMetaData']) {
    if (nested in obj) {
      const found = extractField(obj[nested], keys, depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function normalizeArchiveList(res: unknown, depth = 0): Array<Record<string, unknown>> {
  if (depth > 3 || res === null || res === undefined) return [];
  if (typeof res === 'string') {
    const trimmed = res.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        return normalizeArchiveList(JSON.parse(trimmed), depth + 1);
      } catch {
        return [];
      }
    }
    return [];
  }
  if (Array.isArray(res)) {
    return res.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  }
  const obj = unwrapObj(res);
  if (!obj) return [];
  for (const key of ['archives', 'saves', 'list', 'archiveList', 'archive_list', 'items', 'records', 'data', 'result']) {
    if (key in obj) {
      const found = normalizeArchiveList(obj[key], depth + 1);
      if (found.length > 0) return found;
    }
  }
  return [];
}

function decodeText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder('utf-8').decode(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder('utf-8').decode(
      new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
    );
  }
  if (data && typeof data === 'object') return JSON.stringify(data);
  return '';
}

function extractErrorText(err: unknown): string {
  if (!err) return 'TapTap 云存档调用失败';
  if (typeof err === 'string') return err;
  if (typeof err === 'object') {
    const o = err as Record<string, unknown>;
    const code = o.code ?? o.errCode ?? o.errorCode;
    const msg = o.errMsg ?? o.message ?? o.msg ?? o.error;
    if (code !== undefined && msg) return `[${code}] ${String(msg)}`;
    if (msg) return String(msg);
    if (code !== undefined) return `错误码 ${String(code)}`;
  }
  return 'TapTap 云存档调用失败';
}

function tapFailure(err: unknown): CloudPushResult {
  const error = extractErrorText(err);
  const rateLimited = /400001|rate limit|频繁/i.test(error);
  const authRequired = /300001|401|login|auth|未登录/i.test(error);
  return { ok: false, error, rateLimited, authRequired, ...(rateLimited ? { retryAfterMs: 65_000 } : {}) };
}

function encodeEnvelope(envelope: CloudSaveEnvelope): string {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  if (bytes.length > 512 * 1024) throw Error('Archive too large');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function invokeTapAsync<T = Record<string, unknown>>(
  fn: ((opts: Record<string, unknown>) => unknown) | undefined,
  opts: Record<string, unknown>,
  timeoutMs: number,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (typeof fn !== 'function') {
      reject(new Error('TapTap 云存档接口不可用'));
      return;
    }
    let settled = false;
    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            reject(new Error('TapTap 云存档请求超时'));
          }, timeoutMs)
        : null;

    const done = (ok: boolean, val: unknown) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (ok) resolve(val as T);
      else reject(new Error(extractErrorText(val)));
    };

    try {
      const maybePromise = fn({
        ...opts,
        success: (res: unknown) => done(true, res),
        fail: (err: unknown, extraMsg?: unknown) => {
          if (extraMsg !== undefined && (typeof err === 'number' || typeof err === 'string')) {
            done(false, `[${err}] ${String(extraMsg)}`);
          } else {
            done(false, err);
          }
        },
      });
      if (maybePromise && typeof (maybePromise as Promise<unknown>).then === 'function') {
        (maybePromise as Promise<unknown>).then(
          (res) => {
            // Native TapTap bridges may return Promise.resolve(undefined) before invoking opts.success(res)
            if (res !== undefined) done(true, res);
          },
          (err) => done(false, err),
        );
      }
    } catch (err) {
      done(false, err);
    }
  });
}

/**
 * TapTap Official Cloud Provider:
 * - Two-layer Cloud Save (`tap.getFileSystemManager()` + `tap.getCloudSaveManager()`)
 * - Defensive multi-schema response unwrapping & 400001 rate-limit signaling
 * - `tap.setUserCloudStorage()` leaderboard score submission
 */
export class TapTapCloudProvider implements ICloudProvider {
  readonly id = 'taptap-cloud' as const;

  private readonly getRuntime: () => TapCloudRuntimeLike | null;
  private readonly customArchiveName?: string;
  private readonly apiTimeoutMs: number;
  private gameId = 'rgc_game';
  private cachedUuidBySlot = new Map<string, string>();
  private leaderboardMgr: TapLeaderboardManagerLike | null = null;
  private achievementMgr: TapAchievementManagerLike | null = null;
  private achievementListenerBound = false;
  private readonly achievementWaiters = new Map<string, Array<(ok: boolean) => void>>();
  private achievementQueue: Promise<unknown> = Promise.resolve();
  private miniSaveSupportedCache: boolean | null = null;
  private tapDbInitialized = false;
  private native?: TapSdkPlugin;
  private readonly injected?: TapSdkPlugin;
  private context?: CloudInitContext;
  private readonly revisions = new Map<string, string | null>();

  constructor(options: TapTapCloudProviderOptions = {}) {
    this.injected = options.tapSdk;
    this.getRuntime = options.runtimeProvider ?? defaultTapRuntime;
    this.customArchiveName = options.archiveName;
    this.apiTimeoutMs = options.apiTimeoutMs ?? 12_000;
  }

  async init(ctx: CloudInitContext): Promise<void> {
    this.gameId = ctx.gameId;
    this.context = ctx;
    this.revisions.clear();
    this.native = undefined;
    const cap = (globalThis as { Capacitor?: CapacitorPluginRegistry }).Capacitor;
    const plugin = this.injected ?? cap?.Plugins?.TapSdk;
    if (plugin && (await plugin.isConfigured().catch(() => null))?.configured) this.native = plugin;
  }

  private async account(plugin: TapSdkPlugin): Promise<string> {
    const current = await plugin.getCurrentAccount();
    const player = this.context?.getPlayer();
    if (!current.loggedIn || !current.openId ||
        (player?.provider === 'taptap' && player.isAuthorized && player.id !== current.openId)) {
      this.revisions.clear();
      throw Error('300001: TapTap login required');
    }
    return current.openId;
  }

  private nativeName(slot: string): string {
    const name = slot === 'main' && this.customArchiveName ? this.customArchiveName
      : `${this.gameId.replace(/[^A-Za-z0-9]/g, '_')}_${slot}`;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw Error('Invalid archive name');
    return name;
  }

  private async newest(plugin: TapSdkPlugin, name: string) {
    const { archives } = await plugin.getArchiveList();
    const match = archives.filter((a) => a.name === name)
      .sort((a, b) => (b.modifiedTime || b.createdTime || 0) - (a.modifiedTime || a.createdTime || 0))[0];
    if (match && (!match.uuid || !match.fileId)) throw Error('Invalid archive metadata');
    return match;
  }

  private async pullNative<T>(plugin: TapSdkPlugin, slot: string): Promise<CloudPullResult<T>> {
    try {
      const owner = await this.account(plugin);
      const name = this.nativeName(slot);
      const key = `${owner}:${name}`;
      this.revisions.delete(key);
      const archive = await this.newest(plugin, name);
      if (!archive) {
        this.revisions.set(key, null);
        return { envelope: null };
      }
      const { uuid, fileId } = archive;
      const { dataBase64 } = await plugin.getArchiveData({ uuid, fileId });
      if (owner !== await this.account(plugin)) throw Error('300001: Account changed');
      const bytes = Uint8Array.from(atob(dataBase64), ch => ch.charCodeAt(0));
      const envelope = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (envelope?.gameId !== this.gameId || envelope.slot !== slot || !('payload' in envelope)) {
        throw Error('Invalid cloud envelope');
      }
      const revision = `${uuid}:${fileId}`;
      this.revisions.set(key, revision);
      return { envelope, revision };
    } catch (err) {
      return { envelope: null, ...tapFailure(err) };
    }
  }

  private async pushNative(plugin: TapSdkPlugin, slot: string, env: CloudSaveEnvelope): Promise<CloudPushResult> {
    try {
      const owner = await this.account(plugin);
      const name = this.nativeName(slot);
      const key = `${owner}:${name}`;
      let revision = this.revisions.get(key);
      if (revision === undefined) {
        const archive = await this.newest(plugin, name);
        revision = archive ? `${archive.uuid}:${archive.fileId}` : null;
        if (owner !== await this.account(plugin)) throw Error('300001: Account changed');
      }
      if (env.revision && env.revision !== revision) return { ok: false, conflict: true };
      const result = await plugin.saveArchive({
        uuid: revision?.split(':')[0], name, summary: `v${env.schemaVersion} · score:${env.progressScore}`,
        extra: JSON.stringify({ checksum: env.checksum }), playtime: 0, dataBase64: encodeEnvelope(env),
      });
      if (!result.uuid || !result.fileId) throw Error('Invalid archive revision');
      revision = `${result.uuid}:${result.fileId}`;
      this.revisions.set(key, revision);
      return { ok: true, revision };
    } catch (err) {
      return tapFailure(err);
    }
  }

  private getArchiveName(slot: string): string {
    if (this.customArchiveName && slot === 'main') return this.customArchiveName;
    return `${this.gameId}_${slot}_v1`;
  }

  private getSandboxFilePath(rt: TapCloudRuntimeLike, filename: string): string {
    const base = rt.env?.USER_DATA_PATH ?? 'tapfile://usr';
    return `${base.replace(/\/$/, '')}/${filename}`;
  }

  readonly save = {
    isSupported: (): boolean => {
      if (this.native) return true;
      if (this.miniSaveSupportedCache !== null) return this.miniSaveSupportedCache;
      try {
        const rt = this.getRuntime();
        const supported = Boolean(rt?.getCloudSaveManager?.() && rt?.getFileSystemManager?.());
        if (rt) this.miniSaveSupportedCache = supported;
        return supported;
      } catch {
        this.miniSaveSupportedCache = false;
        return false;
      }
    },

    pull: async <T = unknown>(slot: string): Promise<CloudPullResult<T>> => {
      if (this.native) return this.pullNative<T>(this.native, slot);
      return this.pullMini<T>(slot).catch(err => ({ envelope: null, ...tapFailure(err) }));
    },

    push: async <T = unknown>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult> => {
      if (this.native) return this.pushNative(this.native, slot, envelope);
      return this.pushMini(slot, envelope);
    },
  };

  private async pullMini<T>(slot: string): Promise<CloudPullResult<T>> {
      const rt = this.getRuntime();
      let mgr: TapCloudSaveManagerLike | null | undefined;
      let fs: TapFileSystemManagerLike | null | undefined;
      try {
        mgr = rt?.getCloudSaveManager?.();
        fs = rt?.getFileSystemManager?.();
      } catch (err) {
        return { envelope: null, ...tapFailure(err) };
      }
      if (!rt || !mgr || !fs) return { envelope: null, error: 'TapTap 云存档运行时不可用' };

      const listRes = await invokeTapAsync(mgr.getArchiveList?.bind(mgr), {}, this.apiTimeoutMs);
      const list = normalizeArchiveList(listRes);
      const targetName = this.getArchiveName(slot);

      const matched = list.find(
        (item) => extractField(item, ['name', 'archiveName', 'archive_name']) === targetName,
      );
      if (!matched) return { envelope: null };

      const uuid = extractField(matched, ['uuid', 'archiveUuid', 'archiveUUID', 'archive_uuid', 'archiveId', 'id']);
      const fileId = extractField(matched, ['fileId', 'archiveFileId', 'file_id', 'archive_file_id']);
      if (!uuid) return { envelope: null, error: '云存档元数据缺少 UUID' };

      this.cachedUuidBySlot.set(slot, uuid);

      const dlPath = this.getSandboxFilePath(rt, `${this.gameId}_${slot}_dl.json`);
      const dataRes = await invokeTapAsync<Record<string, unknown>>(
        mgr.getArchiveData?.bind(mgr),
        {
          archiveUUID: uuid,
          archiveUuid: uuid,
          uuid,
          ...(fileId ? { archiveFileId: fileId, fileId } : {}),
          targetFilePath: dlPath,
          archiveFilePath: dlPath,
          filePath: dlPath,
        },
        this.apiTimeoutMs,
      );

      const resolvedPath = extractField(dataRes, ['filePath', 'archiveFilePath', 'targetFilePath']) || dlPath;

      let rawJson = '';
      if (dataRes && 'data' in dataRes && dataRes.data) {
        rawJson = decodeText(dataRes.data);
      } else if (fs.readFile) {
        const readRes = await invokeTapAsync<{ data?: unknown }>(
          fs.readFile.bind(fs),
          { filePath: resolvedPath, encoding: 'utf8' },
          this.apiTimeoutMs,
        );
        rawJson = decodeText(readRes?.data);
      } else if (fs.readFileSync) {
        rawJson = decodeText(fs.readFileSync(resolvedPath, 'utf8'));
      }

      // CRITICAL P0 zero-overwrite protection: once a valid cloud UUID exists, an empty or unparseable
      // read MUST return an error (NEVER envelope:null without error) so SyncCoordinator never overwrites cloud!
      if (!rawJson.trim()) {
        return { envelope: null, revision: uuid, error: '云存档文件读取为空，已阻止覆盖' };
      }
      const parsed = JSON.parse(rawJson) as CloudSaveEnvelope<T>;
      if (!parsed || typeof parsed !== 'object' || !('payload' in parsed)) {
        return { envelope: null, revision: uuid, error: '云存档格式异常，已阻止覆盖' };
      }
      if ((parsed.gameId && parsed.gameId !== this.gameId) || (parsed.slot && parsed.slot !== slot)) {
        return { envelope: null, revision: uuid, error: '云存档标识不匹配，已阻止覆盖' };
      }
      return {
        envelope: { ...parsed, revision: uuid },
        revision: uuid,
        summary: String(matched.summary ?? ''),
      };
  }

  private async pushMini<T>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult> {
      const rt = this.getRuntime();
      const mgr = rt?.getCloudSaveManager?.();
      const fs = rt?.getFileSystemManager?.();
      if (!rt || !mgr || !fs) {
        return { ok: false, error: 'TapTap 云存档运行时不可用' };
      }

      const filePath = this.getSandboxFilePath(rt, `${this.gameId}_${slot}_up.json`);
      const json = JSON.stringify(envelope);

      try {
        await invokeTapAsync(
          fs.writeFile?.bind(fs),
          { filePath, data: json, encoding: 'utf8' },
          this.apiTimeoutMs,
        );

        const archiveName = this.getArchiveName(slot);
        const existingUuid = this.cachedUuidBySlot.get(slot) ?? envelope.revision;
        const summary = `v${envelope.schemaVersion} · score:${envelope.progressScore}`;

        const meta = {
          name: archiveName,
          summary,
          playtime: Math.max(1, Math.floor(envelope.progressScore)),
        };

        const res = existingUuid
          ? await invokeTapAsync(
              mgr.updateArchive?.bind(mgr),
              {
                archiveUUID: existingUuid,
                archiveUuid: existingUuid,
                uuid: existingUuid,
                metadata: meta,
                archiveMetaData: meta,
                archiveFilePath: filePath,
                filePath,
              },
              this.apiTimeoutMs,
            )
          : await invokeTapAsync(
              mgr.createArchive?.bind(mgr),
              {
                metadata: meta,
                archiveMetaData: meta,
                archiveFilePath: filePath,
                filePath,
              },
              this.apiTimeoutMs,
            );

        const nextUuid =
          extractField(res, ['uuid', 'archiveUuid', 'archiveUUID', 'archive_uuid', 'archiveId', 'id']) ||
          existingUuid;
        if (nextUuid) {
          this.cachedUuidBySlot.set(slot, nextUuid);
        }
        return { ok: true, revision: nextUuid };
      } catch (err) {
        return tapFailure(err);
      }
  }

  private getTapLeaderboard(): TapLeaderboardManagerLike | null {
    if (this.leaderboardMgr) return this.leaderboardMgr;
    const rt = this.getRuntime();
    if (!rt || typeof rt.getLeaderboardManager !== 'function') return null;
    try {
      this.leaderboardMgr = rt.getLeaderboardManager() ?? null;
    } catch {
      this.leaderboardMgr = null;
    }
    return this.leaderboardMgr;
  }

  private getTapAchievement(): TapAchievementManagerLike | null {
    if (this.achievementMgr) return this.achievementMgr;
    const rt = this.getRuntime();
    if (!rt || typeof rt.createAchievementManager !== 'function') return null;
    try {
      // Disable native duplicate toast so in-game achievement banner stays clean and avoids native UI contention
      this.achievementMgr = rt.createAchievementManager({ toastEnable: false }) ?? null;
      if (this.achievementMgr && !this.achievementListenerBound && typeof this.achievementMgr.registerListener === 'function') {
        this.achievementListenerBound = true;
        this.achievementMgr.registerListener({
          onAchievementSuccess: (firstArg, secondArg) => {
            // Support BOTH official 2-arg (code, data) and legacy 1-arg (res) callback shapes
            const id =
              extractField(secondArg, ['achievementId', 'displayId', 'id']) ||
              extractField(firstArg, ['achievementId', 'displayId', 'id']);
            this.resolveAchievementWaiters(id, true);
          },
          onAchievementFailure: (firstArg, secondArg) => {
            const id =
              (typeof firstArg === 'string' && firstArg.trim() ? firstArg.trim() : '') ||
              extractField(secondArg, ['achievementId', 'displayId', 'id']) ||
              extractField(firstArg, ['achievementId', 'displayId', 'id']);
            this.resolveAchievementWaiters(id, false);
          },
        });
      }
    } catch {
      this.achievementMgr = null;
    }
    return this.achievementMgr;
  }

  readonly leaderboard = {
    mode: 'native' as const,
    submit: async (boardId: string, score: number): Promise<boolean> => {
      const safeScore = Math.max(0, Math.min(9007199254740991, Math.round(score)));
      const mgr = this.getTapLeaderboard();
      if (mgr?.submitScores) {
        return new Promise<boolean>((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve(false);
            }
          }, this.apiTimeoutMs);
          const done = (ok: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(ok);
          };
          try {
            const onSuccess = () => done(true);
            const onFailure = () => done(false);
            mgr.submitScores!({
              scores: [{ leaderboardId: boardId, score: safeScore }],
              onSuccess,
              onFailure,
              callback: { onSuccess, onFailure },
            });
          } catch {
            done(false);
          }
        });
      }
      const rt = this.getRuntime();
      if (!rt?.setUserCloudStorage) return false;
      try {
        await invokeTapAsync(
          (opts) =>
            rt.setUserCloudStorage?.(
              opts as {
                KVDataList: Array<{ key: string; value: string }>;
                success?: () => void;
                fail?: (err?: unknown) => void;
              },
            ),
          { KVDataList: [{ key: boardId, value: String(safeScore) }] },
          this.apiTimeoutMs,
        );
        return true;
      } catch {
        return false;
      }
    },
    getEntries: async (
      boardId: string,
      options?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
    ): Promise<LeaderboardEntry[]> => {
      const mgr = this.getTapLeaderboard();
      if (!mgr?.loadLeaderboardScores) return [];
      return new Promise<LeaderboardEntry[]>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve([]);
          }
        }, this.apiTimeoutMs);
        const done = (entries: LeaderboardEntry[]) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(entries);
        };
        try {
          const limit = Math.max(1, Math.min(50, options?.limit ?? 20));
          const onSuccess = (res?: { scores?: Array<Record<string, unknown>>; continuationToken?: string }) => {
            const rawScores = Array.isArray(res?.scores) ? res.scores : [];
            const mapped: LeaderboardEntry[] = rawScores.map((item, idx) => {
              const user = (item.user ?? item.player ?? {}) as Record<string, unknown>;
              return {
                rank: Number(item.rank ?? idx + 1) || idx + 1,
                playerId: String(user.openid ?? user.openId ?? user.userId ?? item.userId ?? `p_${idx}`),
                nickname: String(user.name ?? user.nickname ?? item.nickname ?? 'TapTap 玩家'),
                avatar: typeof (user.avatar ?? item.avatar) === 'string' ? String(user.avatar ?? item.avatar) : undefined,
                score: Number(item.score ?? 0) || 0,
              };
            });
            done(mapped);
          };
          const onFailure = () => done([]);
          mgr.loadLeaderboardScores!({
            leaderboardId: boardId,
            collection: 'PUBLIC',
            nextPage: '',
            maxCount: limit,
            maxSize: limit,
            onSuccess,
            onFailure,
            callback: { onSuccess, onFailure },
          });
        } catch {
          done([]);
        }
      });
    },
    openNativeUI: async (
      boardId: string,
      options?: { collection?: 'PUBLIC' | 'FRIENDS' },
    ): Promise<boolean> => {
      const mgr = this.getTapLeaderboard();
      if (!mgr?.openLeaderboard) return false;
      return new Promise<boolean>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }, this.apiTimeoutMs);
        const done = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(ok);
        };
        try {
          const onSuccess = () => done(true);
          const onFailure = () => done(false);
          mgr.openLeaderboard!({
            leaderboardId: boardId,
            collection: options?.collection ?? 'PUBLIC',
            onSuccess,
            onFailure,
            callback: { onSuccess, onFailure },
          });
        } catch {
          done(false);
        }
      });
    },
  };

  private resolveAchievementWaiters(achievementId: string, ok: boolean): void {
    const exact = achievementId ? this.achievementWaiters.get(achievementId) : undefined;
    if (exact && exact.length > 0) {
      // FIFO pop one waiter per callback so concurrent same-ID calls never cross-confirm each other
      const next = exact.shift()!;
      if (exact.length === 0) this.achievementWaiters.delete(achievementId);
      next(ok);
      return;
    }
    // If callback omits achievementId, only resolve when unambiguously a single waiter exists
    if (!achievementId && this.achievementWaiters.size === 1) {
      const [onlyKey, onlyList] = [...this.achievementWaiters.entries()][0]!;
      if (onlyList.length === 1) {
        this.achievementWaiters.delete(onlyKey);
        onlyList[0]!(ok);
      }
    }
  }

  private waitAchievementAck(displayId: string, trigger: () => void): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const list = this.achievementWaiters.get(displayId);
        if (list) {
          const rem = list.filter((fn) => fn !== done);
          if (rem.length > 0) this.achievementWaiters.set(displayId, rem);
          else this.achievementWaiters.delete(displayId);
        }
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), Math.min(this.apiTimeoutMs, 4000));
      const list = this.achievementWaiters.get(displayId) ?? [];
      list.push(done);
      this.achievementWaiters.set(displayId, list);
      try {
        trigger();
      } catch {
        done(false);
      }
    });
  }

  private enqueueAchievementOp(task: () => Promise<boolean>): Promise<boolean> {
    const next = this.achievementQueue.then(task, task);
    this.achievementQueue = next.then(() => undefined, () => undefined);
    return next;
  }

  readonly achievements = {
    isSupported: (): boolean => {
      try {
        const rt = this.getRuntime();
        return Boolean(rt && typeof rt.createAchievementManager === 'function');
      } catch {
        return false;
      }
    },
    unlock: async (displayId: string): Promise<boolean> => {
      const mgr = this.getTapAchievement();
      if (!mgr?.unlockAchievement || typeof mgr.registerListener !== 'function' || !displayId) return false;
      return this.enqueueAchievementOp(() =>
        this.waitAchievementAck(displayId, () => mgr.unlockAchievement!({ achievementId: displayId })),
      );
    },
    increment: async (displayId: string, steps = 1): Promise<boolean> => {
      const mgr = this.getTapAchievement();
      const delta = Math.max(1, Math.floor(steps));
      if (!mgr?.incrementAchievement || typeof mgr.registerListener !== 'function' || !displayId || !Number.isFinite(delta)) return false;
      return this.enqueueAchievementOp(() =>
        this.waitAchievementAck(displayId, () => mgr.incrementAchievement!({ achievementId: displayId, steps: delta })),
      );
    },
    openNativeUI: async (): Promise<boolean> => {
      const mgr = this.getTapAchievement();
      if (!mgr?.showAchievements) return false;
      try {
        mgr.showAchievements();
        return true;
      } catch {
        return false;
      }
    },
  };

  readonly telemetry = {
    flush: async (events: TelemetryEvent[]): Promise<boolean> => {
      if (events.length === 0) return true;
      const rt = this.getRuntime();
      // Official capability matrix: PC H5 does not expose getTapDBDataAnalysisManager; guard strictly!
      if (!rt || typeof rt.getTapDBDataAnalysisManager !== 'function') return false;
      try {
        const db = rt.getTapDBDataAnalysisManager();
        if (!db) return false;
        if (!this.tapDbInitialized && typeof db.initialize === 'function') {
          this.tapDbInitialized = true;
          try { db.initialize({}); } catch { /* ignore idempotent init error */ }
        }
        for (const ev of events) {
          const flatProps: Record<string, string | number | boolean> = {};
          if (ev.data && typeof ev.data === 'object') {
            for (const [k, v] of Object.entries(ev.data)) {
              if (k === 'tapdb_taptap_id') continue;
              if (typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
                flatProps[k] = v;
              }
            }
          }
          if (typeof db.logEvent === 'function') {
            db.logEvent({ eventName: ev.name, properties: flatProps });
          } else if (typeof db.trackEvent === 'function') {
            db.trackEvent({ eventName: ev.name, properties: flatProps });
          } else if (typeof db.reportEvent === 'function') {
            db.reportEvent(ev.name, flatProps);
          }
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createTapTapCloudProvider(options?: TapTapCloudProviderOptions): TapTapCloudProvider {
  return new TapTapCloudProvider(options);
}
