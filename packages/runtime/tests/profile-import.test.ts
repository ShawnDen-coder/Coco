import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { assertInboxAttachment, importAttachment } from "../src/attachments.js";
import { openDomainDb } from "../src/domain/storage/db.js";
import { importPersonalProfile } from "../src/profile-import.js";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});
async function profile(owner = "local-token-user") {
  const root = mkdtempSync(join(tmpdir(), "coco-import-"));
  roots.push(root);
  const source = join(root, "legacy");
  const target = join(root, "data");
  const db = await openDomainDb({ dbPath: join(source, "coco.sqlite") });
  try {
    db.db
      .prepare("INSERT INTO session_meta(session_id,owner_actor_id,updated_at) VALUES(?,?,?)")
      .run("example", owner, "now");
  } finally {
    db.close();
  }
  mkdirSync(join(source, "brain"));
  writeFileSync(join(source, "brain", "MEMORY.md"), "memory");
  return { source, target, root };
}
it("imports a closed personal backup once without modifying the source or copying credentials", async () => {
  const { source, target } = await profile();
  const original = readFileSync(join(source, "coco.sqlite"));
  mkdirSync(join(source, "secrets"));
  writeFileSync(join(source, "secrets", "auth.json"), "private");
  await importPersonalProfile(source, target);
  expect(readFileSync(join(target, "brain", "MEMORY.md"), "utf8")).toBe("memory");
  expect(existsSync(join(target, "secrets"))).toBe(false);
  expect(readFileSync(join(source, "coco.sqlite"))).toEqual(original);
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/存在/);
});
it("never publishes a team directory or follows links from an imported tree", async () => {
  const { source, target, root } = await profile("other-owner");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/团队/);
  expect(existsSync(target)).toBe(false);
  symlinkSync(root, join(source, "brain", "link"), "junction");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/链接/);
  expect(existsSync(target)).toBe(false);
});
it("refuses active, nested, and corrupt profiles", async () => {
  const { source, target } = await profile();
  await expect(importPersonalProfile(source, join(source, "new"))).rejects.toThrow(/内部/);
  writeFileSync(join(source, ".coco.lock"), "active");
  await expect(importPersonalProfile(source, target)).rejects.toThrow(/运行/);
  rmSync(join(source, ".coco.lock"));
  writeFileSync(join(source, "coco.sqlite"), "bad");
  await expect(openDomainDb({ dbPath: join(source, "coco.sqlite") })).rejects.toThrow();
  await expect(importPersonalProfile(source, target)).rejects.toThrow();
  expect(existsSync(target)).toBe(false);
});
it("refuses forged references and redirected inboxes", async () => {
  const { source, target, root } = await profile();
  const ref = await importAttachment(source, new File(["hi"], "a.txt"));
  expect(() => assertInboxAttachment(source, ref)).not.toThrow();
  expect(() =>
    assertInboxAttachment(source, { ...ref, path: join(source, "coco.sqlite") }),
  ).toThrow();
  expect(() => assertInboxAttachment(source, { ...ref, attachmentId: "../a" })).toThrow();
  symlinkSync(root, target, "junction");
  await expect(importAttachment(target, new File(["hi"], "a.txt"))).rejects.toThrow(/链接/);
});
