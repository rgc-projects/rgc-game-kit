import { FixedStepAccumulator, SeededRng, TypedEventBus } from '@rgc/game-kit/core';

export interface CoreEventMap {
  'score:changed': { score: number; delta: number };
  'run:started': { seed: number };
  [key: string]: unknown;
}

/**
 * Pure, zero-DOM game kernel shared identically by both `shells/web` and `shells/minigame`.
 */
export class GameEngine {
  readonly events = new TypedEventBus<CoreEventMap>();
  readonly stepper = new FixedStepAccumulator(1 / 60);
  private rng = new SeededRng(1337);
  score = 0;
  elapsedSec = 0;

  startRun(seed = Date.now()): void {
    this.rng = new SeededRng(seed);
    this.stepper.reset();
    this.score = 0;
    this.elapsedSec = 0;
    this.events.emit('run:started', { seed: this.rng.initialSeed });
  }

  update(frameDtSec: number): number {
    return this.stepper.advance(frameDtSec, (dt) => {
      this.elapsedSec += dt;
    });
  }

  awardPoints(amount: number): void {
    const delta = Math.max(0, Math.floor(amount));
    if (delta <= 0) return;
    this.score += delta;
    this.events.emit('score:changed', { score: this.score, delta });
  }

  rollCrit(chance: number): boolean {
    return this.rng.chance(chance);
  }
}
