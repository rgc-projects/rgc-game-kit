import { computeSaveChecksum } from '../core/SaveCodec.js';
import type {
  CloudSaveEnvelope,
  CloudSyncSnapshot,
  CloudSyncStatus,
  ICloudProvider,
  SaveConflictResolver,
} from './types.js';

export interface MergeHooks<T> {
  /** Pure domain merge. Takes precedence over the legacy winner selection. */
  merge?: (local: T, remote: T) => T;
  /** Validate identity, checksum and payload before accepting a pull. */
  validateRemote?: (raw: CloudSaveEnvelope<T>) => CloudSaveEnvelope<T>;
  localGeneration?: () => number;
}

export interface SyncCoordinatorOptions<T> extends MergeHooks<T> {
  gameId: string;
  slot?: string;
  schemaVersion: number;
  cloud: ICloudProvider;
  /** Read current local save payload. */
  readLocal: () => T;
  /** Write merged/remote save payload to local store and notify game UI. */
  writeLocal: (data: T) => void;
  /** Returns true if local save is a brand-new untouched empty profile (prevents overwriting cloud). */
  isFreshEmpty: (data: T) => boolean;
  /** Computes a numeric progression score used by default conflict resolution. */
  scoreProgress: (data: T) => number;
  /** Optional custom conflict resolver (default: keep higher progressScore, then newer timestamp). */
  resolveConflict?: SaveConflictResolver<T>;
  /** Auto-upload cooldown in ms (default 65s for TapTap 1/min rate limit). */
  autoUploadCooldownMs?: number;
  /** Manual upload cooldown in ms (default 10s). */
  manualUploadCooldownMs?: number;
  /** Refresh and merge before each push for providers without atomic revision checks. */
  pullBeforePush?: boolean;
  nowProvider?: () => number;
}

/**
 * Unified cloud-save synchronization engine shared across ALL cloud providers
 * (TapTap Cloud, WeChat Cloud, Custom Cloudflare HTTP, Local):
 * - Single-flight mutex preventing concurrent overlapping pulls/pushes
 * - Fresh-empty zero-overwrite iron rule (new device never clobbers cloud save before initial pull)
 * - Auto-upload cooldown throttling + rate-limit (400001) exponential backoff
 * - Provider-agnostic conflict resolution & reactive status snapshots
 */
export class SyncCoordinator<T> {
  readonly supportsMerge = true;
  private readonly hooks: SyncCoordinatorOptions<T>;
  private dirtyGeneration = 0;
  private readonly gameId: string;
  private readonly slot: string;
  private readonly schemaVersion: number;
  private readonly cloud: ICloudProvider;
  private readonly readLocal: () => T;
  private readonly writeLocal: (data: T) => void;
  private readonly isFreshEmpty: (data: T) => boolean;
  private readonly scoreProgress: (data: T) => number;
  private readonly resolveConflict: SaveConflictResolver<T>;
  private readonly autoUploadCooldownMs: number;
  private readonly manualUploadCooldownMs: number;
  private readonly now: () => number;

  private inFlight: Promise<boolean> | null = null;
  private status: CloudSyncStatus = 'idle';
  private lastSyncedAtMs = 0;
  private lastUploadAttemptAtMs = -Infinity;
  private rateLimitCount = 0;
  private backoffUntilMs = 0;
  private lastError = '';
  private hasDirtyChanges = false;
  private initialPullCompleted = false;
  private lastKnownRevision: string | undefined;
  private readonly listeners = new Set<(snap: CloudSyncSnapshot) => void>();

  constructor(options: SyncCoordinatorOptions<T>) {
    this.hooks = options;
    this.gameId = options.gameId;
    this.slot = options.slot ?? 'main';
    this.schemaVersion = options.schemaVersion;
    this.cloud = options.cloud;
    this.readLocal = options.readLocal;
    this.writeLocal = options.writeLocal;
    this.isFreshEmpty = options.isFreshEmpty;
    this.scoreProgress = options.scoreProgress;
    this.autoUploadCooldownMs = options.autoUploadCooldownMs ?? 65_000;
    this.manualUploadCooldownMs = options.manualUploadCooldownMs ?? 10_000;
    this.now = options.nowProvider ?? (() => Date.now());
    this.resolveConflict =
      options.resolveConflict ??
      (({ local, cloud }) => {
        if (cloud.progressScore !== local.progressScore) {
          return cloud.progressScore > local.progressScore ? 'use_cloud' : 'use_local';
        }
        return cloud.updatedAtMs > local.updatedAtMs ? 'use_cloud' : 'use_local';
      });

    if (!this.isSupported()) {
      this.status = 'unsupported';
    }
  }

