import { CONTROL_BUFFER_LIMIT, EVENT_BUFFER_LIMIT } from "../constants.js";
import { EventStream } from "../event-stream.js";
import type { CocoEvent } from "../rpc/types.js";
import { isDeltaEventType } from "./event-mapper.js";
import type { RawEventPayload } from "./types.js";

export class SessionEvents {
  private readonly events = new EventStream<CocoEvent>({
    limit: EVENT_BUFFER_LIMIT,
    createResync: (seq, ts) => ({ seq, ts, type: "resync_required" }),
  });
  private readonly controlEvents: CocoEvent[] = [];
  private readonly eventRingMeta: Array<{ seq: number; sessionId?: string; isDelta: boolean }> = [];
  private readonly evictedLastDeltaSeqBySession = new Map<string, number>();

  get lastSeq() {
    return this.events.lastSeq;
  }
  emit(payload: RawEventPayload): CocoEvent {
    const event = this.events.emit((seq, ts) => ({ ...payload, seq, ts }) as CocoEvent);
    const isDelta = isDeltaEventType(event.type);
    if (!isDelta) {
      this.controlEvents.push(event);
      if (this.controlEvents.length > CONTROL_BUFFER_LIMIT) {
        this.controlEvents.shift();
      }
    }
    this.eventRingMeta.push({ seq: event.seq, sessionId: event.sessionId, isDelta });
    if (this.eventRingMeta.length > EVENT_BUFFER_LIMIT) {
      const evicted = this.eventRingMeta.shift();
      if (evicted?.isDelta && evicted.sessionId) {
        this.evictedLastDeltaSeqBySession.set(evicted.sessionId, evicted.seq);
      }
    }
    if (event.type === "session_deleted") this.evictedLastDeltaSeqBySession.delete(event.sessionId);
    return event;
  }

  async *subscribe(
    afterSeq: number | undefined,
    signal?: AbortSignal,
    focusSessionId?: string,
  ): AsyncGenerator<CocoEvent> {
    if (afterSeq !== undefined && focusSessionId) {
      const oldestEventSeq = this.eventRingMeta[0]?.seq ?? this.events.lastSeq + 1;
      const oldestControlSeq = this.controlEvents[0]?.seq ?? this.events.lastSeq + 1;
      const evictedFocusDelta = this.evictedLastDeltaSeqBySession.get(focusSessionId) ?? 0;

      if (
        afterSeq < oldestEventSeq - 1 &&
        afterSeq >= evictedFocusDelta &&
        afterSeq >= oldestControlSeq - 1
      ) {
        for (const ev of this.controlEvents) {
          if (ev.seq > afterSeq && ev.seq < oldestEventSeq) {
            yield ev;
          }
        }
        yield* this.events.subscribe(oldestEventSeq - 1, signal);
        return;
      }
    }
    yield* this.events.subscribe(afterSeq, signal);
  }
}
