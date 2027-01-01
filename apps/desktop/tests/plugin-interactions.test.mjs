import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import {
  buildSeedItems,
  OP_SET_OVERLAY,
  OP_SNAPSHOT,
} from "../../../packages/plugin-planner/dist/contract.js";
import { createPlannerWorkbench } from "../../../packages/plugin-planner/dist/web/workbench.js";
import plannerFacet from "../../../packages/plugin-planner/dist/web.js";
import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_STATUS,
  OP_CLI_STATUS,
  OP_CREATE,
  OP_EXPLAIN,
  OP_PREVIEW_CREATE,
} from "../../../packages/plugin-shotgrid/dist/contract.js";
import { createAuthCardComponent } from "../../../packages/plugin-shotgrid/dist/web/auth-card.js";
import {
  createRecordViews,
  readCandidate,
} from "../../../packages/plugin-shotgrid/dist/web/entries.js";
import { createSchemaFormComponent } from "../../../packages/plugin-shotgrid/dist/web/schema-form.js";
import {
  OP_ALERTS,
  OP_DELETE_ALERT,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
} from "../../../packages/plugin-weather/dist/contract.js";
import { createWeatherWorkbench } from "../../../packages/plugin-weather/dist/web/workbench.js";
import weatherFacet from "../../../packages/plugin-weather/dist/web.js";

// Load React DOM only after the browser globals exist. Node isolates each test file.
const dom = new JSDOM("<!doctype html><body></body>");
globalThis.window = dom.window;
globalThis.document = window.document;
const { act, render, screen, cleanup, fireEvent } = await import("@testing-library/react");
afterEach(cleanup);
after(() => dom.window.close());
const ok = (data) => ({ outcome: "confirmed", data });
const click = async (label) =>
  act(async () => {
    fireEvent.click(screen.getByText(label));
  });
const mount = async (Component, props) =>
  act(async () => {
    render(React.createElement(Component, props));
  });

test("settings never repopulate a saved key and keep a failed replacement recoverable", async () => {
  let saved = true;
  let disconnects = 0;
  const Card = createAuthCardComponent(React, async (id) => {
    if (id === OP_CLI_STATUS) return ok({ ready: true, canSave: true, saved, version: "1.0" });
    if (id === OP_AUTH_LIST) return ok({ profiles: [] });
    if (id === OP_AUTH_STATUS)
      return ok(
        saved
          ? {
              authenticated: true,
              info: { source: "saved", method: "script" },
              settings: {
                baseUrl: "https://example.invalid",
                method: "script",
                account: "fixture",
                defaultProject: "Example",
              },
            }
          : { authenticated: false },
      );
    if (id === OP_AUTH_CONNECT) return { outcome: "rejected", errorMessage: "Verification failed" };
    if (id === OP_AUTH_DISCONNECT) {
      saved = false;
      disconnects++;
      return ok({ cleared: true });
    }
    throw Error(id);
  });
  await mount(Card, { embedded: true });
  await click("更新凭据");
  const key = screen.getByPlaceholderText("Script Key");
  assert.equal(key.value, "");
  assert.equal(screen.getByText("连接").disabled, true);
  fireEvent.change(key, { target: { value: "fixture-only" } });
  await click("连接");
  assert.match(screen.getByRole("alert").textContent, /Verification failed/);
  await click("取消");
  await click("更新凭据");
  assert.equal(screen.getByPlaceholderText("Script Key").value, "");
  await click("取消");
  await click("断开");
  assert.equal(disconnects, 0);
  await click("断开并删除本机连接");
  assert.equal(disconnects, 1);
  assert.equal(screen.getByPlaceholderText("Script Name").value, "");
});

test("weather opens only the requested tab, invalidates edited alerts and reloads saved rules", async () => {
  const calls = [];
  let records = [];
  let current = 0;
  const Weather = createWeatherWorkbench(
    React,
    async (id, input) => {
      calls.push(id);
      if (id === OP_ALERTS) return ok({ records });
      if (id === OP_PREVIEW_ALERT) return ok({ previewToken: input.city, records: [] });
      if (id === OP_SET_ALERT) {
        assert.equal(input.previewToken, "Tokyo");
        records = [{ ...input, status: "正常", summary: "Clear" }];
        return ok({});
      }
      if (id === OP_DELETE_ALERT) {
        assert.equal(input.city, "Tokyo");
        records = [];
        return ok({});
      }
      throw Error(id);
    },
    async () => {
      current++;
      return { ok: false, error: "offline" };
    },
  );
  await mount(Weather, { initialTab: "alerts" });
  assert.deepEqual(calls, [OP_ALERTS]);
  assert.equal(current, 0);
  await click("预览 Diff");
  screen.getByText("确认保存");
  fireEvent.change(screen.getByLabelText("城市"), { target: { value: "Tokyo" } });
  assert.equal(screen.queryByText("确认保存"), null);
  await click("预览 Diff");
  await click("确认保存");
  screen.getByText("预警 1");
  await click("删除");
  screen.getByText("预警 0");
  assert.deepEqual(calls, [
    OP_ALERTS,
    OP_PREVIEW_ALERT,
    OP_PREVIEW_ALERT,
    OP_SET_ALERT,
    OP_ALERTS,
    OP_DELETE_ALERT,
    OP_ALERTS,
  ]);
  await click("概览");
  assert.equal(current, 1);
  screen.getByText("offline");
});

