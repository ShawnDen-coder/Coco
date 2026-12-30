import { describe, expect, it } from "vitest";
import { EventStream } from "../src/event-stream.js";

type TestEvent = { seq: number; ts: string; type: string; value?: string };

describe("EventStream", () => {
  it("replays missed events and emits resync_required when buffer overflows", async () => {
    const stream = new EventStream<TestEvent>({
      limit: 2,
      createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
    });

    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "1" }));
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "2" }));
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "3" }));

    const abort = new AbortController();
    const resyncEvents: TestEvent[] = [];
    for await (const ev of stream.subscribe(0, abort.signal)) {
      resyncEvents.push(ev);
      abort.abort();
    }
    expect(resyncEvents[0]?.type).toBe("resync_required");
    expect(resyncEvents[0]?.seq).toBe(3);

    const abort2 = new AbortController();
    const replay: TestEvent[] = [];
    for await (const ev of stream.subscribe(1, abort2.signal)) {
      replay.push(ev);
      if (replay.length === 2) abort2.abort();
    }
    expect(replay.map((e) => e.value)).toEqual(["2", "3"]);
  });

  it("keeps seq strictly monotonic across clearBuffer()", async () => {
    const stream = new EventStream<TestEvent>({
      limit: 10,
      createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
    });

    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "old" }));
    const abort = new AbortController();
    const received: TestEvent[] = [];
    const sub = (async () => {
      for await (const ev of stream.subscribe(1, abort.signal)) {
        received.push(ev);
        if (received.length === 1) abort.abort();
      }
    })();

    stream.clearBuffer();
    stream.emit((seq, ts) => ({ seq, ts, type: "reset" }));
    await sub;

    expect(received[0]?.type).toBe("reset");
    expect(received[0]?.seq).toBe(2);
  });

  it("emits resync_required when subscriber cursor is ahead of server seq or queue overflows", async () => {
    const stream = new EventStream<TestEvent>({
      limit: 5,
      maxQueueSize: 2,
      createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
    });

    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "1" }));
    const aheadAbort = new AbortController();
    const ahead: TestEvent[] = [];
    for await (const ev of stream.subscribe(99, aheadAbort.signal)) {
      ahead.push(ev);
      aheadAbort.abort();
    }
    expect(ahead[0]?.type).toBe("resync_required");

    const slowAbort = new AbortController();
    const iter = stream.subscribe(1, slowAbort.signal);
    const firstPromise = iter.next();
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "2" }));
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "3" }));
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "4" }));
    // Emit additional events while resyncPending is true before the consumer drains it.
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "5" }));
    stream.emit((seq, ts) => ({ seq, ts, type: "msg", value: "6" }));
    const first = await firstPromise;
    slowAbort.abort();
    expect(first.value?.type).toBe("resync_required");
    expect(first.value?.seq).toBe(stream.lastSeq);
  });
});
