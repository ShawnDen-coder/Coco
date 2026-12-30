import { createHash, randomUUID } from "node:crypto";
import {
  ENTITY_NAME_RE,
  OP_CREATE,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
  PLUGIN_NAME,
} from "../contract.js";
import { classifyError, parseEnvelope, redactDeep } from "./cli.js";
import { normalizeFieldData, objectSchema, parseFieldPathList } from "./input.js";

const MAX_RECENT_CREATES = 50;
const PREVIEW_TTL_MS = 10 * 60_000;
const MAX_ISSUED_PREVIEWS = 100;
function canonicalizeCreatePayload(entity, data) {
  const sorted = {};
  for (const key of Object.keys(data).sort()) {
    sorted[key] = data[key];
  }
  return createHash("sha256")
    .update(JSON.stringify({ entity, data: sorted }), "utf8")
    .digest("hex");
}

export function createWriteOperations({ getActiveEnv, runCli, resolveActorKey }) {
  const recentCreates = [];
  let recentSeq = 0;
  const issuedPreviews = new Map();
  const pushRecent = (actorKey, entry) => {
    recentCreates.unshift({ actorKey, item: { seq: ++recentSeq, ...entry } });
    if (recentCreates.length > MAX_RECENT_CREATES) {
      recentCreates.length = MAX_RECENT_CREATES;
    }
  };

  const recordPreviewToken = (actorKey, entity, data) => {
    const now = Date.now();
    for (const [token, entry] of issuedPreviews.entries()) {
      if (entry.expiresAt <= now) issuedPreviews.delete(token);
    }
    if (issuedPreviews.size >= MAX_ISSUED_PREVIEWS) {
      const oldestKey = issuedPreviews.keys().next().value;
      if (oldestKey) issuedPreviews.delete(oldestKey);
    }
    const previewToken = randomUUID();
    issuedPreviews.set(previewToken, {
      actorKey,
      hash: canonicalizeCreatePayload(entity, data),
      expiresAt: now + PREVIEW_TTL_MS,
    });
    return previewToken;
  };

  const consumePreviewToken = (actorKey, previewToken, entity, data) => {
    if (typeof previewToken !== "string" || !previewToken.trim()) {
      return { ok: false, message: "请先执行预览变更再确认创建" };
    }
    const record = issuedPreviews.get(previewToken);
    if (!record || record.expiresAt <= Date.now()) {
      issuedPreviews.delete(previewToken);
      return { ok: false, message: "预览令牌已过期或无效，请重新预览变更" };
    }
    if (record.actorKey !== actorKey) {
      return { ok: false, message: "预览令牌与当前用户不匹配，请重新预览变更" };
    }
    const expectedHash = canonicalizeCreatePayload(entity, data);
    if (record.hash !== expectedHash) {
      return { ok: false, message: "字段内容已变更，请重新执行预览变更" };
    }
    issuedPreviews.delete(previewToken);
    return { ok: true };
  };

  return function declareWrites(builder) {
    builder.operation({
      operationId: OP_PREVIEW_CREATE,
      description: "离线预览建单变更（shotgrid create -n --json），不写入远端。",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      parameterSchema: {
        type: "object",
        required: ["entity", "data"],
        properties: {
          entity: { type: "string" },
          data: { type: "object", additionalProperties: true },
          returnFields: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
      inputSchema: objectSchema((raw) => {
        const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
        if (!ENTITY_NAME_RE.test(entity)) {
          return { ok: false, message: `非法实体名: "${entity}"` };
        }
        const dataCheck = normalizeFieldData(raw.data);
        if (!dataCheck.ok) return dataCheck;
        const fieldsCheck = parseFieldPathList(raw.returnFields, "returnFields");
        if (!fieldsCheck.ok) return fieldsCheck;
        return {
          ok: true,
          data: { entity, data: dataCheck.data, returnFields: fieldsCheck.data },
        };
      }),
      preview: async (input) => ({
        targetUris: [`shotgrid:create:${input.entity}`],
        preimageHash: "dry-run",
        diffs: Object.entries(input.data).map(([field, after]) => ({
          targetUri: `shotgrid:create:${input.entity}`,
          field,
          before: null,
          after,
        })),
        affectedRows: 1,
      }),
      execute: async (input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const payload = JSON.stringify({
          entity: input.entity,
          data: input.data,
          returnFields: input.returnFields,
        });
        const result = await runCli(
          ["create", "-f", "-", "-n", "--no-input", "--json"],
          { stdin: payload, env: activeEnv },
          ctx,
        );
        const env = parseEnvelope(result.stdout);
        if (result.exitCode === 0 && env?.ok === true) {
          const previewToken = recordPreviewToken(resolveActorKey(ctx), input.entity, input.data);
          return {
            outcome: "confirmed",
            data: { ...redactDeep(env.data, activeEnv), previewToken },
            details: {
              diffs: Object.entries(input.data).map(([field, after]) => ({
                field,
                before: null,
                after,
              })),
              uiHint: {
                view: "diff",
                pinned: true,
                title: `预演创建 ${input.entity}`,
                system: PLUGIN_NAME,
                operationId: OP_PREVIEW_CREATE,
              },
            },
          };
        }
        return classifyError(result, false, activeEnv);
      },
    });

    builder.operation({
      operationId: OP_CREATE,
      description: "确认后创建一条任意 ShotGrid 实体记录（遇退出码 7 绝不重试）",
      system: PLUGIN_NAME,
      declaredRiskLevel: "prod_write",
      hasWrites: true,
      inputSchema: objectSchema((raw) => {
        if (raw.confirmed !== true) {
          return { ok: false, message: "创建记录前必须显式确认 (confirmed: true)" };
        }
        const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
        if (!ENTITY_NAME_RE.test(entity)) {
          return { ok: false, message: `非法实体名: "${entity}"` };
        }
        const dataCheck = normalizeFieldData(raw.data);
        if (!dataCheck.ok) return dataCheck;
        const fieldsCheck = parseFieldPathList(raw.returnFields, "returnFields");
        if (!fieldsCheck.ok) return fieldsCheck;
        const previewToken = typeof raw.previewToken === "string" ? raw.previewToken.trim() : "";
        if (!previewToken) {
          return { ok: false, message: "请先执行预览变更再确认创建" };
        }
        return {
          ok: true,
          data: { entity, data: dataCheck.data, returnFields: fieldsCheck.data, previewToken },
        };
      }),
      preview: async (input) => ({
        targetUris: [`shotgrid:create:${input.entity}`],
        preimageHash: "create",
        diffs: Object.entries(input.data).map(([field, after]) => ({
          targetUri: `shotgrid:create:${input.entity}`,
          field,
          before: null,
          after,
        })),
        affectedRows: 1,
      }),
      execute: async (input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const tokenCheck = consumePreviewToken(
          actorKey,
          input.previewToken,
          input.entity,
          input.data,
        );
        if (!tokenCheck.ok) {
          return {
            outcome: "rejected",
            errorMessage: tokenCheck.message,
            details: { code: "PREVIEW_REQUIRED" },
          };
        }
        const activeEnv = getActiveEnv(ctx);
        const payload = JSON.stringify({
          entity: input.entity,
          data: input.data,
          returnFields: input.returnFields,
        });
        const result = await runCli(
          ["create", "-f", "-", "-y", "--no-input", "--json"],
          { stdin: payload, env: activeEnv },
          ctx,
        );
        const env = parseEnvelope(result.stdout);
        const at = new Date().toISOString();
        if (result.exitCode === 0 && env?.ok === true) {
          const created = redactDeep(env.data, activeEnv);
          pushRecent(actorKey, {
            entity: created?.type ?? input.entity,
            id: created?.id ?? null,
            status: "confirmed",
            summary: input.data.code || input.data.content || input.data.title || "",
            at,
          });
          return { outcome: "confirmed", data: created };
        }
        const errResult = classifyError(result, true, activeEnv);
        pushRecent(actorKey, {
          entity: input.entity,
          id: null,
          status: errResult.outcome === "unknown" ? "unknown" : "rejected",
          summary: input.data.code || input.data.content || input.data.title || "",
          errorMessage: errResult.errorMessage,
          at,
        });
        return errResult;
      },
    });

    builder.operation({
      operationId: OP_RECENT_CREATES,
      description: "获取当前用户在本服务进程内的最近建单记录",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid:recent"],
        preimageHash: "mem",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const items = recentCreates
          .filter((entry) => entry.actorKey === actorKey)
          .map((entry) => entry.item);
        return { outcome: "confirmed", data: { items } };
      },
    });
  };
}
