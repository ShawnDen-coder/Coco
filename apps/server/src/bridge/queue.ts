import { randomUUID } from "node:crypto";
import { REQUEST_ID_LIMIT } from "../constants.js";
import { stripUiActionMarker } from "../messages.js";
import type { SendResult, WithdrawQueuedResult } from "../rpc/types.js";
import { nowIso } from "../utils.js";
import { toQueuedDto } from "./event-mapper.js";
import type { SessionSlot } from "./types.js";

export function getCachedRequest(slot: SessionSlot, id?: string): SendResult | undefined {
  if (!id) return undefined;
  return slot.seenRequests.get(id);
}

export function cacheRequest(slot: SessionSlot, id: string | undefined, result: SendResult): void {
  if (!id) return;
  slot.seenRequests.set(id, result);
  if (slot.seenRequests.size > REQUEST_ID_LIMIT) {
    const oldest = slot.seenRequests.keys().next().value;
    if (oldest) slot.seenRequests.delete(oldest);
  }
}

export function pauseSessionQueue(
  slot: SessionSlot,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): void {
  slot.isMutatingQueue = true;
  let cleared: { steering: string[]; followUp: string[] } = { steering: [], followUp: [] };
  try {
    cleared = slot.session.clearQueue();
  } finally {
    slot.isMutatingQueue = false;
  }

  const trackedPrompts = new Set(slot.queuedMessages.map((item) => item.promptText));
  for (const item of slot.queuedMessages) {
    item.paused = true;
  }

  const ts = nowIso();
  for (const promptText of cleared.steering) {
    if (trackedPrompts.has(promptText)) continue;
    slot.queuedMessages.push({
      id: randomUUID(),
      text: stripUiActionMarker(promptText),
      promptText,
      mode: "steer",
      paused: true,
      createdAt: ts,
    });
    trackedPrompts.add(promptText);
  }
  for (const promptText of cleared.followUp) {
    if (trackedPrompts.has(promptText)) continue;
    slot.queuedMessages.push({
      id: randomUUID(),
      text: stripUiActionMarker(promptText),
      promptText,
      mode: "follow_up",
      paused: true,
      createdAt: ts,
    });
    trackedPrompts.add(promptText);
  }

  if (
    slot.queuedMessages.length > 0 ||
    cleared.steering.length > 0 ||
    cleared.followUp.length > 0
  ) {
    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
  }
}

export async function withdrawSlotQueued(
  slot: SessionSlot,
  itemId: string,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): Promise<WithdrawQueuedResult> {
  const idx = slot.queuedMessages.findIndex((item) => item.id === itemId);
  if (idx === -1) {
    return { ok: false, outcome: "not_found" };
  }
  const target = slot.queuedMessages[idx];
  if (!target) {
    return { ok: false, outcome: "not_found" };
  }

  if (target.paused || !slot.session.isStreaming) {
    slot.queuedMessages.splice(idx, 1);
    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return { ok: true, outcome: "withdrawn", item: toQueuedDto(target) };
  }

  // Withdraw from Pi's live queue while preserving FIFO order for all remaining items.
  slot.isMutatingQueue = true;
  try {
    const cleared = slot.session.clearQueue();
    const bucket = target.mode === "steer" ? cleared.steering : cleared.followUp;
    const bucketIdx = bucket.indexOf(target.promptText);
    const removed = bucketIdx !== -1;
    if (removed) {
      bucket.splice(bucketIdx, 1);
      slot.queuedMessages.splice(idx, 1);
    }

    for (const p of cleared.steering) {
      await slot.session.steer(p);
    }
    for (const p of cleared.followUp) {
      await slot.session.followUp(p);
    }

    if (!removed) {
      return { ok: false, outcome: "already_started" };
    }

    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return { ok: true, outcome: "withdrawn", item: toQueuedDto(target) };
  } finally {
    slot.isMutatingQueue = false;
  }
}
