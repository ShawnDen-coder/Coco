import { createHash, randomUUID } from "node:crypto";
import {
  DEMO_CITIES,
  OP_ALERTS,
  OP_COMPARE,
  OP_CURRENT,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";

const DAY_OFFSETS = [0, 1, 2, 3];
const CONDITIONS = ["晴", "多云", "阴", "小雨", "阵雨"];

function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) return { success: false, error: { message: result.message } };
      return { success: true, data: result.data };
    },
  };
}

function resolveCity(raw) {
  const text = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!text) return null;
  return (
    DEMO_CITIES.find((item) => item.city.toLowerCase() === text || item.label === raw.trim()) ??
    null
  );
}

function buildForecastRows(cityFilter) {
  const cities = cityFilter ? [cityFilter] : DEMO_CITIES;
  const rows = [];
  let seq = 1;
  for (const base of cities) {
    for (const dayOffset of DAY_OFFSETS) {
      const date = new Date(Date.now() + dayOffset * 86_400_000).toISOString().slice(0, 10);
      const delta = ((seq * 3) % 5) - 2;
      const cond = CONDITIONS[(seq + dayOffset) % CONDITIONS.length];
      rows.push({
        type: "WeatherDay",
        id: seq,
        cityRef: `City/${base.city}`,
        city: base.label,
        date,
        highC: base.tempC + 3 + delta,
        lowC: base.tempC - 4 + delta,
        rainPct: Math.min(95, Math.max(0, base.rainPct + delta * 8)),
        condition: cond,
      });
      seq += 1;
    }
  }
  return rows;
}

function hashAlertPayload(city, minTempC, maxTempC, rainThresholdPct) {
  return createHash("sha256")
    .update(JSON.stringify({ city, minTempC, maxTempC, rainThresholdPct }))
    .digest("hex")
    .slice(0, 16);
}

/**
 * Offline example plugin showcasing every GenUI primitive in Coco:
 * - `table` (`forecast`, `alerts` — paginated via `dataRef`)
 * - `record` (`current`)
 * - `chart` (`compare`)
 * - `diff` (`preview_alert` with one-time `previewToken` & `preimageHash`)
 * - `prod_write` + `recovery` (`set_alert` with optional `simulateUnknown: true`)
 */
