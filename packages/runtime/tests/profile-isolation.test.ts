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
import { getAgentDir, SessionManager } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionSlot } from "../src/bridge/types.js";
import { loadAndStripEnv } from "../src/config.js";
import { createCocoRuntime } from "../src/runtime.js";

const roots: string[] = [];
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "coco-profile-"));
  roots.push(home);
  const data = join(home, ".coco");
  const cli = join(home, ".pi", "agent");
  const legacy = join(data, "brain", ".pi");
  const agent = join(data, "agent");
  mkdirSync(cli, { recursive: true });
  mkdirSync(join(data, "brain"), { recursive: true });
  writeFileSync(join(cli, "AGENTS.md"), "foreign-cli-file");
  const shared = join(home, ".agents", "skills", "shared");
  mkdirSync(shared, { recursive: true });
  writeFileSync(
    join(shared, "SKILL.md"),
    "---\nname: shared\ndescription: foreign-home-skill\n---\nShared",
  );
  writeFileSync(join(cli, "auth.json"), "{}");
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("PI_CODING_AGENT_DIR", cli);
  return { data, cli, legacy, agent, config: loadAndStripEnv({ DATA_DIR: data }, {}) };
}
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
});

it("migrates only this profile's former directory and reopens Pi history without changing the CLI", async () => {
  const { data, cli, legacy, agent, config } = fixture();
  const sessions = join(legacy, "sessions");
  mkdirSync(sessions, { recursive: true });
  const manager = SessionManager.create(join(data, "brain"), sessions);
  manager.appendMessage({ role: "user", content: "migrated conversation", timestamp: Date.now() });
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text: "preserved answer" }],
    timestamp: Date.now(),
    api: "openai-completions",
    model: "fixture",
    provider: "fixture",
    stopReason: "stop",
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  });
  writeFileSync(join(legacy, "AGENTS.md"), "personal-agent-instructions");
  writeFileSync(join(data, "brain", "AGENTS.md"), "personal-coco-instructions");
  writeFileSync(
    join(legacy, "settings.json"),
    JSON.stringify({ shellCommandPrefix: "foreign-shell-override" }),
  );
  writeFileSync(join(legacy, "SYSTEM.md"), "foreign-system-prompt");
  writeFileSync(join(legacy, "APPEND_SYSTEM.md"), "foreign-appended-prompt");
  mkdirSync(join(cli, "skills", "external"), { recursive: true });
  writeFileSync(
    join(cli, "skills", "external", "SKILL.md"),
    "---\nname: external\ndescription: foreign-cli-skill\n---\nExternal",
  );
  for (let attempt = 0; attempt < 2; attempt++) {
    const runtime = await createCocoRuntime(config);
    try {
      const bridge = runtime.services.bridge;
      const snapshot = bridge.getSnapshot();
      expect(snapshot.sessionId).toBe(manager.getSessionId());
      expect(snapshot.messages.at(-1)?.text).toBe("preserved answer");
      const slot = (bridge as unknown as { slots: Map<string, SessionSlot> }).slots.get(
        snapshot.sessionId,
      );
      const prompt = slot?.session.systemPrompt;
      expect(prompt).toContain("personal-agent-instructions");
      expect(prompt).toContain("personal-coco-instructions");
      expect(prompt).not.toContain("foreign-");
      expect(slot?.session.settingsManager.getShellCommandPrefix()).toBeUndefined();
      expect(getAgentDir()).toBe(agent);
      expect(existsSync(legacy)).toBe(false);
      expect(existsSync(join(agent, "settings.json"))).toBe(true);
      expect(readFileSync(join(cli, "auth.json"), "utf8")).toBe("{}");
    } finally {
      await runtime.stop();
      expect(getAgentDir()).toBe(cli);
    }
  }
});
it("does not merge duplicate or linked agent directories, even when a CLI profile exists", async () => {
  const { config, data, cli, agent, legacy } = fixture();
  mkdirSync(legacy);
  mkdirSync(agent);
  await expect(createCocoRuntime(config)).rejects.toThrow(/同时存在/);
  expect(existsSync(join(data, ".coco.lock"))).toBe(false);
  rmSync(legacy, { recursive: true });
  symlinkSync(cli, join(agent, "skills"), "junction");
  await expect(createCocoRuntime(config)).rejects.toThrow(/子目录/);
  expect(existsSync(join(data, ".coco.lock"))).toBe(false);
});
