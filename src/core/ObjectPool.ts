/**
 * Bounded reusable object pool to minimize GC stalls for high-frequency
 * particles, projectiles, and floating combat text.
 */
export interface ObjectPoolOptions<T> {
  create: () => T;
  reset?: (item: T) => void;
  initialSize?: number;
  maxSize?: number;
}

export class ObjectPool<T> {
  private readonly freeList: T[] = [];
  private readonly createFn: () => T;
  private readonly resetFn?: (item: T) => void;
  private readonly maxSize: number;
  private allocated = 0;

  constructor(options: ObjectPoolOptions<T>) {
    this.createFn = options.create;
    this.resetFn = options.reset;
    this.maxSize = Math.max(1, options.maxSize ?? 512);
    const prewarm = Math.min(this.maxSize, Math.max(0, options.initialSize ?? 0));
    for (let i = 0; i < prewarm; i++) {
      this.freeList.push(this.createFn());
      this.allocated++;
    }
  }

  acquire(): T {
    const existing = this.freeList.pop();
    if (existing !== undefined) {
      return existing;
    }
    this.allocated++;
    return this.createFn();
  }

  release(item: T): void {
    this.resetFn?.(item);
    if (this.freeList.length < this.maxSize) {
      this.freeList.push(item);
    }
  }

  get available(): number {
    return this.freeList.length;
  }

  get totalAllocated(): number {
    return this.allocated;
  }

  clear(): void {
    this.freeList.length = 0;
  }
}
