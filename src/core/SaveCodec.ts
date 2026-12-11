import { hashSeedString } from './SeededRng.js';

export interface VersionedSave {
  schemaVersion: number;
}

export type SaveMigrator = (raw: Record<string, unknown>) => Record<string, unknown>;

export interface MigrationPipelineOptions<T extends VersionedSave> {
  currentVersion: number;
  createDefault: () => T;
  /** Map from source version N to migrator that upgrades N -> N + 1. */
  migrations?: Record<number, SaveMigrator>;
  /** Final sanitizer ensuring all fields are valid finite values. */
  sanitize: (raw: Record<string, unknown>, defaults: T) => T;
}

/**
 * Builds a pure, deterministic save migration and sanitization function
 * that never throws on malformed or outdated player saves.
 */
export function createMigrationPipeline<T extends VersionedSave>(
  options: MigrationPipelineOptions<T>,
): (raw: unknown) => T {
  const { currentVersion, createDefault, migrations = {}, sanitize } = options;

  return (raw: unknown): T => {
    const defaults = createDefault();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return defaults;
    }

    let working: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
    let version =
      typeof working.schemaVersion === 'number' && Number.isInteger(working.schemaVersion)
        ? working.schemaVersion
        : 1;

    if (version < 1) version = 1;

    while (version < currentVersion) {
      const step = migrations[version];
      if (step) {
        try {
          working = step(working);
        } catch {
          return defaults;
        }
      }
      version += 1;
      working.schemaVersion = version;
    }

    try {
      const result = sanitize(working, defaults);
      return { ...result, schemaVersion: currentVersion };
    } catch {
      return defaults;
    }
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Computes an 8-char hex FNV-1a checksum for save integrity verification.
 */
export function computeSaveChecksum(json: string): string {
  return hashSeedString(json).toString(16).padStart(8, '0');
}

/**
 * Encodes any JSON-serializable save object into a portable offline save code
 * formatted as `<PREFIX>:<CHECKSUM>:<BASE64_UTF8>`.
 */
export function encodeSaveCode(data: unknown, prefix = 'RGC1'): string {
  const json = JSON.stringify(data);
  const checksum = computeSaveChecksum(json);
  const bytes = new TextEncoder().encode(json);
  return `${prefix}:${checksum}:${bytesToBase64(bytes)}`;
}

/**
 * Decodes an offline save code with integrity verification.
 * Also supports legacy `<PREFIX>:<BASE64>` codes without checksum.
 */
export function decodeSaveCode<T = unknown>(
  code: string,
  options: { expectedPrefix?: string; migrate?: (raw: unknown) => T } = {},
): T | null {
  try {
    const trimmed = code.trim();
    if (!trimmed) return null;

    const parts = trimmed.split(':');
    let payloadB64 = trimmed;
    let expectedChecksum: string | null = null;

    if (parts.length === 3) {
      const [prefix, checksum, b64] = parts;
      if (options.expectedPrefix && prefix !== options.expectedPrefix) return null;
      expectedChecksum = checksum ?? null;
      payloadB64 = b64 ?? '';
    } else if (parts.length === 2) {
      const [prefix, b64] = parts;
      if (options.expectedPrefix && prefix !== options.expectedPrefix) return null;
      payloadB64 = b64 ?? '';
    } else if (options.expectedPrefix) {
      return null;
    }

    const bytes = base64ToBytes(payloadB64);
    const json = new TextDecoder().decode(bytes);
    if (expectedChecksum !== null && computeSaveChecksum(json) !== expectedChecksum) {
      return null;
    }

    const parsed: unknown = JSON.parse(json);
    return options.migrate ? options.migrate(parsed) : (parsed as T);
  } catch {
    return null;
  }
}
