import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { open, unlink } from "node:fs/promises";
import { dirname, extname, join } from "node:path";
import { DEFAULT_UPLOAD_MAX_BYTES } from "./constants.js";
import { AppError } from "./errors.js";
import { sanitizeAttachmentName } from "./messages.js";
import type { AttachmentRef } from "./rpc/types.js";

function requireInbox(inboxDir: string) {
  if (!lstatSync(inboxDir).isDirectory() || lstatSync(dirname(inboxDir)).isSymbolicLink())
    throw new AppError("BAD_REQUEST", "附件目录不能包含链接");
}
function attachmentPath(inboxDir: string, id: string, name: string) {
  const ext = extname(name).toLowerCase();
  return join(inboxDir, id + (/^\.[a-z0-9]{1,11}$/.test(ext) ? ext : ""));
}
export function assertInboxAttachment(inboxDir: string, ref: AttachmentRef) {
  requireInbox(inboxDir);
  if (
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(ref.attachmentId) ||
    ref.path !== attachmentPath(inboxDir, ref.attachmentId, ref.name) ||
    !lstatSync(ref.path, { throwIfNoEntry: false })?.isFile()
  ) {
    throw new AppError("BAD_REQUEST", "附件无效，请重新选择文件。");
  }
}

// Only bytes cross the renderer boundary. A caller cannot ask us to read a path.
export async function importAttachment(inboxDir: string, file: File): Promise<AttachmentRef> {
  if (file.size > DEFAULT_UPLOAD_MAX_BYTES) throw new AppError("BAD_REQUEST", "附件不能超过 20 MB");
  const attachmentId = randomUUID();
  const name = sanitizeAttachmentName(file.name) || attachmentId;
  requireInbox(inboxDir);
  const path = attachmentPath(inboxDir, attachmentId, name);
  const handle = await open(path, "wx", 0o600);
  try {
    try {
      await handle.writeFile(new Uint8Array(await file.arrayBuffer()));
    } finally {
      await handle.close();
    }
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  }
  return {
    attachmentId,
    name,
    path,
    mimeType: file.type || "application/octet-stream",
    size: file.size,
  };
}
