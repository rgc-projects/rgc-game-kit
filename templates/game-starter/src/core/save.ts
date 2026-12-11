import { createMigrationPipeline, type VersionedSave } from '@rgc/game-kit/core';

export interface GameSaveV1 extends VersionedSave {
  schemaVersion: 1;
  bestScore: number;
  coins: number;
  totalRuns: number;
}

export function createDefaultSave(): GameSaveV1 {
  return {
    schemaVersion: 1,
    bestScore: 0,
    coins: 0,
    totalRuns: 0,
  };
}

export const migrateGameSave = createMigrationPipeline<GameSaveV1>({
  currentVersion: 1,
  createDefault: createDefaultSave,
  sanitize: (raw, defaults) => ({
    schemaVersion: 1,
    bestScore:
      typeof raw.bestScore === 'number' && Number.isFinite(raw.bestScore)
        ? Math.max(0, Math.floor(raw.bestScore))
        : defaults.bestScore,
    coins:
      typeof raw.coins === 'number' && Number.isFinite(raw.coins)
        ? Math.max(0, Math.floor(raw.coins))
        : defaults.coins,
    totalRuns:
      typeof raw.totalRuns === 'number' && Number.isFinite(raw.totalRuns)
        ? Math.max(0, Math.floor(raw.totalRuns))
        : defaults.totalRuns,
  }),
});
