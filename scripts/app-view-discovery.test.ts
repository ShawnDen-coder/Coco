import { describe, expect, it, vi } from "vitest";
import { createAppViewRegistry } from "../apps/desktop/renderer/lib/app-view-registry.js";
import { listAppViewRoutes } from "../apps/desktop/renderer/lib/app-views.js";
import { formatAppViewPrompt } from "../packages/runtime/src/genui/catalog.js";
import { SendInputSchema } from "../packages/runtime/src/rpc/schemas/chat.js";

function discover(appViews: ReturnType<typeof listAppViewRoutes>) {
  const input = SendInputSchema.parse({ text: "open", capabilities: { appViews } });
  return formatAppViewPrompt(input.capabilities.appViews ?? [], true);
}

const recent = {
  path: "library/recent",
  title: "最近浏览",
  hint: "资料库 → 最近浏览",
  open: (host: { showRecent: () => void }) => host.showRecent(),
};

describe("desktop declarations through runtime discovery", () => {
  it("uses one feature declaration for discovery and local navigation, without a shared route table", () => {
    const registry = createAppViewRegistry([recent]);
    const routes = registry.listAppViewRoutes();
    expect(routes).toEqual([{ path: recent.path, parameters: {}, hint: recent.hint }]);
    const uri = "coco://ui/library/recent";
    expect(discover(routes)).toContain(`${uri} — ${recent.hint}`);
    expect(discover(routes)).not.toContain("settings/");
    const view = registry.resolveAppView(uri)?.view;
    if (view?.kind !== "builtin") throw new Error("Missing built-in view");
    const showRecent = vi.fn();
    view.open({ showRecent });
    expect(showRecent).toHaveBeenCalledOnce();
    expect(createAppViewRegistry([]).resolveAppView(uri)).toBeNull();
  });

  it("discovers active plugin descriptions, preserves a good registration on error and drops stale metadata", () => {
    const registry = createAppViewRegistry([recent]);
    const owner = "studio.calendar";
    const uri = "coco://ui/plugins/studio.calendar/calendar?day=2024-02-29";
    const register = (description: string) =>
      registry.preparePluginViews(owner, [
        {
          spec: { id: "calendar", title: "日历看板", description, parameters: { day: "date?" } },
          component: () => null,
        },
      ]);
    const first = "查看项目排期、人员安排和每日任务";
    register(first)();
    expect(discover(registry.listAppViewRoutes())).toContain(first);
    const view = registry.resolveAppView(uri)?.view;
    expect(view?.title).toBe("日历看板");
    expect(() => register("bad\nmetadata")).toThrow("Invalid app view");
    expect(registry.resolveAppView(uri)?.view).toBe(view);
    const replace = register("查看团队排期");
    registry.unregisterAppViewsByOwner(owner);
    replace();
    const prompt = discover(registry.listAppViewRoutes());
    expect(prompt).toContain("查看团队排期");
    expect(prompt).not.toContain(first);
    registry.unregisterAppViewsByOwner(owner);
    expect(discover(registry.listAppViewRoutes())).not.toContain(owner);
    expect(registry.resolveAppView(uri)).toBeNull();
  });

  it("rejects duplicate declarations and the reserved plugin namespace", () => {
    expect(() => createAppViewRegistry([recent, recent])).toThrow("Duplicate");
    expect(() => createAppViewRegistry([{ ...recent, path: "plugins/demo/recent" }])).toThrow(
      "Invalid app view route",
    );
  });

  it("advertises the actual settings menu paths only when the desktop provides them", () => {
    const routes = listAppViewRoutes();
    const prompt = discover(routes);
    expect(prompt).toContain("coco://ui/settings/extensions/mcp — 设置 → 扩展 → MCP 服务");
    expect(prompt).toContain("coco://ui/settings/providers — 设置 → AI Provider");
    expect(prompt).toMatch(/settings\/preferences.*字号/);
    expect(
      discover(routes.filter((route) => route.path !== "settings/extensions/mcp")),
    ).not.toContain("MCP 服务");
  });
});
