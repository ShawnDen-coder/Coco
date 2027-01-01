import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Overlay, OverlayPatch, Overlays } from "../contract.js";

function validSlot(value: unknown) {
  if (value === null) return true;
  if (!value || typeof value !== "object" || !("startAt" in value) || !("endAt" in value))
    return false;
  const { startAt, endAt } = value;
  return (
    Object.keys(value).length === 2 &&
    typeof startAt === "string" &&
    typeof endAt === "string" &&
    Date.parse(startAt) < Date.parse(endAt)
  );
}
export function validPatch(value: unknown): value is OverlayPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, v]) => {
    switch (key) {
      case "localStatus":
        return v === "todo" || v === "doing" || v === "done";
      case "pinned":
        return typeof v === "boolean";
      case "plannedSlot":
        return validSlot(v);
      default:
        return false;
    }
  });
}

export function createOverlayState(stateDir?: string) {
  const file = stateDir ? join(stateDir, "overlays.v1.json") : undefined;
  let overlays: Overlays = {};
  let reset = false;
  if (file && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (
      !saved?.overlays ||
      typeof saved.overlays !== "object" ||
      Array.isArray(saved.overlays) ||
      typeof saved.reset !== "boolean"
    )
      throw Error("Invalid Planner state");
    overlays = saved.overlays;
    reset = saved.reset;
  }
  function commit(next: Overlays, cleared = reset) {
    if (file) {
      const temp = `${file}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temp, JSON.stringify({ overlays: next, reset: cleared }), {
          flag: "wx",
          mode: 0o600,
        });
        renameSync(temp, file);
      } finally {
        rmSync(temp, { force: true });
      }
    }
    overlays = next;
    reset = cleared;
  }
  return {
    snapshot: () => structuredClone(overlays),
    get: (uri: string) => overlays[uri],
    set: (item: Overlay, legacy = false) => {
      if (legacy && (reset || Object.hasOwn(overlays, item.uri))) return;
      commit({ ...overlays, [item.uri]: item });
    },
    clear: () => commit({}, true),
  };
}
