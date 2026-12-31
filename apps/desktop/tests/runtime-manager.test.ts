import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RuntimeCommand, RuntimeEvent } from "../shared/runtime-messages";

class FakeUtilityProcess extends EventEmitter {
  posted: Array<{ message: RuntimeCommand; ports?: unknown[] }> = [];
  killed = false;

  postMessage(message: RuntimeCommand, ports?: unknown[]) {
    this.posted.push({ message, ports });
  }

  kill() {
    this.killed = true;
    this.emit("exit", 1);
  }

  emitEvent(event: RuntimeEvent) {
    this.emit("message", event);
  }
}

const mocks = vi.hoisted(() => ({
  child: undefined as FakeUtilityProcess | undefined,
  fork: vi.fn(),
  openExternal: vi.fn(async () => {}),
  save: vi.fn(async () => {}),
  load: vi.fn(async () => [{ providerId: "deepseek", key: "sk-test", connectionId: "conn-1" }]),
  flush: vi.fn(async () => {}),
}));

vi.mock("electron", () => ({
  utilityProcess: {
    fork: mocks.fork,
  },
  shell: {
    openExternal: mocks.openExternal,
  },
  MessageChannelMain: class {
    port1 = { id: "port1" };
    port2 = { id: "port2" };
  },
}));

vi.mock("../main/credentials.js", () => ({
  createCredentialStore: () => ({
    load: mocks.load,
    save: mocks.save,
    flush: mocks.flush,
  }),
}));

import { startRuntime } from "../main/runtime-manager";

