import { describe, expect, it } from 'vitest';
import { GameEngine } from '../src/core/GameEngine';
import { migrateGameSave } from '../src/core/save';

describe('starter core', () => {
  it('runs deterministic logic steps without DOM', () => {
    const engine = new GameEngine();
    engine.startRun(42);
    expect(engine.update(1 / 30)).toBe(2);
    engine.awardPoints(150);
    expect(engine.score).toBe(150);
  });

  it('sanitizes corrupt save payloads safely', () => {
    const migrated = migrateGameSave({ bestScore: -99, coins: Number.NaN, totalRuns: 3.9 });
    expect(migrated).toEqual({ schemaVersion: 1, bestScore: 0, coins: 0, totalRuns: 3 });
  });
});
