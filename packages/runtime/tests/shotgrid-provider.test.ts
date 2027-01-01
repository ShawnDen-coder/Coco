import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";
import { harness, required, session, signal } from "./resource-fixture.js";

const root = join(import.meta.dirname, "../../plugin-shotgrid");
const pluginName = "studio.shotgrid";
const fixture = await import(pathToFileURL(join(root, "tests/fixtures/project-cli.mjs")).href);
const { createShotGridServerFacet } = await import(
  pathToFileURL(join(root, "dist/server.js")).href
);
type Sample = {
  fields: Record<string, string>;
  count: number;
  shape: Record<string, string> | null;
  detail: boolean;
};
const shapes: Record<string, Sample> = JSON.parse(
  readFileSync(join(root, "tests/fixtures/project-shapes.json"), "utf8"),
);
type Reply = {
  data: Record<string, unknown>[];
  meta: { nextOffset?: number | null; hasMore?: boolean | null };
};
async function setup(sample?: Sample & { type: string }) {
  const h = await harness();
  const calls: string[] = [];
  const controls: {
    reply?: (args: string[], reply: Reply, stdin?: string) => void | Promise<void>;
  } = {};
  const runCli = async (
    args: string[],
    { stdin, env }: { stdin?: string; env: NodeJS.ProcessEnv },
  ) => {
    calls.push(args.join(" "));
    const reply = fixture.projectCli(args, stdin, env, sample);
    await controls.reply?.(args, reply, stdin);
    return { exitCode: 0, stderr: "", stdout: JSON.stringify(reply) };
  };
  h.host.activate(
    h.host.loadManifestFromDir(join(root, "dist"), { allowReserved: true }),
    createShotGridServerFacet({ runCli, env: {} }),
    { allowReserved: true },
  );
  const invoke = (name: string, input: unknown = {}) =>
    h.rpc.plugin.invokeOperation({ pluginName, operationId: `${pluginName}.${name}`, input });
  const login = () =>
    invoke("authConnect", {
      method: "script",
      baseUrl: "https://fixture.example",
      scriptName: "reader",
      scriptKey: "synthetic-secret",
    });
  const bind = (project = "Example") => invoke("bindProject", { project });
  const discover = () =>
    h.api.discover({ ...session, owner: pluginName, provider: "project", refresh: true });
  const connect = async () => {
    expect((await login()).outcome).toBe("confirmed");
    expect((await bind()).outcome).toBe("confirmed");
    const types = await discover();
    expect(types.matches.map((x) => x.key)).toEqual([sample?.type ?? "Task"]);
    const typeRef = required(types.matches[0]).typeRef;
    const schema = await h.api.describe({ ...session, typeRef });
    expect(schema.titleField).toBe("recordTitle");
    const query = (offset = 0, limit = 20) =>
      h.api.query({
        ...session,
        schemaRef: schema.schemaRef,
        fields: schema.matches.map((x) => x.key),
        offset,
        limit,
      });
    return { typeRef, schema, query };
  };
  return { ...h, calls, controls, invoke, login, bind, discover, connect };
}
it.each(Object.entries(shapes))(
  "replays the retained %s projection without any site values",
  async (type, sample) => {
    const h = await setup({ type, ...sample });
    const { query, schema } = await h.connect();
    expect(Object.fromEntries(schema.matches.map(({ key, field }) => [key, field.type]))).toEqual(
      sample.fields,
    );
    const { dataRef } = await query(0, 5);
    const page = await h.api.readPage({ ...session, dataRef });
    expect(page.rows).toHaveLength(sample.count);
    function shape(values: Record<string, unknown>) {
      return Object.fromEntries(
        Object.entries(values).map(([key, v]) => [
          key,
          v === null
            ? "null"
            : Array.isArray(v)
              ? v.length
                ? "links"
                : "empty"
              : typeof v === "object"
                ? "link"
                : "value",
        ]),
      );
    }
    for (const row of page.rows) expect(shape(row.values)).toEqual(sample.shape);
    if (sample.detail) {
      const state = await h.api.open({ ...session, dataRef, pageRef: required(page.pageRef) });
      const work = { ...session, workspaceRef: state.workspaceRef };
      const result = await h.api.detail({ ...work, rowRef: required(page.rows[0]?.rowRef) });
      expect(shape(result.remote)).toEqual(sample.shape);
      await h.api.discard(work);
    } else expect(page.pageRef).toBeUndefined();
  },
);
it("completes upstream pagination and prioritizes project types before custom entities", async () => {
  const h = await setup();
  await h.login();
  await h.bind();
  h.controls.reply = (args, response) => {
    if (args[0] !== "entities") return;
    if (args[args.indexOf("--offset") + 1] === "0") {
      response.data = Array.from({ length: 10 }, (_, i) => ({
        name: `CustomEntity${i + 1}`,
        label: "Example",
        visible: true,
      }));
      response.meta.nextOffset = 10;
    }
  };
  const result = await h.discover();
  expect(result.matches[0]?.key).toBe("Task");
  expect(result.nextOffset).toBe(8);
  expect(h.calls.some((line) => line.includes("--offset 10"))).toBe(true);
});
it("uses the production provider for scoped reads, non-aligned pagination and fresh detail, never publishing private operations", async () => {
  const h = await setup();
  expect((await h.discover()).matches).toEqual([]);
  expect((await h.bind()).outcome).toBe("rejected");
  const { schema, query } = await h.connect();
  expect(schema.matches.map((x) => x.key)).not.toContain("description");
  expect(h.operations.get(`${pluginName}.resourceRead`)).toBeUndefined();
  await expect(h.invoke("resourceRead")).rejects.toThrow();
  const result = await query();
  expect(result).toMatchObject({ count: 20, sourceHasMore: null, preview: [] });
  const page = await h.api.readPage({ ...session, dataRef: result.dataRef });
  expect(page.hasMore).toBe(false);
  expect(page.resource.action).toBeUndefined();
  expect(page.resource.proposalFields).toEqual([]);
  expect(page.rows[0]?.values).toMatchObject({
    content: "示例任务 1",
    due_date: null,
    duration: 480,
    sg_status_list: "new",
    task_assignees: [{ id: "Group-5" }, { id: "HumanUser-5" }],
  });
  expect(JSON.stringify(page)).not.toMatch(/PRIVATE_UNREQUESTED|synthetic-secret|fixture\.example/);
  const work = await h.api.open({
    ...session,
    dataRef: result.dataRef,
    pageRef: required(page.pageRef),
  });
  const row = {
    ...session,
    workspaceRef: work.workspaceRef,
    rowRef: required(page.rows[0]?.rowRef),
  };
  h.controls.reply = (args, reply, stdin) => {
    if (args[0] === "find" && stdin && JSON.parse(stdin).limit === 1)
      required(reply.data[0]).content = "Updated";
  };
  expect((await h.api.detail(row)).remote.content).toBe("Updated");
  await expect(
    h.api.edit({
      ...row,
      expectedRevision: 0,
      actionKey: "update",
      input: { content: "Overwrite" },
    }),
  ).rejects.toThrow();
  await h.api.discard({ ...session, workspaceRef: work.workspaceRef });
  const last = await query(19, 3);
  expect(last).toMatchObject({ count: 2, sourceHasMore: false });
  expect(
    (await h.api.readPage({ ...session, dataRef: last.dataRef })).rows.map((r) => r.values.content),
  ).toEqual(["示例任务 20", "示例任务 21"]);
  await expect(h.api.readPage({ sessionId: "s2", dataRef: last.dataRef })).rejects.toThrow();
});
it.each(["wrong project", "wrong type", "unsafe id", "missing project"])(
  "rejects %s from a successful CLI response",
  async (problem) => {
    const h = await setup();
    const { query } = await h.connect();
    h.controls.reply = (args, r) => {
      if (args[0] === "find") {
        const row = required(r.data[0]);
        if (problem === "wrong project") row.project = { type: "Project", id: 102 };
        if (problem === "wrong type") row.type = "Version";
        if (problem === "unsafe id") row.id = Number.MAX_SAFE_INTEGER + 1;
        if (problem === "missing project") delete row.project;
      }
    };
    await expect(query()).rejects.toThrow();
  },
);
it("omits inconsistent multi-links, ignores unsupported fields and checks revocation before reusing a snapshot", async () => {
  const h = await setup();
  const { query } = await h.connect();
  h.controls.reply = (args, r) => {
    if (args[0] === "find")
      required(r.data[0]).task_assignees = [
        { type: "HumanUser", id: 1 },
        { type: "Other", id: 2 },
      ];
  };
  const result = await query();
  const page = await h.api.readPage({ ...session, dataRef: result.dataRef });
  expect(page.rows[0]?.values).not.toHaveProperty("task_assignees");
  h.controls.reply = (args, r) => {
    if (args[1] === "Task.content") Object.assign(r.data, { readable: false });
  };
  await expect(h.api.readPage({ ...session, dataRef: result.dataRef })).rejects.toThrow();
  await expect(query()).rejects.toThrow();
});
it("never requests unchecked columns, rejects drift on detail and revokes a previous project page", async () => {
  const h = await setup();
  const { schema } = await h.connect();
  const requests: string[][] = [];
  h.controls.reply = (args, reply, stdin) => {
    if (args[0] !== "find" || !stdin) return;
    const query = JSON.parse(stdin);
    requests.push(query.fields);
    if (query.limit === 1) required(reply.data[0]).id = 999;
  };
  const { dataRef } = await h.api.query({
    ...session,
    schemaRef: schema.schemaRef,
    fields: ["content"],
  });
  const page = await h.api.readPage({ ...session, dataRef });
  expect(Object.keys(required(page.rows[0]).values)).toEqual(["recordTitle", "content"]);
  const { workspaceRef } = await h.api.open({
    ...session,
    dataRef,
    pageRef: required(page.pageRef),
  });
  await expect(
    h.api.detail({ ...session, workspaceRef, rowRef: required(page.rows[0]?.rowRef) }),
  ).rejects.toThrow();
  expect(requests).toEqual([
    ["project", "content"],
    ["project", "content"],
  ]);
  h.controls.reply = undefined;
  await h.bind("101");
  await expect(h.api.readPage({ ...session, dataRef })).rejects.toThrow();
  await expect(h.api.read({ ...session, workspaceRef })).rejects.toThrow();
});

