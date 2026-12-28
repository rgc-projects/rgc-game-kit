import path from 'node:path';
import type { Plugin, UserConfig } from 'vite';
import { resolveTargetConfig } from '../config/defineConfig.js';
import type { CloudProviderId, PlatformId, ResolvedRgcTarget, RgcGameConfig } from '../config/types.js';

export const VIRTUAL_SDK_ID = 'virtual:rgc-sdk';
const RESOLVED_VIRTUAL_SDK_ID = `\0${VIRTUAL_SDK_ID}`;

export interface RgcVitePluginOptions {
  /** Override target name (defaults to `process.env.RGC_TARGET ?? config.defaultTarget`). */
  target?: string;
}

function platformImportSpec(platform: PlatformId): { modulePath: string; factory: string; optionsExpr: string } {
  switch (platform) {
    case 'web':
      return {
        modulePath: '@rgc/game-kit/adapter/web',
        factory: 'createWebAdapter',
        optionsExpr: '{}',
      };
    case 'taptap':
      return {
        modulePath: '@rgc/game-kit/adapter/taptap',
        factory: 'createTapTapAdapter',
        optionsExpr: '({ allowWebMockFallback: Boolean(import.meta.env?.DEV) })',
      };
    case 'wechat':
      return {
        modulePath: '@rgc/game-kit/adapter/wechat',
        factory: 'createWeChatAdapter',
        optionsExpr: '{}',
      };
    case 'capacitor':
      return {
        modulePath: '@rgc/game-kit/adapter/capacitor',
        factory: 'createCapacitorAdapter',
        optionsExpr: '({ orientation: targetMeta.orientation })',
      };
  }
}

function cloudImportSpec(
  cloudId: CloudProviderId,
): { modulePath: string; factory: string; varName: string; optionsExpr: string } {
  switch (cloudId) {
    case 'local':
      return {
        modulePath: '@rgc/game-kit/cloud/local',
        factory: 'createLocalCloudProvider',
        varName: 'cloud_local',
        optionsExpr: '',
      };
    case 'taptap-cloud':
      return {
        modulePath: '@rgc/game-kit/cloud/taptap',
        factory: 'createTapTapCloudProvider',
        varName: 'cloud_taptap',
        optionsExpr: 'targetMeta.cloudOptions.taptap',
      };
    case 'wechat-cloud':
      return {
        modulePath: '@rgc/game-kit/cloud/wechat',
        factory: 'createWeChatCloudProvider',
        varName: 'cloud_wechat',
        optionsExpr: 'targetMeta.cloudOptions.wechat',
      };
    case 'custom-http':
      return {
        modulePath: '@rgc/game-kit/cloud/custom',
        factory: 'createCustomHttpCloudProvider',
        varName: 'cloud_custom',
        optionsExpr: "targetMeta.cloudOptions.custom ?? { endpoint: '' }",
      };
  }
}

/**
 * Generates the compile-time virtual ES module for `virtual:rgc-sdk`.
 * ONLY the active target's platform adapter and cloud provider(s) are imported,
 * guaranteeing 100% Rollup/Vite tree-shaking of all unselected platforms & clouds.
 */
