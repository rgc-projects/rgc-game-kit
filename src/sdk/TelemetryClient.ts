import type { ICloudProvider, TelemetryEvent } from './types.js';

export interface TelemetryClientOptions {
  gameId: string;
  targetName?: string;
  cloud: ICloudProvider;
  getPlayerId?: () => string;
  maxRingBuffer?: number;
  flushBatchSize?: number;
}

/**
 * Lightweight funnel telemetry & global crash catcher with ring-buffer history
 * and safe async batch flushing to whichever ICloudProvider is active.
 */
export class TelemetryClient {
  private readonly gameId: string;
  private readonly targetName?: string;
  private readonly cloud: ICloudProvider;
  private readonly getPlayerId?: () => string;
  private readonly maxRingBuffer: number;
  private readonly flushBatchSize: number;

  private readonly recent: TelemetryEvent[] = [];
  private readonly pendingQueue: TelemetryEvent[] = [];
  private flushing = false;
  private failureBackoffUntilMs = 0;
  private globalHandlersInstalled = false;

  constructor(options: TelemetryClientOptions) {
    this.gameId = options.gameId;
    this.targetName = options.targetName;
    this.cloud = options.cloud;
    this.getPlayerId = options.getPlayerId;
    this.maxRingBuffer = options.maxRingBuffer ?? 200;
    this.flushBatchSize = options.flushBatchSize ?? 20;
  }

  installGlobalHandlers(): void {
    if (this.globalHandlersInstalled || typeof window === 'undefined') return;
    this.globalHandlersInstalled = true;
    window.addEventListener('error', (e) => {
      this.track('runtime_error', {
        message: e.message,
        filename: e.filename,
        lineno: e.lineno,
      });
    });
    window.addEventListener('unhandledrejection', (e) => {
      this.track('unhandled_rejection', { reason: String(e.reason) });
    });
  }

  track(name: string, data?: Record<string, unknown>): void {
    const evt: TelemetryEvent = {
      name,
      ts: Date.now(),
      gameId: this.gameId,
      target: this.targetName,
      playerId: this.getPlayerId?.(),
      data,
    };
    this.recent.push(evt);
    if (this.recent.length > this.maxRingBuffer) {
      this.recent.shift();
    }
    if (this.cloud.telemetry) {
      this.pendingQueue.push(evt);
      if (this.pendingQueue.length >= this.flushBatchSize && Date.now() >= this.failureBackoffUntilMs) {
        void this.flush();
      }
    }
  }

  async flush(): Promise<boolean> {
    if (!this.cloud.telemetry || this.flushing || this.pendingQueue.length === 0) {
      return false;
    }
    if (Date.now() < this.failureBackoffUntilMs) {
      return false;
    }
    this.flushing = true;
    const batch = this.pendingQueue.splice(0, this.flushBatchSize);
    try {
      const ok = await this.cloud.telemetry.flush(batch);
      if (ok) {
        this.failureBackoffUntilMs = 0;
      } else {
        this.failureBackoffUntilMs = Date.now() + 60_000;
        // Re-queue up to maxRingBuffer to avoid unbounded memory growth offline
        this.pendingQueue.unshift(...batch);
        if (this.pendingQueue.length > this.maxRingBuffer) {
          this.pendingQueue.length = this.maxRingBuffer;
        }
      }
      return ok;
    } catch {
      this.failureBackoffUntilMs = Date.now() + 60_000;
      return false;
    } finally {
      this.flushing = false;
    }
  }

  getRecent(): readonly TelemetryEvent[] {
    return this.recent;
  }
}
