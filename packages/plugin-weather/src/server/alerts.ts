import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { OperationPreview, RuntimePluginDeclarationBuilder } from "@coco/plugin-sdk/runtime";
import type { AlertRule, EvaluatedAlert, Thresholds, WeatherCalls } from "../contract.js";
import {
  OP_ALERTS,
  OP_DELETE_ALERT,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
  PLUGIN_NAME,
} from "../contract.js";
import type { RawInput, Validation } from "./input.js";
import { objectSchema } from "./input.js";
import type { Forecast, WeatherClient } from "./open-meteo.js";
import { findPresetCity, normalizeCityKey } from "./open-meteo.js";

const PREVIEW_TTL_MS = 5 * 60_000;
const MAX_PREVIEWS = 100;
function validateAlertThresholds(raw: RawInput): Validation<Thresholds> {
  const city = typeof raw.city === "string" ? raw.city.trim() : "";
  if (!city) return { ok: false, message: "请输入城市名（如 上海 / Beijing / Tokyo）" };
  const minTempC = Number(raw.minTempC);
  const maxTempC = Number(raw.maxTempC);
  const rainThresholdPct = Number(raw.rainThresholdPct);
  if (![minTempC, maxTempC, rainThresholdPct].every(Number.isFinite)) {
    return { ok: false, message: "阈值必须为有效数字" };
  }
  if (minTempC >= maxTempC) {
    return { ok: false, message: "低温阈值必须小于高温阈值" };
  }
  if (rainThresholdPct < 0 || rainThresholdPct > 100) {
    return { ok: false, message: "降水概率阈值必须在 0–100 之间" };
  }
  return { ok: true, data: { city, minTempC, maxTempC, rainThresholdPct } };
}

function hashAlertPayload(
  cityKey: string,
  minTempC: number,
  maxTempC: number,
  rainThresholdPct: number,
) {
  return createHash("sha256")
    .update(JSON.stringify({ cityKey, minTempC, maxTempC, rainThresholdPct }))
    .digest("hex")
    .slice(0, 16);
}

function buildAlertDiffs(
  targetUri: OperationPreview["targetUris"][number],
  current: AlertRule | null,
  next: Thresholds,
) {
  return [
    { targetUri, field: "minTempC", before: current?.minTempC ?? null, after: next.minTempC },
    { targetUri, field: "maxTempC", before: current?.maxTempC ?? null, after: next.maxTempC },
    {
      targetUri,
      field: "rainThresholdPct",
      before: current?.rainThresholdPct ?? null,
      after: next.rainThresholdPct,
    },
  ];
}

function loadPersistedAlerts(filePath: string | null): Map<string, AlertRule> {
  if (!filePath || !existsSync(filePath)) return new Map();
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    const items = Array.isArray(raw?.alerts) ? raw.alerts : [];
    const map = new Map<string, AlertRule>();
    for (const item of items) {
      if (item && typeof item.city === "string" && typeof item.id === "number") {
        map.set(normalizeCityKey(item.city), item);
      }
    }
    return map;
  } catch {
    return new Map();
  }
}

function savePersistedAlerts(filePath: string | null, alertsMap: Map<string, AlertRule>) {
  if (!filePath) return;
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(
    tmp,
    `${JSON.stringify({ version: 1, alerts: [...alertsMap.values()] }, null, 2)}\n`,
    "utf8",
  );
  renameSync(tmp, filePath);
}