export function createWeatherServerFacet() {
  const alertsByCity = new Map([
    [
      "Shanghai",
      {
        type: "WeatherAlert",
        id: 1,
        city: "Shanghai",
        minTempC: 5,
        maxTempC: 35,
        rainThresholdPct: 70,
      },
    ],
  ]);
  let nextAlertId = 2;
  const previews = new Map();

  const readCurrentAlert = (cityKey) => alertsByCity.get(cityKey) ?? null;

  const computePreimage = (cityKey) =>
    createHash("sha256")
      .update(JSON.stringify(readCurrentAlert(cityKey)))
      .digest("hex")
      .slice(0, 16);

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      builder.operation({
        operationId: OP_FORECAST,
        description: "查询演示城市多日天气预报（默认返回全部 5 城市 × 4 天 = 20 行以验证分页）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          properties: {
            city: { type: "string", description: "可选城市名（如 Shanghai / 上海 / Beijing）" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const cityName = typeof raw.city === "string" ? raw.city.trim() : "";
          if (!cityName) return { ok: true, data: { city: undefined } };
          const found = resolveCity(cityName);
          if (!found) {
            return {
              ok: false,
              message: `未知演示城市 "${cityName}"，可选：${DEMO_CITIES.map((c) => c.label).join(" / ")}`,
            };
          }
          return { ok: true, data: { city: found } };
        }),
        preview: async (input) => ({
          targetUris: [`coco:${PLUGIN_NAME}:forecast/${input.city?.city ?? "all"}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input) => {
          const rows = buildForecastRows(input.city);
          return {
            outcome: "confirmed",
            data: { records: rows, demo: true },
            details: {
              uiHint: {
                view: "table",
                pinned: true,
                title: input.city
                  ? `${input.city.label} 4 日预报（演示）`
                  : "全国城市 4 日预报（演示）",
                system: PLUGIN_NAME,
                operationId: OP_FORECAST,
                statusField: "condition",
                entityRefField: "cityRef",
                columns: [
                  { key: "cityRef", label: "城市引用" },
                  { key: "city", label: "城市" },
                  { key: "date", label: "日期" },
                  { key: "highC", label: "最高℃" },
                  { key: "lowC", label: "最低℃" },
                  { key: "rainPct", label: "降水%" },
                  { key: "condition", label: "天气" },
                ],
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_CURRENT,
        description: "查看单个演示城市的当前实时天气快照",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["city"],
          properties: {
            city: { type: "string", description: "城市名，例如 Shanghai / 上海 / Shenzhen" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city = resolveCity(raw.city);
          if (!city) {
            return {
              ok: false,
              message: `请选择演示城市：${DEMO_CITIES.map((c) => `${c.city}(${c.label})`).join(", ")}`,
            };
          }
          return { ok: true, data: { city } };
        }),
        preview: async (input) => ({
          targetUris: [`coco:${PLUGIN_NAME}:City/${input.city.city}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input) => {
          const c = input.city;
          return {
            outcome: "confirmed",
            data: {
              type: "CityWeather",
              id: c.city,
              城市: c.label,
              温度: `${c.tempC}℃`,
              天气: c.condition,
              湿度: `${c.humidity}%`,
              风速: `${c.windKmh} km/h`,
              降水概率: `${c.rainPct}%`,
              数据源: "离线演示数据 (demo)",
            },
            details: {
              uiHint: {
                view: "record",
                pinned: true,
                title: `City/${c.city} · ${c.label}当前天气`,
                system: PLUGIN_NAME,
                operationId: OP_CURRENT,
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_COMPARE,
        description: "对比演示城市的气温或降水概率（输出交互式柱状图）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          properties: {
            metric: { type: "string", enum: ["tempC", "rainPct", "humidity", "windKmh"] },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const metric =
            raw.metric === "rainPct" || raw.metric === "humidity" || raw.metric === "windKmh"
              ? raw.metric
              : "tempC";
          return { ok: true, data: { metric } };
        }),
        preview: async () => ({
          targetUris: [`coco:${PLUGIN_NAME}:compare/all`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input) => {
          const labels = {
            tempC: "城市气温对比 (℃)",
            rainPct: "城市降水概率对比 (%)",
            humidity: "城市湿度对比 (%)",
            windKmh: "城市风速对比 (km/h)",
          };
          const rows = DEMO_CITIES.map((c) => ({
            city: `${c.label} (${c.city})`,
            value: c[input.metric],
          }));
          return {
            outcome: "confirmed",
            data: { records: rows },
            details: {
              uiHint: {
                view: "chart",
                pinned: true,
                title: `${labels[input.metric]}（演示）`,
                system: PLUGIN_NAME,
                operationId: OP_COMPARE,
                labelField: "city",
                valueFields: ["value"],
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_ALERTS,
        description: "列出当前生效的演示天气预警规则（用于只读核验）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: { type: "object", properties: {}, additionalProperties: false },
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: [`coco:${PLUGIN_NAME}:alerts/all`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => ({
          outcome: "confirmed",
          data: { records: [...alertsByCity.values()] },
          details: {
            uiHint: {
              view: "table",
              pinned: true,
              title: "当前预警规则（演示）",
              system: PLUGIN_NAME,
              operationId: OP_ALERTS,
              columns: [
                { key: "city", label: "城市" },
                { key: "minTempC", label: "低温阈值℃" },
                { key: "maxTempC", label: "高温阈值℃" },
                { key: "rainThresholdPct", label: "降水阈值%" },
              ],
            },
          },
        }),
      });

      builder.operation({
        operationId: OP_PREVIEW_ALERT,
        description: "离线预演天气预警阈值变更（生成 Diff、preimageHash 与一次性 previewToken）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["city", "minTempC", "maxTempC", "rainThresholdPct"],
          properties: {
            city: { type: "string" },
            minTempC: { type: "number" },
            maxTempC: { type: "number" },
            rainThresholdPct: { type: "number" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city = resolveCity(raw.city);
          if (!city) return { ok: false, message: "请输入有效演示城市" };
          const minTempC = Number(raw.minTempC);
          const maxTempC = Number(raw.maxTempC);
          const rainThresholdPct = Number(raw.rainThresholdPct);
          if (![minTempC, maxTempC, rainThresholdPct].every(Number.isFinite)) {
            return { ok: false, message: "阈值必须为有效数字" };
          }
          if (minTempC >= maxTempC) return { ok: false, message: "低温阈值必须小于高温阈值" };
          return {
            ok: true,
            data: { city: city.city, minTempC, maxTempC, rainThresholdPct },
          };
        }),
        preview: async (input) => {
          const current = readCurrentAlert(input.city);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${input.city}`;
          return {
            targetUris: [targetUri],
            preimageHash: computePreimage(input.city),
            diffs: [
              {
                targetUri,
                field: "minTempC",
                before: current?.minTempC ?? null,
                after: input.minTempC,
              },
              {
                targetUri,
                field: "maxTempC",
                before: current?.maxTempC ?? null,
                after: input.maxTempC,
              },
              {
                targetUri,
                field: "rainThresholdPct",
                before: current?.rainThresholdPct ?? null,
                after: input.rainThresholdPct,
              },
            ],
            affectedRows: 1,
          };
        },
        execute: async (input) => {
          const current = readCurrentAlert(input.city);
          const preimageHash = computePreimage(input.city);
          const previewToken = randomUUID();
          previews.set(previewToken, {
            hash: hashAlertPayload(
              input.city,
              input.minTempC,
              input.maxTempC,
              input.rainThresholdPct,
            ),
            preimageHash,
            expiresAt: Date.now() + 5 * 60_000,
          });
          const diffs = [
            { field: "minTempC", before: current?.minTempC ?? null, after: input.minTempC },
            { field: "maxTempC", before: current?.maxTempC ?? null, after: input.maxTempC },
            {
              field: "rainThresholdPct",
              before: current?.rainThresholdPct ?? null,
              after: input.rainThresholdPct,
            },
          ];
          return {
            outcome: "confirmed",
            data: { records: diffs, previewToken, preimageHash },
            details: {
              diffs,
              uiHint: {
                view: "diff",
                pinned: true,
                title: `预演预警规则：${input.city}`,
                system: PLUGIN_NAME,
                operationId: OP_PREVIEW_ALERT,
                preimageHash,
              },
            },
          };
        },
      });

      builder.operation({
        operationId: OP_SET_ALERT,
        description:
          "保存演示天气预警规则（需审批确认；传入 simulateUnknown=true 可演练退出码 7 恢复卡片）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        parameterSchema: {
          type: "object",
          required: ["city", "minTempC", "maxTempC", "rainThresholdPct"],
          properties: {
            city: { type: "string" },
            minTempC: { type: "number" },
            maxTempC: { type: "number" },
            rainThresholdPct: { type: "number" },
            previewToken: { type: "string" },
            simulateUnknown: { type: "boolean" },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const city = resolveCity(raw.city);
          if (!city) return { ok: false, message: "请输入有效演示城市" };
          const minTempC = Number(raw.minTempC);
          const maxTempC = Number(raw.maxTempC);
          const rainThresholdPct = Number(raw.rainThresholdPct);
          if (![minTempC, maxTempC, rainThresholdPct].every(Number.isFinite)) {
            return { ok: false, message: "阈值必须为有效数字" };
          }
          if (minTempC >= maxTempC) return { ok: false, message: "低温阈值必须小于高温阈值" };
          return {
            ok: true,
            data: {
              city: city.city,
              minTempC,
              maxTempC,
              rainThresholdPct,
              previewToken: typeof raw.previewToken === "string" ? raw.previewToken.trim() : "",
              simulateUnknown: raw.simulateUnknown === true,
            },
          };
        }),
        preview: async (input) => {
          const current = readCurrentAlert(input.city);
          const targetUri = `coco:${PLUGIN_NAME}:alert/${input.city}`;
          return {
            targetUris: [targetUri],
            preimageHash: computePreimage(input.city),
            diffs: [
              {
                targetUri,
                field: "minTempC",
                before: current?.minTempC ?? null,
                after: input.minTempC,
              },
              {
                targetUri,
                field: "maxTempC",
                before: current?.maxTempC ?? null,
                after: input.maxTempC,
              },
              {
                targetUri,
                field: "rainThresholdPct",
                before: current?.rainThresholdPct ?? null,
                after: input.rainThresholdPct,
              },
            ],
            affectedRows: 1,
          };
        },
        execute: async (input) => {
          if (input.previewToken) {
            const saved = previews.get(input.previewToken);
            if (!saved || saved.expiresAt <= Date.now()) {
              return {
                outcome: "rejected",
                errorMessage: "预览令牌无效或已过期，请重新预览。",
              };
            }
            const expectedHash = hashAlertPayload(
              input.city,
              input.minTempC,
              input.maxTempC,
              input.rainThresholdPct,
            );
            if (saved.hash !== expectedHash || saved.preimageHash !== computePreimage(input.city)) {
              return {
                outcome: "rejected",
                errorMessage: "规则内容或远端版本已变化，请重新预览 Diff。",
              };
            }
            previews.delete(input.previewToken);
          }

          if (input.simulateUnknown) {
            const recoveryCommand = ["weather", "alerts", "--city", input.city, "--json"];
            return {
              outcome: "unknown",
              errorMessage: "模拟网络中断：未收到预警写入确认（exit 7）",
              recoveryHint:
                "写入结果不确定，已禁止自动重放。请点击下方「执行只读核实」检查当前预警列表。",
              details: {
                code: "WRITE_OUTCOME_UNKNOWN",
                recovery: { command: recoveryCommand },
                uiHint: {
                  view: "recovery",
                  pinned: true,
                  title: `预警规则写入待核实：${input.city}`,
                  system: PLUGIN_NAME,
                  operationId: OP_ALERTS,
                  targetUri: `coco:${PLUGIN_NAME}:alert/${input.city}`,
                  recoveryCommand,
                },
              },
            };
          }

          const existing = alertsByCity.get(input.city);
          const next = {
            type: "WeatherAlert",
            id: existing?.id ?? nextAlertId++,
            city: input.city,
            minTempC: input.minTempC,
            maxTempC: input.maxTempC,
            rainThresholdPct: input.rainThresholdPct,
          };
          alertsByCity.set(input.city, next);
          return {
            outcome: "confirmed",
            data: next,
            details: {
              uiHint: {
                view: "record",
                pinned: true,
                title: `WeatherAlert/${next.id} · ${input.city}`,
                system: PLUGIN_NAME,
                operationId: OP_ALERTS,
              },
            },
          };
        },
      });
    },
  };
}

export const serverFacet = createWeatherServerFacet();
export default serverFacet;
