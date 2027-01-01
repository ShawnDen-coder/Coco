import type {
  ResourceRead,
  ResourceReadResult,
  ResourceSource,
  ResourceTypeInfo,
} from "@coco/plugin-sdk/runtime";
import { OP_BIND_PROJECT, PLUGIN_NAME, RESOURCE_PROVIDER } from "../contract.js";
import type { Builder, Client, Context, Principal } from "./auth.js";
import { parseEnvelope, redactDeep } from "./cli.js";
import { isPositiveInt, objectSchema } from "./input.js";
import { scopedQuery } from "./queries.js";
import {
  describeFields,
  displayLabel,
  type FieldDetail,
  fieldNames,
  projectEntity,
  projectRecord,
  type RecordData,
  titleKey,
} from "./resource-fields.js";

interface Selection {
  actorId: string;
  source: ResourceSource;
  entities: ResourceTypeInfo[];
  fields: Map<string, FieldDetail[]>;
}

// This provider is private to the resource protocol. It cannot invoke CLI
// mutations or transfer a project selection from the desktop to the model.
export function declareResources(builder: Builder, client: Client) {
  // The opaque login object is replaced on reconnect and released on logout.
  // A failed or superseded bind must not restore an earlier selection.
  const bindings = new WeakMap<object, { active?: Selection }>();
  let revision = 0;
  function current(actor: Principal) {
    const login = client.resourceLogin(actor);
    const active = login && bindings.get(login)?.active;
    return active?.actorId === actor.actorId ? active : undefined;
  }
  async function readCli<T>(ctx: Context, args: string[], input?: object) {
    const env = { ...client.currentEnv(ctx), SHOTGRID_READ_ONLY: "1" };
    const result = await client.runCli(
      [...args, "--json"],
      { env, stdin: input && JSON.stringify(input) },
      ctx,
    );
    const response = parseEnvelope<T>(result.stdout);
    if (result.exitCode !== 0 || !response?.ok) throw Error("ShotGrid 读取失败");
    return { data: redactDeep(response.data, env), meta: response.meta };
  }

  builder.operation<{ project: string }, { projectId: number | null }>({
    operationId: OP_BIND_PROJECT,
    description: "为项目表格核对当前项目，不修改站点。",
    system: PLUGIN_NAME,
    declaredRiskLevel: "draft_write",
    hasWrites: false,
    inputSchema: objectSchema(({ project, useDefault }) => {
      if (useDefault === true && project === undefined) return { ok: true, data: { project: "" } };
      if (typeof project !== "string" || !project.trim() || project.length > 120)
        return { ok: false, message: "请输入项目名称或 ID" };
      return { ok: true, data: { project: project.trim() } };
    }),
    preview: async () => {
      throw Error("请在项目表格中选择项目");
    },
    async execute({ project }, ctx) {
      const denied = (errorMessage: string) => ({ outcome: "rejected" as const, errorMessage });
      try {
        await client.restore(ctx);
      } catch {
        return denied("请在设置中重新连接 ShotGrid。");
      }
      if (!project) {
        project = client.defaultProject(ctx) ?? "";
        if (!project) return { outcome: "confirmed", data: { projectId: null } };
      }
      const login = client.resourceLogin(ctx.principal);
      if (
        ctx.scope !== `plugin:${PLUGIN_NAME}` ||
        !login?.site ||
        ctx.principal.actorId === "coco-agent"
      )
        return denied("请先在设置中连接 ShotGrid 账号。");
      const binding: { active?: Selection } = {};
      bindings.set(login, binding);
      const numeric = /^\d+$/.test(project);
      if (numeric && !isPositiveInt(Number(project))) return denied("项目 ID 无效");
      try {
        const { data, meta } = await readCli<RecordData[]>(ctx, ["find", "-f", "-"], {
          entity: "Project",
          fields: ["name"],
          limit: 2,
          page: 1,
          filters: [numeric ? ["id", "is", Number(project)] : ["name", "is", project]],
        });
        const row = data[0];
        if (
          !Array.isArray(data) ||
          data.length !== 1 ||
          !row ||
          row.type !== "Project" ||
          !isPositiveInt(row.id) ||
          meta?.hasMore !== false ||
          (numeric ? row.id !== Number(project) : row.name?.toLowerCase() !== project.toLowerCase())
        )
          return denied("未找到唯一可访问的项目，请核对项目 ID");
        if (
          bindings.get(login) !== binding ||
          ctx.signal?.aborted ||
          login !== client.resourceLogin(ctx.principal)
        )
          return denied("连接或项目已切换");
        binding.active = {
          actorId: ctx.principal.actorId,
          entities: [],
          fields: new Map(),
          source: {
            scope: String(row.id),
            connectionRef: login.site,
            connectionRevision: ++revision,
          },
        };
        return { outcome: "confirmed", data: { projectId: row.id } };
      } catch {
        return denied("无法读取项目，请检查登录和权限");
      }
    },
  });

  async function read(q: ResourceRead, ctx: Context): Promise<ResourceReadResult> {
    const selection = current(ctx.principal);
    if (
      !selection ||
      selection.source.connectionRef !== q.source.connectionRef ||
      selection.source.connectionRevision !== q.source.connectionRevision ||
      selection.source.scope !== q.source.scope
    )
      throw Error("项目已切换");
    const { scope } = selection.source;
    function check() {
      if (current(ctx.principal) !== selection || ctx.signal?.aborted)
        throw Error("项目读取已失效");
    }
    async function catalog<T>(
      command: string[],
      extract: (data: T) => { name: string; label: string; visible?: boolean }[],
    ) {
      const items = [];
      for (;;) {
        check();
        const { data, meta } = await readCli<T>(ctx, [
          ...command,
          "-p",
          scope,
          "--limit",
          "200",
          "--offset",
          String(items.length),
        ]);
        check();
        const page = extract(data);
        if (!Array.isArray(page) || page.length > 200 || items.length + page.length > 4096)
          throw Error("目录超限");
        items.push(...page);
        if (meta?.nextOffset === null) break;
        if (!page.length || meta?.nextOffset !== items.length) throw Error("目录分页不完整");
      }
      if (
        items.some((i) => typeof i.name !== "string") ||
        new Set(items.map((i) => i.name)).size !== items.length
      )
        throw Error("目录无效");
      return items;
    }
    if (q.kind === "discover") {
      const rows = await catalog<{ name: string; label: string; visible: boolean }[]>(
        ["entities"],
        (data) => data,
      );
      const entities = rows
        .filter((e) => e.visible === true && projectEntity(e.name))
        .map((e) => ({ key: e.name, label: displayLabel(e.label, e.name), identity: e.name }));
      // Put built-in project types on the first page even when a site has
      // dozens of custom entities. Preserve upstream order within both groups.
      entities.sort(
        (a, b) =>
          Number(a.key.startsWith("CustomEntity")) - Number(b.key.startsWith("CustomEntity")),
      );
      check();
      selection.entities = entities;
      return { complete: true, entities };
    }
    const entity = selection.entities.find((e) => e.key === q.entity);
    if (!entity) throw Error("实体不可用");
    if (q.kind === "describe") {
      const fields = await catalog<{ entity: string; fields: { name: string; label: string }[] }>(
        ["explain", entity.key],
        (data) => {
          if (data.entity !== entity.key) throw Error("实体不匹配");
          return data.fields;
        },
      );
      if (!fields.some((f) => f.name === "project")) throw Error("此实体不支持项目范围");
      // Summary fields omit visibility, read access and constraints. Request
      // those separately, only for the small supported projection.
      const keys = fieldNames.filter((key) => fields.some((f) => f.name === key));
      const details = await Promise.all(
        keys.map(async (key) => {
          check();
          const { data } = await readCli<FieldDetail>(ctx, [
            "explain",
            `${entity.key}.${key}`,
            "-p",
            scope,
          ]);
          if (data.name !== key || data.entity !== entity.key) throw Error("字段不匹配");
          return data;
        }),
      );
      check();
      const schema = describeFields(entity, details);
      selection.fields.set(
        entity.key,
        details.filter((d) => Object.hasOwn(schema.fields, d.name)),
      );
      return { complete: true, schema };
    }
    const details = selection.fields.get(entity.key);
    if (!details || q.fields.some((f) => f !== titleKey && !details.some((d) => d.name === f)))
      throw Error("字段不可用");
    const selected = details.filter((d) => q.fields.includes(d.name));
    const id = q.kind === "get" ? Number(q.id) : undefined;
    if (q.kind === "get" && (!isPositiveInt(id) || String(id) !== q.id))
      throw Error("记录 ID 无效");
    const query = scopedQuery({
      entity: entity.key,
      projectId: Number(scope),
      filters: id ? [["id", "is", id]] : [],
    });
    if (!query.ok) throw Error("项目范围无效");
    const limit = q.kind === "list" ? q.limit : 1;
    const offset = q.kind === "list" ? q.offset : 0;
    const skip = offset % limit;
    const load = async (page: number) => {
      check();
      const response = await readCli<RecordData[]>(ctx, ["find", "-f", "-"], {
        ...query.data,
        fields: ["project", ...selected.map((d) => d.name)],
        page,
        limit,
        order: [{ field_name: "id", direction: "asc" }],
      });
      check();
      if (!Array.isArray(response.data) || response.data.length > limit)
        throw Error("无效查询结果");
      const rows = response.data.map((row) => projectRecord(row, entity.key, scope, selected));
      return { rows, hasMore: response.meta?.hasMore ?? null };
    };
    const page = Math.floor(offset / limit) + 1;
    const first = await load(page);
    if (q.kind === "get") {
      const row = first.rows[0];
      if (!row || row.id !== q.id) throw Error("记录不可用");
      return { row };
    }
    if (!skip || first.hasMore === false || first.rows.length < limit)
      return { rows: first.rows.slice(skip), hasMore: first.hasMore };
    const next = await load(page + 1);
    return {
      rows: first.rows.slice(skip).concat(next.rows.slice(0, skip)),
      hasMore: next.rows.length > skip ? true : next.hasMore,
    };
  }

  builder.resourceProvider?.({
    version: 1,
    key: RESOURCE_PROVIDER,
    system: "shotgrid",
    source: (actor) => current(actor)?.source ?? null,
    read: {
      operationId: `${PLUGIN_NAME}.resourceRead`,
      description: "读取当前项目资源",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: objectSchema<ResourceRead>((raw) => {
        if (!raw.source || !["discover", "describe", "list", "get"].includes(String(raw.kind)))
          return { ok: false, message: "无效资源请求" };
        return { ok: true, data: raw as ResourceRead };
      }),
      preview: async () => ({ targetUris: [], preimageHash: "read", affectedRows: 0, diffs: [] }),
      execute: async (q, ctx) => ({ outcome: "confirmed", data: await read(q, ctx) }),
    },
  });
}
