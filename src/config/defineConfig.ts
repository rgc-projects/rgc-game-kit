import type {
  CloudProviderId,
  CloudSelection,
  ResolvedCloudSelection,
  ResolvedRgcTarget,
  RgcGameConfig,
} from './types.js';

/**
 * Type-safe helper for authoring `rgc.config.ts` in any game repository.
 */
export function defineRgcConfig(config: RgcGameConfig): RgcGameConfig {
  return config;
}

export function normalizeCloudSelection(selection?: CloudSelection): ResolvedCloudSelection {
  if (!selection || typeof selection === 'string') {
    const id: CloudProviderId = selection ?? 'local';
    return {
      save: id,
      remoteConfig: id,
      leaderboard: id,
      telemetry: id,
      providers: [id],
      isComposite: false,
    };
  }

  const save: CloudProviderId = selection.save ?? 'local';
  const remoteConfig: CloudProviderId = selection.remoteConfig ?? 'local';
  const leaderboard: CloudProviderId = selection.leaderboard ?? 'local';
  const telemetry: CloudProviderId = selection.telemetry ?? 'local';
  const providers = Array.from(new Set<CloudProviderId>([save, remoteConfig, leaderboard, telemetry]));

  return {
    save,
    remoteConfig,
    leaderboard,
    telemetry,
    providers,
    isComposite: providers.length > 1,
  };
}

export function resolveTargetConfig(config: RgcGameConfig, requestedTarget?: string): ResolvedRgcTarget {
  const targetNames = Object.keys(config.targets);
  if (targetNames.length === 0) {
    throw new Error(`[rgc-config] "${config.gameId}" defines no targets in rgc.config.`);
  }

  const targetName = requestedTarget || config.defaultTarget || targetNames[0]!;
  const target = config.targets[targetName];
  if (!target) {
    throw new Error(
      `[rgc-config] Unknown target "${targetName}" for "${config.gameId}". Available: ${targetNames.join(', ')}`,
    );
  }

  const shell = target.shell ?? (target.platform === 'wechat' ? 'minigame' : 'web');
  const cloud = normalizeCloudSelection(target.cloud);
  const orientation = target.orientation ?? config.orientation ?? 'landscape';

  const defaultMaxMB =
    target.platform === 'wechat' ? 4 : target.platform === 'taptap' ? 5 : 12;
  const defaultRelative = target.platform === 'taptap' || target.platform === 'wechat';

  return {
    gameId: config.gameId,
    displayName: config.displayName ?? config.gameId,
    targetName,
    shell,
    platform: target.platform,
    cloud,
    appId: target.appId ?? '',
    orientation,
    ads: target.ads ?? {},
    cloudOptions: target.cloudOptions ?? {},
    defaultRemoteConfig: target.defaultRemoteConfig ?? {},
    gate: {
      maxBundleMB: target.gate?.maxBundleMB ?? defaultMaxMB,
      requireRelativeBase: target.gate?.requireRelativeBase ?? defaultRelative,
      extraForbiddenTokens: target.gate?.extraForbiddenTokens ?? [],
      excludeDirs: target.gate?.excludeDirs ?? (target.platform === 'taptap' ? ['official'] : []),
      zipFileName: target.gate?.zipFileName ?? '',
    },
    entry: target.entry ?? config.shells?.[shell],
  };
}
