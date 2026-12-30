import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";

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
