import { describe, expect, it } from 'vitest';
import {
  createMigrationPipeline,
  decodeSaveCode,
  encodeSaveCode,
  FixedStepAccumulator,
  ObjectPool,
  SeededRng,
  TypedEventBus,
  type VersionedSave,
} from '../src/core/index.js';

describe('core primitives', () => {
  it('TypedEventBus supports on, once, off, and safe unsubscribe during emit', () => {
    const bus = new TypedEventBus<{ hit: { dmg: number }; end: { won: boolean } }>();
    const log: number[] = [];
    const unsub = bus.on('hit', ({ dmg }) => {
      log.push(dmg);
      if (dmg === 10) unsub();
    });
    bus.once('hit', ({ dmg }) => log.push(dmg * 100));

    bus.emit('hit', { dmg: 10 });
    bus.emit('hit', { dmg: 20 });
    expect(log).toEqual([10, 1000]);
    expect(bus.listenerCount('hit')).toBe(0);
  });

  it('FixedStepAccumulator never deadlocks on 120Hz sub-frames (< 1/60s)', () => {
    const stepper = new FixedStepAccumulator(1 / 60, 6);
    let ticks = 0;
    // Simulate 120Hz display (8.333ms frames): every 2 frames must advance 1 logic tick
    for (let i = 0; i < 12; i++) {
      stepper.advance(1 / 120, () => {
        ticks++;
      });
    }
    expect(ticks).toBe(6);
  });

  it('SeededRng is deterministic for identical seeds and forks cleanly', () => {
    const a = new SeededRng('daily-2026-12-11');
    const b = new SeededRng('daily-2026-12-11');
    const seqA = Array.from({ length: 5 }, () => a.int(1, 100));
    const seqB = Array.from({ length: 5 }, () => b.int(1, 100));
    expect(seqA).toEqual(seqB);
    expect(a.fork('loot').next()).toBe(b.fork('loot').next());
  });

  it('ObjectPool reuses released objects up to maxSize', () => {
    let created = 0;
    const pool = new ObjectPool({
      create: () => ({ id: ++created, active: true }),
      reset: (item) => {
        item.active = false;
      },
      initialSize: 2,
      maxSize: 2,
    });
    const x = pool.acquire();
    const y = pool.acquire();
    const z = pool.acquire();
    expect(pool.totalAllocated).toBe(3);
    pool.release(x);
    pool.release(y);
    pool.release(z); // dropped beyond maxSize
    expect(pool.available).toBe(2);
    const reused = pool.acquire();
    expect(reused.active).toBe(false);
  });

  it('createMigrationPipeline upgrades V1 -> V2 and sanitizes corrupt data', () => {
    interface SaveV2 extends VersionedSave {
      schemaVersion: 2;
      coins: number;
      gems: number;
    }
    const migrate = createMigrationPipeline<SaveV2>({
      currentVersion: 2,
      createDefault: () => ({ schemaVersion: 2, coins: 10, gems: 0 }),
      migrations: {
        1: (raw) => ({ ...raw, gems: Number(raw.gold ?? 0) * 2 }),
      },
      sanitize: (raw, d) => ({
        schemaVersion: 2,
        coins: typeof raw.coins === 'number' && Number.isFinite(raw.coins) ? Math.max(0, raw.coins) : d.coins,
        gems: typeof raw.gems === 'number' && Number.isFinite(raw.gems) ? Math.max(0, raw.gems) : d.gems,
      }),
    });

    expect(migrate({ schemaVersion: 1, coins: 50, gold: 3 })).toEqual({
      schemaVersion: 2,
      coins: 50,
      gems: 6,
    });
    expect(migrate('corrupt')).toEqual({ schemaVersion: 2, coins: 10, gems: 0 });
  });

  it('encodeSaveCode / decodeSaveCode detects tampering and supports UTF-8', () => {
    const original = { schemaVersion: 1, name: '猫刃突围', score: 9999 };
    const code = encodeSaveCode(original, 'CBB1');
    expect(decodeSaveCode(code, { expectedPrefix: 'CBB1' })).toEqual(original);
    // Corrupt checksum
    const parts = code.split(':');
    const tampered = `${parts[0]}:00000000:${parts[2]}`;
    expect(decodeSaveCode(tampered, { expectedPrefix: 'CBB1' })).toBeNull();
  });
});
