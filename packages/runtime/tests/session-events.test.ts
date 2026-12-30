import { describe, expect, it } from "vitest";
import { SessionEvents } from "../src/bridge/session-events.js";
import { EVENT_BUFFER_LIMIT } from "../src/constants.js";

describe("SessionEvents", () => {
  it("preserves focus session continuity across other sessions' delta evictions", async () => {
    const events = new SessionEvents();
    const initial = events.emit({
      type: "session_status",
      sessionId: "focus",
      status: "running",
    });

    // Flood the ring buffer with background deltas so `initial` leaves the main ring buffer.
    for (let i = 0; i < EVENT_BUFFER_LIMIT + 10; i += 1) {
      events.emit({
        type: "text_delta",
        sessionId: "background",
        turnId: "t-bg",
        delta: "x",
      });
    }
    const control = events.emit({
      type: "session_status",
      sessionId: "focus",
      status: "idle",
    });

    const controller = new AbortController();
    const received: number[] = [];
    const seenTypes: string[] = [];
    const iter = events.subscribe(initial.seq, controller.signal, "focus");
    const first = await iter.next();
    controller.abort();

    expect(first.value?.type).not.toBe("resync_required");
    // Collect synchronously with a fresh subscriber to verify control replay + live tail.
    const c2 = new AbortController();
    for await (const ev of events.subscribe(initial.seq, c2.signal, "focus")) {
      seenTypes.push(ev.type);
      received.push(ev.seq);
      if (ev.seq >= control.seq) {
        c2.abort();
        break;
      }
    }
    expect(seenTypes).not.toContain("resync_required");
    expect(received.at(-1)).toBe(control.seq);
  });

  it("requests resync when the focused session's own deltas were evicted", async () => {
    const events = new SessionEvents();
    const evicted = events.emit({
      type: "text_delta",
      sessionId: "focus",
      turnId: "t-1",
      delta: "first",
    });
    for (let i = 0; i < EVENT_BUFFER_LIMIT + 5; i += 1) {
      events.emit({
        type: "text_delta",
        sessionId: "background",
        turnId: "t-bg",
        delta: "y",
      });
    }

    const controller = new AbortController();
    const iter = events.subscribe(evicted.seq - 1, controller.signal, "focus");
    const first = await iter.next();
    controller.abort();
    expect(first.value?.type).toBe("resync_required");
  });

  it("clears evicted delta tracking when a session is deleted", async () => {
    const events = new SessionEvents();
    events.emit({
      type: "text_delta",
      sessionId: "ephemeral",
      turnId: "t-1",
      delta: "bye",
    });
    for (let i = 0; i < EVENT_BUFFER_LIMIT + 5; i += 1) {
      events.emit({
        type: "text_delta",
        sessionId: "other",
        turnId: "t-o",
        delta: "z",
      });
    }
    const deleted = events.emit({
      type: "session_deleted",
      sessionId: "ephemeral",
    });

    const controller = new AbortController();
    const iter = events.subscribe(deleted.seq - 1, controller.signal, "ephemeral");
    const first = await iter.next();
    controller.abort();
    expect(first.value?.type).toBe("session_deleted");
  });
});
