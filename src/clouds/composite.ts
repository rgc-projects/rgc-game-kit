import type { CloudInitContext, ICloudProvider } from '../sdk/types.js';

export interface CompositeCloudCapabilities {
  save?: ICloudProvider;
  remoteConfig?: ICloudProvider;
  leaderboard?: ICloudProvider;
  achievements?: ICloudProvider;
  telemetry?: ICloudProvider;
}

/**
 * Mix-and-match Cloud Provider allowing per-capability routing.
 * Example: TapTap Official Cloud for saves + Self-hosted Cloudflare Worker for remoteConfig & telemetry.
 */
export class CompositeCloudProvider implements ICloudProvider {
  readonly id = 'composite' as const;
  private readonly delegates: ICloudProvider[];

  readonly save?: ICloudProvider['save'];
  readonly remoteConfig?: ICloudProvider['remoteConfig'];
  readonly leaderboard?: ICloudProvider['leaderboard'];
  readonly achievements?: ICloudProvider['achievements'];
  readonly telemetry?: ICloudProvider['telemetry'];

  constructor(capabilities: CompositeCloudCapabilities) {
    this.save = capabilities.save?.save;
    this.remoteConfig = capabilities.remoteConfig?.remoteConfig;
    this.leaderboard = capabilities.leaderboard?.leaderboard;
    this.achievements = capabilities.achievements?.achievements;
    this.telemetry = capabilities.telemetry?.telemetry;

    const unique = new Set<ICloudProvider>();
    if (capabilities.save) unique.add(capabilities.save);
    if (capabilities.remoteConfig) unique.add(capabilities.remoteConfig);
    if (capabilities.leaderboard) unique.add(capabilities.leaderboard);
    if (capabilities.achievements) unique.add(capabilities.achievements);
    if (capabilities.telemetry) unique.add(capabilities.telemetry);
    this.delegates = [...unique];
  }

  async init(ctx: CloudInitContext): Promise<void> {
    await Promise.all(this.delegates.map((provider) => provider.init(ctx)));
  }
}

export function createCompositeCloudProvider(
  capabilities: CompositeCloudCapabilities,
): CompositeCloudProvider {
  return new CompositeCloudProvider(capabilities);
}
