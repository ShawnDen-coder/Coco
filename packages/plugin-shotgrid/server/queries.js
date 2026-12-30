import {
  ENTITY_NAME_RE,
  OP_ENTITIES,
  OP_EXPLAIN,
  OP_FIND,
  OP_GET,
  PLUGIN_NAME,
  TARGET_RE,
} from "../contract.js";
import { classifyError, parseEnvelope, redactDeep } from "./cli.js";
import { isPositiveInt, objectSchema, parseFieldPathList } from "./input.js";

export function declareQueries(builder, { getActiveEnv, runCli }) {
  builder.operation({
    operationId: OP_ENTITIES,
    description: "列出当前 ShotGrid 站点所有可用实体类型",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    parameterSchema: { type: "object", properties: {}, additionalProperties: false },
    inputSchema: objectSchema(() => ({ ok: true, data: {} })),
    preview: async () => ({
      targetUris: ["coco:plugin:studio.shotgrid:entities"],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (_input, ctx) => {
      const activeEnv = getActiveEnv(ctx);
      const result = await runCli(["entities", "--json"], { env: activeEnv }, ctx);
      const env = parseEnvelope(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: { entities: redactDeep(env.data ?? [], activeEnv) },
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
      if (projectId !== undefined && projectId !== null && !isPositiveInt(projectId)) {
        return { ok: false, message: "projectId 必须是正整数" };
      }
      const limit = raw.limit === undefined ? 100 : raw.limit;
      if (!isPositiveInt(limit) || limit > 200) {
        return { ok: false, message: "limit 必须是 1..200 的整数" };
      }
      const search = typeof raw.search === "string" ? raw.search.trim() : undefined;
      return {
        ok: true,
        data: {
          target,
          projectId: isPositiveInt(projectId) ? projectId : undefined,
          editable: raw.editable !== false,
          required: raw.required === true,
          search: search || undefined,
          limit,
        },
      };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:schema:${input.target}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = getActiveEnv(ctx);
      const args = ["explain", input.target];
      if (input.projectId) args.push("-p", String(input.projectId));
      const isSingleField = input.target.includes(".");
      if (!isSingleField) {
        if (input.editable) args.push("--editable");
        if (input.required) args.push("--required");
        if (input.search) args.push("--search", input.search);
        args.push("--limit", String(input.limit));
      }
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
        filters: { type: "array", items: {} },
        limit: { type: "integer", minimum: 1, maximum: 100 },
        page: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
      if (!ENTITY_NAME_RE.test(entity)) {
        return { ok: false, message: `非法实体名: "${entity}"` };
      }
      const fieldsCheck = parseFieldPathList(raw.fields, "fields");
      if (!fieldsCheck.ok) return fieldsCheck;
      const filters = Array.isArray(raw.filters) ? [...raw.filters] : [];
      if (isPositiveInt(raw.projectId)) {
        filters.push(["project", "is", { type: "Project", id: raw.projectId }]);
      }
      const limit = isPositiveInt(raw.limit) ? Math.min(raw.limit, 100) : 25;
      const page = isPositiveInt(raw.page) ? raw.page : 1;
      return {
        ok: true,
        data: { entity, fields: fieldsCheck.data, filters, limit, page },
      };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:find:${input.entity}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = getActiveEnv(ctx);
      const payload = JSON.stringify({
        entity: input.entity,
        fields: input.fields,
        filters: input.filters,
        limit: input.limit,
        page: input.page,
      });
      const result = await runCli(
        ["find", "-f", "-", "--json"],
        { stdin: payload, env: activeEnv },
        ctx,
      );
      const env = parseEnvelope(result.stdout);
      if (result.exitCode === 0 && env?.ok === true) {
        const records = redactDeep(env.data ?? [], activeEnv);
        return {
          outcome: "confirmed",
          data: { records },
          details: {
            uiHint: {
              view: "table",
              pinned: true,
              title: `${input.entity} 查询`,
              system: PLUGIN_NAME,
              operationId: OP_FIND,
              statusField: "sg_status_list",
            },
          },
        };
      }
      return classifyError(result, false, activeEnv);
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
        fields: { type: "array", items: { type: "string" } },
      },
      additionalProperties: false,
    },
    inputSchema: objectSchema((raw) => {
      const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
      if (!ENTITY_NAME_RE.test(entity)) {
        return { ok: false, message: `非法实体名: "${entity}"` };
      }
      if (!isPositiveInt(raw.id)) {
        return { ok: false, message: "id 必须是正整数" };
      }
      const fieldsCheck = parseFieldPathList(raw.fields, "fields");
      if (!fieldsCheck.ok) return fieldsCheck;
      return { ok: true, data: { entity, id: raw.id, fields: fieldsCheck.data } };
    }),
    preview: async (input) => ({
      targetUris: [`shotgrid:${input.entity}:${input.id}`],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (input, ctx) => {
      const activeEnv = getActiveEnv(ctx);
      const args = ["get", `${input.entity}/${input.id}`];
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
