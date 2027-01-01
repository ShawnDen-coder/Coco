import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { EntityRef } from "../contract.js";
import { ENTITY_NAME_RE, OP_DELETE, OP_REVIVE, OP_UPDATE, PLUGIN_NAME } from "../contract.js";
import type { Builder, Client, WriteTarget } from "./auth.js";
import { classifyError, isReadOnly, parseEnvelope, redactDeep } from "./cli.js";
import type { RawInput, Validation } from "./input.js";
import { isPositiveInt, normalizeFieldData, objectSchema } from "./input.js";

const targetProperties = { entity: { type: "string" }, id: { type: "integer", minimum: 1 } };
const updateProperties = {
  ...targetProperties,
  data: { type: "object", additionalProperties: true },
  multiEntityUpdateModes: {
    type: "object",
    additionalProperties: { type: "string", enum: ["add", "remove", "set"] },
  },
};
interface Mutation {
  entity: string;
  id: number;
  data?: RawInput;
  multiEntityUpdateModes?: Record<string, string>;
}
interface Preview {
  dryRun: boolean;
  action: string;
  diff: boolean;
  target: EntityRef;
  changes: { field: string; operation: string; observed: unknown; proposed: unknown }[];
}
function parseMutation(raw: RawInput, update: boolean): Validation<Mutation> {
  if (Object.keys(raw).some((k) => !Object.hasOwn(update ? updateProperties : targetProperties, k)))
    return { ok: false, message: "不支持的写入参数" };
  if (typeof raw.entity !== "string" || !ENTITY_NAME_RE.test(raw.entity) || !isPositiveInt(raw.id))
    return { ok: false, message: "请提供实体 API 名和单条记录的正整数 ID" };
  const target = { entity: raw.entity, id: raw.id };
  if (!update) return { ok: true, data: target };
  const fields = normalizeFieldData(raw.data);
  if (!fields.ok) return fields;
  const modes = raw.multiEntityUpdateModes;
  if (modes !== undefined) {
    if (!modes || typeof modes !== "object" || Array.isArray(modes))
      return { ok: false, message: "请按字段指定多实体变更方式" };
    for (const [key, mode] of Object.entries(modes)) {
      const links = fields.data[key];
      if (
        typeof mode !== "string" ||
        !["add", "remove", "set"].includes(mode) ||
        !Array.isArray(links) ||
        links.some(
          (link) =>
            typeof link?.type !== "string" ||
            !ENTITY_NAME_RE.test(link.type) ||
            !isPositiveInt(link.id),
        )
      )
        return { ok: false, message: "多实体变更必须使用有效的实体引用列表和 add、remove 或 set" };
    }
  }
  return {
    ok: true,
    data: {
      ...target,
      data: fields.data,
      ...(modes ? { multiEntityUpdateModes: modes as Record<string, string> } : {}),
    },
  };
}

function matchesTarget(record: Partial<EntityRef> | undefined, input: Mutation) {
  return record?.type === input.entity && record.id === input.id;
}

