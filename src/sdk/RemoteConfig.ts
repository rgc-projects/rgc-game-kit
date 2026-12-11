import type { ICloudProvider } from './types.js';

/**
 * Remote Config manager with local defaults + cached values + async cloud refresh.
 * Ideal for store review feature flags (e.g. toggling ads or seasonal events remotely).
 */
export class RemoteConfigManager {
  private readonly cacheKey: string;
  private readonly cloud: ICloudProvider;
  private values: Record<string, unknown>;
  private readonly listeners = new Set<(values: Readonly<Record<string, unknown>>) => void>();

  constructor(gameId: string, cloud: ICloudProvider, defaults: Record<string, unknown> = {}) {
    this.cacheKey = `rgc_rc_${gameId}`;
    this.cloud = cloud;
    this.values = { ...defaults, ...this.readCached() };
  }

  async refresh(): Promise<Readonly<Record<string, unknown>>> {
    if (!this.cloud.remoteConfig) {
      return this.getAll();
    }
    try {
      const remote = await this.cloud.remoteConfig.fetchAll();
      if (remote && typeof remote === 'object') {
        this.values = { ...this.values, ...remote };
        this.writeCached(remote);
        this.notify();
      }
    } catch {
      // Keep defaults / last cached snapshot on network failure
    }
    return this.getAll();
  }

  getAll(): Readonly<Record<string, unknown>> {
    return { ...this.values };
  }

  getBoolean(key: string, fallback = false): boolean {
    const val = this.values[key];
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === 1) return true;
    if (val === 'false' || val === 0) return false;
    return fallback;
  }

  getNumber(key: string, fallback = 0): number {
    const val = this.values[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  }

  getString(key: string, fallback = ''): string {
    const val = this.values[key];
    return typeof val === 'string' ? val : fallback;
  }

  onChange(listener: (values: Readonly<Record<string, unknown>>) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snap = this.getAll();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  private readCached(): Record<string, unknown> {
    try {
      const raw = globalThis.localStorage?.getItem(this.cacheKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }

  private writeCached(data: Record<string, unknown>): void {
    try {
      globalThis.localStorage?.setItem(this.cacheKey, JSON.stringify(data));
    } catch {
      // Ignore storage failures
    }
  }
}
