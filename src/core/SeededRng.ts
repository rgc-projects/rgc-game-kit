/**
 * Deterministic PRNG (Mulberry32) for reproducible headless balance simulations,
 * replay verification, and daily challenges.
 */
export class SeededRng {
  private state: number;
  readonly initialSeed: number;

  constructor(seed: number | string = Date.now()) {
    const normalized = typeof seed === 'string' ? hashSeedString(seed) : seed >>> 0;
    this.initialSeed = normalized;
    this.state = normalized;
  }

  /** Uniform float in [0, 1). */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  chance(probability: number): boolean {
    if (probability <= 0) return false;
    if (probability >= 1) return true;
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    return items[Math.floor(this.next() * items.length)]!;
  }

  /** Derives an independent child RNG stream without mutating parent correlation. */
  fork(salt = ''): SeededRng {
    const derived = (Math.floor(this.next() * 0xffffffff) ^ hashSeedString(salt)) >>> 0;
    return new SeededRng(derived);
  }
}

export function hashSeedString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