it("rejects ambiguous projects and incomplete directories, then invalidates outstanding references on re-login", async () => {
  const h = await setup();
  await h.login();
  h.controls.reply = (_, r) => {
    r.meta.hasMore = null;
  };
  expect((await h.bind()).outcome).toBe("rejected");
  h.controls.reply = (_, r) => {
    r.data.push(required(r.data[0]));
  };
  expect((await h.bind()).outcome).toBe("rejected");
  h.controls.reply = undefined;
  expect((await h.bind("101")).outcome).toBe("confirmed");
  h.controls.reply = (_, r) => {
    delete r.meta.nextOffset;
  };
  await expect(h.discover()).rejects.toThrow();
  h.controls.reply = undefined;
  const { query } = await h.connect();
  await h.login();
  await expect(query()).rejects.toThrow();
  expect((await h.discover()).matches).toEqual([]);
});
it("drops an old project selection and an in-flight read when the active account changes", async () => {
  const h = await setup();
  await h.login();
  const entered = signal(),
    release = signal();
  h.controls.reply = async (args) => {
    if (args[0] === "find") {
      entered.resolve();
      await release.promise;
    }
  };
  const pending = h.bind();
  await entered.promise;
  h.controls.reply = undefined;
  expect((await h.bind("404")).outcome).toBe("rejected");
  release.resolve();
  expect((await pending).outcome).toBe("rejected");
  const { query } = await h.connect();
  const started = signal(),
    finish = signal();
  h.controls.reply = async (args) => {
    if (args[0] === "find") {
      started.resolve();
      await finish.promise;
    }
  };
  const reading = query();
  await started.promise;
  await h.invoke("authDisconnect");
  finish.resolve();
  await expect(reading).rejects.toThrow();
  expect((await h.discover()).matches).toEqual([]);
});
