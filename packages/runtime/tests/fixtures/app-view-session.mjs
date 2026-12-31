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
export async function seedAppViewSession(
  dataDir,
  additionalLinks = [],
  intro = "",
  includeWeather = false,
) {
  const cwd = join(dataDir, "brain");
  const sessions = join(dataDir, "agent", "sessions");
  await mkdir(cwd, { recursive: true });
  await mkdir(sessions, { recursive: true });
  const manager = SessionManager.create(cwd, sessions);
  if (includeWeather) {
    seedWeatherAnswers(manager);
    seedAuthPrompt(manager);
  }
  manager.appendMessage({ role: "user", content: "在哪里调整字号？", timestamp: Date.now() });
  const text = [
    intro,
    "你可以在设置 → [偏好设置](coco://ui/settings/preferences) 中调整字号。",
    "[未安装](coco://ui/plugins/example.missing/calendar)",
    viewCard("coco://ui/settings/preferences"),
    ...additionalLinks,
  ].join("\n");
  manager.appendMessage(assistant([{ type: "text", text }]));
  manager.appendSessionInfo("导航测试会话");
}

function assistant(content) {
  return {
    role: "assistant",
    content,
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
  };
}

function seedAuthPrompt(manager) {
  const id = "login-required";
  const name = "cli_call";
  manager.appendMessage({ role: "user", content: "检查连接", timestamp: Date.now() });
  manager.appendMessage({
    ...assistant([{ type: "toolCall", id, name, arguments: {} }]),
    stopReason: "toolUse",
  });
  manager.appendMessage({
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    timestamp: Date.now(),
    isError: false,
    content: [{ type: "text", text: "AUTH_REQUIRED" }],
    details: {
      outcome: "rejected",
      uiHint: { view: "auth", pinned: true, title: "ShotGrid 需要登录", system: "studio.shotgrid" },
    },
  });
}

function seedWeatherAnswers(manager) {
  for (const variant of ["pinned", "hero", "metrics", "table", "code"]) {
    const city = "深圳";
    const operationId = "studio.weather.current";
    const toolCallId = `weather-${variant}`;
    manager.appendMessage({ role: "user", content: `天气示例 ${variant}`, timestamp: Date.now() });
    manager.appendMessage({
      ...assistant([
        {
          type: "toolCall",
          id: toolCallId,
          name: "cli_call",
          arguments: { operationId, params: { city } },
        },
      ]),
      stopReason: "toolUse",
    });
    const preview = {
      type: "CityWeather",
      id: city,
      城市: "深圳 (中国)",
      温度: "19.1℃",
      天气: "大部晴朗",
      体感温度: "20.2℃",
      今日温差: "14.6–22.4℃",
      观测时间: "2026-02-28T12:00",
    };
    manager.appendMessage({
      role: "toolResult",
      toolCallId,
      toolName: "cli_call",
      timestamp: Date.now(),
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            ok: true,
            preview,
            meta: { system: "studio.weather", operationId },
          }),
        },
      ],
      details: {
        outcome: "confirmed",
        uiHint: {
          view: "record",
          system: "studio.weather",
          operationId,
          pinned: true,
          retryReadParams: { city },
        },
      },
    });
    const text = [];
    if (variant !== "pinned") {
      text.push(
        "```openui",
        `root = Card("深圳", null, [], null, null, [${variant === "metrics" ? "hero,second" : "hero"}])`,
        'hero = WeatherHero("深圳", true)',
      );
      if (variant === "metrics") text.push('second = WeatherHero("深圳", true)');
      text.push("```");
    }
    text.push(`天气说明 ${variant}：深圳大部晴朗，气温 19.1℃，出门可以带件薄外套。`);
    if (variant === "code") text.push("", "```json", '{"tempC":19.1}', "```");
    if (variant === "table") text.push("", "| 城市 | 气温 |", "| --- | --- |", "| 深圳 | 19.1℃ |");
    manager.appendMessage(assistant([{ type: "text", text: text.join("\n") }]));
  }
}
