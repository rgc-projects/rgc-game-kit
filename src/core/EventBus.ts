/**
 * Strongly-typed, zero-DOM Event Bus for decoupling core gameplay systems
 * from rendering, audio, achievements, UI, and telemetry.
 */
export type EventListener<T> = (payload: T) => void;

export class TypedEventBus<TMap extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof TMap, Set<EventListener<unknown>>>();

  on<K extends keyof TMap>(event: K, listener: EventListener<TMap[K]>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as EventListener<unknown>);
    return () => {
      this.off(event, listener);
    };
  }

  once<K extends keyof TMap>(event: K, listener: EventListener<TMap[K]>): () => void {
    const wrapped: EventListener<TMap[K]> = (payload) => {
      this.off(event, wrapped);
      listener(payload);
    };
    return this.on(event, wrapped);
  }

  off<K extends keyof TMap>(event: K, listener: EventListener<TMap[K]>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(listener as EventListener<unknown>);
    if (set.size === 0) {
      this.listeners.delete(event);
    }
  }

  emit<K extends keyof TMap>(event: K, payload: TMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    // Snapshot prevents issues if a listener unsubscribes during emit
    for (const listener of [...set]) {
      (listener as EventListener<TMap[K]>)(payload);
    }
  }

  listenerCount<K extends keyof TMap>(event?: K): number {
    if (event !== undefined) {
      return this.listeners.get(event)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  clear(): void {
    this.listeners.clear();
  }
}
