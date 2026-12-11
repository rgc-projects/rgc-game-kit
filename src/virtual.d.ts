/// <reference types="vite/client" />

declare module 'virtual:rgc-sdk' {
  import type { RgcGameSdk } from '@rgc/game-kit/sdk';
  import type { ResolvedRgcTarget } from '@rgc/game-kit/config';

  /**
   * Compile-time assembled SDK singleton bound ONLY to the active build target's
   * platform adapter and cloud provider(s). Unselected adapters/clouds are 100%
   * eliminated by Vite/Rollup tree-shaking.
   */
  export const sdk: RgcGameSdk;

  /**
   * Active build target metadata resolved at compile time from rgc.config.
   */
  export const targetMeta: ResolvedRgcTarget;
}

declare const __RGC_GAME_ID__: string;
declare const __RGC_TARGET__: string;
declare const __RGC_SHELL__: string;
declare const __RGC_PLATFORM__: string;
declare const __RGC_CLOUD__: string;
