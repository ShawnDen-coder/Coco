import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type AppViewIntent,
  type AppViewRoute,
  buildAppLink,
  isAppViewRoute,
  matchesAppView,
  type PluginViewSpec,
  parseAppLink,
  pluginViewDefinition,
  pluginViewRoute,
  type ViewParameters,
} from "../src/index.js";

const spec = { id: "details", title: "详情", presentation: "panel" } as const;
const route = pluginViewRoute("demo.tools", spec);
const uri = "coco://ui/plugins/demo.tools/details";
const invalidParams = { name: "AppProtocolError", code: "INVALID_PARAMS" };
const invalidRoute = { name: "AppProtocolError", code: "INVALID_ROUTE" };
const invalidSpec = { name: "AppProtocolError", code: "INVALID_VIEW" };

describe("JavaScript inputs at the V1 boundary", () => {
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const malformed: unknown[] = [
    null,
    false,
    true,
    42,
    "",
    [],
    new Date(),
    new Map(),
    Object.create({ id: "other" }),
    { [Symbol("key")]: "id" },
    Object.defineProperty({}, "x", { value: "id" }),
    revoked.proxy,
  ];
  it.each(malformed.map((value, index) => ({ value, index })))(
    "rejects invalid object #$index without coercion",
    ({ value }) => {
      const params = value as AppViewIntent["params"];
      expect(matchesAppView(route, { path: route.path, params })).toBe(false);
      expect(() => buildAppLink(route, params)).toThrow(expect.objectContaining(invalidParams));
      expect(isAppViewRoute(value)).toBe(false);
      expect(isAppViewRoute({ ...route, parameters: value })).toBe(false);
      expect(matchesAppView(value as AppViewRoute, { path: route.path, params: {} })).toBe(false);
      expect(matchesAppView(route, value as AppViewIntent)).toBe(false);
      expect(() => buildAppLink(value as AppViewRoute)).toThrow(
        expect.objectContaining(invalidRoute),
      );
      expect(() => pluginViewRoute("demo", value as PluginViewSpec)).toThrow(
        expect.objectContaining(invalidSpec),
      );
    },
  );
  it("never reads callbacks or accessors as navigation data", () => {
    let reads = 0;
    const fields = {
      get item() {
        reads++;
        return reads === 1 ? "abc" : "abc&submit=yes";
      },
    };
    const declared = pluginViewRoute("demo.tools", { ...spec, parameters: { item: "id" } });
    expect(() => buildAppLink(declared, fields)).toThrow(expect.objectContaining(invalidParams));
    expect(() =>
      pluginViewRoute("demo.tools", {
        ...spec,
        get title() {
          reads++;
          return "label";
        },
      }),
    ).toThrow(expect.objectContaining(invalidSpec));
    expect(reads).toBe(0);
    expect(
      matchesAppView(route, { path: route.path, params: {}, submit: true } as AppViewIntent),
    ).toBe(false);
    expect(buildAppLink(route, Object.create(null))).toBe(uri);
  });
  it("validates opt-in plugin descriptions without changing the URI or reading accessors", () => {
    const described = { ...spec, description: "  查看项目排期、人员安排和每日任务。  " };
    const snapshot = pluginViewRoute("demo.tools", described);
    described.description = "changed";
    expect(snapshot.description).toBe("查看项目排期、人员安排和每日任务。");
    expect(buildAppLink(snapshot)).toBe(uri);
    expect(matchesAppView(snapshot, { path: route.path, params: {} })).toBe(true);
    expect(isAppViewRoute(snapshot)).toBe(true);
    expect(route).not.toHaveProperty("description");
    const max = "字".repeat(128);
    expect(pluginViewRoute("demo.tools", { ...spec, description: max }).description).toBe(max);
    for (const description of [
      "",
      "  ",
      `${max}字`,
      "abc\nwrite",
      "a\u2066",
      "a\u200b",
      "x\u2028y",
      "coco://ui/demo/view",
      "```",
      null,
      7,
      {},
    ]) {
      expect(() =>
        pluginViewRoute("demo.tools", { ...spec, description } as PluginViewSpec),
      ).toThrow(expect.objectContaining(invalidSpec));
      expect(isAppViewRoute({ ...route, description })).toBe(false);
    }
    let reads = 0;
    expect(() =>
      pluginViewRoute("demo.tools", {
        ...spec,
        get description() {
          reads++;
          return "secret";
        },
      }),
    ).toThrow(expect.objectContaining(invalidSpec));
    expect(reads).toBe(0);
  });

  it("rejects owner coercion, unexpected keys, control characters and invalid placement", () => {
    for (const owner of [undefined, null, 42, Symbol(), {}, "demo/other"]) {
      expect(() => pluginViewRoute(owner as string, spec)).toThrow(
        expect.objectContaining(invalidSpec),
      );
    }
    for (const bad of [
      { id: Symbol() },
      { presentation: "popup" },
      { title: " " },
      { title: "a\u0000b" },
      { title: "a\u2066" },
      { title: "a\u2028b" },
      { owner: "other" },
      { hint: "fake host hint" },
      { parameters: null },
    ]) {
      expect(() => pluginViewRoute("demo", { ...spec, ...bad } as PluginViewSpec)).toThrow(
        expect.objectContaining(invalidSpec),
      );
    }
  });
});

