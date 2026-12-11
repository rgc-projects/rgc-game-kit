import type {
  CloudInitContext,
  CloudPullResult,
  CloudPushResult,
  CloudSaveEnvelope,
  ICloudProvider,
  LeaderboardEntry,
  TelemetryEvent,
} from '../sdk/types.js';

export interface CustomHttpCloudOptions {
  /** Base URL of your self-hosted backend (e.g. Cloudflare Worker / Hono API). */
  endpoint: string;
  /** Optional static API key header (`X-RGC-Key`). */
  apiKey?: string;
  /** Timeout per request in ms (default 10000). */
  timeoutMs?: number;
  /** Custom fetch implementation override (useful in unit tests or mini-game polyfills). */
  fetchFn?: typeof fetch;
}

/**
 * Custom self-hosted HTTP/JSON Cloud Provider.
 * Pairs out-of-the-box with `templates/cloud-worker` (Cloudflare Workers + KV/D1)
 * or any REST server implementing the 4 simple endpoints:
 * - `GET/PUT /v1/games/:gameId/saves/:slot`
 * - `GET     /v1/games/:gameId/config`
 * - `POST/GET /v1/games/:gameId/leaderboards/:boardId`
 * - `POST    /v1/games/:gameId/telemetry`
 */
export class CustomHttpCloudProvider implements ICloudProvider {
  readonly id = 'custom-http' as const;

  private readonly endpoint: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private ctx: CloudInitContext | null = null;

  constructor(options: CustomHttpCloudOptions) {
    this.endpoint = options.endpoint.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.fetchImpl = options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  }

  async init(ctx: CloudInitContext): Promise<void> {
    this.ctx = ctx;
  }

  private get gameId(): string {
    return this.ctx?.gameId ?? 'unknown';
  }

  private buildHeaders(): Record<string, string> {
    const player = this.ctx?.getPlayer();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-RGC-Game': this.gameId,
      'X-RGC-Platform': this.ctx?.platformId ?? 'web',
    };
    if (this.apiKey) headers['X-RGC-Key'] = this.apiKey;
    if (player?.id) headers['X-RGC-Player'] = player.id;
    if (player?.authCode) headers['X-RGC-Auth-Code'] = player.authCode;
    return headers;
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T | null }> {
    if (!this.endpoint) {
      return { status: 0, data: null };
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && this.timeoutMs > 0
        ? setTimeout(() => controller.abort(), this.timeoutMs)
        : null;

    try {
      const res = await this.fetchImpl(`${this.endpoint}${path}`, {
        ...init,
        headers: {
          ...this.buildHeaders(),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: controller?.signal,
      });

      if (res.status === 204 || res.status === 404) {
        return { status: res.status, data: null };
      }
      const text = await res.text();
      if (!text.trim()) {
        return { status: res.status, data: null };
      }
      return { status: res.status, data: JSON.parse(text) as T };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  readonly save = {
    isSupported: (): boolean => Boolean(this.endpoint),

    pull: async <T = unknown>(slot: string): Promise<CloudPullResult<T>> => {
      const { status, data } = await this.requestJson<{ envelope?: CloudSaveEnvelope<T> | null; revision?: string }>(
        `/v1/games/${encodeURIComponent(this.gameId)}/saves/${encodeURIComponent(slot)}`,
        { method: 'GET' },
      );
      if (status === 404 || !data?.envelope) {
        return { envelope: null };
      }
      if (status < 200 || status >= 300) {
        throw new Error(`Cloud save pull failed with HTTP ${status}`);
      }
      return {
        envelope: data.envelope,
        revision: data.revision ?? data.envelope.revision,
      };
    },

    push: async <T = unknown>(slot: string, envelope: CloudSaveEnvelope<T>): Promise<CloudPushResult> => {
      try {
        const { status, data } = await this.requestJson<{ ok?: boolean; revision?: string; error?: string }>(
          `/v1/games/${encodeURIComponent(this.gameId)}/saves/${encodeURIComponent(slot)}`,
          {
            method: 'PUT',
            body: JSON.stringify({ envelope }),
          },
        );
        if (status === 429) {
          return { ok: false, rateLimited: true, error: data?.error ?? 'HTTP 429 Too Many Requests' };
        }
        if (status === 401 || status === 403) {
          return { ok: false, authRequired: true, error: data?.error ?? `HTTP ${status}` };
        }
        if (status >= 200 && status < 300) {
          return { ok: data?.ok ?? true, revision: data?.revision ?? envelope.revision };
        }
        return { ok: false, error: data?.error ?? `HTTP ${status}` };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };

  readonly remoteConfig = {
    fetchAll: async (): Promise<Record<string, unknown>> => {
      const { status, data } = await this.requestJson<{ config?: Record<string, unknown> }>(
        `/v1/games/${encodeURIComponent(this.gameId)}/config`,
        { method: 'GET' },
      );
      if (status >= 200 && status < 300 && data?.config) {
        return data.config;
      }
      return {};
    },
  };

  readonly leaderboard = {
    mode: 'in_game' as const,
    submit: async (boardId: string, score: number, meta?: Record<string, unknown>): Promise<boolean> => {
      const player = this.ctx?.getPlayer();
      const { status } = await this.requestJson(
        `/v1/games/${encodeURIComponent(this.gameId)}/leaderboards/${encodeURIComponent(boardId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            playerId: player?.id ?? 'guest',
            nickname: player?.nickname ?? 'Player',
            score,
            meta,
          }),
        },
      );
      return status >= 200 && status < 300;
    },
    getEntries: async (
      boardId: string,
      options?: { limit?: number; period?: 'permanent' | 'daily' | 'weekly' | 'monthly' },
    ): Promise<LeaderboardEntry[]> => {
      const limit = options?.limit ?? 50;
      const period = options?.period ?? 'permanent';
      const { status, data } = await this.requestJson<{ entries?: LeaderboardEntry[] }>(
        `/v1/games/${encodeURIComponent(this.gameId)}/leaderboards/${encodeURIComponent(boardId)}?limit=${limit}&period=${period}`,
        { method: 'GET' },
      );
      if (status >= 200 && status < 300 && Array.isArray(data?.entries)) {
        return data.entries;
      }
      return [];
    },
  };

  readonly telemetry = {
    flush: async (events: TelemetryEvent[]): Promise<boolean> => {
      if (events.length === 0) return true;
      const { status } = await this.requestJson(
        `/v1/games/${encodeURIComponent(this.gameId)}/telemetry`,
        {
          method: 'POST',
          body: JSON.stringify({ events }),
        },
      );
      return status >= 200 && status < 300;
    },
  };
}

export function createCustomHttpCloudProvider(
  options: CustomHttpCloudOptions,
): CustomHttpCloudProvider {
  return new CustomHttpCloudProvider(options);
}
