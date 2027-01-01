// Offline contract only. Never activate this test adapter in a user's profile.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type {
  ResourceField,
  ResourceRead,
  ResourceReadResult,
  ResourceSchema,
} from "@coco/plugin-sdk/runtime";
import { expect, it } from "vitest";
import { z } from "zod";
import { harness, required, session } from "./resource-fixture.js";

type Link = { type: string; id: number };
type Row = Link & { project?: Link; [key: string]: unknown };
type Field = {
  data_type: { value: string };
  visible?: { value: boolean };
  readable?: { value: boolean };
  mandatory?: { value: boolean };
  properties?: { valid_types?: { value: string[] }; valid_values?: { value: string[] } };
};
type Sample = { fields: Record<string, Record<string, Field>>; records: Record<string, Row[]> };
function sample(): Sample {
  const dir = process.env.COCO_SG_SDK_FIXTURES;
  if (dir) {
    const load = (file: string) => JSON.parse(readFileSync(join(dir, `${file}.json`), "utf8"));
    return { fields: load("fields"), records: load("records") };
  }
  const field = (value: string, properties: Field["properties"] = {}) => ({
    data_type: { value },
    visible: { value: true },
    properties,
  });
  const project = { type: "Project", id: 1 };
  return {
    fields: {
      Task: {
        due_date: field("date"),
        duration: field("duration"),
        sg_status_list: field("status_list", { valid_values: { value: ["new", "done"] } }),
        task_assignees: field("multi_entity", { valid_types: { value: ["HumanUser", "Group"] } }),
      },
      CustomEntity01: { code: field("text") },
    },
    records: {
      Project: [project],
      CustomEntity01: [{ type: "CustomEntity01", id: 3, project, code: "Example" }],
      Task: [
        {
          type: "Task",
          project,
          id: 7,
          due_date: "2027-06-12",
          duration: 480,
          sg_status_list: "new",
          task_assignees: [
            { type: "HumanUser", id: 2 },
            { type: "Group", id: 2 },
          ],
        },
      ],
    },
  };
}
function describe(key: string, f: Field, offlineGrant: boolean): ResourceField | undefined {
  if (!f.visible?.value || f.readable?.value === false || (!f.readable?.value && !offlineGrant))
    return;
  const base = { label: key, nullable: f.mandatory?.value !== true };
  switch (f.data_type.value) {
    case "checkbox":
      return { ...base, type: "boolean" };
    case "text":
    case "date":
    case "duration":
      return { ...base, type: f.data_type.value };
    case "list":
    case "status_list": {
      const values = f.properties?.valid_values?.value;
      return values?.length
        ? { ...base, type: "enum", options: values.map((value) => ({ value, label: value })) }
        : undefined;
    }
    case "entity":
    case "multi_entity": {
      const targets = f.properties?.valid_types?.value;
      if (!targets?.length) return;
      const multiple = f.data_type.value === "multi_entity";
      if (targets.every((v) => v === "HumanUser")) return { ...base, type: "person", multiple };
      return {
        ...base,
        type: "reference",
        multiple,
        resourceKey: targets.length === 1 ? required(targets[0]) : "LinkedEntity",
      };
    }
  }
}
function recordId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw Error("Invalid record");
  return String(id);
}
function convert(
  row: Row,
  entity: string,
  scope: string,
  meta: Record<string, Field>,
  keys: string[],
) {
  if (row.type !== entity || row.project?.type !== "Project" || recordId(row.project.id) !== scope)
    throw Error("Wrong scope or type");
  const id = recordId(row.id);
  const values: Record<string, unknown> = { recordTitle: `${entity} #${id}` };
  for (const key of keys) {
    const targets = meta[key]?.properties?.valid_types?.value;
    const link = (v: Link) => {
      if (!targets?.includes(v.type)) return undefined;
      const token = `${v.type}-${recordId(v.id)}`;
      return { id: token, label: v.type };
    };
    const v = row[key];
    if (v === undefined) continue;
    const value = targets && v !== null ? (Array.isArray(v) ? v.map(link) : link(v as Link)) : v;
    // An inconsistent link cannot mint a trusted reference. Never drop a member silently.
    if (value !== undefined && !(Array.isArray(value) && value.includes(undefined)))
      values[key] = value;
  }
  return { type: entity, id, scope, values };
}
it("reads scoped SDK-shaped records using the real plugin find operation and an offline CLI; metadata cannot grant actions", async () => {
  const { records, fields } = sample();
  const h = await harness();
  const root = join(import.meta.dirname, "../../plugin-shotgrid/dist");
  const { createShotGridServerFacet } = await import(pathToFileURL(join(root, "server.js")).href);
  const projectId = required(records.Project?.[0]).id,
    scope = recordId(projectId);
  const calls: string[] = [];
  const runCli = async (args: string[], opts: { stdin: string }) => {
    calls.push(required(args[0]));
    if (args[0] !== "find") throw Error("Only mock find is supported");
    const req = JSON.parse(opts.stdin);
    expect(req.filters).toContainEqual(["project", "is", { type: "Project", id: projectId }]);
    expect(req.fields).toContain("project");
    const start = (req.page - 1) * req.limit;
    const rows = required(records[req.entity]);
    return {
      exitCode: 0,
      stderr: "",
      stdout: JSON.stringify({
        ok: true,
        data: rows.slice(start, start + req.limit),
        meta: { hasMore: start + req.limit < rows.length },
      }),
    };
  };
  h.host.activate(
    h.host.loadManifestFromDir(root, { allowReserved: true }),
    createShotGridServerFacet({ runCli, env: { SHOTGRID_BASE_URL: "https://fixture.example" } }),
    { allowReserved: true },
  );
  const types = Object.keys(fields).filter((k) => records[k]?.length && k !== "Project");
  const entities = types.map((key) => ({ key, label: key, identity: `fixture-${key}` }));
  const manifest = {
    name: "example.offline",
    version: "1.0.0",
    title: "Offline",
    description: "Test",
  };
  h.host.activate(manifest, {
    ...manifest,
    declare(b) {
      b.resourceProvider?.({
        version: 1,
        key: "catalog",
        system: "shotgrid",
        source: () => ({ scope, connectionRef: "fixture", connectionRevision: 1 }),
        read: {
          ...h.read,
          operationId: "example.offline.read",
          inputSchema: z.custom<ResourceRead>(),
          async execute(q, ctx): Promise<{ outcome: "confirmed"; data: ResourceReadResult }> {
            if (q.kind === "discover")
              return { outcome: "confirmed", data: { complete: true, entities } };
            const entity = required(entities.find((e) => e.key === q.entity));
            const meta = required(fields[q.entity]);
            if (q.kind === "describe") {
              const schema: ResourceSchema = {
                entity,
                titleField: "recordTitle",
                fields: {
                  recordTitle: { identity: "title", field: { type: "text", label: "Record" } },
                },
              };
              // Synthetic grant to replay a local, sanitized dataset; not site read permission.
              for (const [key, f] of Object.entries(meta)) {
                const field = describe(key, f, true);
                if (field) schema.fields[key] = { identity: `fixture-${key}`, field };
              }
              return { outcome: "confirmed", data: { complete: true, schema } };
            }
            if (q.kind === "get") {
              const row = required(records[q.entity]?.find((r) => String(r.id) === q.id));
              return {
                outcome: "confirmed",
                data: { row: convert(row, q.entity, scope, meta, q.fields) },
              };
            }
            const result = await h.operations.execute(
              "studio.shotgrid.find",
              {
                entity: q.entity,
                fields: ["project", ...q.fields.filter((k) => k !== "recordTitle")],
                projectId,
                page: q.offset / q.limit + 1,
                limit: q.limit,
              },
              ctx,
            );
            const data = result.data as { records: Row[]; pagination: { hasMore: boolean } };
            return {
              outcome: "confirmed",
              data: {
                hasMore: data.pagination.hasMore,
                rows: data.records.map((row) => convert(row, q.entity, scope, meta, q.fields)),
              },
            };
          },
        },
      });
    },
  });
  const { api } = h;
  expect(describe("due_date", required(fields.Task?.due_date), false)).toBeUndefined();
  let count = 0,
    missingLinks = 0;
  for (const key of types) {
    const typesPage = await api.discover({ ...session, query: key });
    const typeRef = required(typesPage.matches.find((e) => e.key === key)).typeRef;
    const { schemaRef } = await api.describe({ ...session, typeRef });
    const columns = Object.entries(required(fields[key]))
      .filter(([k, f]) => describe(k, f, true))
      .map(([k]) => k);
    for (let offset = 0; offset < required(records[key]).length; offset += 20) {
      const result = await api.query({
        ...session,
        schemaRef,
        fields: ["recordTitle", ...columns],
        offset,
        limit: 20,
      });
      const page = await api.readPage({ ...session, dataRef: result.dataRef });
      expect(page.resource.action).toBeUndefined();
      expect(page.resource.proposalFields).toEqual([]);
      expect(page.rows.every((r) => "rowRef" in r)).toBe(true);
      count += page.rows.length;
      for (const [i, r] of page.rows.entries()) {
        if (required(records[key]?.[offset + i]).entity && !Object.hasOwn(r.values, "entity"))
          missingLinks++;
      }
      const w = await h.open(result.dataRef);
      await api.detail({ ...w.work, rowRef: w.a });
      if (key === "Task") {
        for (const [i, r] of page.rows.entries()) {
          const raw = required(records.Task?.[offset + i]);
          for (const field of ["due_date", "duration", "sg_status_list"])
            expect(r.values[field]).toEqual(raw[field]);
          expect(r.values.task_assignees).toHaveLength((raw.task_assignees as Link[]).length);
        }
      }
    }
  }
  expect(count).toBe(Object.values(records).flat().length - 1);
  expect(new Set(calls)).toEqual(new Set(["find"]));
  expect(() =>
    convert(
      { ...required(records.Task?.[0]), project: { type: "Project", id: 2 } },
      "Task",
      scope,
      required(fields.Task),
      [],
    ),
  ).toThrow();
  expect(() => recordId(Number.MAX_SAFE_INTEGER + 1)).toThrow();
  expect(
    convert(
      { ...required(records.Task?.[0]), task_assignees: [{ type: "Bad", id: 1 }] },
      "Task",
      scope,
      required(fields.Task),
      ["task_assignees"],
    ).values,
  ).not.toHaveProperty("task_assignees");
  console.info({ records: count, types: types.length, find: calls.length, missingLinks });
});