export function generateVirtualSdkSource(target: ResolvedRgcTarget): string {
  const lines: string[] = [];
  const plat = platformImportSpec(target.platform);

  lines.push(`import { createGameSdk } from '@rgc/game-kit/sdk';`);
  lines.push(`import { ${plat.factory} } from '${plat.modulePath}';`);

  const varByCloudId = new Map<CloudProviderId, string>();
  for (const cloudId of target.cloud.providers) {
    const spec = cloudImportSpec(cloudId);
    lines.push(`import { ${spec.factory} } from '${spec.modulePath}';`);
    varByCloudId.set(cloudId, spec.varName);
  }

  if (target.cloud.isComposite) {
    lines.push(`import { createCompositeCloudProvider } from '@rgc/game-kit/cloud/composite';`);
  }

  lines.push('');
  lines.push(`export const targetMeta = ${JSON.stringify(target, null, 2)};`);
  lines.push('');
  lines.push(`const platformAdapter = ${plat.factory}(${plat.optionsExpr});`);

  for (const cloudId of target.cloud.providers) {
    const spec = cloudImportSpec(cloudId);
    lines.push(`const ${spec.varName} = ${spec.factory}(${spec.optionsExpr});`);
  }

  if (target.cloud.isComposite) {
    lines.push(`const cloudProvider = createCompositeCloudProvider({`);
    lines.push(`  save: ${varByCloudId.get(target.cloud.save)},`);
    lines.push(`  remoteConfig: ${varByCloudId.get(target.cloud.remoteConfig)},`);
    lines.push(`  leaderboard: ${varByCloudId.get(target.cloud.leaderboard)},`);
    lines.push(`  telemetry: ${varByCloudId.get(target.cloud.telemetry)},`);
    lines.push(`});`);
  } else {
    const onlyId = target.cloud.providers[0] ?? 'local';
    lines.push(`const cloudProvider = ${varByCloudId.get(onlyId)};`);
  }

  lines.push('');
  lines.push(`export const sdk = createGameSdk({`);
  lines.push(`  gameId: targetMeta.gameId,`);
  lines.push(`  displayName: targetMeta.displayName,`);
  lines.push(`  targetName: targetMeta.targetName,`);
  lines.push(`  platform: platformAdapter,`);
  lines.push(`  cloud: cloudProvider,`);
  lines.push(`  ads: targetMeta.ads,`);
  lines.push(`  defaultRemoteConfig: targetMeta.defaultRemoteConfig,`);
  lines.push(`  cloudAutoUploadCooldownMs: targetMeta.cloudOptions.taptap?.autoUploadCooldownMs,`);
  lines.push(`});`);

  return lines.join('\n');
}

/**
 * Vite plugin enabling compile-time multi-platform & multi-cloud builds from a single codebase.
 */
export function rgcGameVitePlugin(
  config: RgcGameConfig,
  options: RgcVitePluginOptions = {},
): Plugin {
  const requested = options.target ?? process.env.RGC_TARGET;
  const resolved = resolveTargetConfig(config, requested);

  return {
    name: 'rgc-game-kit-vite',
    enforce: 'pre',

    config(userConfig): UserConfig {
      const cloudLabel = resolved.cloud.isComposite
        ? `composite(${resolved.cloud.providers.join('+')})`
        : resolved.cloud.providers[0] ?? 'local';

      const patch: UserConfig = {
        define: {
          __RGC_GAME_ID__: JSON.stringify(resolved.gameId),
          __RGC_TARGET__: JSON.stringify(resolved.targetName),
          __RGC_SHELL__: JSON.stringify(resolved.shell),
          __RGC_PLATFORM__: JSON.stringify(resolved.platform),
          __RGC_CLOUD__: JSON.stringify(cloudLabel),
        },
      };

      if (resolved.gate.requireRelativeBase && userConfig.base === undefined) {
        patch.base = './';
      }

      // If target specifies a non-HTML shell entry (e.g. src/shells/minigame/game.ts), configure rollup input
      if (resolved.entry && !resolved.entry.endsWith('.html')) {
        const root = userConfig.root ?? process.cwd();
        const entryAbs = path.resolve(root, resolved.entry);
        patch.build = {
          rollupOptions: {
            input: entryAbs,
            output: {
              entryFileNames: 'game.js',
              chunkFileNames: 'chunks/[name]-[hash].js',
              assetFileNames: 'assets/[name]-[hash][extname]',
            },
          },
        };
      }

      return patch;
    },

    resolveId(id) {
      if (id === VIRTUAL_SDK_ID) {
        return RESOLVED_VIRTUAL_SDK_ID;
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_VIRTUAL_SDK_ID) {
        return generateVirtualSdkSource(resolved);
      }
      return null;
    },
  };
}
