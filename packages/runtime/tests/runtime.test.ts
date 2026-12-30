import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { importAttachment } from "../src/attachments.js";
import { loadAndStripEnv } from "../src/config.js";
import { resolveDesktopOwner } from "../src/domain/desktop-owner.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { createCocoRuntime } from "../src/runtime.js";

it("keeps legacy personal ownership but refuses a mixed profile", async () => {
  const db = await openDomainDb({ dbPath: ":memory:" });
  try {
    const insert = db.db.prepare(
      "INSERT INTO session_meta(session_id,owner_actor_id,updated_at) VALUES(?,?,?)",
    );
    insert.run("s", "local-token-user", "now");
    expect(resolveDesktopOwner(db)).toBe("local-token-user");
    insert.run("t", "team-member", "now");
    expect(() => resolveDesktopOwner(db)).toThrow(/团队/);
  } finally {
    db.close();
  }
});
it("copies file contents into the inbox without accepting a source path", async () => {
  const dir = mkdtempSync(join(tmpdir(), "coco-files-"));
  try {
    const file = new File(["abc"], "../../a.txt");
    const ref = await importAttachment(dir, file);
    expect(ref.path).toBe(join(dir, `${ref.attachmentId}.txt`));
    expect(ref.size).toBe(3);
    await expect(
      importAttachment(dir, new File([new Uint8Array(20 * 1024 * 1024 + 1)], "big")),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("runs Pi without HTTP, excludes competing writers and releases its lock once", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "coco-runtime-"));
  const config = loadAndStripEnv({ DATA_DIR: dataDir }, {});
  try {
    const runtime = await createCocoRuntime(config);
    try {
      runtime.start();
      runtime.start();
      expect((await runtime.services.bridge.getSnapshot()).sessionId).toBeTruthy();
      await expect(createCocoRuntime(config)).rejects.toThrow();
    } finally {
      await Promise.all([runtime.stop(), runtime.stop()]);
    }
    expect(() => runtime.start()).toThrow();
    expect(existsSync(join(dataDir, ".coco.lock"))).toBe(false);
    const reopened = await createCocoRuntime(config);
    await reopened.stop();
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
