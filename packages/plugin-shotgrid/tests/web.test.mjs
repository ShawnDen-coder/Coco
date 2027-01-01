import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PLUGIN_NAME, PLUGIN_VERSION, SHOTGRID_FORM_BLOCK_LANG } from "../dist/contract.js";
import { webFacet } from "../dist/web.js";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

describe("studio.shotgrid contract and manifest parity", () => {
  it("matches plugin.json and package.json metadata", () => {
    const manifest = JSON.parse(readFileSync(join(pluginDir, "plugin.json"), "utf8"));
    const pkg = JSON.parse(readFileSync(join(pluginDir, "package.json"), "utf8"));

    assert.equal(manifest.name, PLUGIN_NAME);
    assert.equal(manifest.version, PLUGIN_VERSION);
    assert.equal(pkg.version, PLUGIN_VERSION);
    assert.equal(pkg.type, "module");
  });
});

describe("studio.shotgrid webFacet registration", () => {
  it("keeps credentials in settings and renders a host table in the answer", () => {
    assert.equal(webFacet.name, PLUGIN_NAME);
    assert.equal(webFacet.version, PLUGIN_VERSION);

    let settingsCard = null;
    let view;
    const blocks = new Map();
    const fakeReact = {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    };

    webFacet.declare(
      {
        appView: (spec, component) => {
          view = { spec, component };
        },
        settingsCard: (fn) => {
          settingsCard = fn;
        },
        blockRenderer: (lang, fn) => {
          blocks.set(lang, fn);
        },
      },
      {
        React: fakeReact,
        invokeOperation: async () => ({ outcome: "confirmed", data: {} }),
      },
    );

    assert.equal(typeof settingsCard, "function");
    const accountCard = settingsCard();
    assert.equal(accountCard.props.embedded, true);
    assert.equal(view.spec.id, "workbench");
    assert.equal(view.spec.presentation, "inline");
    assert.equal(view.spec.title, "项目表格");
    const table = view.component({
      params: { project: "101", entity: "Task" },
      renderResources: (provider, options) => ({ provider, options }),
    });
    assert.equal(table.provider, "project");
    assert.equal(table.options.initialScope, "101");
    assert.equal(table.options.initialType, "Task");
    assert.notEqual(view.component, accountCard.type);
    assert.equal(accountCard.type.name, "ShotGridAuthCard");

    const blockRenderer = blocks.get(SHOTGRID_FORM_BLOCK_LANG);
    assert.equal(typeof blockRenderer, "function");

    const streaming = blockRenderer({ closed: false, code: '{"entity":"Task"' });
    assert.equal(streaming.children.join(""), "正在生成 ShotGrid 建单表单...");

    const invalid = blockRenderer({ closed: true, code: "{not-json" });
    assert.equal(invalid.children.join(""), "ShotGrid 表单参数不是合法 JSON。");

    const valid = blockRenderer({
      closed: true,
      code: JSON.stringify({ entity: "Asset", projectId: 42, defaults: { code: "hero" } }),
    });
    assert.equal(valid.props.entity, "Asset");
    assert.equal(valid.props.projectId, 42);
    assert.deepEqual(valid.props.defaults, { code: "hero" });
    assert.equal(valid.props.compact, true);

    const fallbackEntity = blockRenderer({ closed: true, code: "{}" });
    assert.equal(fallbackEntity.props.entity, "Ticket");
    assert.equal(fallbackEntity.props.compact, true);
  });
});
