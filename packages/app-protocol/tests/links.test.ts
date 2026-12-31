import { describe, expect, it } from "vitest";
import {
  buildAppLink,
  isAppViewRoute,
  matchesAppView,
  PREFERENCES_PATH,
  parseAppLink,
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
  it("keeps the built-in namespace separate and sorts query keys on output", () => {
    expect(buildAppLink({ path: PREFERENCES_PATH, parameters: {} })).toBe(
      "coco://ui/settings/preferences",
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

  it.each([
    "https://example.com",
    "coco://app/index.html",
    "coco://user@ui/settings/preferences",
    "coco://ui:80/settings/preferences",
    "coco://ui/settings/preferences?submit=1",
    "coco://ui/settings/unknown",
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