function evaluateAlertAgainstWeather(rule: AlertRule, weather: Forecast) {
  const triggers = [];
  const currentTemp = weather.current?.temperature_2m;
  const currentRain = weather.daily?.precipitation_probability_max?.[0];
  const dayHigh = weather.daily?.temperature_2m_max?.[0];
  const dayLow = weather.daily?.temperature_2m_min?.[0];

  if (typeof currentTemp === "number" && currentTemp <= rule.minTempC) {
    triggers.push(`当前低温 ${currentTemp}℃ ≤ ${rule.minTempC}℃`);
  } else if (typeof dayLow === "number" && dayLow <= rule.minTempC) {
    triggers.push(`今日最低 ${dayLow}℃ ≤ ${rule.minTempC}℃`);
  }

  if (typeof currentTemp === "number" && currentTemp >= rule.maxTempC) {
    triggers.push(`当前高温 ${currentTemp}℃ ≥ ${rule.maxTempC}℃`);
  } else if (typeof dayHigh === "number" && dayHigh >= rule.maxTempC) {
    triggers.push(`今日最高 ${dayHigh}℃ ≥ ${rule.maxTempC}℃`);
  }

  if (typeof currentRain === "number" && currentRain >= rule.rainThresholdPct) {
    triggers.push(`降水概率 ${currentRain}% ≥ ${rule.rainThresholdPct}%`);
  }

  return {
    triggered: triggers.length > 0,
    status: triggers.length > 0 ? "告警中" : "正常",
    triggers,
    latestTempC: currentTemp ?? null,
    latestRainPct: currentRain ?? null,
  };
}

