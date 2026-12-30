import { randomUUID } from "node:crypto";
import { REQUEST_ID_LIMIT } from "../constants.js";
import { stripUiActionMarker } from "../messages.js";
import type { SendResult, WithdrawQueuedResult } from "../rpc/types.js";
import { nowIso } from "../utils.js";
import { toQueuedDto } from "./event-mapper.js";
import type { SessionSlot, TrackedQueuedMessage } from "./types.js";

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

export function withQueueLock<T>(slot: SessionSlot, fn: () => Promise<T> | T): Promise<T> {
  const run = slot.queueChain.then(fn, fn);
  slot.queueChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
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

  // Track occurrence counts of already-tracked prompts so duplicate user messages are preserved.
  const trackedCounts = new Map<string, number>();
  for (const item of slot.queuedMessages) {
    item.paused = true;
    trackedCounts.set(item.promptText, (trackedCounts.get(item.promptText) ?? 0) + 1);
  }

  const ts = nowIso();
  const appendUntracked = (items: string[], mode: "steer" | "follow_up") => {
    for (const promptText of items) {
      const remaining = trackedCounts.get(promptText) ?? 0;
      if (remaining > 0) {
        trackedCounts.set(promptText, remaining - 1);
        continue;
      }
      slot.queuedMessages.push({
        id: randomUUID(),
        text: stripUiActionMarker(promptText),
        promptText,
        mode,
        paused: true,
        createdAt: ts,
      });
    }
  };
  appendUntracked(cleared.steering, "steer");
  appendUntracked(cleared.followUp, "follow_up");

  if (
    slot.queuedMessages.length > 0 ||
    cleared.steering.length > 0 ||
    cleared.followUp.length > 0
  ) {
    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
  }
}

export async function withdrawSlotQueuedUnlocked(
  slot: SessionSlot,
  itemId: string,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): Promise<{ result: WithdrawQueuedResult; removedItem?: TrackedQueuedMessage }> {
  const idx = slot.queuedMessages.findIndex((item) => item.id === itemId);
  if (idx === -1) {
    return { result: { ok: false, outcome: "not_found" } };
  }
  const target = slot.queuedMessages[idx];
  if (!target) {
    return { result: { ok: false, outcome: "not_found" } };
  }

  if (target.paused || !slot.session.isStreaming) {
    slot.queuedMessages.splice(idx, 1);
    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return {
      result: { ok: true, outcome: "withdrawn", item: toQueuedDto(target) },
      removedItem: target,
    };
  }

  // Withdraw from Pi's live queue while preserving FIFO order and duplicate occurrence alignment.
  slot.isMutatingQueue = true;
  try {
    const cleared = slot.session.clearQueue();
    const bucket = target.mode === "steer" ? cleared.steering : cleared.followUp;
    const samePromptIndices = slot.queuedMessages
      .map((item, i) =>
        !item.paused && item.mode === target.mode && item.promptText === target.promptText ? i : -1,
      )
      .filter((i) => i !== -1);
    const nth = Math.max(0, samePromptIndices.indexOf(idx));
    let seen = 0;
    let bucketIdx = -1;
    for (let i = 0; i < bucket.length; i += 1) {
      if (bucket[i] === target.promptText) {
        if (seen === nth) {
          bucketIdx = i;
          break;
        }
        seen += 1;
      }
    }
    if (bucketIdx === -1) {
      bucketIdx = bucket.indexOf(target.promptText);
    }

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
      return { result: { ok: false, outcome: "already_started" } };
    }

    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return {
      result: { ok: true, outcome: "withdrawn", item: toQueuedDto(target) },
      removedItem: target,
    };
  } finally {
    slot.isMutatingQueue = false;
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
  return withQueueLock(slot, async () => {
    const { result } = await withdrawSlotQueuedUnlocked(slot, itemId, onChanged);
    return result;
  });
}
