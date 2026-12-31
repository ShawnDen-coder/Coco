export const MCP_SERVERS_CHANGED = "coco:mcp-servers-changed";

// Preserve the live scope for queued sends and UI actions even if storage is unavailable.
const unsaved = new Map<string, string[] | undefined>();
const STORAGE_PREFIX = "coco.session.mcp.";

export function readSessionMcpSelection(sessionId: string): string[] | undefined {
  if (!sessionId) return undefined;
  if (unsaved.has(sessionId)) return unsaved.get(sessionId);
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${sessionId}`);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return undefined;
  }
}

export function writeSessionMcpSelection(sessionId: string, selected: string[] | undefined) {
  if (!sessionId) return;
  try {
    if (selected === undefined) {
      window.localStorage.removeItem(`${STORAGE_PREFIX}${sessionId}`);
    } else {
      window.localStorage.setItem(`${STORAGE_PREFIX}${sessionId}`, JSON.stringify(selected));
    }
    unsaved.delete(sessionId);
  } catch {
    unsaved.set(sessionId, selected);
  }
}
