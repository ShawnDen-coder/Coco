import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { AppError } from "../errors.js";
import type { ProviderController } from "../providers.js";
import { type ActiveModel, ActiveModelSchema, ThinkingLevelSchema } from "../rpc/types.js";
import type { SessionSlot } from "./types.js";

const connectionEntry = "coco.model-connection";

function preferencePath(agentDir: string, purpose: "chat" | "title") {
  return join(agentDir, purpose === "chat" ? "coco-default-model.json" : "coco-title-model.json");
}
export function getDefaultModel(
  agentDir: string,
  purpose: "chat" | "title" = "chat",
): ActiveModel | null {
  const path = preferencePath(agentDir, purpose);
  if (!existsSync(path)) return null;
  try {
    return ActiveModelSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}
export function saveDefaultModel(
  agentDir: string,
  selection: ActiveModel | null,
  purpose: "chat" | "title" = "chat",
) {
  const path = preferencePath(agentDir, purpose);
  if (!selection) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(agentDir, { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(selection), { mode: 0o600, flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Read the original selection BEFORE createAgentSession resolves any SDK fallback.
export function initialSelection(
  manager: SessionManager,
  isNew: boolean,
  agentDir: string,
): ActiveModel | null {
  if (isNew) return getDefaultModel(agentDir);
  const { model, thinkingLevel } = manager.buildSessionContext();
  if (!model) return null;
  const binding = manager
    .getBranch()
    .findLast((e) => e.type === "custom" && e.customType === connectionEntry);
  const connectionId =
    binding?.type === "custom" && typeof binding.data === "string" ? binding.data : undefined;
  return { ...model, thinkingLevel, connectionId };
}
export function bindSelection(slot: SessionSlot, selection: ActiveModel) {
  slot.sessionManager.appendCustomEntry(connectionEntry, selection.connectionId);
  slot.selection = selection;
}
export function sameSelection(a: ActiveModel | null, b: ActiveModel | null) {
  return (
    a?.provider === b?.provider &&
    a?.modelId === b?.modelId &&
    a?.connectionId === b?.connectionId &&
    a?.thinkingLevel === b?.thinkingLevel
  );
}
export function requireSelection(providers: ProviderController, selection: ActiveModel | null) {
  if (!selection) throw new AppError("BAD_REQUEST", "请先选择模型。");
  const entry = providers
    .listModels()
    .find((m) => m.provider === selection.provider && m.modelId === selection.modelId);
  if (!entry) throw new AppError("NOT_FOUND", "模型不可用，请重新选择模型。");
  if (!entry.connectionId || selection.connectionId !== entry.connectionId)
    throw new AppError("CONFLICT", "连接已变更，请重新选择模型并确认计费来源。");
  if (entry.unavailableReason) throw new AppError("CONFLICT", entry.unavailableReason);
  if (selection.thinkingLevel !== undefined) {
    const level = ThinkingLevelSchema.safeParse(selection.thinkingLevel);
    if (!level.success || !entry.thinkingLevels.includes(level.data))
      throw new AppError("BAD_REQUEST", "该模型不支持此推理强度。");
  }
  return entry;
}
export function busy(slot: SessionSlot) {
  return (
    slot.status !== "idle" ||
    slot.startingSince !== undefined ||
    slot.session.isStreaming ||
    slot.queuedMessages.length > 0 ||
    slot.approval.getPending().length > 0 ||
    slot.pendingUiApprovals.size > 0
  );
}
