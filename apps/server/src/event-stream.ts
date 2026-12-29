export interface SequencedEvent {
  seq: number;
  ts: string;
}

/**
 * Bounded ring buffer + live pub/sub stream with strictly monotonic `seq`.
 * Call `clearBuffer()` on session reset without resetting `seq` so already-connected
 * subscribers never drop reset or subsequent events.
 */
export class EventStream<T extends SequencedEvent> {
  private readonly buffer: T[] = [];
  private readonly listeners = new Set<(event: T) => void>();
  private readonly limit: number;
  private readonly maxQueueSize: number;
  private readonly createResync: (seq: number, ts: string) => T;
  private seq = 0;

  constructor(options: {
    limit: number;
    maxQueueSize?: number;
    createResync: (seq: number, ts: string) => T;
  }) {
    this.limit = options.limit;
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? Math.max(options.limit, 1_000));
    this.createResync = options.createResync;
  }

  get lastSeq(): number {
    return this.seq;
  }

  emit(makeEvent: (seq: number, ts: string) => T): T {
    const event = makeEvent(++this.seq, new Date().toISOString());
    this.buffer.push(event);
    if (this.buffer.length > this.limit) {
      this.buffer.shift();
    }
    for (const listener of this.listeners) {
      listener(event);
    }
    return event;
  }

  clearBuffer(): void {
    this.buffer.length = 0;
  }

  async *subscribe(afterSeq: number | undefined, signal?: AbortSignal): AsyncGenerator<T> {
    if (signal?.aborted) return;

    const baselineSeq = this.seq;
    const oldestSeq = this.buffer[0]?.seq ?? baselineSeq + 1;

    // Seed initial replay/resync synchronously and attach the live listener BEFORE
    // the first `yield` so events emitted across microtask boundaries are never lost.
    const queue: T[] = [];
    let notify: (() => void) | null = null;
    let resyncPending = false;

    if (afterSeq !== undefined && (afterSeq < oldestSeq - 1 || afterSeq > baselineSeq)) {
      queue.push(this.createResync(baselineSeq, new Date().toISOString()));
      resyncPending = true;
    } else if (afterSeq !== undefined) {
      for (const ev of this.buffer) {
        if (ev.seq > afterSeq) queue.push(ev);
      }
    }

    const wake = () => {
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };

    const listener = (ev: T) => {
      if (ev.seq <= baselineSeq) return;
      if (queue.length >= this.maxQueueSize) {
        // Bound memory for stalled/slow subscribers by collapsing backlog into resync.
        if (!resyncPending) {
          queue.length = 0;
          queue.push(this.createResync(this.seq, new Date().toISOString()));
          resyncPending = true;
        }
        wake();
        return;
      }
      queue.push(ev);
      wake();
    };

    this.listeners.add(listener);
    signal?.addEventListener("abort", wake, { once: true });

    try {
      while (!signal?.aborted) {
        while (queue.length > 0) {
          const item = queue.shift();
          if (item) {
            if (resyncPending && queue.length === 0) {
              resyncPending = false;
            }
            yield item;
          }
        }
        if (signal?.aborted) break;
        await new Promise<void>((resolve) => {
          notify = resolve;
        });
      }
    } finally {
      this.listeners.delete(listener);
      signal?.removeEventListener("abort", wake);
    }
  }
}
