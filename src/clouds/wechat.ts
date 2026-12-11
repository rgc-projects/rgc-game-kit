import type {
  CloudInitContext,
  CloudPullResult,
  CloudPushResult,
  CloudSaveEnvelope,
  ICloudProvider,
  LeaderboardEntry,
  TelemetryEvent,
} from '../sdk/types.js';

interface WxCloudCollectionLike {
  doc(id: string): {
    get(): Promise<{ data?: unknown }>;
    set(opts: { data: Record<string, unknown> }): Promise<unknown>;
  };
  where(query: Record<string, unknown>): {
    limit(n: number): { get(): Promise<{ data?: unknown[] }> };
  };
  add(opts: { data: Record<string, unknown> }): Promise<{ _id?: string }>;
}

export interface WxCloudRuntimeLike {
  cloud?: {
    init(opts?: { env?: string; traceUser?: boolean }): void;
    database(): {
      collection(name: string): WxCloudCollectionLike;
    };
    callFunction(opts: {
      name: string;
      data?: Record<string, unknown>;
    }): Promise<{ result?: Record<string, unknown> }>;
  };
}

export interface WeChatCloudProviderOptions {
  /** WeChat Cloud environment ID (`wx.cloud.init({ env })`). */
  envId?: string;
  /** Cloud database collection name for player saves (default `rgc_saves`). */
  saveCollection?: string;
  /** Optional WeChat Cloud Function gateway for remote config, leaderboards & telemetry. */
  gatewayFunction?: string;
  runtimeProvider?: () => WxCloudRuntimeLike | null;
}

function defaultWxRuntime(): WxCloudRuntimeLike | null {
  const g = globalThis as unknown as { wx?: WxCloudRuntimeLike };
  return g.wx ?? null;
}

/**
 * WeChat Cloud Development (`wx.cloud`) provider:
 * - Zero ICP-domain setup inside WeChat MiniGame
 * - Uses `wx.cloud.database()` for player saves (automatically scoped by `_openid`)
 * - Uses `wx.cloud.callFunction()` gateway for remote config, leaderboards & telemetry
 */
export class WeChatCloudProvider implements ICloudProvider {
  readonly id = 'wechat-cloud' as const;

  private readonly envId?: string;
  private readonly saveCollection: string;
  private readonly gatewayFunction?: string;
  private readonly getRuntime: () => WxCloudRuntimeLike | null;
  private gameId = 'rgc_game';
  private cloudInitialized = false;

  constructor(options: WeChatCloudProviderOptions = {}) {
    this.envId = options.envId;
    this.saveCollection = options.saveCollection ?? 'rgc_saves';
    this.gatewayFunction = options.gatewayFunction;
    this.getRuntime = options.runtimeProvider ?? defaultWxRuntime;
  }

  async init(ctx: CloudInitContext): Promise<void> {
    this.gameId = ctx.gameId;
    const cloud = this.getRuntime()?.cloud;
    if (!cloud || this.cloudInitialized) return;
    try {
      cloud.init(this.envId ? { env: this.envId, traceUser: true } : { traceUser: true });
      this.cloudInitialized = true;
    } catch {
      // Ignore duplicate init errors
    }
  }

  readonly save = {
    isSupported: (): boolean => Boolean(this.getRuntime()?.cloud?.database),

    pull: async <T = unknown>(slot: string): Promise<CloudPullResult<T>> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud) return { envelope: null };
      const db = cloud.database();
      const res = await db
        .collection(this.saveCollection)
        .where({ gameId: this.gameId, slot })
        .limit(1)
        .get();

      const first = res.data?.[0] as (CloudSaveEnvelope<T> & { _id?: string }) | undefined;
      if (!first) return { envelope: null };
      return {
        envelope: {
          gameId: first.gameId,
          slot: first.slot,
          schemaVersion: first.schemaVersion,
          updatedAtMs: first.updatedAtMs,
          progressScore: first.progressScore,
          checksum: first.checksum,
          revision: first._id ?? first.revision,
          payload: first.payload,
        },
        revision: first._id ?? first.revision,
      };
    },

    push: async <T = unknown>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud) return { ok: false, error: 'wx.cloud 不可用' };
      try {
        const db = cloud.database();
        const col = db.collection(this.saveCollection);
        const docPayload = {
          gameId: this.gameId,
          slot,
          schemaVersion: envelope.schemaVersion,
          updatedAtMs: envelope.updatedAtMs,
          progressScore: envelope.progressScore,
          checksum: envelope.checksum,
          payload: envelope.payload,
        };

        if (envelope.revision) {
          await col.doc(envelope.revision).set({ data: docPayload });
          return { ok: true, revision: envelope.revision };
        }

        const existing = await col.where({ gameId: this.gameId, slot }).limit(1).get();
        const existingDoc = existing.data?.[0] as { _id?: string } | undefined;
        if (existingDoc?._id) {
          await col.doc(existingDoc._id).set({ data: docPayload });
          return { ok: true, revision: existingDoc._id };
        }

        const created = await col.add({ data: docPayload });
        return { ok: true, revision: created._id };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };

  readonly remoteConfig = {
    fetchAll: async (): Promise<Record<string, unknown>> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud || !this.gatewayFunction) return {};
      const res = await cloud.callFunction({
        name: this.gatewayFunction,
        data: { action: 'remoteConfig', gameId: this.gameId },
      });
      return (res.result?.config as Record<string, unknown>) ?? {};
    },
  };

  readonly leaderboard = {
    mode: 'in_game' as const,
    submit: async (boardId: string, score: number, meta?: Record<string, unknown>): Promise<boolean> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud || !this.gatewayFunction) return false;
      const res = await cloud.callFunction({
        name: this.gatewayFunction,
        data: { action: 'leaderboard.submit', gameId: this.gameId, boardId, score, meta },
      });
      return Boolean(res.result?.ok);
    },
    getEntries: async (
      boardId: string,
      options?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
    ): Promise<LeaderboardEntry[]> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud || !this.gatewayFunction) return [];
      const res = await cloud.callFunction({
        name: this.gatewayFunction,
        data: {
          action: 'leaderboard.list',
          gameId: this.gameId,
          boardId,
          limit: options?.limit ?? 50,
          period: options?.period ?? 'permanent',
        },
      });
      return (res.result?.entries as LeaderboardEntry[]) ?? [];
    },
  };

  readonly telemetry = {
    flush: async (events: TelemetryEvent[]): Promise<boolean> => {
      const cloud = this.getRuntime()?.cloud;
      if (!cloud || !this.gatewayFunction || events.length === 0) return false;
      const res = await cloud.callFunction({
        name: this.gatewayFunction,
        data: { action: 'telemetry.flush', gameId: this.gameId, events },
      });
      return Boolean(res.result?.ok);
    },
  };
}

export function createWeChatCloudProvider(options?: WeChatCloudProviderOptions): WeChatCloudProvider {
  return new WeChatCloudProvider(options);
}
