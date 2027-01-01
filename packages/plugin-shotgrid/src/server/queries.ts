import type { Field, RecordSummary } from "../contract.js";
import {
  ENTITY_NAME_RE,
  FIELD_PATH_RE,
  OP_ENTITIES,
  OP_EXPLAIN,
  OP_FIND,
  OP_GET,
  OP_SUMMARIZE,
  PLUGIN_NAME,
  TARGET_RE,
} from "../contract.js";
import type { Builder, Client } from "./auth.js";
import type { Envelope } from "./cli.js";
import { classifyError, parseEnvelope, redactDeep } from "./cli.js";
import type { RawInput, Validation } from "./input.js";
import { isPositiveInt, objectSchema, parseFieldPathList } from "./input.js";

const projectSchema = { type: "integer", minimum: 1 };
const offsetSchema = { type: "integer", minimum: 0 };
const filtersSchema = {
  description:
    "ShotGrid 条件数组或嵌套的 {filter_operator: all/any, filters: [...]}。项目限制始终额外取交集。",
  anyOf: [
    { type: "array", items: {} },
    {
      type: "object",
      required: ["filter_operator", "filters"],
      properties: {
        filter_operator: { enum: ["all", "any"] },
        filters: { type: "array", items: {} },
      },
      additionalProperties: false,
    },
  ],
};

// Validate the shape here; the CLI validates the operator-specific arity and values.
function validGroup(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object") return false;
  const group = value as RawInput;
  return (
    depth < 16 &&
    (group.filter_operator === "any" || group.filter_operator === "all") &&
    Array.isArray(group.filters) &&
    group.filters.every((item) => validFilter(item, depth + 1))
  );
}
function validFilter(item: unknown, depth: number): boolean {
  return Array.isArray(item)
    ? item.length >= 3 && validPath(item[0]) && typeof item[1] === "string" && item[1].length > 0
    : validGroup(item, depth);
}
export function scopedQuery(raw: RawInput): Validation<{ entity: string; filters: unknown[] }> {
  const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
  if (!ENTITY_NAME_RE.test(entity)) return { ok: false, message: "非法实体名" };
  if (raw.projectId !== undefined && !isPositiveInt(raw.projectId))
    return { ok: false, message: "projectId 必须是正整数" };
  const filters = raw.filters === undefined ? [] : raw.filters;
  if (
    Array.isArray(filters) ? !filters.every((item) => validFilter(item, 0)) : !validGroup(filters)
  )
    return { ok: false, message: "filters 必须是条件数组或 all/any 分组" };
  // Do not append a project constraint inside an OR group.
  const list = Array.isArray(filters) ? [...filters] : [filters];
  if (raw.projectId !== undefined)
    list.push(
      entity === "Project"
        ? ["id", "is", raw.projectId]
        : ["project", "is", { type: "Project", id: raw.projectId }],
    );
  return { ok: true, data: { entity, filters: list } };
}
function schemaPage(env: Envelope<unknown>, count: number) {
  return { count, nextOffset: env.meta?.nextOffset ?? null };
}
const summaryTypes = [
  "record_count",
  "count",
  "sum",
  "maximum",
  "minimum",
  "average",
  "earliest",
  "latest",
  "percentage",
  "status_percentage",
  "status_percentage_as_float",
  "status_list",
  "checked",
  "unchecked",
];
const groupingTypes = [
  "exact",
  "tens",
  "hundreds",
  "thousands",
  "tensofthousands",
  "hundredsofthousands",
  "millions",
  "day",
  "week",
  "month",
  "quarter",
  "year",
  "clustered_date",
  "oneday",
  "fivedays",
  "entitytype",
];
function validPath(value: unknown) {
  return typeof value === "string" && FIELD_PATH_RE.test(value);
}
function validDirection(value: unknown) {
  return value === "asc" || value === "desc";
}

