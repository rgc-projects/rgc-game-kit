import { sdk } from 'virtual:rgc-sdk';
import { GameEngine } from '../../core/GameEngine';
import { createDefaultSave, migrateGameSave } from '../../core/save';

/**
 * DOM-free MiniGame shell entry (WeChat / Douyin MiniGame).
 * Reuses 100% of `src/core/` and `virtual:rgc-sdk` without pulling in any HTML/CSS UI code.
 */
async function bootstrapMiniGame(): Promise<void> {
  await sdk.init({ autoLogin: true });

  const localStore = sdk.storage.createLocalStore({
    createDefault: createDefaultSave,
    migrate: migrateGameSave,
  });
  const save = localStore.load();

  const engine = new GameEngine();
  engine.startRun();
  engine.awardPoints(save.bestScore > 0 ? 1 : 0);

  sdk.platform.signalGameReady();
}

void bootstrapMiniGame();
