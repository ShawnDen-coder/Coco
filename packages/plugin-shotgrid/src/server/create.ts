import { createHash, randomUUID } from "node:crypto";
import type { EntityRef, RecentCreate } from "../contract.js";
import {
  ENTITY_NAME_RE,
  OP_CREATE,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
  PLUGIN_NAME,
} from "../contract.js";
import type { Builder, Client, WriteTarget } from "./auth.js";
import { classifyError, isReadOnly, parseEnvelope, redactDeep } from "./cli.js";
import type { RawInput } from "./input.js";
import { normalizeFieldData, objectSchema, parseFieldPathList } from "./input.js";

const MAX_RECENT_CREATES = 50;
const PREVIEW_TTL_MS = 10 * 60_000;
const MAX_ISSUED_PREVIEWS = 100;
function canonicalizeCreatePayload(
  entity: string,
  data: RawInput,
  returnFields: string[],
  target: WriteTarget,
) {
  const sorted: RawInput = {};
  for (const key of Object.keys(data).sort()) {
    sorted[key] = data[key];
  }
  return createHash("sha256")
    .update(JSON.stringify({ entity, data: sorted, returnFields, target }), "utf8")
    .digest("hex");
}

export function createWriteOperations({
  getActiveEnv,
  runCli,
  resolveActorKey,
  writeTarget,
}: Client) {
  const recentCreates: { actorKey: string; item: RecentCreate }[] = [];
  let recentSeq = 0;
  const issuedPreviews = new Map<string, { actorKey: string; hash: string; expiresAt: number }>();
  const pushRecent = (actorKey: string, entry: Omit<RecentCreate, "seq">) => {
    recentCreates.unshift({ actorKey, item: { seq: ++recentSeq, ...entry } });
    if (recentCreates.length > MAX_RECENT_CREATES) {
      recentCreates.length = MAX_RECENT_CREATES;
    }
  };

  const recordPreviewToken = (
    actorKey: string,
    ...args: Parameters<typeof canonicalizeCreatePayload>
  ) => {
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
      hash: canonicalizeCreatePayload(...args),
      expiresAt: now + PREVIEW_TTL_MS,
    });
    return previewToken;
  };

  const consumePreviewToken = (
    actorKey: string,
    previewToken: string,
    ...args: Parameters<typeof canonicalizeCreatePayload>
  ) => {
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
    const expectedHash = canonicalizeCreatePayload(...args);
    if (record.hash !== expectedHash) {
      return { ok: false, message: "站点、档案或字段内容已变更，请重新执行预览变更" };
    }
    issuedPreviews.delete(previewToken);
    return { ok: true };
  };

  return function declareWrites(builder: Builder) {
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
        targetUris: [`shotgrid:create:${input.entity}/new`],
        preimageHash: "dry-run",
        diffs: Object.entries(input.data).map(([field, after]) => ({
          targetUri: `shotgrid:create:${input.entity}/new` as const,
          field,
          before: null,
          after,
        })),
        affectedRows: 1,
      }),
      execute: async (input, ctx) => {
        const activeEnv = await getActiveEnv(ctx);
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
        const env = parseEnvelope<{ dryRun: boolean; action: string; target: { type: string } }>(
          result.stdout,
        );
        if (result.exitCode === 0 && env?.ok === true) {
          if (
            env.data?.dryRun !== true ||
            env.data.action !== "create" ||
            env.data.target?.type !== input.entity
          )
            return { outcome: "rejected", errorMessage: "CLI 未返回匹配的创建预览" };
          const target = await writeTarget(activeEnv, ctx);
          const previewToken = recordPreviewToken(
            resolveActorKey(ctx),
            input.entity,
            input.data,
            input.returnFields,
            target,
          );
          return {
            outcome: "confirmed",
            data: {
              ...redactDeep(env.data, activeEnv),
              changes: redactDeep(
                Object.entries(input.data).map(([field, proposed]) => ({
                  field,
                  proposed,
                  operation: proposed === null ? "clear" : "set",
                })),
                activeEnv,
              ),
              previewToken,
              site: target.site,
              profile: target.profile,
            },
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
      parameterSchema: {
        type: "object",
        required: ["entity", "data", "confirmed", "previewToken"],
        additionalProperties: false,
        properties: {
          entity: { type: "string" },
          data: { type: "object", additionalProperties: true },
          returnFields: { type: "array", items: { type: "string" } },
          confirmed: { const: true },
          previewToken: { type: "string" },
        },
      },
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
      preview: async (input, ctx) => {
        if (ctx?.principal?.kind === "scheduler") throw Error("ShotGrid 变更需要交互审批");
        const target = await writeTarget(await getActiveEnv(ctx), ctx);
        const targetUri = `shotgrid:${new URL(target.site).host}:${input.entity}/new` as const;
        const diffs: {
          targetUri: typeof targetUri;
          field: string;
          before: unknown;
          after: unknown;
        }[] = Object.entries(input.data).map(([field, after]) => ({
          targetUri,
          field,
          before: null,
          after,
        }));
        if (target.profile)
          diffs.unshift({
            targetUri,
            field: "登录档案",
            before: target.profile,
            after: target.profile,
          });
        if (diffs.length > 20 || JSON.stringify(diffs).length > 1150)
          throw Error("变更过长，请减少字段后重新预览");
        return {
          targetUris: [targetUri],
          preimageHash: canonicalizeCreatePayload(
            input.entity,
            input.data,
            input.returnFields,
            target,
          ),
          diffs,
          affectedRows: 1,
        };
      },
      execute: async (input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const activeEnv = await getActiveEnv(ctx);
        let target: WriteTarget;
        try {
          target = await writeTarget(activeEnv, ctx);
        } catch {
          return { outcome: "rejected", errorMessage: "无法确认登录站点，请重新连接并预览" };
        }
        const tokenCheck = consumePreviewToken(
          actorKey,
          input.previewToken,
          input.entity,
          input.data,
          input.returnFields,
          target,
        );
        if (!tokenCheck.ok) {
          return {
            outcome: "rejected",
            errorMessage: tokenCheck.message,
            details: { code: "PREVIEW_REQUIRED" },
          };
        }
        if (ctx?.signal?.aborted || isReadOnly(activeEnv))
          return { outcome: "rejected", errorMessage: "已取消或当前连接为只读" };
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
        const env = parseEnvelope<EntityRef>(result.stdout);
        const at = new Date().toISOString();
        if (
          result.exitCode === 0 &&
          env?.ok === true &&
          env.meta?.outcome === "confirmed" &&
          env.data?.type === input.entity &&
          Number.isSafeInteger(env.data.id) &&
          env.data.id > 0
        ) {
          const created = redactDeep(env.data, activeEnv);
          pushRecent(actorKey, {
            entity: created?.type ?? input.entity,
            id: created?.id ?? null,
            status: "confirmed",
            summary: String(input.data.code || input.data.content || input.data.title || ""),
            at,
          });
          return { outcome: "confirmed", data: created };
        }
        const errResult = classifyError(result, true, activeEnv);
        pushRecent(actorKey, {
          entity: input.entity,
          id: null,
          status: errResult.outcome === "unknown" ? "unknown" : "rejected",
          summary: String(input.data.code || input.data.content || input.data.title || ""),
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
        targetUris: ["coco:plugin:studio.shotgrid/recent"],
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
