import type {
  CloudInitContext,
  CloudPullResult,
  CloudPushResult,
  CloudSaveEnvelope,
  ICloudProvider,
  LeaderboardEntry,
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

export interface TapCloudRuntimeLike {
  env?: { USER_DATA_PATH?: string };
  getCloudSaveManager?(): TapCloudSaveManagerLike | null | undefined;
  getFileSystemManager?(): TapFileSystemManagerLike | null | undefined;
  setUserCloudStorage?(opts: {
    KVDataList: Array<{ key: string; value: string }>;
    success?: () => void;
    fail?: (err?: unknown) => void;
  }): void;
}

export interface TapTapCloudProviderOptions {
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
  for (const nested of ['archive', 'data', 'result', 'meta', 'archiveMetaData']) {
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
  if (err instanceof Error) return err.message || 'TapTap 云存档调用失败';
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

  constructor(options: TapTapCloudProviderOptions = {}) {
    this.getRuntime = options.runtimeProvider ?? defaultTapRuntime;
    this.customArchiveName = options.archiveName;
    this.apiTimeoutMs = options.apiTimeoutMs ?? 12_000;
  }

  async init(ctx: CloudInitContext): Promise<void> {
    this.gameId = ctx.gameId;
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
      const rt = this.getRuntime();
      return Boolean(rt?.getCloudSaveManager?.() && rt?.getFileSystemManager?.());
    },

    pull: async <T = unknown>(slot: string): Promise<CloudPullResult<T>> => {
      const rt = this.getRuntime();
      const mgr = rt?.getCloudSaveManager?.();
      const fs = rt?.getFileSystemManager?.();
      if (!rt || !mgr || !fs) return { envelope: null };

      const listRes = await invokeTapAsync(mgr.getArchiveList?.bind(mgr), {}, this.apiTimeoutMs);
      const list = normalizeArchiveList(listRes);
      const targetName = this.getArchiveName(slot);

      const matched =
        list.find((item) => extractField(item, ['name', 'archiveName', 'archive_name']) === targetName) ??
        list[0];
      if (!matched) return { envelope: null };

      const uuid = extractField(matched, ['uuid', 'archiveUuid', 'archiveUUID', 'archive_uuid', 'archiveId', 'id']);
      const fileId = extractField(matched, ['fileId', 'archiveFileId', 'file_id', 'archive_file_id']);
      if (!uuid) return { envelope: null };

      this.cachedUuidBySlot.set(slot, uuid);

      const dlPath = this.getSandboxFilePath(rt, `${this.gameId}_${slot}_dl.json`);
      const dataRes = await invokeTapAsync<Record<string, unknown>>(
        mgr.getArchiveData?.bind(mgr),
        {
          archiveUuid: uuid,
          uuid,
          ...(fileId ? { archiveFileId: fileId, fileId } : {}),
          archiveFilePath: dlPath,
          filePath: dlPath,
        },
        this.apiTimeoutMs,
      );

      let rawJson = '';
      if (dataRes && 'data' in dataRes && dataRes.data) {
        rawJson = decodeText(dataRes.data);
      } else if (fs.readFileSync) {
        rawJson = decodeText(fs.readFileSync(dlPath, 'utf8'));
      } else if (fs.readFile) {
        const readRes = await invokeTapAsync<{ data?: unknown }>(
          fs.readFile.bind(fs),
          { filePath: dlPath, encoding: 'utf8' },
          this.apiTimeoutMs,
        );
        rawJson = decodeText(readRes?.data);
      }

      if (!rawJson.trim()) return { envelope: null, revision: uuid };
      const parsed = JSON.parse(rawJson) as CloudSaveEnvelope<T>;
      return {
        envelope: { ...parsed, revision: uuid },
        revision: uuid,
        summary: String(matched.summary ?? ''),
      };
    },

    push: async <T = unknown>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult> => {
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
                archiveUuid: existingUuid,
                uuid: existingUuid,
                archiveMetaData: meta,
                archiveFilePath: filePath,
                filePath,
              },
              this.apiTimeoutMs,
            )
          : await invokeTapAsync(
              mgr.createArchive?.bind(mgr),
              {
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
        const msg = extractErrorText(err);
        const lower = msg.toLowerCase();
        const rateLimited =
          lower.includes('400001') || lower.includes('rate') || lower.includes('limit') || lower.includes('频繁');
        const authRequired =
          lower.includes('401') || lower.includes('login') || lower.includes('auth') || lower.includes('未登录');
        return { ok: false, rateLimited, authRequired, error: msg };
      }
    },
  };

  readonly leaderboard = {
    mode: 'native' as const,
    submit: async (boardId: string, score: number): Promise<boolean> => {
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
          { KVDataList: [{ key: boardId, value: String(score) }] },
          this.apiTimeoutMs,
        );
        return true;
      } catch {
        return false;
      }
    },
    getEntries: async (): Promise<LeaderboardEntry[]> => [],
  };
}

export function createTapTapCloudProvider(options?: TapTapCloudProviderOptions): TapTapCloudProvider {
  return new TapTapCloudProvider(options);
}
