import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";

export function viewCard(uri) {
  return [
    "```openui",
    'root = Card("外观", null, [], null, null, [entry])',
    `entry = OpenView("${uri}")`,
    "```",
  ].join("\n");
}

/** Offline assistant response, persisted by Pi exactly like a completed turn. */
export async function seedAppViewSession(dataDir, additionalLinks = [], intro = "") {
  const cwd = join(dataDir, "brain");
  const sessions = join(dataDir, "agent", "sessions");
  await mkdir(cwd, { recursive: true });
  await mkdir(sessions, { recursive: true });
  const manager = SessionManager.create(cwd, sessions);
  manager.appendMessage({ role: "user", content: "在哪里调整字号？", timestamp: Date.now() });
  const text = [
    intro,
    "你可以在设置 → [偏好设置](coco://ui/settings/preferences) 中调整字号。",
    "[未安装](coco://ui/plugins/example.missing/calendar)",
    viewCard("coco://ui/settings/preferences"),
    ...additionalLinks,
  ].join("\n");
  manager.appendMessage({
    role: "assistant",
    content: [{ type: "text", text }],
    timestamp: Date.now(),
    api: "openai-completions",
    provider: "fixture",
    model: "fixture",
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
  manager.appendSessionInfo("导航测试会话");
}