  isSupported(): boolean {
    return Boolean(this.cloud.save && this.cloud.save.isSupported());
  }

  getSnapshot(): CloudSyncSnapshot {
    const nextAuto = Math.max(
      this.backoffUntilMs,
      this.lastUploadAttemptAtMs + this.autoUploadCooldownMs,
    );
    return {
      supported: this.isSupported(),
      providerId: this.cloud.id,
      status: this.isSupported() ? this.status : 'unsupported',
      lastSyncedAtMs: this.lastSyncedAtMs,
      lastError: this.lastError,
      hasDirtyChanges: this.hasDirtyChanges,
      nextAutoSyncAtMs: nextAuto,
      initialPullCompleted: this.initialPullCompleted,
    };
  }

  subscribe(listener: (snap: CloudSyncSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  markDirty(): void {
    this.dirtyGeneration++;
    this.hasDirtyChanges = true;
    if (this.status === 'synced' || this.status === 'idle') {
      this.status = 'pending';
    }
    this.notify();
  }

  /**
   * Startup sync: pulls remote save first, resolves conflicts safely,
   * and uploads local progress ONLY if local wins and is non-empty.
   */
  async pullAndMerge({ manual = false } = {}): Promise<boolean> {
    if (!this.isSupported() || !this.cloud.save) return false;
    if (this.inFlight) return this.inFlight;
    if (this.status === 'auth-required' || this.now() < this.backoffUntilMs) return false;

    const run = (async (): Promise<boolean> => {
      this.status = 'syncing';
      this.lastError = '';
      this.notify();

      try {
        const pullRes = await this.cloud.save!.pull<T>(this.slot);
        if (pullRes.authRequired || pullRes.rateLimited || pullRes.error) {
          this.initialPullCompleted = false;
          this.status = pullRes.authRequired ? 'auth-required' : pullRes.rateLimited ? 'pending' : 'error';
          this.lastError = pullRes.error ?? 'Cloud pull failed';
          if (pullRes.rateLimited && !pullRes.authRequired) this.backoff(pullRes.retryAfterMs);
          this.notify();
          return false;
        }
        const cloudEnv = pullRes.envelope === null ? null : this.hooks.validateRemote
          ? this.hooks.validateRemote(pullRes.envelope) : pullRes.envelope;
        this.lastKnownRevision = pullRes.revision ?? cloudEnv?.revision;

        const localData = this.readLocal();
        const localEmpty = this.isFreshEmpty(localData);

        if (cloudEnv === null) {
          this.initialPullCompleted = true;
          if (!localEmpty) {
            return await this.pushInternal(localData, manual);
          }
          return this.synced();
        }

        if (this.hooks.merge) {
          const merged = localEmpty ? cloudEnv.payload : this.hooks.merge(localData, cloudEnv.payload);
          const json = JSON.stringify(merged);
          if (json !== JSON.stringify(localData)) this.writeLocal(merged);
          this.initialPullCompleted = true;
          const migrated = this.hooks.validateRemote && pullRes.envelope?.schemaVersion !== this.schemaVersion &&
            cloudEnv.schemaVersion === this.schemaVersion;
          if (migrated || json !== JSON.stringify(cloudEnv.payload)) {
            return await this.pushInternal(merged, manual);
          }
          return this.synced();
        }
        this.initialPullCompleted = true;
        const localEnv = this.buildEnvelope(localData);

        if (localEmpty) {
          this.writeLocal(cloudEnv.payload);
          return this.synced();
        }

        if (localEnv.checksum === cloudEnv.checksum) {
          return this.synced();
        }

        const decision = await this.resolveConflict({ local: localEnv, cloud: cloudEnv });
        if (decision === 'use_cloud') {
          this.writeLocal(cloudEnv.payload);
          return this.synced();
        }

        return await this.pushInternal(localData, manual);
      } catch (err) {
        if (this.hooks.merge) this.initialPullCompleted = false;
        this.status = 'error';
        this.lastError = err instanceof Error ? err.message : String(err);
        this.notify();
        return false;
      } finally {
        this.inFlight = null;
      }
    })();

    this.inFlight = run;
    return run;
  }

  /**
   * Pushes local save to the active cloud provider.
   * Respects the zero-overwrite iron rule and rate-limit cooldowns.
   */
  async push(options: { manual?: boolean; force?: boolean } = {}): Promise<boolean> {
    if (!this.isSupported() || !this.cloud.save) return false;
    if (this.inFlight) return this.inFlight;
    if (this.status === 'auth-required' || this.now() < this.backoffUntilMs) return false;

    let localData: T;
    try {
      localData = this.readLocal();
    } catch (err) {
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.notify();
      return false;
    }
    // Iron rule: never upload a fresh empty save before verifying cloud state!
    if (!this.initialPullCompleted && (this.hooks.merge || (this.isFreshEmpty(localData) && !options.force))) {
      this.status = 'pending';
      this.notify();
      return false;
    }

    if (this.hooks.pullBeforePush) return this.pullAndMerge(options);

    const run = (async (): Promise<boolean> => {
      try {
        return await this.pushInternal(localData, Boolean(options.manual));
      } finally {
        this.inFlight = null;
      }
    })();

    this.inFlight = run;
    return run;
  }

  private async pushInternal(localData: T, isManual: boolean): Promise<boolean> {
    const now = this.now();
    const cooldown = isManual ? this.manualUploadCooldownMs : this.autoUploadCooldownMs;
    if (this.status === 'auth-required') return false;
    if (now < Math.max(this.backoffUntilMs, this.lastUploadAttemptAtMs + cooldown)) {
      this.hasDirtyChanges = true;
      this.status = 'pending';
      this.notify();
      return false;
    }
    const generation = this.hooks.localGeneration?.();
    const dirty = this.dirtyGeneration;
    this.status = 'syncing';
    this.lastError = '';
    this.lastUploadAttemptAtMs = now;
    this.notify();

    try {
      const envelope = this.buildEnvelope(localData);
      const res = await this.cloud.save!.push<T>(this.slot, envelope);
      if (res.ok) {
        this.lastKnownRevision = res.revision ?? this.lastKnownRevision;
        return this.synced(dirty !== this.dirtyGeneration || generation !== this.hooks.localGeneration?.());
      }

      this.hasDirtyChanges = true;
      if (res.authRequired) {
        this.initialPullCompleted = false;
        this.status = 'auth-required';
        this.lastError = res.error ?? 'Login required';
      } else if (res.conflict) {
        this.initialPullCompleted = false;
        this.status = 'pending';
        this.lastError = res.error ?? 'Revision conflict';
      } else if (res.rateLimited) {
        this.backoff(res.retryAfterMs);
        this.status = 'pending';
        this.lastError = res.error ?? '云存档同步冷却中，稍后自动重试';
      } else {
        this.status = isManual ? 'error' : 'pending';
        this.lastError = res.error ?? '云存档上传失败';
      }
      this.notify();
      return false;
    } catch (err) {
      this.hasDirtyChanges = true;
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.notify();
      return false;
    }
  }

  private synced(dirty = false): true {
    this.lastSyncedAtMs = this.now();
    this.hasDirtyChanges = dirty;
    this.backoffUntilMs = 0;
    this.rateLimitCount = 0;
    this.status = dirty ? 'pending' : 'synced';
    this.notify();
    return true;
  }

  private backoff(retryAfterMs = 0): void {
    const delay = Math.min(300_000, 65_000 * 2 ** Math.min(3, this.rateLimitCount++));
    this.backoffUntilMs = this.now() + Math.max(delay, this.autoUploadCooldownMs, retryAfterMs);
  }

  private buildEnvelope(data: T): CloudSaveEnvelope<T> {
    const json = JSON.stringify(data);
    return {
      gameId: this.gameId,
      slot: this.slot,
      schemaVersion: this.schemaVersion,
      updatedAtMs: this.now(),
      progressScore: this.scoreProgress(data),
      checksum: computeSaveChecksum(json),
      revision: this.lastKnownRevision,
      payload: data,
    };
  }

  private notify(): void {
    const snap = this.getSnapshot();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch {
        // Isolate subscriber errors
      }
    }
  }
}
