import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import { DEFAULT_UPLOAD_MAX_BYTES } from "./constants.js";
import { AppError } from "./errors.js";
import { sanitizeAttachmentName } from "./messages.js";
import type { AttachmentRef } from "./rpc/types.js";

// Only bytes cross the renderer boundary. A caller cannot ask us to read a path.
export async function importAttachment(inboxDir: string, file: File): Promise<AttachmentRef> {
  if (file.size > DEFAULT_UPLOAD_MAX_BYTES) throw new AppError("BAD_REQUEST", "附件不能超过 20 MB");
  const attachmentId = randomUUID();
  const name = sanitizeAttachmentName(file.name) || attachmentId;
  const ext = extname(name).toLowerCase();
  const path = join(inboxDir, attachmentId + (/^\.[a-z0-9]{1,11}$/.test(ext) ? ext : ""));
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