test("an alert preview returned after a city edit cannot be applied", async () => {
  const preview = Promise.withResolvers();
  const Weather = createWeatherWorkbench(React, async (id) =>
    id === OP_ALERTS ? ok({ records: [] }) : preview.promise,
  );
  await mount(Weather, { initialTab: "alerts" });
  await click("预览 Diff");
  fireEvent.change(screen.getByLabelText("城市"), { target: { value: "London" } });
  await act(async () => preview.resolve(ok({ previewToken: "old", records: [] })));
  assert.equal(Boolean(screen.queryByText("确认保存")), false);
});
test("an outstanding create preview is invalid after an edit, even if the original value returns", async () => {
  const preview = Promise.withResolvers();
  const Form = createSchemaFormComponent(React, async (id) =>
    id === OP_EXPLAIN ? ok({ fields: [{ name: "code", type: "text" }] }) : preview.promise,
  );
  await mount(Form, { defaults: { code: "Old" } });
  await click("预览变更");
  const code = screen.getByDisplayValue("Old");
  for (const value of ["New", "Old"]) fireEvent.change(code, { target: { value } });
  await act(async () => preview.resolve(ok({ previewToken: "old", site: "fixture" })));
  assert.equal(screen.getByText("确认创建").disabled, true);
});
test("planner reports denied writes on the board and refreshes from the service", async () => {
  const writes = [];
  const now = new Date("2026-05-06T12:00:00");
  const Planner = createPlannerWorkbench(React, {
    invokeOperation: async (id, input) => {
      if (id === OP_SNAPSHOT)
        return ok({ items: buildSeedItems(now), overlays: {}, syncedAt: now.toISOString() });
      assert.equal(id, OP_SET_OVERLAY);
      writes.push(input);
      return { outcome: "rejected" };
    },
  });
  await mount(Planner, { initialDate: "2026-05-06" });
  await click("今日看板");
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name: "开始" })[0]);
  });
  assert.deepEqual(
    writes.map((w) => w.patch),
    [{ localStatus: "doing" }],
  );
  assert.match(screen.getByRole("alert").textContent, /未保存/);
  assert.equal(screen.queryByText(/已本地移至/), null);
  await click("刷新");
  assert.equal(screen.queryByRole("alert"), null);
  await click("日历");
});

test("planner replays only the referenced snapshot and does not expose editable status controls", async () => {
  const blocks = new Map();
  const row = {
    title: "历史任务",
    uri: "items:example:Item/2",
    source: "local",
    kind: "task",
    timeMode: "deadline",
    dueAt: "2026-02-03T11:00:00",
    snapshotDate: "2026-02-03",
    overlay: { localStatus: "doing" },
  };
  plannerFacet.declare(
    { sidebarNavItem() {}, blockRenderer: (name, component) => blocks.set(name, component) },
    {
      React,
      invokeOperation: () => assert.fail("replay must not read or migrate live state"),
      useTurnDataRef: (id) => (id === OP_SNAPSHOT ? "ref" : undefined),
      openui: {
        useDataSnapshot: (dataRef) => ({ page: { dataRef, hasMore: false, data: [row] } }),
      },
    },
  );
  await mount(blocks.get("planner-card"), { closed: true, code: '{"kind":"board"}' });
  screen.getByText("历史任务");
  screen.getByText("进行中");
  assert.deepEqual(
    screen.getAllByRole("button").map((b) => b.textContent),
    ["查看并调整最新日程"],
  );
});