export function declareQueries(builder: Builder, { getActiveEnv, runCli }: Client) {
  builder.operation({
    operationId: OP_ENTITIES,
    description: "按项目、名称和偏移量分页查看 ShotGrid 实体类型，支持自定义实体。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      properties: {
        projectId: projectSchema,
        search: { type: "string" },
        custom: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: offsetSchema,
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema(({ projectId, search, custom, limit = 100, offset = 0 }) => {
      if (projectId !== undefined && !isPositiveInt(projectId))
        return { ok: false, message: "projectId 必须是正整数" };
      if (
        !isPositiveInt(limit) ||
        limit > 200 ||
        typeof offset !== "number" ||
        !Number.isSafeInteger(offset) ||
        offset < 0
      )
        return { ok: false, message: "limit 必须是 1..200，offset 必须是非负整数" };
      if (
        (search !== undefined && (typeof search !== "string" || !search.trim())) ||
        (custom !== undefined && typeof custom !== "boolean")
      )
        return { ok: false, message: "请检查实体筛选条件" };
      return { ok: true, data: { projectId, search: search?.trim(), custom, limit, offset } };
    }),
    preview: async () => ({
      targetUris: ["coco:plugin:studio.shotgrid/entities"],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = await getActiveEnv(ctx);
      const args = ["entities"];
      if (input.projectId) args.push("-p", String(input.projectId));
      if (input.search) args.push("--search", input.search);
      if (input.custom) args.push("--custom");
      args.push("--limit", String(input.limit), "--offset", String(input.offset), "--json");
      const result = await runCli(args, { env: activeEnv }, ctx);
      const env = parseEnvelope<unknown[]>(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: {
            entities: redactDeep(env.data ?? [], activeEnv),
            pagination: schemaPage(env, env.data?.length ?? 0),
          },
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });

  builder.operation({
    operationId: OP_EXPLAIN,
    description: "查看任意 ShotGrid 实体字段或 Entity.field 候选值与约束。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      required: ["target"],
      properties: {
        target: { type: "string", description: "Entity 或 Entity.field" },
        projectId: { type: "integer", description: "可选项目 ID" },
        editable: { type: "boolean", description: "是否仅返回可编辑字段（默认 true）" },
        required: { type: "boolean", description: "是否仅返回必填字段" },
        search: { type: "string", description: "字段名搜索关键字" },
        offset: offsetSchema,
        type: { type: "string", description: "字段类型" },
        limit: { type: "integer", minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const target = typeof raw.target === "string" ? raw.target.trim() : "";
      if (!TARGET_RE.test(target)) {
        return {
          ok: false,
          message: `非法 target: "${target}"（应为 Entity 或 Entity.field）`,
        };
      }
      const projectId = raw.projectId;
      if (projectId !== undefined && !isPositiveInt(projectId)) {
        return { ok: false, message: "projectId 必须是正整数" };
      }
      const limit = raw.limit === undefined ? 100 : raw.limit;
      if (!isPositiveInt(limit) || limit > 200) {
        return { ok: false, message: "limit 必须是 1..200 的整数" };
      }
      const offset = raw.offset === undefined ? 0 : raw.offset;
      if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0)
        return { ok: false, message: "offset 必须是非负整数" };
      const search = typeof raw.search === "string" ? raw.search.trim() : undefined;
      return {
        ok: true,
        data: {
          target,
          offset,
          type: typeof raw.type === "string" ? raw.type.trim() : undefined,
          projectId: isPositiveInt(projectId) ? projectId : undefined,
          editable: raw.editable !== false,
          required: raw.required === true,
          search: search || undefined,
          limit,
        },
      };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:query:schema/${input.target}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = await getActiveEnv(ctx);
      const args = ["explain", input.target];
      if (input.projectId) args.push("-p", String(input.projectId));
      const isSingleField = input.target.includes(".");
      if (!isSingleField) {
        if (input.editable) args.push("--editable");
        if (input.required) args.push("--required");
        if (input.search) args.push("--search", input.search);
        if (input.type) args.push("--type", input.type);
        args.push("--limit", String(input.limit), "--offset", String(input.offset));
      }
      args.push("--json");

      const result = await runCli(args, { env: activeEnv }, ctx);
      const env = parseEnvelope<{ fields?: Field[] }>(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: isSingleField
            ? redactDeep(env.data, activeEnv)
            : {
                ...redactDeep(env.data, activeEnv),
                pagination: schemaPage(env, env.data?.fields?.length ?? 0),
              },
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });

  builder.operation({
    operationId: OP_FIND,
    description: "通用查询任意 ShotGrid 实体记录。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      required: ["entity"],
      properties: {
        entity: { type: "string" },
        projectId: { type: "integer" },
        fields: { type: "array", items: { type: "string" } },
        filters: filtersSchema,
        retiredOnly: { type: "boolean" },
        order: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: {
            type: "object",
            required: ["field_name", "direction"],
            properties: { field_name: { type: "string" }, direction: { enum: ["asc", "desc"] } },
            additionalProperties: false,
          },
        },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        page: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const fieldsCheck = parseFieldPathList(raw.fields, "fields");
      if (!fieldsCheck.ok) return fieldsCheck;
      const query = scopedQuery(raw);
      if (!query.ok) return query;
      const { order, retiredOnly, limit = 25, page = 1 } = raw;
      if (
        !isPositiveInt(limit) ||
        limit > 100 ||
        !isPositiveInt(page) ||
        !Number.isSafeInteger((page - 1) * limit)
      )
        return { ok: false, message: "请检查分页参数" };
      if (
        order !== undefined &&
        (!Array.isArray(order) ||
          !order.length ||
          order.length > 10 ||
          order.some((o) => !validPath(o?.field_name) || !validDirection(o.direction)))
      )
        return { ok: false, message: "请检查排序字段和方向" };
      if (retiredOnly !== undefined && typeof retiredOnly !== "boolean")
        return { ok: false, message: "retiredOnly 应为布尔值" };
      return {
        ok: true,
        data: { ...query.data, fields: fieldsCheck.data, order, retiredOnly, limit, page },
      };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:query:find/${input.entity}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = await getActiveEnv(ctx);
      const payload = JSON.stringify({
        entity: input.entity,
        fields: input.fields,
        filters: input.filters,
        order: input.order,
        retiredOnly: input.retiredOnly,
        limit: input.limit,
        page: input.page,
      });
      const result = await runCli(
        ["find", "-f", "-", "--json"],
        { stdin: payload, env: activeEnv },
        ctx,
      );
      const env = parseEnvelope<RecordSummary[]>(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        const records = redactDeep(env.data ?? [], activeEnv);
        return {
          outcome: "confirmed",
          data: {
            records,
            pagination: {
              page: input.page,
              limit: input.limit,
              count: records.length,
              hasMore: env.meta?.hasMore ?? null,
            },
          },
          details: {
            uiHint: {
              view: "table",
              pinned: true,
              title: `${input.entity} 查询`,
              system: PLUGIN_NAME,
              operationId: OP_FIND,
              statusField: "sg_status_list",
              ...(input.entity === "Task"
                ? {
                    columnFormats: {
                      task_assignees: "person",
                      duration: { type: "duration", minutesPerWorkday: 480 },
                    },
                  }
                : {}),
            },
          },
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });

  builder.operation({
    operationId: OP_SUMMARIZE,
    description:
      "按项目和筛选条件在 ShotGrid 服务端统计总数或分组汇总，不要用一页记录估计总数。例如 summaryFields: [{field:'id',type:'count'}]。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      required: ["entity", "summaryFields"],
      additionalProperties: false,
      properties: {
        entity: { type: "string" },
        projectId: projectSchema,
        filters: filtersSchema,
        summaryFields: {
          type: "array",
          minItems: 1,
          maxItems: 10,
          items: {
            type: "object",
            required: ["field", "type"],
            properties: { field: { type: "string" }, type: { enum: summaryTypes } },
            additionalProperties: false,
          },
        },
        grouping: {
          type: "array",
          maxItems: 3,
          items: {
            type: "object",
            required: ["field"],
            properties: {
              field: { type: "string" },
              type: { enum: groupingTypes },
              direction: { enum: ["asc", "desc"] },
            },
            additionalProperties: false,
          },
        },
      },
    },
    inputSchema: objectSchema((raw) => {
      const query = scopedQuery(raw);
      if (!query.ok) return query;
      const { summaryFields, grouping } = raw;
      if (
        !Array.isArray(summaryFields) ||
        !summaryFields.length ||
        summaryFields.length > 10 ||
        summaryFields.some((s) => !validPath(s?.field) || !summaryTypes.includes(s.type)) ||
        new Set(summaryFields.map((s) => s.field)).size !== summaryFields.length
      )
        return { ok: false, message: "请为 1 至 10 个不同字段指定有效的聚合方式" };
      if (
        grouping !== undefined &&
        (!Array.isArray(grouping) ||
          grouping.length > 3 ||
          grouping.some(
            (g) =>
              !validPath(g?.field) ||
              (g.type !== undefined && !groupingTypes.includes(g.type)) ||
              (g.direction !== undefined && !validDirection(g.direction)),
          ))
      )
        return { ok: false, message: "请检查分组方式，最多 3 层" };
      return { ok: true, data: { ...query.data, summaryFields, grouping } };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:query:summarize/${input.entity}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const env = await getActiveEnv(ctx);
      const result = await runCli(
        ["summarize", "-f", "-", "--json"],
        { env, stdin: JSON.stringify(input) },
        ctx,
      );
      const response = parseEnvelope(result.stdout);
      if (result.exitCode !== 0 || response?.ok !== true) return classifyError(result, false, env);
      return { outcome: "confirmed", data: redactDeep(response.data, env) };
    },
  });

  builder.operation({
    operationId: OP_GET,
    description: "按 Entity 与 ID 读取单条 ShotGrid 记录。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: {
      type: "object",
      required: ["entity", "id"],
      properties: {
        entity: { type: "string" },
        id: { type: "integer", minimum: 1 },
        retiredOnly: { type: "boolean" },
        fields: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
      if (!ENTITY_NAME_RE.test(entity)) {
        return { ok: false, message: `非法实体名: "${entity}"` };
      }
      if (raw.retiredOnly !== undefined && typeof raw.retiredOnly !== "boolean")
        return { ok: false, message: "retiredOnly 应为布尔值" };
      if (!isPositiveInt(raw.id)) {
        return { ok: false, message: "id 必须是正整数" };
      }
      const fieldsCheck = parseFieldPathList(raw.fields, "fields");
      if (!fieldsCheck.ok) return fieldsCheck;
      return {
        ok: true,
        data: {
          entity,
          id: raw.id,
          fields: fieldsCheck.data,
          retiredOnly: raw.retiredOnly === true,
        },
      };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:record:${input.entity}/${input.id}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = await getActiveEnv(ctx);
      const args = ["get", `${input.entity}/${input.id}`];
      if (input.retiredOnly) args.push("--retired");
      if (input.fields.length > 0) args.push("--fields", input.fields.join(","));
      args.push("--json");
      const result = await runCli(args, { env: activeEnv }, ctx);
      const env = parseEnvelope(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: redactDeep(env.data, activeEnv),
          details: {
            uiHint: {
              view: "record",
              pinned: true,
              title: `${input.entity}/${input.id}`,
              system: PLUGIN_NAME,
              operationId: OP_GET,
            },
          },
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });
}