describe("startRuntime", () => {
  let directory: string;
  const logText = () => readFileSync(join(directory, "runtime.jsonl"), "utf8");
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "coco-diagnostics-"));
    mocks.child = new FakeUtilityProcess();
    mocks.fork.mockReset();
    mocks.fork.mockReturnValue(mocks.child);
    mocks.openExternal.mockClear();
    mocks.save.mockClear();
    mocks.load.mockClear();
    mocks.flush.mockClear();
  });

  async function bootRuntime(onCrash = vi.fn()) {
    const promise = startRuntime({
      dataDir: "/tmp/coco-data",
      catalogDir: "/tmp/coco-plugins",
      apiKey: "sk-dev",
      diagnosticOptions: { directory, dev: true },
      onCrash,
      onPluginsChanged: () => {},
    });
    await vi.waitFor(() => {
      expect(mocks.child?.posted[0]?.message.type).toBe("start");
    });
    mocks.child?.emitEvent({ type: "ready" });
    return { runtime: await promise, onCrash };
  }

  it("sends startup config, resolves asset lookups, transfers MessagePorts, and shuts down cleanly", async () => {
    const terminal = vi.spyOn(console, "info").mockImplementation(() => {});
    const { runtime, onCrash } = await bootRuntime();
    mocks.child?.emitEvent({
      type: "diagnostic",
      record: {
        event: "mcp.connect_failed",
        errorCode: "ECONNREFUSED",
        message: "Bearer fake-secret",
        detail: { token: "fake-secret" },
      },
    });
    const startMsg = mocks.child?.posted[0]?.message;
    expect(startMsg).toMatchObject({
      type: "start",
      dataDir: "/tmp/coco-data",
      catalogDir: "/tmp/coco-plugins",
      apiKey: "sk-dev",
      watchPlugins: true,
    });

    const assetPromise = runtime.asset("studio.weather", "a".repeat(64), "web.js");
    const assetReq = mocks.child?.posted.find((p) => p.message.type === "asset")?.message;
    expect(assetReq).toMatchObject({
      type: "asset",
      name: "studio.weather",
      path: "web.js",
    });
    if (assetReq?.type === "asset") {
      mocks.child?.emitEvent({ type: "asset", id: assetReq.id, file: "/plugins/weather/web.js" });
    }
    expect(await assetPromise).toBe("/plugins/weather/web.js");

    const webContents = { postMessage: vi.fn() };
    runtime.connect(webContents as never);
    expect(
      mocks.child?.posted.some((p) => p.message.type === "connect" && p.ports?.length === 1),
    ).toBe(true);
    expect(webContents.postMessage).toHaveBeenCalledWith("coco:runtime-port", null, [
      { id: "port2" },
    ]);

    runtime.allowPlugin("/picked/plugin");
    expect(mocks.child?.posted.some((p) => p.message.type === "allow-plugin")).toBe(true);

    const stopPromise = runtime.stop();
    expect(mocks.child?.posted.some((p) => p.message.type === "stop")).toBe(true);
    mocks.child?.emit("exit", 0);
    await stopPromise;
    const timeline = terminal.mock.calls.map(([line]) => JSON.parse(line));
    expect(timeline.map((row) => row.event)).toEqual([
      "runtime.starting",
      "runtime.ready",
      "mcp.connect_failed",
      "runtime.connected",
      "runtime.stop_requested",
      "runtime.exited",
    ]);
    expect(new Set(timeline.map((row) => row.runtimeRunId)).size).toBe(1);
    for (const output of [JSON.stringify(timeline), logText()]) {
      expect(output).not.toContain("fake-secret");
      expect(output).toContain("ECONNREFUSED");
    }
    expect(mocks.flush).toHaveBeenCalledTimes(1);
    expect(onCrash).not.toHaveBeenCalled();
  });

  it("gates authorize URLs, relays credential save results, and notifies on unexpected exit", async () => {
    const { onCrash } = await bootRuntime();

    const validOpenRouter = new URL("https://openrouter.ai/auth");
    validOpenRouter.searchParams.set(
      "callback_url",
      "http://127.0.0.1:4321/oauth/callback/11111111-1111-4111-8111-111111111111",
    );
    validOpenRouter.searchParams.set("code_challenge_method", "S256");
    validOpenRouter.searchParams.set("code_challenge", "a".repeat(43));

    mocks.child?.emitEvent({ type: "authorize", url: "https://evil.example/steal" });
    mocks.child?.emitEvent({ type: "authorize", url: validOpenRouter.href });
    expect(mocks.openExternal).toHaveBeenCalledTimes(1);
    expect(mocks.openExternal).toHaveBeenCalledWith(validOpenRouter.href);

    mocks.save.mockResolvedValueOnce(undefined);
    mocks.child?.emitEvent({
      type: "save",
      id: 7,
      providerId: "deepseek",
      key: "sk-new",
      connectionId: "conn-2",
    });
    await vi.waitFor(() => {
      expect(
        mocks.child?.posted.some(
          (p) => p.message.type === "saved" && p.message.id === 7 && p.message.ok === true,
        ),
      ).toBe(true);
    });

    mocks.save.mockRejectedValueOnce(new Error("keyring locked"));
    mocks.child?.emitEvent({
      type: "save",
      id: 8,
      providerId: "deepseek",
      key: "sk-fail",
      connectionId: "conn-3",
    });
    await vi.waitFor(() => {
      expect(
        mocks.child?.posted.some(
          (p) => p.message.type === "saved" && p.message.id === 8 && p.message.ok === false,
        ),
      ).toBe(true);
    });

    mocks.child?.emit("exit", 137);
    expect(onCrash).toHaveBeenCalledTimes(1);
    expect(JSON.parse(logText().trim().split("\n").at(-1) ?? "")).toMatchObject({
      event: "runtime.exited",
      expected: false,
      stage: "running",
      exitCode: 137,
    });
    expect(logText()).not.toContain("sk-");
  });

  it("rejects startup when the runtime emits failed and shuts down without firing onCrash", async () => {
    const onCrash = vi.fn();
    const promise = startRuntime({
      dataDir: "/tmp/coco-data",
      catalogDir: "/tmp/coco-plugins",
      diagnosticOptions: { directory, dev: false },
      onCrash,
    });
    await vi.waitFor(() => {
      expect(mocks.child?.posted[0]?.message.type).toBe("start");
    });
    mocks.child?.emitEvent({ type: "failed", message: "lock held" });
    mocks.child?.emit("exit", 1);

    await expect(promise).rejects.toThrow("lock held");
    expect(onCrash).not.toHaveBeenCalled();
  });
});
