import { computeSaveChecksum, decodeSaveCode, encodeSaveCode } from '../core/SaveCodec.js';

export interface KeyValueStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DualSlotStoreOptions<T> {
  /** Primary local storage key (e.g. `rgc_<gameId>_save`). */
  storageKey: string;
  /**
   * Optional legacy key(s) from pre-migration versions of an existing game.
   * When primary & backup are absent, seamlessly imports old player progress with zero data loss.
   */
  legacyStorageKeys?: string[];
  /** Save-code prefix (e.g. `CBB1`, `SQ1`, `RGC1`). */
  saveCodePrefix?: string;
  createDefault: () => T;
  migrate: (raw: unknown) => T;
  /** Optional custom storage backend (defaults to window.localStorage / in-memory fallback). */
  backend?: KeyValueStorageLike;
}

interface StoredRecord<T> {
  checksum: string;
  updatedAtMs: number;
  data: T;
}

class MemoryStorage implements KeyValueStorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function getDefaultBackend(): KeyValueStorageLike {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Restricted WebView / SSR fallback
  }
  return new MemoryStorage();
}

/**
 * Dual-slot corruption-resistant local save store with:
 * - Primary + Backup (`__bak`) atomic rotation
 * - Checksum verification & automatic recovery if primary slot is truncated/corrupted
 * - Seamless `legacyStorageKeys` inheritance for zero-loss game migrations
 * - Built-in offline save-code export/import
 */
export class DualSlotLocalStore<T> {
  readonly storageKey: string;
  readonly backupKey: string;
  readonly saveCodePrefix: string;
  private readonly legacyKeys: string[];
  private readonly createDefaultFn: () => T;
  private readonly migrateFn: (raw: unknown) => T;
  private readonly backend: KeyValueStorageLike;

  constructor(options: DualSlotStoreOptions<T>) {
    this.storageKey = options.storageKey;
    this.backupKey = `${options.storageKey}__bak`;
    this.saveCodePrefix = options.saveCodePrefix ?? 'RGC1';
    this.legacyKeys = options.legacyStorageKeys ?? [];
    this.createDefaultFn = options.createDefault;
    this.migrateFn = options.migrate;
    this.backend = options.backend ?? getDefaultBackend();
  }

  private parseStored(raw: string | null): T | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        'checksum' in parsed &&
        'data' in parsed &&
        typeof (parsed as StoredRecord<T>).checksum === 'string'
      ) {
        const rec = parsed as StoredRecord<T>;
        const dataJson = JSON.stringify(rec.data);
        if (computeSaveChecksum(dataJson) !== rec.checksum) {
          return null;
        }
        return this.migrateFn(rec.data);
      }
      // Plain un-enveloped JSON (e.g. legacy format written directly)
      return this.migrateFn(parsed);
    } catch {
      return null;
    }
  }

  load(): T {
    const primary = this.parseStored(this.safeGet(this.storageKey));
    if (primary !== null) return primary;

    const backup = this.parseStored(this.safeGet(this.backupKey));
    if (backup !== null) {
      // Self-heal primary slot from verified backup
      this.save(backup);
      return backup;
    }

    // Legacy key inheritance for painless migration of existing games
    for (const legacyKey of this.legacyKeys) {
      const legacy = this.parseStored(this.safeGet(legacyKey));
      if (legacy !== null) {
        this.save(legacy);
        return legacy;
      }
    }

    return this.createDefaultFn();
  }

  save(data: T): void {
    const clean = this.migrateFn(data);
    const dataJson = JSON.stringify(clean);
    const record: StoredRecord<T> = {
      checksum: computeSaveChecksum(dataJson),
      updatedAtMs: Date.now(),
      data: clean,
    };
    const serialized = JSON.stringify(record);

    // Rotate current valid primary into backup before overwriting primary
    const prevPrimary = this.safeGet(this.storageKey);
    if (prevPrimary && this.parseStored(prevPrimary) !== null) {
      this.safeSet(this.backupKey, prevPrimary);
    }
    this.safeSet(this.storageKey, serialized);
    // Ensure backup also exists on first save
    if (!this.safeGet(this.backupKey)) {
      this.safeSet(this.backupKey, serialized);
    }
  }

  reset(): T {
    const fresh = this.createDefaultFn();
    this.safeRemove(this.storageKey);
    this.safeRemove(this.backupKey);
    this.save(fresh);
    return fresh;
  }

  exportCode(data?: T): string {
    const target = data ?? this.load();
    return encodeSaveCode(target, this.saveCodePrefix);
  }

  importCode(code: string): T | null {
    const decoded = decodeSaveCode<T>(code, {
      expectedPrefix: this.saveCodePrefix,
      migrate: this.migrateFn,
    });
    if (decoded === null) return null;
    this.save(decoded);
    return decoded;
  }

  private safeGet(key: string): string | null {
    try {
      return this.backend.getItem(key);
    } catch {
      return null;
    }
  }

  private safeSet(key: string, value: string): void {
    try {
      this.backend.setItem(key, value);
    } catch {
      // Ignore quota / privacy mode errors
    }
  }

  private safeRemove(key: string): void {
    try {
      this.backend.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }
}
