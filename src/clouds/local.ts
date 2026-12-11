import type { CloudInitContext, ICloudProvider } from '../sdk/types.js';

/**
 * Zero-network offline cloud provider.
 * Local dual-slot storage works normally while cloud sync reports `supported: false`.
 */
export class LocalCloudProvider implements ICloudProvider {
  readonly id = 'local' as const;

  async init(_ctx: CloudInitContext): Promise<void> {
    // No remote resources to initialize
  }

  readonly save = {
    isSupported: () => false,
    pull: async <T = unknown>() => ({ envelope: null as T | null }) as { envelope: null },
    push: async () => ({ ok: false, error: 'local-only cloud provider' }),
  };
}

export function createLocalCloudProvider(): LocalCloudProvider {
  return new LocalCloudProvider();
}
