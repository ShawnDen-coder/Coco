import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assertInboxAttachment, importAttachment } from "../src/attachments.js";

describe("attachments", () => {
  const dirs: string[] = [];

  const createInbox = () => {
    const root = mkdtempSync(join(tmpdir(), "coco-attachments-"));
    dirs.push(root);
    const inbox = join(root, "inbox");
    mkdirSync(inbox, { recursive: true });
    return { root, inbox };
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("sanitizes filenames, normalizes safe extensions, and validates imported attachments", async () => {
    const { inbox } = createInbox();
    const ref = await importAttachment(
      inbox,
      new File(["hello"], "notes\u0000\nfile.TAR.GZ", { type: "application/gzip" }),
    );
    expect(ref.name).not.toContain("\u0000");
    expect(ref.path).toBe(join(inbox, `${ref.attachmentId}.gz`));
    expect(() => assertInboxAttachment(inbox, ref)).not.toThrow();

    const noExt = await importAttachment(inbox, new File(["x"], "weird.toolongextension12345"));
    expect(noExt.path).toBe(join(inbox, noExt.attachmentId));
    expect(noExt.mimeType).toBe("application/octet-stream");
    expect(() => assertInboxAttachment(inbox, noExt)).not.toThrow();
  });

  it("rejects invalid UUIDs, mismatched paths, missing files, and symlinked targets", async () => {
    const { root, inbox } = createInbox();
    const ref = await importAttachment(inbox, new File(["data"], "report.txt"));

    expect(() => assertInboxAttachment(inbox, { ...ref, attachmentId: "not-a-uuid" })).toThrow(
      /附件无效/,
    );
    expect(() => assertInboxAttachment(inbox, { ...ref, path: join(root, "outside.txt") })).toThrow(
      /附件无效/,
    );
    expect(() => assertInboxAttachment(inbox, { ...ref, name: "renamed.png" })).toThrow(/附件无效/);

    rmSync(ref.path);
    expect(() => assertInboxAttachment(inbox, ref)).toThrow(/附件无效/);

    const outside = join(root, "outside.txt");
    writeFileSync(outside, "secret", "utf8");
    const symId = "11111111-1111-4111-8111-111111111111";
    const symPath = join(inbox, `${symId}.txt`);
    try {
      symlinkSync(outside, symPath);
    } catch {
      // Unprivileged Windows environments without Developer Mode may disallow symlinks.
      return;
    }
    expect(() =>
      assertInboxAttachment(inbox, {
        attachmentId: symId,
        name: "escape.txt",
        path: symPath,
        mimeType: "text/plain",
        size: 6,
      }),
    ).toThrow(/附件无效/);
  });

  it("leaves no stray files when reading the uploaded file fails", async () => {
    const { inbox } = createInbox();
    const brokenFile = {
      name: "broken.txt",
      size: 4,
      type: "text/plain",
      arrayBuffer: async () => {
        throw new Error("read aborted");
      },
    } as unknown as File;

    await expect(importAttachment(inbox, brokenFile)).rejects.toThrow("read aborted");
    expect(existsSync(inbox)).toBe(true);
    const { readdirSync } = await import("node:fs");
    expect(readdirSync(inbox)).toEqual([]);
  });
});
