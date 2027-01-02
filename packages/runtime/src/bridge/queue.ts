import { randomUUID } from "node:crypto";
import { REQUEST_ID_LIMIT } from "../constants.js";
import {
  encodeMessageQuotesMarker,
  encodeUiActionMarker,
  formatMessageQuotesPrompt,
  parseUserMessageMarkers,
  stripMessageMarkers,
  stripMessageQuotesPromptBlock,
} from "../messages.js";
import type {
  RemoveQueuedResult,
  ReorderQueuedResult,
  SendResult,
  UpdateQueuedResult,
  WithdrawQueuedResult,
} from "../rpc/types.js";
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
      const parsed = parseUserMessageMarkers(promptText);
      slot.queuedMessages.push({
        id: randomUUID(),
        text: parsed.text,
        promptText,
        mode,
        paused: true,
        createdAt: ts,
        uiAction: parsed.uiAction,
        quotes: parsed.quotes,
        model: slot.selection ?? undefined,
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

function buildUpdatedPromptText(item: TrackedQueuedMessage, cleanText: string): string {
  const uiMarker = item.uiAction ? encodeUiActionMarker(item.uiAction) : "";
  const quotesMarker = item.quotes?.length ? encodeMessageQuotesMarker(item.quotes) : "";
  const quotesBlock = item.quotes?.length ? formatMessageQuotesPrompt(item.quotes) : "";
  return `${uiMarker}${quotesMarker}${cleanText}${quotesBlock}`;
}

async function syncLivePiQueue(slot: SessionSlot): Promise<void> {
  slot.isMutatingQueue = true;
  try {
    slot.session.clearQueue();
    for (const item of slot.queuedMessages) {
      if (item.paused) continue;
      if (item.mode === "steer") {
        await slot.session.steer(item.promptText);
      } else {
        await slot.session.followUp(item.promptText);
      }
    }
  } finally {
    slot.isMutatingQueue = false;
  }
}

export async function reorderSlotQueued(
  slot: SessionSlot,
  itemId: string,
  targetIndex: number,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): Promise<ReorderQueuedResult> {
  return withQueueLock(slot, async () => {
    const fromIdx = slot.queuedMessages.findIndex((item) => item.id === itemId);
    if (fromIdx === -1) return { ok: false, outcome: "not_found" };
    const clampedTarget = Math.max(0, Math.min(slot.queuedMessages.length - 1, targetIndex));
    if (fromIdx === clampedTarget) return { ok: true, outcome: "reordered" };

    const target = slot.queuedMessages[fromIdx];
    if (!target) return { ok: false, outcome: "not_found" };

    if (!target.paused && slot.session.isStreaming) {
      const live = slot.session.clearQueue();
      const bucket = target.mode === "steer" ? live.steering : live.followUp;
      const present = bucket.includes(target.promptText);
      if (!present) {
        // Already consumed by Pi — re-enqueue remaining live items without losing order.
        slot.isMutatingQueue = true;
        try {
          for (const p of live.steering) await slot.session.steer(p);
          for (const p of live.followUp) await slot.session.followUp(p);
        } finally {
          slot.isMutatingQueue = false;
        }
        return { ok: false, outcome: "already_started" };
      }
    }

    const [moved] = slot.queuedMessages.splice(fromIdx, 1);
    if (!moved) return { ok: false, outcome: "not_found" };
    slot.queuedMessages.splice(clampedTarget, 0, moved);

    if (slot.session.isStreaming && slot.queuedMessages.some((item) => !item.paused)) {
      await syncLivePiQueue(slot);
    }

    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return { ok: true, outcome: "reordered" };
  });
}

export async function updateSlotQueued(
  slot: SessionSlot,
  itemId: string,
  nextText: string,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): Promise<UpdateQueuedResult> {
  return withQueueLock(slot, async () => {
    const idx = slot.queuedMessages.findIndex((item) => item.id === itemId);
    if (idx === -1) return { ok: false, outcome: "not_found" };
    const target = slot.queuedMessages[idx];
    if (!target) return { ok: false, outcome: "not_found" };

    const clean = stripMessageQuotesPromptBlock(stripMessageMarkers(nextText)).trim();
    if (!clean) return { ok: false, outcome: "not_found" };

    const nextPrompt = buildUpdatedPromptText(target, clean);

    if (!target.paused && slot.session.isStreaming) {
      slot.isMutatingQueue = true;
      try {
        const cleared = slot.session.clearQueue();
        const bucket = target.mode === "steer" ? cleared.steering : cleared.followUp;
        const samePromptIndices = slot.queuedMessages
          .map((item, i) =>
            !item.paused && item.mode === target.mode && item.promptText === target.promptText
              ? i
              : -1,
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
        if (bucketIdx === -1) bucketIdx = bucket.indexOf(target.promptText);

        if (bucketIdx === -1) {
          for (const p of cleared.steering) await slot.session.steer(p);
          for (const p of cleared.followUp) await slot.session.followUp(p);
          return { ok: false, outcome: "already_started" };
        }

        bucket[bucketIdx] = nextPrompt;
        target.text = clean;
        target.promptText = nextPrompt;
        target.updatedAt = nowIso();

        for (const p of cleared.steering) await slot.session.steer(p);
        for (const p of cleared.followUp) await slot.session.followUp(p);
      } finally {
        slot.isMutatingQueue = false;
      }
    } else {
      target.text = clean;
      target.promptText = nextPrompt;
      target.updatedAt = nowIso();
    }

    onChanged.emitQueueUpdated(slot);
    onChanged.emitSessionUpdated(slot);
    return { ok: true, outcome: "updated", item: toQueuedDto(target) };
  });
}

export async function removeSlotQueued(
  slot: SessionSlot,
  itemId: string,
  onChanged: {
    emitQueueUpdated(slot: SessionSlot): void;
    emitSessionUpdated(slot: SessionSlot): void;
  },
): Promise<RemoveQueuedResult> {
  const res = await withdrawSlotQueued(slot, itemId, onChanged);
  if (res.ok) return { ok: true, outcome: "removed" };
  return {
    ok: false,
    outcome: res.outcome === "already_started" ? "already_started" : "not_found",
  };
}
