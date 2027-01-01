// @vitest-environment jsdom
import { MAX_APP_VIEWS } from "@coco/app-protocol";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnswerEntry,
  AppViewLinksEnabled,
  PluginAnswerLink,
} from "../renderer/components/AppViewButton";
import { PluginViewHost } from "../renderer/components/PluginViewHost";
import { createActionDispatcher } from "../renderer/lib/actions";
import { isCurrentView, listAppViewRoutes, resolveAppView } from "../renderer/lib/app-views";
import {
  activateWebPlugin,
  deactivateWebPlugin,
  type WebPluginFacet,
} from "../renderer/plugins/loader";
import { type CocoUIAction, MessageSegmentsView } from "../renderer/renderers/BlockRegistry";
import { splitMessageSegments } from "../renderer/renderers/splitter";

vi.mock("../renderer/lib/orpc", () => ({ orpc: {} }));
const owner = "example.tools";
const uri = "coco://ui/plugins/example.tools/calendar?day=2024-02-29";
const settings = "coco://ui/settings/preferences";
const plugin: WebPluginFacet = {
  name: owner,
  version: "1.0.0",
  declare(builder) {
    builder.appView(
      { id: "calendar", title: "日历", parameters: { day: "date" }, presentation: "panel" },
      ({ params, close }) => h("button", { type: "button", onClick: close }, params.day),
    );
  },
};
function message(
  text: string,
  onAction: (action: CocoUIAction) => void,
  streaming = false,
  enabled = true,
) {
  return h(
    AppViewLinksEnabled.Provider,
    { value: enabled },
    h(MessageSegmentsView, {
      segments: splitMessageSegments(text),
      messageId: "m",
      sessionId: "s",
      isTurnStreaming: streaming,
      onAction,
    }),
  );
}
const card = (link: string) =>
  [
    "```openui",
    'root = Card("外观", null, [], null, null, [entry])',
    `entry = OpenView("${link}")`,
    "```",
  ].join("\n");

afterEach(() => {
  cleanup();
  deactivateWebPlugin(owner);
});

