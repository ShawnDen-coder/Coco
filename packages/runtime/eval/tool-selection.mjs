// Isolated first-decision benchmark. Never dispatch model-generated calls.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { serverFacet } from "../../plugin-weather/dist/server.js";
import {
  capabilityCatalog,
  capabilitySearchTool,
  selectionGuidance,
} from "../dist/bridge/capabilities.js";
import { buildCliMetaTools, buildReadOnlyPluginTools } from "../dist/bridge/plugin-tools.js";
import { stripSecrets } from "../dist/config.js";
import { createOperationRegistry } from "../dist/domain/operations.js";
import { createPluginHost } from "../dist/domain/plugin-loader.js";

const live = process.argv.includes("--live");
const key = process.env.COCO_EVAL_API_KEY;
delete process.env.COCO_EVAL_API_KEY;
stripSecrets(process.env);
const provider = process.env.COCO_EVAL_PROVIDER;
const modelId = process.env.COCO_EVAL_MODEL;
if (live && (!key || !provider || !modelId))
  throw Error("Live evaluation requires COCO_EVAL_PROVIDER, COCO_EVAL_MODEL and COCO_EVAL_API_KEY");
const operations = createOperationRegistry();
const pluginHost = createPluginHost({ operations });
const manifest = pluginHost.loadManifestFromDir(
  join(import.meta.dirname, "../../plugin-weather/dist"),
  {
    allowReserved: true,
  },
);
pluginHost.activate(manifest, serverFacet, { allowReserved: true });
const fetchName = "mcp_user_web_fetch";
const shots = "mcp_user_production_shots";
const mcp = [
  [fetchName, "web", "Fetch a URL", "url"],
  [shots, "production", "按镜头编号查看制作进度和负责人", "shot"],
].map(([toolName, serverName, description, param]) => ({
  toolName,
  pluginName: "user",
  serverName,
  description,
  risk: "read",
  inputSchema: { type: "object", required: [param], properties: { [param]: { type: "string" } } },
}));
const current = "studio.weather.current";
const cases = [
  ["current", "深圳现在天气怎么样？", current],
  ["implicit", "深圳下班出门要带伞吗？", current],
  ["hourly", "深圳未来 48 小时逐小时降雨情况？", current],
  ["forecast", "北京未来 7 日预报", "studio.weather.forecast"],
  ["specialist-mcp", "查镜头编号 S012 的制作进度", shots],
  ["generic", "Fetch https://example.org/", fetchName],
  ["explicit", "请只使用 web fetch 读取 https://example.org/weather 的天气信息", fetchName],
  ["disabled", "深圳天气如何？只用天气插件，若未启用请说明。", null],
];
const dir = await mkdtemp(join(tmpdir(), "coco-eval-"));
let runtime;
try {
  let model;
  if (live) {
    runtime = await ModelRuntime.create({
      authPath: join(dir, "auth.json"),
      modelsPath: null,
      refreshOnCreate: false,
    });
    model = runtime.getModel(provider, modelId);
    if (!model) throw Error("Unknown evaluation provider/model");
    await runtime.setRuntimeApiKey(provider, key);
  }
  let hits = 0;
  let tokens = 0;
  let extraCalls = 0;
  for (const [id, prompt, expected] of cases) {
    if (id === "disabled") pluginHost.setEnabled(manifest.name, false);
    const sources = { operations, pluginHost, mcp, skills: [] };
    const catalog = capabilityCatalog(sources, prompt);
    const direct = buildReadOnlyPluginTools(operations, pluginHost, {
      operationScores: catalog.operationScores,
    });
    const definitions = [
      ...direct,
      ...buildCliMetaTools(operations, pluginHost),
      capabilitySearchTool(
        () => sources,
        () => {},
      ),
      ...mcp.map((t) => ({
        name: t.toolName,
        description: t.description,
        parameters: t.inputSchema,
      })),
    ];
    const tools = definitions.map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }));
    const systemPrompt = selectionGuidance(
      direct.map((t) => t.name),
      true,
      catalog.prompt,
    );
    let hit;
    if (live) {
      const response = await runtime.completeSimple(
        model,
        {
          systemPrompt,
          tools,
          messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
        },
        { maxRetries: 0, signal: AbortSignal.timeout(60000) },
      );
      if (["error", "aborted"].includes(response.stopReason))
        throw Error(`Model request failed for ${id}`);
      tokens += response.usage.input;
      const calls = response.content.filter((c) => c.type === "toolCall");
      const first = calls[0];
      const selected =
        first?.name === "cli_call"
          ? first.arguments.operationId
          : (direct.find((t) => t.name === first?.name)?.label ?? first?.name);
      extraCalls += Math.max(0, calls.length - 1);
      const args = first?.name === "cli_call" ? first.arguments.params : first?.arguments;
      hit =
        expected === null
          ? calls.length === 0
          : calls.length === 1 && selected === expected && (id !== "hourly" || args?.hours === 48);
    } else {
      const hits = catalog.search().matches;
      hit =
        expected === null
          ? !direct.length && !hits.some((h) => h.kind === "operation")
          : hits.some((h) => h.id === expected);
    }
    if (hit) hits++;
    console.log(`${id}: ${hit ? "pass" : "miss"}`);
  }
  console.log(
    live
      ? `First choice: ${hits}/${cases.length}; extra calls: ${extraCalls}; input tokens: ${tokens}`
      : `Offline candidate recall & exclusions: ${hits}/${cases.length} (no model requests)`,
  );
  if (hits !== cases.length) process.exitCode = 1;
} finally {
  await runtime?.dispose();
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
