import { describe, expect, it } from "vitest";
import {
  buildAppLink,
  builtinViewRoute,
  isAppViewRoute,
  matchesAppView,
  parseAppLink,
  pluginViewLink,
  pluginViewRoute,
} from "../src/index.js";

const route = pluginViewRoute("example.tools", {
  id: "calendar",
  title: "Calendar",
  presentation: "workspace",
  parameters: { day: "date", item: "id?" },
});
const base = "coco://ui/plugins/example.tools/calendar";

describe("app links", () => {
  it("builds only valid parameterless plugin addresses", () => {
    expect(pluginViewLink("example.tools", "calendar")).toBe(base);
    expect(pluginViewLink("example.tools", "../calendar")).toBeNull();
    expect(pluginViewLink("other/path", "calendar")).toBeNull();
    expect(pluginViewLink("example.tools", "page?execute=1")).toBeNull();
  });
  it("keeps the built-in namespace separate and sorts query keys on output", () => {
    expect(buildAppLink({ path: "library/recent", parameters: {} })).toBe(
      "coco://ui/library/recent",
    );
    for (const params of [{ day: "2024-02-29", item: "a_2" }, { day: "2026-12-01" }]) {
      const uri = buildAppLink(route, params);
      const target = parseAppLink(uri);
      expect(target).toEqual({ path: route.path, params });
      expect(target && matchesAppView(route, target)).toBe(true);
    }
    expect(buildAppLink(route, { item: "x", day: "2026-12-31" })).toBe(
      `${base}?day=2026-12-31&item=x`,
    );
  });

  it.each(["library/recent", "library/collections/favorites", "reports/daily-summary"])(
    "only allows parameter-free navigation to %s",
    (path) => {
      const uri = `coco://ui/${path}`;
      const target = parseAppLink(uri);
      expect(target).toEqual({ path, params: {} });
      expect(buildAppLink({ path, parameters: {} })).toBe(uri);
      expect(parseAppLink(`${uri}?add=1`)).toBeNull();
      expect(isAppViewRoute({ path, parameters: { id: "id?" } })).toBe(false);
      expect(() => buildAppLink({ path, parameters: {} }, { submit: "yes" })).toThrow();
    },
  );

  it.each([
    "coco://ui/library",
    "coco://ui/library//recent",
    "coco://ui/library/../recent",
    "coco://ui/library/recent/",
    "coco://ui/Library/recent",
    "coco://ui/plugins/demo",
    "coco://ui/plugins/demo/view/extra",
    "coco://ui/plugins/demo.tools/view/extra",
    `coco://ui/library/${"a".repeat(49)}`,
    `coco://ui/library/${"a/".repeat(95)}x`,
    "https://example.com",
    "coco://app/index.html",
    "coco://user@ui/settings/preferences",
    "coco://ui:80/settings/preferences",
    "coco://ui/settings/preferences?submit=1",
    `${base}/../item`,
    `${base}%2Fitem`,
    `${base}#part`,
    `${base}\\id`,
    `${base}?`,
    `${base}?id=`,
    `${base}?id=x&id=y`,
    `${base}?id=x&&a=y`,
    `${base}?a=x?y`,
    `${base}?a=%78`,
    `${base}?a=x=y`,
    `${base}?url=https://example.org`,
    `${base}?constructor=a`,
    `${base}?__proto__=x`,
    `${base}?item=${"x".repeat(129)}`,
  ])("rejects %s", (uri) => {
    expect(parseAppLink(uri)).toBeNull();
  });

  it("keeps host hints out of URLs and rejects inherited parameter names without throwing", () => {
    const route = builtinViewRoute("library/recent", "资料库 → 最近浏览");
    expect(buildAppLink(route)).toBe("coco://ui/library/recent");
    expect(Object.isFrozen(route)).toBe(true);
    expect(Object.isFrozen(route.parameters)).toBe(true);
    expect(matchesAppView(route, { path: route.path, params: { toString: "a" } })).toBe(false);
    expect(() => buildAppLink(route, { constructor: "a" })).toThrow(
      expect.objectContaining({ code: "INVALID_PARAMS" }),
    );
    expect(() => builtinViewRoute("plugins/demo/recent", "插件")).toThrow();
    expect(isAppViewRoute({ ...route, open: () => {} })).toBe(false);
  });
  it("checks required, typed and unknown fields against the actual declaration", () => {
    for (const query of [
      "",
      "?day=2025-02-29",
      "?day=2026-04-31",
      "?day=2026-01-01&save=yes",
      "?item=12",
    ]) {
      const target = parseAppLink(base + query);
      expect(target).not.toBeNull();
      if (target) {
        expect(matchesAppView(route, target)).toBe(false);
        expect(() => buildAppLink(route, target.params)).toThrow();
      }
    }
    expect(isAppViewRoute({ path: "settings/preferences", parameters: { submit: "id" } })).toBe(
      false,
    );
    expect(isAppViewRoute({ path: route.path, parameters: { day: "code" } })).toBe(false);
    expect(() =>
      pluginViewRoute("demo", { id: "../settings", title: "test", presentation: "dialog" }),
    ).toThrow();
  });
});