describe("app view entry points", () => {
  it("restores a previously unavailable contextual link after registration", () => {
    render(
      h(
        AppViewLinksEnabled.Provider,
        { value: true },
        h(
          AnswerEntry.Provider,
          { value: { source: () => "pi", pending: false, onAction: vi.fn() } },
          h(PluginAnswerLink, { owner, id: "create", draft: {} }),
        ),
      ),
    );
    expect(screen.getByText("此入口不可用")).toBeTruthy();
    act(() => {
      activateWebPlugin({
        ...plugin,
        declare(b) {
          b.appView({ id: "create", title: "新建", presentation: "inline" }, () => null, {
            requires: "draft",
          });
        },
      });
    });
    expect(screen.getByRole("button", { name: "打开新建" })).toBeTruthy();
    act(() => {
      deactivateWebPlugin(owner);
    });
    expect(screen.getByText("此入口不可用")).toBeTruthy();
  });
  it("keeps draft entries out of links and discovery and never mounts a streaming plugin widget", async () => {
    const mounted = vi.fn();
    activateWebPlugin({
      name: owner,
      version: "1",
      declare(b, host) {
        b.appView({ id: "create", title: "核对并创建", presentation: "inline" }, () => null, {
          requires: "draft",
        });
        if (!host.openui) throw Error("Expected OpenUI");
        const { z, defineComponent } = host.openui;
        b.openuiComponent(
          defineComponent({
            name: "DraftEntry",
            description: "demo",
            props: z.object({ title: z.string() }),
            component: ({ props }) => {
              mounted();
              return host.renderViewLink?.("create", { title: props.title }) as React.ReactNode;
            },
          }),
        );
      },
    });
    const link = "coco://ui/plugins/example.tools/create";
    expect(listAppViewRoutes().some((r) => r.path.endsWith("/create"))).toBe(false);
    expect(resolveAppView(link)).toBeNull();
    const onAction = vi.fn();
    const markup = card(settings).replace(`OpenView("${settings}")`, 'DraftEntry("Demo")');
    const view = render(message(markup, onAction, true));
    await screen.findByText("正在生成内容…");
    expect(mounted).not.toHaveBeenCalled();
    view.rerender(message(markup, onAction));
    const button = await screen.findByRole("button", { name: "打开核对并创建" });
    expect(onAction).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(onAction.mock.calls[0]?.[0]).toMatchObject({
      uri: link,
      entry: { draft: { title: "Demo" } },
    });
    const onOpenView = vi.fn();
    const dispatch = createActionDispatcher({
      onOpenView,
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
      rpcHandlers: {},
    });
    await dispatch({ ...onAction.mock.calls[0]?.[0], messageId: "m" });
    expect(onOpenView).toHaveBeenCalledOnce();
    const twins = markup
      .replace("[entry]", "[entry,second]")
      .replace(
        'entry = DraftEntry("Demo")',
        'entry = DraftEntry("Demo")\nsecond = DraftEntry("Demo")',
      );
    view.unmount();
    const sources = async () => {
      const click = vi.fn();
      const current = render(message(twins, click));
      await waitFor(() =>
        expect(screen.getAllByRole("button", { name: "打开核对并创建" })).toHaveLength(2),
      );
      for (const button of screen.getAllByRole("button", { name: "打开核对并创建" }))
        fireEvent.click(button);
      current.unmount();
      return click.mock.calls.map(([action]) => action.entry.source);
    };
    const entries = await sources();
    expect(new Set(entries).size).toBe(2);
    expect(await sources()).toEqual(entries);
    act(() => {
      deactivateWebPlugin(owner);
    });
    await expect(dispatch({ ...onAction.mock.calls[0]?.[0], messageId: "m" })).rejects.toThrow();
  });
  it("routes only explicit clicks on live, complete Markdown and OpenUI through the same local action", async () => {
    const onAction = vi.fn();
    const text = `[不可信标题](${settings})\n\n${card(settings)}`;
    const view = render(message(text, onAction, true));
    const entries = () => screen.getAllByRole("button", { name: "打开偏好设置" });
    await waitFor(() => expect(entries()).toHaveLength(2));
    expect(view.container.querySelector(".coco-surface-card")).toBeNull();
    for (const entry of entries()) {
      expect(entry.textContent).toBe("偏好设置");
      expect(entry.getAttribute("aria-haspopup")).toBe("dialog");
      expect(entry.hasAttribute("disabled")).toBe(true);
      fireEvent.click(entry);
    }
    view.rerender(message(text, onAction, false, false));
    expect(entries().every((b) => b.hasAttribute("disabled"))).toBe(true);
    view.rerender(message(text, onAction));
    expect(onAction).not.toHaveBeenCalled();
    for (const entry of entries()) fireEvent.click(entry);
    expect(onAction.mock.calls).toEqual(
      Array(2).fill([{ layer: "local", type: "open_view", uri: settings }]),
    );
    view.rerender(message(card(settings).slice(0, -3), onAction));
    expect(
      (await screen.findByRole("button", { name: "打开偏好设置" })).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("does not convert code or resource URLs into app navigation, keeps HTTPS separate", () => {
    const onAction = vi.fn();
    const { container } = render(
      message(
        `\`[example](${settings})\` [resource](coco://app/index.html) [website](https://example.org) [bad](${settings}?save=1)`,
        onAction,
      ),
    );
    expect(container.querySelector('[href^="coco:"]')).toBeNull();
    expect(screen.queryByRole("button", { name: "打开偏好设置" })).toBeNull();
    expect(screen.getByRole("button", { name: "此入口不可用" }).hasAttribute("disabled")).toBe(
      true,
    );
    fireEvent.click(screen.getByText("website"));
    expect(onAction.mock.calls).toEqual([
      [{ layer: "local", type: "open_url", url: "https://example.org" }],
    ]);
  });

  it("revalidates at dispatch and unregisters views on unload, including already rendered history", async () => {
    const onOpenView = vi.fn(),
      onAgentAction = vi.fn(),
      rpc = vi.fn();
    const dispatch = createActionDispatcher({
      onOpenView,
      onAgentAction,
      onPrefillInput: vi.fn(),
      rpcHandlers: { open_view: rpc },
    });
    const action = { layer: "local", type: "open_view", uri } as const;
    render(message(`[打开](${uri})`, dispatch));
    expect(screen.getByText("此入口不可用")).toBeTruthy();
    act(() => {
      activateWebPlugin(plugin);
    });
    expect(listAppViewRoutes()).toContainEqual({
      path: "plugins/example.tools/calendar",
      parameters: { day: "date" },
    });
    fireEvent.click(screen.getByRole("button", { name: "打开日历" }));
    expect(onOpenView).toHaveBeenCalledOnce();
    const target = onOpenView.mock.calls[0]?.[0];
    const close = vi.fn();
    render(h(PluginViewHost, { target, close }));
    fireEvent.click(screen.getByRole("button", { name: "2024-02-29" }));
    expect(close).toHaveBeenCalledOnce();
    await expect(dispatch({ ...action, uri: `${uri}&write=yes` })).rejects.toThrow("此入口不可用");
    act(() => {
      deactivateWebPlugin(owner);
    });
    expect(isCurrentView(target.view)).toBe(false);
    expect(screen.getByText("此入口不可用")).toBeTruthy();
    await expect(dispatch(action)).rejects.toThrow("此入口不可用");
    expect(onOpenView).toHaveBeenCalledOnce();
    expect(onAgentAction).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    const noHost = createActionDispatcher({ onAgentAction, onPrefillInput: vi.fn() });
    await expect(noHost({ ...action, uri: settings })).rejects.toThrow("此入口不可用");
  });

  it.each([
    ["settings/preferences", "偏好设置", "preferences"],
    ["settings/extensions/mcp", "MCP 服务", "mcp"],
    ["settings/providers", "AI Provider", "providers"],
  ])("dispatches the exact built-in destination for %s", async (path, title, destination) => {
    const link = `coco://ui/${path}`;
    const onOpenView = vi.fn();
    const dispatch = createActionDispatcher({
      onOpenView,
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
    });
    expect(listAppViewRoutes()).toContainEqual({
      path,
      parameters: {},
      hint: expect.stringContaining(`→ ${title}`),
    });
    render(message(`[偏好设置](${link})\n\n${card(link)}`, dispatch));
    const entries = () => screen.getAllByRole("button", { name: `打开${title}` });
    await waitFor(() => expect(entries()).toHaveLength(2));
    for (const entry of entries()) fireEvent.click(entry);
    expect(onOpenView).toHaveBeenCalledTimes(2);
    const openSettings = vi.fn();
    for (const [target] of onOpenView.mock.calls) {
      expect(target.view.kind).toBe("builtin");
      target.view.open({ openSettings });
    }
    expect(openSettings.mock.calls).toEqual([[destination], [destination]]);
  });

  it.each([
    "settings/unknown",
    "settings/extensions/mcp/add",
    "settings/extensions/unknown",
    "settings/preferences?add=1",
    "library/recent",
  ])("rejects unregistered paths or parameters on dispatch: %s", async (path) => {
    const onOpenView = vi.fn();
    const dispatch = createActionDispatcher({
      onOpenView,
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
    });
    const uri = `coco://ui/${path}`;
    expect(resolveAppView(uri)).toBeNull();
    await expect(dispatch({ layer: "local", type: "open_view", uri })).rejects.toThrow(
      "此入口不可用",
    );
    expect(onOpenView).not.toHaveBeenCalled();
  });

  it("checks capacity before replacement and releases all slots on unload", () => {
    const batch = (count: number): WebPluginFacet => ({
      ...plugin,
      declare(builder) {
        for (let i = 0; i < count; i++)
          builder.appView({ id: `page-${i}`, title: "详情" }, () => null);
      },
    });
    const capacity = MAX_APP_VIEWS - listAppViewRoutes().length;
    const link = `coco://ui/plugins/${owner}/page-0`;
    activateWebPlugin(batch(capacity));
    const first = resolveAppView(link)?.view;
    expect(first).toMatchObject({ presentation: "dialog" });
    expect(() => activateWebPlugin(batch(capacity + 1), undefined, true)).toThrow("Too many");
    expect(resolveAppView(link)?.view).toBe(first);
    activateWebPlugin(batch(capacity), undefined, true);
    expect(resolveAppView(link)?.view).not.toBe(first);
    expect(listAppViewRoutes()).toHaveLength(MAX_APP_VIEWS);
    deactivateWebPlugin(owner);
    expect(resolveAppView(link)).toBeNull();
    expect(listAppViewRoutes()).toHaveLength(MAX_APP_VIEWS - capacity);
  });

  it("preserves the surrounding card when a link accompanies content", async () => {
    const text = card(settings)
      .replace("[entry]", "[note, entry]")
      .replace("entry = ", 'note = Callout("info", "提示", "调整字号")\nentry = ');
    const { container } = render(message(text, vi.fn()));
    await screen.findByRole("button", { name: "打开偏好设置" });
    expect(container.querySelector(".coco-surface-card")?.textContent).toContain("调整字号");
  });

  it("rolls back duplicate declarations and rejects attempts to register another owner's path", () => {
    activateWebPlugin(plugin);
    const previous = resolveAppView(uri)?.view;
    expect(() =>
      activateWebPlugin(
        {
          ...plugin,
          declare(b, host) {
            plugin.declare(b, host);
            plugin.declare(b, host);
          },
        },
        undefined,
        true,
      ),
    ).toThrow("Duplicate");
    expect(resolveAppView(uri)?.view).toBe(previous);
    expect(() =>
      activateWebPlugin({
        ...plugin,
        name: "other.plugin",
        declare(b) {
          b.appView(
            { id: "../../settings/preferences", title: "Fake", presentation: "dialog" },
            () => null,
          );
        },
      }),
    ).toThrow("Invalid app view");
    expect(resolveAppView(settings)?.view).toMatchObject({ kind: "builtin", title: "偏好设置" });
  });
});