test("legacy weather and planner fences stay inert until an explicit request; live cards share refresh", async () => {
  const blocks = new Map();
  const calls = [];
  const host = {
    React,
    renderViewLink: (name, seed) => `${name}:${seed.city}`,
    invokeOperation: async (id) => {
      calls.push(id);
      return ok({ items: buildSeedItems(new Date()), overlays: {}, syncedAt: "now" });
    },
  };
  const builder = {
    appView() {},
    sidebarNavItem() {},
    blockRenderer: (lang, component) => blocks.set(lang, component),
  };
  for (const facet of [weatherFacet, plannerFacet]) facet.declare(builder, host);
  for (const Block of blocks.values()) {
    await mount(Block, { code: '{"city":"To', closed: false });
    await mount(Block, { code: "not json", closed: true });
  }
  const Weather = blocks.get("weather-card");
  await mount(Weather, { code: '{"city":"Tokyo"}', closed: true });
  screen.getByText("weather:Tokyo");
  for (const kind of ["agenda", "board"])
    await mount(blocks.get("planner-card"), { code: JSON.stringify({ kind }), closed: true });
  const focus = () =>
    act(async () => {
      window.dispatchEvent(new window.Event("focus"));
    });
  await focus();
  assert.deepEqual(calls, []);
  await act(async () => {
    for (const btn of screen.getAllByText("查看并调整最新日程")) fireEvent.click(btn);
  });
  assert.equal(screen.getAllByText("当前日程").length, 2);
  assert.deepEqual(calls, [OP_SNAPSHOT]);
  await focus();
  assert.deepEqual(calls, [OP_SNAPSHOT, OP_SNAPSHOT]);
  cleanup();
  await focus();
  assert.equal(calls.length, 2);
});
test("empty creation schemas cannot preview suggested fields; refreshing restores the form", async () => {
  let fields = [];
  const Form = createSchemaFormComponent(React, async () => ok({ fields }));
  await mount(Form, {
    entity: "Ticket",
    defaults: { code: "Draft" },
    submit: () => assert.fail("Unexpected submission"),
  });
  assert.match(screen.getByRole("alert").textContent, /没有可编辑的字段/);
  assert.equal(screen.getByText("预览变更").disabled, true);
  fields = [{ name: "code", type: "text", required: true }];
  await click("刷新字段");
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(screen.getByText("预览变更").disabled, false);
});
test("creation entry checks the execution record before loading fields after remount", async () => {
  const calls = [];
  const Form = createSchemaFormComponent(React, async (id) => {
    calls.push(id);
    if (id === OP_EXPLAIN) return ok({ fields: [{ type: "text", name: "code", required: true }] });
    if (id === OP_PREVIEW_CREATE)
      return ok({ previewToken: "fixture", site: "fixture", changes: [] });
    throw Error("Unexpected operation");
  });
  const { Create } = createRecordViews(React, Form);
  let status = null;
  const props = {
    draft: { entity: "Ticket", projectId: 101, defaults: { code: "Example" } },
    submission: {
      status: async () => status,
      submit: async (id) => {
        calls.push(id);
        status = "unknown";
        return { outcome: status };
      },
    },
  };
  for (const defaults of [
    { token: "fixture" },
    { code: { password: "fixture" } },
    { project: { type: "Project", id: -1 } },
  ])
    assert.equal(readCandidate({ defaults }), null);
  await mount(Create, props);
  await click("预览变更");
  await click("确认创建");
  cleanup();
  await mount(Create, props);
  screen.getByText(/结果待核实/);
  assert.equal(screen.queryByText("预览变更"), null);
  status = "confirmed";
  await click("刷新结果");
  screen.getByText(/已创建，无需重复提交/);
  assert.deepEqual(calls, [OP_EXPLAIN, OP_PREVIEW_CREATE, OP_CREATE]);
  for (const previous of ["not_attempted", "rejected"]) {
    cleanup();
    status = previous;
    await mount(Create, props);
    screen.getByText(/重新预览/);
    assert.equal(screen.getByText("确认创建").disabled, true);
    assert.equal(screen.getByText("预览变更").disabled, false);
  }
});
for (const outcome of ["unknown", "confirmed", "disconnected"]) {
  test(`creation form does not repeat a submitted write (${outcome})`, async () => {
    const writes = [];
    const Form = createSchemaFormComponent(React, async (id, input) => {
      if (id === OP_EXPLAIN)
        return ok({ fields: [{ type: "text", name: "code", required: true }] });
      if (id === OP_PREVIEW_CREATE)
        return ok({ previewToken: input.data.code, site: "fixture", changes: [] });
      assert.equal(id, OP_CREATE);
      writes.push(input);
      if (outcome === "disconnected") throw Error("offline");
      return outcome === "unknown"
        ? { outcome, recoveryHint: "verify" }
        : ok({ type: "Ticket", id: 1 });
    });
    await mount(Form, { projectId: 101, defaults: { code: "First" } });
    await click("预览变更");
    fireEvent.change(screen.getByDisplayValue("First"), { target: { value: "Updated" } });
    assert.equal(screen.getByText("确认创建").disabled, true);
    await click("预览变更");
    await click("确认创建");
    screen.getByText(outcome === "confirmed" ? /已创建：Ticket\/1/ : /结果待核实/);
    for (const label of ["预览变更", "确认创建"]) {
      assert.equal(screen.getByText(label).disabled, true);
      await click(label);
    }
    assert.deepEqual(writes, [
      {
        entity: "Ticket",
        data: { code: "Updated", project: { type: "Project", id: 101 } },
        confirmed: true,
        previewToken: "Updated",
      },
    ]);
  });
}