describe("V1 limits", () => {
  it("defaults to dialog and snapshots declared parameters", () => {
    const parameters = { day: "date" as const };
    const view = pluginViewDefinition("demo", { id: "details", title: "详情", parameters });
    expect(view.presentation).toBe("dialog");
    Object.assign(parameters, { day: "id" });
    expect(view.route.parameters.day).toBe("date");
    expect(Object.isFrozen(view.route.parameters)).toBe(true);
    expect(() => pluginViewRoute("demo", { ...spec, presentation: null as never })).toThrow(
      expect.objectContaining(invalidSpec),
    );
  });
  it("uses inclusive limits for paths, labels, view IDs, keys, values and counts", () => {
    const maxOwner = "a".repeat(192 - "plugins//details".length);
    expect(pluginViewRoute(maxOwner, spec).path).toHaveLength(192);
    expect(() => pluginViewRoute(`${maxOwner}b`, spec)).toThrow();
    const max = { ...spec, title: "a".repeat(64), id: "a".repeat(48) };
    expect(pluginViewRoute("demo", max).path).toContain(max.id);
    for (const extra of [{ title: `${max.title}b` }, { id: `${max.id}b` }])
      expect(() => pluginViewRoute("demo", { ...max, ...extra })).toThrow();
    const keys = Array.from({ length: 8 }, (_, i) => `k${i}${"a".repeat(30)}`);
    const parameters = Object.fromEntries(keys.map((key) => [key, "id" as const]));
    const params = Object.fromEntries(keys.map((key) => [key, "a".repeat(128)]));
    const limit = pluginViewRoute(maxOwner, { ...spec, parameters });
    const link = buildAppLink(limit, params);
    expect(parseAppLink(link)).toEqual({ path: limit.path, params });
    for (const extra of [{ ...parameters, more: "id" }, { ["x".repeat(33)]: "id" }])
      expect(isAppViewRoute({ ...route, parameters: extra })).toBe(false);
    for (const value of [
      `${link}&more=x`,
      `${link}b`,
      `${uri}?${"x".repeat(33)}=a`,
      `${uri}?a=${"a".repeat(2048)}`,
    ])
      expect(parseAppLink(value)).toBeNull();
  });
  it("keeps canonical V1 links stable and checks Gregorian century leap years", () => {
    const r = pluginViewRoute("demo.tools", { ...spec, parameters: { day: "date", item: "id?" } });
    const parsed = parseAppLink(`${uri}?item=a-1&day=2000-02-29`);
    expect(parsed).not.toBeNull();
    expect(buildAppLink(r, parsed?.params)).toBe(`${uri}?day=2000-02-29&item=a-1`);
    for (const day of [
      "1900-02-29",
      "2100-02-29",
      "2026-13-01",
      "2026-00-10",
      "2026-01-00",
      "2026-1-01",
    ])
      expect(() => buildAppLink(r, { day })).toThrow(expect.objectContaining(invalidParams));
  });
});

const options = { numRuns: 1000, seed: 20260228 };
const field = fc.record({
  key: fc
    .stringMatching(/^[a-z][a-zA-Z0-9]{0,10}$/)
    .filter((k) => !Object.hasOwn(Object.prototype, k)),
  optional: fc.boolean(),
  omit: fc.boolean(),
  date: fc.boolean(),
  day: fc.integer({ min: 0, max: 70000 }),
  id: fc.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
});
describe("V1 properties", () => {
  it("round trips legal declarations, normalizes order and rejects undeclared fields", () => {
    fc.assert(
      fc.property(fc.uniqueArray(field, { maxLength: 8, selector: (f) => f.key }), (fields) => {
        const parameters: Record<string, ViewParameters[string]> = {};
        const params: Record<string, string> = {};
        for (const f of fields) {
          parameters[f.key] = f.date ? (f.optional ? "date?" : "date") : f.optional ? "id?" : "id";
          if (!f.optional || !f.omit)
            params[f.key] = f.date ? new Date(f.day * 86400000).toISOString().slice(0, 10) : f.id;
        }
        const r = pluginViewRoute("demo.tools", { ...spec, parameters });
        const link = buildAppLink(r, params);
        const parsed = parseAppLink(link);
        expect(parsed).toEqual({ path: r.path, params });
        expect(parsed && matchesAppView(r, parsed)).toBe(true);
        expect(buildAppLink(r, Object.fromEntries(Object.entries(params).reverse()))).toBe(link);
        expect(
          matchesAppView(r, { path: r.path, params: { ...params, unregisteredKey: "x" } }),
        ).toBe(false);
      }),
      options,
    );
  });
  it("rejects forbidden code units anywhere, including unpaired surrogates", () => {
    const link = `${uri}?item=a-1`;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: link.length }),
        fc.oneof(
          fc.integer({ min: 0, max: 32 }),
          fc.integer({ min: 127, max: 65535 }),
          fc.constantFrom(35, 37, 92),
        ),
        (at, code) => {
          expect(
            parseAppLink(link.slice(0, at) + String.fromCharCode(code) + link.slice(at)),
          ).toBeNull();
        },
      ),
      options,
    );
  });
  it("keeps predicates total for mixed JavaScript input", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(typeof isAppViewRoute(value)).toBe("boolean");
        expect(typeof matchesAppView(route, value as AppViewIntent)).toBe("boolean");
        if (typeof value !== "string") expect(parseAppLink(value as string)).toBeNull();
      }),
      options,
    );
  });
});
