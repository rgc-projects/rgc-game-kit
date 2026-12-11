import { computeSaveChecksum } from '../core/SaveCodec.js';
import type {
  CloudSaveEnvelope,
  CloudSyncSnapshot,
  CloudSyncStatus,
  ICloudProvider,
  SaveConflictResolver,
} from './types.js';

export interface SyncCoordinatorOptions<T> {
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
  private lastUploadAttemptAtMs = 0;
  private backoffUntilMs = 0;
  private lastError = '';
  private hasDirtyChanges = false;
  private initialPullCompleted = false;
  private lastKnownRevision: string | undefined;
  private readonly listeners = new Set<(snap: CloudSyncSnapshot) => void>();

  constructor(options: SyncCoordinatorOptions<T>) {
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
      this.lastUploadAttemptAtMs > 0 ? this.lastUploadAttemptAtMs + this.autoUploadCooldownMs : 0,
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
  async pullAndMerge(): Promise<boolean> {
    if (!this.isSupported() || !this.cloud.save) return false;
    if (this.inFlight) return this.inFlight;

    const run = (async (): Promise<boolean> => {
      this.status = 'syncing';
      this.lastError = '';
      this.notify();

      try {
        const pullRes = await this.cloud.save!.pull<T>(this.slot);
        this.initialPullCompleted = true;
        this.lastKnownRevision = pullRes.revision ?? pullRes.envelope?.revision;

        const localData = this.readLocal();
        const localEmpty = this.isFreshEmpty(localData);

        if (!pullRes.envelope) {
          if (!localEmpty) {
            return await this.pushInternal(localData, true);
          }
          this.status = 'synced';
          this.lastSyncedAtMs = this.now();
          this.hasDirtyChanges = false;
          this.notify();
          return true;
        }

        const cloudEnv = pullRes.envelope;
        const localEnv = this.buildEnvelope(localData);

        if (localEmpty) {
          this.writeLocal(cloudEnv.payload);
          this.status = 'synced';
          this.lastSyncedAtMs = this.now();
          this.hasDirtyChanges = false;
          this.notify();
          return true;
        }

        if (localEnv.checksum === cloudEnv.checksum) {
          this.status = 'synced';
          this.lastSyncedAtMs = this.now();
          this.hasDirtyChanges = false;
          this.notify();
          return true;
        }

        const decision = await this.resolveConflict({ local: localEnv, cloud: cloudEnv });
        if (decision === 'use_cloud') {
          this.writeLocal(cloudEnv.payload);
          this.status = 'synced';
          this.lastSyncedAtMs = this.now();
          this.hasDirtyChanges = false;
          this.notify();
          return true;
        }

        return await this.pushInternal(localData, true);
      } catch (err) {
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

    const localData = this.readLocal();
    // Iron rule: never upload a fresh empty save before verifying cloud state!
    if (!this.initialPullCompleted && this.isFreshEmpty(localData) && !options.force) {
      this.status = 'pending';
      this.notify();
      return false;
    }

    const nowMs = this.now();
    if (!options.force) {
      if (nowMs < this.backoffUntilMs) {
        this.status = 'pending';
        this.notify();
        return false;
      }
      const cooldown = options.manual ? this.manualUploadCooldownMs : this.autoUploadCooldownMs;
      if (this.lastUploadAttemptAtMs > 0 && nowMs - this.lastUploadAttemptAtMs < cooldown) {
        this.status = 'pending';
        this.notify();
        return false;
      }
    }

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
    this.status = 'syncing';
    this.lastError = '';
    this.lastUploadAttemptAtMs = this.now();
    this.notify();

    try {
      const envelope = this.buildEnvelope(localData);
      const res = await this.cloud.save!.push<T>(this.slot, envelope);
      if (res.ok) {
        this.lastKnownRevision = res.revision ?? this.lastKnownRevision;
        this.lastSyncedAtMs = this.now();
        this.hasDirtyChanges = false;
        this.backoffUntilMs = 0;
        this.status = 'synced';
        this.notify();
        return true;
      }

      if (res.rateLimited) {
        this.backoffUntilMs = this.now() + Math.max(this.autoUploadCooldownMs, 70_000);
        this.status = 'pending';
        this.lastError = res.error ?? '云存档同步冷却中，稍后自动重试';
      } else {
        this.status = isManual ? 'error' : 'pending';
        this.lastError = res.error ?? '云存档上传失败';
      }
      this.notify();
      return false;
    } catch (err) {
      this.status = 'error';
      this.lastError = err instanceof Error ? err.message : String(err);
      this.notify();
      return false;
    }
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
