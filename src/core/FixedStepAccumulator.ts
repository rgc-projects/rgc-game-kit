/**
 * Fixed-step simulation accumulator decoupling deterministic logic ticks (e.g. 60Hz/120Hz)
 * from variable display refresh rates (60/90/120/144Hz).
 *
 * Iron rule: Only call `reset()` on explicit start/restart/exit lifecycle events,
 * NEVER inside the render loop when elapsed time is 0 (which deadlocks 90/120Hz displays).
 */
export class FixedStepAccumulator {
  private accumulator = 0;
  readonly fixedDt: number;
  readonly maxSubsteps: number;
  readonly maxFrameDt: number;

  constructor(fixedDt = 1 / 60, maxSubsteps = 6, maxFrameDt = 0.05) {
    if (fixedDt <= 0 || !Number.isFinite(fixedDt)) {
      throw new RangeError(`fixedDt must be a positive finite number, got ${fixedDt}`);
    }
    this.fixedDt = fixedDt;
    this.maxSubsteps = Math.max(1, Math.floor(maxSubsteps));
    this.maxFrameDt = Math.max(fixedDt, maxFrameDt);
  }

  reset(): void {
    this.accumulator = 0;
  }

  /** Normalized interpolation factor [0, 1) for smooth rendering between logic ticks. */
  get alpha(): number {
    return Math.max(0, Math.min(1, this.accumulator / this.fixedDt));
  }

  advance(frameDtSec: number, onStep: (dt: number) => void): number {
    if (!Number.isFinite(frameDtSec) || frameDtSec <= 0) return 0;
    const clamped = Math.min(this.maxFrameDt, frameDtSec);
    this.accumulator += clamped;

    let steps = 0;
    while (this.accumulator + 1e-9 >= this.fixedDt && steps < this.maxSubsteps) {
      onStep(this.fixedDt);
      this.accumulator = Math.max(0, this.accumulator - this.fixedDt);
      steps++;
    }

    if (steps === this.maxSubsteps && this.accumulator > this.fixedDt * 2) {
      this.accumulator = this.fixedDt;
    }
    return steps;
  }
}
