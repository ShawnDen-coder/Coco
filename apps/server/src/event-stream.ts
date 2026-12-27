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
  private readonly createResync: (seq: number, ts: string) => T;
  private seq = 0;

  constructor(options: { limit: number; createResync: (seq: number, ts: string) => T }) {
    this.limit = options.limit;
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
    const baselineSeq = this.seq;
    const oldestSeq = this.buffer[0]?.seq ?? baselineSeq + 1;

    if (afterSeq !== undefined && afterSeq < oldestSeq - 1) {
      yield this.createResync(baselineSeq, new Date().toISOString());
    } else if (afterSeq !== undefined) {
      for (const ev of this.buffer) {
        if (ev.seq > afterSeq) yield ev;
      }
    }

    const queue: T[] = [];
    let notify: (() => void) | null = null;

    const wake = () => {
      if (notify) {
        const fn = notify;
        notify = null;
        fn();
      }
    };

    const listener = (ev: T) => {
      if (ev.seq <= baselineSeq) return;
      queue.push(ev);
      wake();
    };

    this.listeners.add(listener);
    signal?.addEventListener("abort", wake, { once: true });

    try {
      while (!signal?.aborted) {
        while (queue.length > 0) {
          const item = queue.shift();
          if (item) yield item;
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