export function declareMutations(
  builder: Builder,
  { runCli, getActiveEnv, resolveActorKey, writeTarget }: Client,
) {
  for (const [action, operationId, description] of [
    [
      "update",
      OP_UPDATE,
      "更新单条记录。先检查字段约束。增删多实体链接用 multiEntityUpdateModes 的 add/remove，不要覆盖列表。",
    ],
    ["delete", OP_DELETE, "将一条指定记录移至回收站（软删除）。"],
    ["revive", OP_REVIVE, "从回收站恢复一条指定记录。"],
  ] as const) {
    // Only a prepared operation uses the same validated object for preview and
    // execution. A separate plugin.invokeOperation or replay cannot reuse it.
    const plans = new WeakMap<Mutation, { actor: string; target: WriteTarget; stdin: string }>();
    const isUpdate = action === "update";
    builder.operation({
      operationId,
      system: PLUGIN_NAME,
      description: `${description} 需要用户审批，结果未知时禁止重试。`,
      declaredRiskLevel: action === "delete" ? "destructive" : "prod_write",
      hasWrites: true,
      parameterSchema: {
        type: "object",
        properties: isUpdate ? updateProperties : targetProperties,
        required: isUpdate ? ["entity", "id", "data"] : ["entity", "id"],
        additionalProperties: false,
      },
      inputSchema: objectSchema((raw) => parseMutation(raw, isUpdate)),
      async preview(input, ctx) {
        plans.delete(input);
        if (ctx?.principal?.kind === "scheduler") throw Error("ShotGrid 变更需要交互审批");
        const env = await getActiveEnv(ctx);
        const target = await writeTarget(env, ctx);
        const args = [action, "-f", "-", "-n", "--no-input", "--json"];
        if (action !== "delete") args.push("--diff");
        const stdin = JSON.stringify(input);
        const result = await runCli(args, { stdin, env }, ctx);
        const response = parseEnvelope<Preview>(result.stdout);
        const plan = response?.data;
        if (result.exitCode !== 0 || response?.ok !== true)
          throw Error(classifyError(result, false, env).errorMessage);
        if (plan?.dryRun !== true || plan.action !== action || !matchesTarget(plan.target, input))
          throw Error("CLI 预览的操作或目标不符");
        const ref = `${input.entity}/${input.id}` as const;
        const targetUri = `shotgrid:${new URL(target.site).host}:${ref}` as const;
        let changes = plan.changes;
        if (action === "delete") {
          // The CLI's delete dry run is offline. Check visibility separately.
          const get = await runCli(["get", ref, "--fields", "id", "--json"], { env }, ctx);
          const record = parseEnvelope<EntityRef>(get.stdout);
          if (get.exitCode !== 0 || record?.ok !== true || !matchesTarget(record.data, input))
            throw Error("无法确认记录存在且可见，已停止删除");
          changes = [{ field: "retired", operation: "set", observed: false, proposed: true }];
        } else if (plan.diff !== true || !Array.isArray(changes) || !changes.length)
          throw Error("CLI 未返回实际字段差异");
        if (isUpdate) {
          if (!input.data) throw Error("缺少变更字段");
          const keys = new Set(Object.keys(input.data));
          for (const change of changes) {
            const field = change.field;
            if (
              !keys.delete(field) ||
              !Object.hasOwn(change, "observed") ||
              !Object.hasOwn(change, "proposed") ||
              !isDeepStrictEqual(change.proposed, input.data[field]) ||
              change.operation !==
                (input.multiEntityUpdateModes?.[field] ??
                  (input.data[field] === null ? "clear" : "set"))
            )
              throw Error("变更预览不完整，无法审批");
          }
          if (keys.size) throw Error("变更预览缺少请求字段");
        }
        if (
          action === "revive" &&
          (changes.length !== 1 ||
            changes[0]?.field !== "retired" ||
            changes[0].observed !== true ||
            changes[0].proposed !== false)
        )
          throw Error("目标未处于可恢复状态");
        const diffs = changes.map((change) => ({
          targetUri,
          field: `${change.field} (${change.operation})`,
          before: change.observed,
          after: change.proposed,
        }));
        if (target.profile)
          diffs.unshift({
            targetUri,
            field: "登录档案",
            before: target.profile,
            after: target.profile,
          });
        if (diffs.length > 20 || JSON.stringify(diffs).length > 1150)
          throw Error("变更过长，无法完整展示审批内容。请拆分变更。");
        const preimageHash = createHash("sha256")
          .update(JSON.stringify({ target, action, stdin, diffs }))
          .digest("hex");
        plans.set(input, { actor: resolveActorKey(ctx), target, stdin });
        return {
          targetUris: [targetUri],
          preimageHash,
          diffs: redactDeep(diffs, env),
          affectedRows: 1,
        };
      },
      async execute(input, ctx) {
        const plan = plans.get(input);
        plans.delete(input);
        if (!plan || plan.actor !== resolveActorKey(ctx) || plan.stdin !== JSON.stringify(input))
          return { outcome: "rejected", errorMessage: "请通过审批流程重新预览变更" };
        const env = await getActiveEnv(ctx);
        if (isReadOnly(env)) return { outcome: "rejected", errorMessage: "ShotGrid 当前为只读" };
        let target: WriteTarget;
        try {
          target = await writeTarget(env, ctx);
        } catch {
          return { outcome: "rejected", errorMessage: "无法重新确认登录站点" };
        }
        if (ctx?.signal?.aborted || JSON.stringify(target) !== JSON.stringify(plan.target))
          return { outcome: "rejected", errorMessage: "操作已取消或登录目标已变化" };
        const result = await runCli(
          [action, "-f", "-", "-y", "--no-input", "--json"],
          { stdin: plan.stdin, env },
          ctx,
        );
        const response = parseEnvelope<EntityRef>(result.stdout);
        if (
          result.exitCode === 0 &&
          response?.ok === true &&
          response.meta?.outcome === "confirmed" &&
          matchesTarget(response.data, input)
        )
          return { outcome: "confirmed", data: redactDeep(response.data, env) };
        return classifyError(result, true, env);
      },
    });
  }
}