export function declareAlerts(
  builder: RuntimePluginDeclarationBuilder,
  { resolveLocation, fetchForecast }: WeatherClient,
  now: () => number,
  stateDir?: string,
) {
  const alertsFile = stateDir ? join(stateDir, "alerts.json") : null;
  const alertsByCity = loadPersistedAlerts(alertsFile);
  let nextAlertId =
    Math.max(0, ...[...alertsByCity.values()].map((item) => Number(item.id) || 0)) + 1;

  const previews = new Map<string, { hash: string; preimageHash: string; expiresAt: number }>();
  const getAlertByRawCity = (rawCity: string) =>
    alertsByCity.get(normalizeCityKey(rawCity)) ?? null;

  const computePreimage = (cityKey: string) =>
    createHash("sha256")
      .update(JSON.stringify(alertsByCity.get(cityKey) ?? null))
      .digest("hex")
      .slice(0, 16);

  const persistAlerts = () => savePersistedAlerts(alertsFile, alertsByCity);

  const prunePreviews = () => {
    const currentMs = now();
    for (const [token, entry] of previews.entries()) {
      if (entry.expiresAt <= currentMs) previews.delete(token);
    }
    while (previews.size >= MAX_PREVIEWS) {
      const oldest = previews.keys().next().value;
      if (!oldest) break;
      previews.delete(oldest);
    }
  };

  builder.operation<
    WeatherCalls[typeof OP_ALERTS]["input"],
    WeatherCalls[typeof OP_ALERTS]["output"]
  >({
    operationId: OP_ALERTS,
    description: "列出已保存的天气预警规则，并基于 Open-Meteo 实时评估是否触发告警",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      properties: {
        city: { type: "string", description: "可选按城市筛选" },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => ({
      ok: true,
      data: {
        city: typeof raw.city === "string" && raw.city.trim() ? raw.city.trim() : undefined,
      },
    })),
    preview: async () => ({
      targetUris: [`coco:${PLUGIN_NAME}:alerts/all`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const allRules = [...alertsByCity.values()].filter((rule) =>
        input.city
          ? normalizeCityKey(rule.city) === normalizeCityKey(input.city) ||
            rule.label === input.city
          : true,
      );
      const records: EvaluatedAlert[] = [];
      for (const rule of allRules) {
        let evaluation: ReturnType<typeof evaluateAlertAgainstWeather> = {
          triggered: false,
          status: "待获取",
          triggers: [],
          latestTempC: null,
          latestRainPct: null,
        };
        try {
          const loc = await resolveLocation(rule.city, ctx?.signal);
          const wx = await fetchForecast(loc, 1, ctx?.signal);
          evaluation = evaluateAlertAgainstWeather(rule, wx);
        } catch (err) {
          evaluation = {
            triggered: false,
            status: "拉取失败",
            triggers: [err instanceof Error ? err.message : String(err)],
            latestTempC: null,
            latestRainPct: null,
          };
        }
        records.push({
          ...rule,
          status: evaluation.status,
          triggered: evaluation.triggered,
          summary: evaluation.triggers.length > 0 ? evaluation.triggers.join("；") : "未触发",
          latestTempC: evaluation.latestTempC,
          latestRainPct: evaluation.latestRainPct,
        });
      }
      return {
        outcome: "confirmed",
        data: { records, persisted: Boolean(alertsFile) },
        details: {
          uiHint: {
            view: "table",
            pinned: true,
            title: "天气预警规则（实时评估）",
            system: PLUGIN_NAME,
            operationId: OP_ALERTS,
            statusField: "status",
            columns: [
              { key: "city", label: "城市" },
              { key: "status", label: "状态" },
              { key: "latestTempC", label: "实时℃" },
              { key: "latestRainPct", label: "降水%" },
              { key: "minTempC", label: "低温阈值" },
              { key: "maxTempC", label: "高温阈值" },
              { key: "rainThresholdPct", label: "降水阈值" },
              { key: "summary", label: "触发说明" },
            ],
          },
        },
      };
    },
  });

  builder.operation<
    WeatherCalls[typeof OP_PREVIEW_ALERT]["input"],
    WeatherCalls[typeof OP_PREVIEW_ALERT]["output"]
  >({
    operationId: OP_PREVIEW_ALERT,
    description: "预演天气预警阈值变更（生成 Diff、preimageHash 与一次性 previewToken）",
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
        rainThresholdPct: { type: "number", minimum: 0, maximum: 100 },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema(validateAlertThresholds),
    preview: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const current = getAlertByRawCity(input.city);
      const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}` as const;
      return {
        targetUris: [targetUri],
        preimageHash: computePreimage(cityKey),
        diffs: buildAlertDiffs(targetUri, current, input),
        affectedRows: 1,
      };
    },
    execute: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const current = getAlertByRawCity(input.city);
      const preimageHash = computePreimage(cityKey);
      const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}` as const;
      prunePreviews();
      const previewToken = randomUUID();
      previews.set(previewToken, {
        hash: hashAlertPayload(cityKey, input.minTempC, input.maxTempC, input.rainThresholdPct),
        preimageHash,
        expiresAt: now() + PREVIEW_TTL_MS,
      });
      const diffs = buildAlertDiffs(targetUri, current, input);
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

  builder.operation<
    WeatherCalls[typeof OP_SET_ALERT]["input"],
    WeatherCalls[typeof OP_SET_ALERT]["output"]
  >({
    operationId: OP_SET_ALERT,
    description: "保存天气预警规则（必须携带有效 previewToken；写入插件独立状态目录）",
    system: PLUGIN_NAME,
    declaredRiskLevel: "prod_write",
    hasWrites: true,
    parameterSchema: {
      type: "object",
      required: ["city", "minTempC", "maxTempC", "rainThresholdPct", "previewToken"],
      properties: {
        city: { type: "string" },
        minTempC: { type: "number" },
        maxTempC: { type: "number" },
        rainThresholdPct: { type: "number", minimum: 0, maximum: 100 },
        previewToken: { type: "string" },
        simulateUnknown: { type: "boolean" },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const base = validateAlertThresholds(raw);
      if (!base.ok) return base;
      const previewToken = typeof raw.previewToken === "string" ? raw.previewToken.trim() : "";
      if (!previewToken) {
        return { ok: false, message: "请先执行预览 Diff（缺少 previewToken）" };
      }
      return {
        ok: true,
        data: {
          ...base.data,
          previewToken,
          simulateUnknown: raw.simulateUnknown === true,
        },
      };
    }),
    preview: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const current = getAlertByRawCity(input.city);
      const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}` as const;
      return {
        targetUris: [targetUri],
        preimageHash: computePreimage(cityKey),
        diffs: buildAlertDiffs(targetUri, current, input),
        affectedRows: 1,
      };
    },
    execute: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const saved = previews.get(input.previewToken);
      if (!saved || saved.expiresAt <= now()) {
        previews.delete(input.previewToken);
        return {
          outcome: "rejected",
          errorMessage: "预览令牌无效或已过期，请重新预览。",
        };
      }
      const expectedHash = hashAlertPayload(
        cityKey,
        input.minTempC,
        input.maxTempC,
        input.rainThresholdPct,
      );
      if (saved.hash !== expectedHash || saved.preimageHash !== computePreimage(cityKey)) {
        return {
          outcome: "rejected",
          errorMessage: "规则内容或远端版本已变化，请重新预览 Diff。",
        };
      }
      previews.delete(input.previewToken);

      if (input.simulateUnknown) {
        const recoveryCommand = ["weather", "alerts", "--city", input.city, "--json"];
        return {
          outcome: "unknown",
          errorMessage: "模拟网络中断：未收到预警写入确认（exit 7）",
          recoveryHint: "写入结果不确定，已禁止自动重放。请先通过只读查询核实当前预警列表。",
          details: {
            code: "WRITE_OUTCOME_UNKNOWN",
            recovery: { command: recoveryCommand },
            uiHint: {
              view: "recovery",
              pinned: true,
              title: `预警规则写入待核实：${input.city}`,
              system: PLUGIN_NAME,
              operationId: OP_ALERTS,
              targetUri: `coco:${PLUGIN_NAME}:alert/${cityKey}`,
              recoveryCommand,
            },
          },
        };
      }

      const preset = findPresetCity(input.city);
      const existing = alertsByCity.get(cityKey);
      const next: AlertRule = {
        type: "WeatherAlert",
        id: existing?.id ?? nextAlertId++,
        city: preset?.city ?? input.city,
        label: preset?.label ?? input.city,
        minTempC: input.minTempC,
        maxTempC: input.maxTempC,
        rainThresholdPct: input.rainThresholdPct,
        updatedAt: new Date(now()).toISOString(),
      };
      alertsByCity.set(cityKey, next);
      persistAlerts();

      return {
        outcome: "confirmed",
        data: next,
        details: {
          uiHint: {
            view: "record",
            pinned: true,
            title: `WeatherAlert/${next.id} · ${next.label}`,
            system: PLUGIN_NAME,
            operationId: OP_ALERTS,
          },
        },
      };
    },
  });

  builder.operation<
    WeatherCalls[typeof OP_DELETE_ALERT]["input"],
    WeatherCalls[typeof OP_DELETE_ALERT]["output"]
  >({
    operationId: OP_DELETE_ALERT,
    description: "删除一条已保存的天气预警规则",
    system: PLUGIN_NAME,
    declaredRiskLevel: "prod_write",
    hasWrites: true,
    parameterSchema: {
      type: "object",
      required: ["city"],
      properties: { city: { type: "string" } },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const city = typeof raw.city === "string" ? raw.city.trim() : "";
      if (!city) return { ok: false, message: "请输入要删除的城市名" };
      return { ok: true, data: { city } };
    }),
    preview: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const current = getAlertByRawCity(input.city);
      const targetUri = `coco:${PLUGIN_NAME}:alert/${cityKey}` as const;
      return {
        targetUris: [targetUri],
        preimageHash: computePreimage(cityKey),
        diffs: [{ targetUri, field: "rule", before: current, after: null }],
        affectedRows: current ? 1 : 0,
      };
    },
    execute: async (input) => {
      const cityKey = normalizeCityKey(input.city);
      const deleted = alertsByCity.delete(cityKey);
      if (!deleted) {
        return {
          outcome: "rejected",
          errorMessage: `未找到「${input.city}」的预警规则`,
        };
      }
      persistAlerts();
      return {
        outcome: "confirmed",
        data: { deleted: input.city },
      };
    },
  });
}
