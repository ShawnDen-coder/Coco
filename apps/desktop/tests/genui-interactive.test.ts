// @vitest-environment jsdom
import { defineComponent } from "@openuidev/react-lang";
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import { MessageTranscript } from "../renderer/components/chat/MessageTranscript";
import { SessionMcpPicker } from "../renderer/components/chat/SessionMcpPicker";
import { ExtensionsPanel } from "../renderer/components/panels/ExtensionsPanel";
import { WindowControls } from "../renderer/components/WindowControls";
import { registerOpenUIComponent, unregisterOpenUIByOwner } from "../renderer/genui/library";
import { OpenUIBlock } from "../renderer/genui/OpenUIBlock";
import type { CocoState } from "../renderer/hooks/useCoco";
import { orpc, type SessionSummary } from "../renderer/lib/orpc";
import { DEFAULT_APP_PREFERENCES } from "../renderer/lib/preferences";
import {
  MCP_SERVERS_CHANGED,
  readSessionMcpSelection,
  writeSessionMcpSelection,
} from "../renderer/lib/session-mcp";
import { activateWebPlugin, deactivateWebPlugin } from "../renderer/plugins/loader";
import { loadInstalledWebPlugins } from "../renderer/plugins/runtime";
import {
  registerPluginSettingsCard,
  unregisterPluginSettingsCardByOwner,
} from "../renderer/plugins/settings-registry";
import { useDataSnapshot } from "../renderer/renderers/data-views";
import { unregisterToolCardsByOwner } from "../renderer/renderers/ToolCardRegistry";
import { SettingsDialog } from "../renderer/settings/SettingsDialog";
import { Sidebar } from "../renderer/sidebar/Sidebar";
import type { SidebarPreferences } from "../renderer/sidebar/types";

const TEST_SIDEBAR_PREFS: SidebarPreferences = {
  version: 1,
  collapsed: false,
  navOrder: [],
  hiddenNavIds: [],
  sectionOrder: [],
  hiddenSectionIds: [],
  collapsedSectionIds: [],
};

// Minimal mock for `orpc` calls triggered by ExtensionsPanel / dataRef fetches.
vi.mock("../renderer/lib/orpc", () => ({
  orpc: {
    extension: { listRevisions: vi.fn(async () => []) },
    finding: { list: vi.fn(async () => []) },
    mcp: {
      getPolicy: vi.fn(async () => ({ defaultMode: "always_ask" as const })),
      setPolicy: vi.fn(async (input: { defaultMode: string }) => input),
      listUserServers: vi.fn(async () => []),
      saveUserServer: vi.fn(async (input: unknown) => ({ entry: input, status: null })),
      removeUserServer: vi.fn(async () => ({ ok: true })),
      reconnectServer: vi.fn(async () => ({
        pluginName: "studio.weather",
        serverName: "meteo",
        source: "plugin" as const,
        type: "stdio" as const,
        status: "connected" as const,
        toolCount: 2,
      })),
      listServerTools: vi.fn(async () => [
        {
          toolName: "mcp_studio_weather_meteo_get_forecast",
          originalName: "get_forecast",
          description: "Fetch forecast",
          risk: "read" as const,
        },
      ]),
      saveUserHook: vi.fn(async (input: unknown) => input),
      removeUserHook: vi.fn(async () => ({ ok: true })),
      status: vi.fn(async () => ({
        servers: [
          {
            pluginName: "studio.weather",
            serverName: "meteo",
            source: "plugin" as const,
            type: "stdio" as const,
            status: "connected" as const,
            toolCount: 2,
          },
        ],
        toolCount: 2,
        hookPlugins: ["studio.weather"],
        hooks: [
          {
            id: "plugin:studio.weather:PreToolUse:0",
            source: "plugin" as const,
            pluginName: "studio.weather",
            eventName: "PreToolUse" as const,
            command: "node",
            args: ["hook.mjs"],
            enabled: true,
          },
        ],
      })),
    },
    plugin: {
      install: vi.fn(),
      list: vi.fn(async () => ({
        active: [{ name: "studio.weather", version: "0.2.0", title: "Weather" }],
        issues: [],
        installed: [
          {
            name: "studio.weather",
            version: "0.2.0",
            title: "Weather",
            dir: "studio.weather",
            enabled: true,
            loaded: true,
            activated: true,
            hasServer: true,
            hasWeb: true,
            hasSkills: true,
            checksum: "abc",
          },
        ],
        available: [],
        webPlugins: [],
        restartRequired: false,
      })),
    },
    approval: { resolve: vi.fn(async () => ({})) },
    action: { verifyUi: vi.fn(async () => ({})) },
    dataRef: {
      getPage: vi.fn(async () => ({
        dataRef: "r1",
        offset: 0,
        limit: 20,
        totalRows: 0,
        hasMore: false,
        data: {},
      })),
    },
  },
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  unregisterOpenUIByOwner("test.interactive");
  unregisterToolCardsByOwner("test.interactive");
  unregisterPluginSettingsCardByOwner("studio.weather");
  deactivateWebPlugin("test.weather.live");
});

function makeBaseState(overrides?: Partial<CocoState>): CocoState {
  return {
    sessionId: "s1",
    status: "idle",
    activeTurnId: "",
    activeTurnText: "",
    activeTurnThinking: "",
    activeTools: [],
    pendingApprovals: [],
    messages: [],
    uiActionStates: {},
    invalidatedEntities: {},
    lastTurnFailure: null,
    startingSince: null,
    ...overrides,
  } as CocoState;
}

describe("GenUI interactive tests (jsdom + RTL)", () => {
  it("keeps query tables lazy through streaming, replay and expansion, except explicit answer tables", async () => {
    const calls = Array.from({ length: 14 }, (_, index) => ({
      toolCallId: `call-${index}`,
      toolName: "cli_call",
      argsSummary: `page=${index + 1}`,
      output: JSON.stringify({ meta: { sourcePage: { page: index + 1, count: 1 } } }),
      status: "completed" as const,
      outcome: "confirmed" as const,
      dataRef: `ref_${index}`,
      uiHint: {
        view: "table" as const,
        pinned: true,
        title: "记录查询",
        operationId: "example.search",
        retryReadParams: { page: index + 1 },
      },
    }));
    const transcript = (state: CocoState, foldCompletedTurns = true) =>
      createElement(MessageTranscript, {
        state,
        isRunning: state.status === "running",
        fullWidth: false,
        foldCompletedTurns,
        scrollContainerRef: { current: null },
        endRef: { current: null },
        onScroll: vi.fn(),
        onAction: vi.fn(),
        onResolveApproval: async () => {},
        onContinueAfterRestart: () => {},
      });
    const history = (text: string) =>
      makeBaseState({
        messages: [
          {
            id: "m",
            role: "assistant",
            timestamp: new Date().toISOString(),
            text,
            toolCalls: calls,
          },
        ],
      });
    const getPage = vi.mocked(orpc.dataRef.getPage).mockClear();
    const view = render(transcript(makeBaseState({ status: "running", activeTools: calls })));
    expect(getPage).not.toHaveBeenCalled();
    const completed = history("已整理结果");
    view.rerender(transcript(completed, false));
    expect(screen.getByRole("button", { name: /记录查询.*第 14 页 · 1 条/ })).toBeTruthy();
    view.rerender(transcript(completed));
    const summary = screen.getByRole("button", { name: /调用了 14 个工具/ });
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(summary);
    expect(getPage).not.toHaveBeenCalled();
    const query = screen.getByRole("button", { name: /记录查询.*第 14 页 · 1 条/ });
    const page = {
      dataRef: "ref_13",
      offset: 0,
      limit: 15,
      totalRows: 1,
      hasMore: false,
      data: [{ name: "选中的记录" }],
    };
    getPage.mockResolvedValueOnce(page);
    fireEvent.click(query);
    expect(await screen.findByText("选中的记录")).toBeTruthy();
    expect(getPage).toHaveBeenCalledTimes(1);
    expect(getPage).toHaveBeenCalledWith({ dataRef: "ref_13", offset: 0, limit: 15 });
    fireEvent.click(summary);
    expect(screen.queryByText("选中的记录")).toBeNull();

    getPage.mockClear().mockResolvedValueOnce(page);
    view.rerender(
      transcript(
        history(
          [
            "```openui",
            'root = Card("结果", null, [], null, null, [tbl])',
            'tbl = DataTable([{ key: "name", label: "名称" }], null, "ref_13", 15)',
            "```",
          ].join("\n"),
        ),
      ),
    );
    expect(await screen.findByText("选中的记录")).toBeTruthy();
    expect(getPage).toHaveBeenCalledTimes(1);
    expect(getPage).toHaveBeenCalledWith({ dataRef: "ref_13", offset: 0, limit: 15 });
  });

  it("keeps historical OpenUI cards interactive while a new turn streams and preserves edited field state", async () => {
    const onAction = vi.fn();
    const openuiCode = [
      'root = Card("审批卡片", null, [], null, null, [form, bar])',
      'form = Form("edit", [noteField])',
      'noteField = TextField("note", "备注", "填写原因", "初始值")',
      "bar = ActionBar([btn])",
      'btn = ActionButton("提交审批", "item.submit", "m1:0:submit", "item.submit", "scope-a", "rpc", "primary", true, [], null, {})',
    ].join("\n");

    const state = makeBaseState({
      status: "running",
      activeTurnText: "正在生成下一轮回复...",
      messages: [
        {
          id: "m1",
          role: "assistant",
          text: `\`\`\`openui\n${openuiCode}\n\`\`\``,
          timestamp: new Date().toISOString(),
        },
      ],
    });

    render(
      createElement(MessageTranscript, {
        state,
        isRunning: true,
        fullWidth: false,
        foldCompletedTurns: true,
        scrollContainerRef: { current: null },
        endRef: { current: null },
        onScroll: () => {},
        onAction,
        onResolveApproval: async () => {},
        onContinueAfterRestart: () => {},
      }),
    );

    const input = await screen.findByLabelText("备注");
    expect((input as HTMLInputElement).disabled).toBe(false);
    fireEvent.change(input, { target: { value: "已核实" } });

    const submitBtn = screen.getByRole("button", { name: "提交审批" });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(submitBtn);

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        layer: "rpc",
        actionId: "m1:0:submit",
        params: expect.objectContaining({ "edit.note": "已核实" }),
      }),
    );
  });

  it("refreshes a previously empty picker and keeps an explicit empty MCP scope per session", async () => {
    const change = vi.fn();
    const status = await orpc.mcp.status();
    vi.mocked(orpc.mcp.status).mockResolvedValueOnce({ ...status, servers: [] });
    const view = render(createElement(SessionMcpPicker, { value: undefined, onChange: change }));
    window.dispatchEvent(new Event(MCP_SERVERS_CHANGED));
    const trigger = await screen.findByRole("button", { name: "选择当前会话启用的 MCP 服务" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: /studio.weather\/meteo/ }));
    expect(change).toHaveBeenCalledWith([]);
    writeSessionMcpSelection("a", []);
    expect(readSessionMcpSelection("a")).toEqual([]);
    expect(readSessionMcpSelection("b")).toBeUndefined();
    view.rerender(
      createElement(SessionMcpPicker, { value: readSessionMcpSelection("a"), onChange: change }),
    );
    fireEvent.click(screen.getByRole("button", { name: "全选" }));
    expect(change).toHaveBeenLastCalledWith(undefined);
    writeSessionMcpSelection("a", undefined);
  });
  it("keeps blank numbers absent and locks only the affected action or target", () => {
    const onAction = vi.fn();
    const props = {
      lang: "openui",
      closed: true,
      sessionId: "s",
      messageId: "numbers",
      blockIndex: 0,
      onAction,
      code: [
        'root = Card("Update", null, [], null, null, [sf,bar])',
        'sf = SchemaForm("demo.save","scope","demo:scope:item/1",[{name:"hours",label:"Hours",type:"number"}],"Preview","Save")',
        "bar = ActionBar([other])",
        'other = ActionButton("Other","demo.other",null,"demo.other","scope","rpc","primary",true,["demo:scope:item/2"])',
      ].join("\n"),
    };
    const view = render(createElement(OpenUIBlock, props));
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const submit = () => screen.getByRole("button", { name: /Save/ }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(submit());
    expect(onAction.mock.calls[0]?.[0].params).toEqual({ hours: 0 });
    fireEvent.change(input, { target: { value: "" } });
    expect(input.value).toBe("");
    fireEvent.click(submit());
    expect(onAction.mock.calls[1]?.[0].params).toEqual({});
    const actionId = onAction.mock.calls[1]?.[0].actionId;
    for (const status of [
      "pending",
      "in_flight",
      "needs_approval",
      "unknown",
      "applied",
    ] as const) {
      view.rerender(
        createElement(OpenUIBlock, {
          ...props,
          actionStates: {
            [actionId]: {
              actionId,
              status,
              actionType: "demo.save",
              sessionId: "s",
              cardId: "numbers:0",
              result: null,
              updatedAt: new Date().toISOString(),
            },
          },
        }),
      );
      expect(submit().disabled).toBe(true);
      fireEvent.click(submit());
    }
    expect(onAction).toHaveBeenCalledTimes(2);
    view.rerender(
      createElement(OpenUIBlock, {
        ...props,
        invalidatedEntities: { "demo:scope:item/1": { at: "now", reason: "changed" } },
      }),
    );
    expect(submit().disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Other" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    view.rerender(
      createElement(OpenUIBlock, {
        ...props,
        invalidatedEntities: { "demo:scope:item/2": { at: "now", reason: "changed" } },
      }),
    );
    expect(submit().disabled).toBe(false);
    expect((screen.getByRole("button", { name: /Other/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
  it("distinguishes an expired snapshot from unrelated RPC errors by code", async () => {
    const onExpired = vi.fn();
    vi.mocked(orpc.dataRef.getPage)
      .mockRejectedValueOnce(Object.assign(new Error("快照已删除"), { code: "NOT_FOUND" }))
      .mockRejectedValueOnce(
        Object.assign(new Error("Permission denied"), { code: "UNAUTHORIZED" }),
      );
    const { result, rerender } = renderHook((ref: string) => useDataSnapshot(ref, { onExpired }), {
      initialProps: "r1",
    });
    await waitFor(() => expect(result.current.expired).toBe(true));
    rerender("r2");
    await waitFor(() => expect(result.current.error).toBe("Permission denied"));
    expect(result.current.expired).toBe(false);
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it("renders approval diff via DiffListView and read-only verify action for unknown outcomes", async () => {
    const onAction = vi.fn();
    const code =
      'root = Card("变更", null, [], null, null, [c])\nc = Callout("info", "状态", "等待确认")';
    render(
      createElement(OpenUIBlock, {
        lang: "openui",
        code,
        closed: true,
        messageId: "m2",
        blockIndex: 0,
        sessionId: "s1",
        actionStates: {
          "m2:0:a1": {
            sessionId: "s1",
            actionId: "m2:0:a1",
            cardId: "m2:0",
            actionType: "studio.weather.set_alert",
            status: "needs_approval",
            entityUris: ["coco:studio.weather:alert/shanghai"],
            expectedPreimageHash: "1122334455667788",
            updatedAt: new Date().toISOString(),
            result: {
              approvalId: "ap1",
              params: { city: "上海" },
              request: { entityUris: [] },
              targetScope: "weather",
              riskLevel: "prod_write",
              requiredRole: "approver",
              canonicalArgsHash: "abcdef1234567890",
              preimageHash: "1122334455667788",
              serverComputedDiff: [
                {
                  targetUri: "coco:studio.weather:alert/shanghai",
                  field: "minTempC",
                  before: 5,
                  after: 2,
                },
              ],
            },
          },
          "m2:0:u1": {
            sessionId: "s1",
            actionId: "m2:0:u1",
            cardId: "m2:0",
            actionType: "studio.weather.set_alert",
            status: "unknown",
            updatedAt: new Date().toISOString(),
            result: { recoveryHint: "请先查询预警列表核实" },
          },
        },
        onAction,
      }),
    );

    expect(screen.getByText("字段变更明细")).toBeTruthy();
    expect(screen.getByText(/minTempC/)).toBeTruthy();
    expect(screen.getByText(/请先查询预警列表核实/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "确认执行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "只读核实" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确认执行" }));
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith(
        expect.objectContaining({
          approvalId: "ap1",
          actionId: "m2:0:a1",
          entityUris: [],
          expectedPreimageHash: undefined,
          params: { city: "上海" },
        }),
      ),
    );
  });

  it("reacts live when a plugin registers a custom widget or OpenUI component asynchronously", async () => {
    const state = makeBaseState({
      messages: [
        {
          id: "m3",
          role: "assistant",
          text: '```openui\nroot = Card("深圳", null, [], "ref_1", null, [kv])\nkv = KvList(null, "ref_1")\n```',
          toolCalls: [
            {
              toolCallId: "tc1",
              toolName: "studio_weather_current",
              argsSummary: '{"city":"深圳"}',
              output: "{}",
              status: "completed",
              outcome: "confirmed",
              dataRef: "ref_1",
              uiHint: {
                view: "record",
                pinned: true,
                title: "深圳 · 实时天气",
                system: "test.weather.live",
                operationId: "test.weather.live.current",
              },
            },
          ],
          timestamp: new Date().toISOString(),
        },
      ],
    });

    render(
      createElement(MessageTranscript, {
        state,
        isRunning: false,
        fullWidth: false,
        foldCompletedTurns: true,
        scrollContainerRef: { current: null },
        endRef: { current: null },
        onScroll: () => {},
        onAction: () => {},
        onResolveApproval: async () => {},
        onContinueAfterRestart: () => {},
      }),
    );

    // Before plugin mounts: pinned fallback card hidden because OpenUI references ref_1.
    expect(screen.queryByTestId("live-weather-widget")).toBeNull();

    // Activate plugin registering custom widget -> MessageTranscript updates immediately.
    activateWebPlugin({
      name: "test.weather.live",
      version: "0.1.0",
      declare: (builder) => {
        builder.toolCardRenderer("test.weather.live.current", () =>
          createElement("div", { "data-testid": "live-weather-widget" }, "iOS Widget Mounted"),
        );
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId("live-weather-widget")).toBeTruthy();
    });
  });

  it("uses the native window controls without a browser-mode flag", async () => {
    const closeWindow = vi.fn();
    const unsubscribe = vi.fn();
    vi.stubGlobal("cocoDesktop", {
      platform: "win32",
      isWindowMaximized: async () => true,
      onWindowMaximizedChange: () => unsubscribe,
      closeWindow,
    });
    const view = render(createElement(WindowControls));
    await screen.findByRole("button", { name: "还原窗口" });
    fireEvent.click(screen.getByRole("button", { name: "关闭窗口" }));
    expect(closeWindow).toHaveBeenCalledOnce();
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
    vi.stubGlobal("cocoDesktop", { platform: "darwin" });
    expect(render(createElement(WindowControls)).container.childElementCount).toBe(0);
  });

  it("reports directory picker failures and treats cancellation as a no-op", async () => {
    const pickDirectory = vi
      .fn()
      .mockRejectedValueOnce(new Error("IPC failed"))
      .mockResolvedValue(null);
    vi.stubGlobal("cocoDesktop", { pickDirectory, onPluginsChanged: vi.fn() });
    render(createElement(ExtensionsPanel, { embedded: true }));
    const add = await screen.findByRole("button", { name: "添加本地插件" });
    fireEvent.click(add);
    expect(await screen.findByText(/无法打开文件夹选择器/)).toBeTruthy();
    fireEvent.click(add);
    await waitFor(() => expect(screen.queryByText(/无法打开文件夹选择器/)).toBeNull());
    expect(pickDirectory).toHaveBeenCalledTimes(2);
    expect(orpc.plugin.install).not.toHaveBeenCalled();
  });

  it("renders the localized plugin interface failure label and its detail", async () => {
    vi.stubGlobal("cocoDesktop", { onPluginsChanged: vi.fn() });
    await loadInstalledWebPlugins({
      force: true,
      listPlugins: async () => {
        throw new Error("列表不可用");
      },
    });
    const view = render(createElement(ExtensionsPanel, { embedded: true }));
    try {
      expect(await screen.findByText("界面加载失败")).toBeTruthy();
      expect(screen.getByText("列表不可用")).toBeTruthy();
      expect(screen.queryByText("web_load_error")).toBeNull();
    } finally {
      view.unmount();
      await loadInstalledWebPlugins({ force: true, listPlugins: async () => [] });
    }
  });

  it("shows a single warning per affected plugin and ignores disabled status", async () => {
    vi.stubGlobal("cocoDesktop", { onPluginsChanged: vi.fn() });
    const plugins = await orpc.plugin.list();
    const plugin = { name: "studio.weather", version: "0.2.0" };
    vi.mocked(orpc.plugin.list).mockResolvedValueOnce({
      ...plugins,
      issues: [
        { ...plugin, reason: "checksum_mismatch", message: "校验失败" },
        { ...plugin, reason: "load_error", message: "入口不可用" },
        { ...plugin, reason: "disabled", message: "已停用" },
      ],
    });
    render(createElement(ExtensionsPanel, { embedded: true }));
    const warning = await screen.findByRole("button", { name: "Weather 加载异常" });
    expect(screen.queryByText(/加载异常 \(/)).toBeNull();
    fireEvent.keyDown(document, { key: "Tab" });
    warning.focus();
    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("文件校验不一致：校验失败");
    expect(tooltip.textContent).toContain("加载失败：入口不可用");
    expect(tooltip.textContent).not.toContain("已停用");
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Weather 加载异常" })).toBeNull(),
    );
  });

  it("uses an off switch to install a catalog plugin and stays off if installation fails", async () => {
    vi.stubGlobal("cocoDesktop", { onPluginsChanged: vi.fn() });
    const plugins = await orpc.plugin.list();
    vi.mocked(orpc.plugin.list).mockResolvedValueOnce({
      ...plugins,
      available: [
        {
          name: "test.demo",
          title: "Demo",
          description: "Sample",
          version: "1.0.0",
          sourceDir: "/catalog/demo",
          installed: false,
          enabled: false,
          activated: false,
          hasServer: false,
          hasWeb: true,
          hasSkills: false,
        },
      ],
    });
    vi.mocked(orpc.plugin.install).mockRejectedValueOnce(new Error("插件安装失败"));
    render(createElement(ExtensionsPanel, { embedded: true }));
    const toggle = await screen.findByRole("switch", { name: "Demo" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("button", { name: "接入" })).toBeNull();
    // Installed plugin exposes an inline remove action with confirmation.
    fireEvent.click(screen.getByRole("button", { name: "移除 Weather" }));
    expect(screen.getByRole("button", { name: "确认移除" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("button", { name: "确认移除" })).toBeNull();
    fireEvent.click(toggle);
    expect(await screen.findByText("插件安装失败")).toBeTruthy();
    expect(orpc.plugin.install).toHaveBeenCalledWith({ dir: "/catalog/demo" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("scales SettingsDialog responsively and collapses ExtensionsPanel plugin cards flush without double-boxing", async () => {
    const pickDirectory = vi.fn(async () => null);
    vi.stubGlobal("cocoDesktop", { pickDirectory, onPluginsChanged: vi.fn() });
    registerPluginSettingsCard("studio.weather", () =>
      createElement("div", { "data-testid": "weather-settings-body" }, "Weather Preview"),
    );

    render(
      createElement(SettingsDialog, {
        open: true,
        initialTab: "extensions",
        onClose: () => {},
        theme: "dark",
        onChangeTheme: () => {},
        appPrefs: DEFAULT_APP_PREFERENCES,
        onChangeAppPrefs: () => {},
        sidebarPrefs: TEST_SIDEBAR_PREFS,
        onChangeSidebarPrefs: () => {},
        onProvidersChanged: async () => {},
      }),
    );

    fireEvent.click(await screen.findByRole("button", { name: "添加本地插件" }));
    expect(pickDirectory).toHaveBeenCalledOnce();
    const dialog = screen.getByRole("dialog", { name: "设置" });
    const sheet = dialog.querySelector(".coco-glass-sheet");
    expect(sheet?.className).toContain("w-[clamp(320px,88vw,1080px)]");
    expect(sheet?.className).toContain("h-[clamp(500px,82dvh,760px)]");

    expect(await screen.findByText("MCP 服务")).toBeTruthy();
    expect(await screen.findByText("默认审批策略")).toBeTruthy();
    expect(await screen.findByText("studio.weather/meteo")).toBeTruthy();
    expect(await screen.findByText("Hooks")).toBeTruthy();
    expect(await screen.findByText("PreToolUse")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "展开 meteo 配置" }));
    expect(await screen.findByText("get_forecast")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "添加服务" }));
    fireEvent.change(screen.getByLabelText("MCP 服务名称"), { target: { value: "deepwiki" } });
    fireEvent.change(screen.getByLabelText("MCP 服务 URL"), {
      target: { value: "https://mcp.deepwiki.com/mcp" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存并连接" }));
    expect(orpc.mcp.saveUserServer).toHaveBeenCalledWith({
      name: "deepwiki",
      enabled: true,
      config: { type: "streamable-http", url: "https://mcp.deepwiki.com/mcp" },
    });

    fireEvent.click(screen.getByRole("button", { name: "添加 Hook" }));
    expect(screen.getByLabelText("Hook 命令")).toBeTruthy();
    expect(sheet?.innerHTML).not.toContain("max-w-[540px]");

    // Plugin settings card starts collapsed so the extensions list stays clean.
    const openBtn = await screen.findByRole("button", { name: "展开配置" });
    expect(screen.queryByTestId("weather-settings-body")).toBeNull();

    // Expanding renders the plugin widget flush without the old nested gray border wrapper.
    fireEvent.click(openBtn);
    const body = await screen.findByTestId("weather-settings-body");
    expect(body.parentElement?.className).not.toContain("bg-muted/25");
    expect(body.parentElement?.className).not.toContain("border-border/60");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(orpc.extension.listRevisions).not.toHaveBeenCalled();
    expect(orpc.finding.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Weather 加载异常" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "收起配置" }));
    expect(screen.queryByTestId("weather-settings-body")).toBeNull();
  });

  function sidebar(sessions: SessionSummary[], onChangePrefs = vi.fn()) {
    return createElement(Sidebar, {
      prefs: { ...TEST_SIDEBAR_PREFS, width: 280 },
      onChangePrefs,
      mobileOpen: false,
      onCloseMobile: () => {},
      sessions,
      activeSessionId: "",
      searchOpen: false,
      onSetSearchOpen: () => {},
      hasConfiguredModel: true,
      onOpenSettings: () => {},
      onCreateSession: async () => {},
      onSelectSession: async () => {},
      onRenameSession: async () => {},
      onArchiveSession: async () => {},
      onPinSession: async () => {},
      onDeleteSession: async () => {},
    });
  }

  it("shows the completed section only while archived conversations exist", () => {
    const archived: SessionSummary = {
      sessionId: "archived",
      title: "Completed work",
      archived: true,
      status: "idle",
      messageCount: 2,
      pinned: false,
      unread: false,
      model: null,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      pendingApprovalCount: 0,
      queuedCount: 0,
    };
    const view = render(sidebar([]));
    expect(screen.getByRole("button", { name: "对话" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^已完成/ })).toBeNull();
    view.rerender(sidebar([archived]));
    expect(screen.getByRole("button", { name: /^已完成\s*1$/ })).toBeTruthy();
    view.rerender(sidebar([{ ...archived, archived: false }]));
    expect(screen.queryByRole("button", { name: /^已完成/ })).toBeNull();
    expect(screen.getByText("Completed work")).toBeTruthy();
  });

  it("supports keyboard resize, drag resize, clamping, and double-click reset on Sidebar", () => {
    const onChangePrefs = vi.fn();
    render(sidebar([], onChangePrefs));

    const handle = screen.getByRole("separator", { name: "调整侧边栏宽度" });
    expect(handle.getAttribute("aria-valuenow")).toBe("280");

    // Keyboard step +16 and clamped End/Home
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ width: 296 }));
    fireEvent.keyDown(handle, { key: "Home" });
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ width: 216 }));
    fireEvent.keyDown(handle, { key: "End" });
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ width: 440 }));

    // Pointer drag + release commits clamped width
    fireEvent.pointerDown(handle, { button: 0, clientX: 280 });
    fireEvent.pointerMove(window, { clientX: 340 });
    fireEvent.pointerUp(window);
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ width: 340 }));

    // Double click resets to default width 280
    fireEvent.doubleClick(handle);
    expect(onChangePrefs).toHaveBeenLastCalledWith(expect.objectContaining({ width: 280 }));
  });

  it("groups widgets by plugin and navigates to inline details without losing search or focus", async () => {
    const owner = "test.gallery.plugin";
    registerOpenUIComponent(
      defineComponent({
        name: "GalleryDemoChip",
        description: "Demo chip for gallery grouping test",
        props: z.object({
          label: z.string().describe("Display label"),
        }),
        component: ({ props }) => createElement("span", null, `DEMO:${props.label}`),
      }),
      {
        ownerId: owner,
        group: "测试部件",
        selfFramed: true,
        example: 'root = Card("Demo", null, [], null, null, [c])\nc = GalleryDemoChip("Hi")',
      },
    );

    registerOpenUIComponent(
      defineComponent({
        name: "GalleryOtherChip",
        description: "Second test group",
        props: z.object({}),
        component: () => null,
      }),
      { ownerId: owner, group: "另一组" },
    );
    const onClose = vi.fn();
    try {
      render(
        createElement(SettingsDialog, {
          open: true,
          initialTab: "genui",
          onClose,
          theme: "dark",
          onChangeTheme: () => {},
          appPrefs: DEFAULT_APP_PREFERENCES,
          onChangeAppPrefs: () => {},
          sidebarPrefs: TEST_SIDEBAR_PREFS,
          onChangeSidebarPrefs: () => {},
          onProvidersChanged: async () => {},
        }),
      );

      expect(screen.getByRole("button", { name: /test\.gallery\.plugin\s+2/ })).toBeTruthy();
      expect(screen.getByRole("heading", { name: "生成式 UI" })).toBeTruthy();
      expect(screen.queryByText(/个插件部件/)).toBeNull();
      expect(screen.queryByText(/按插件或功能组预览/)).toBeNull();
      expect(screen.getByText("GalleryOtherChip")).toBeTruthy();
      expect(screen.getByText("GalleryDemoChip")).toBeTruthy();

      // Open filter popover, switch grouping mode to by-group, and toggle built-in components on.
      fireEvent.click(screen.getByRole("button", { name: /筛选/ }));
      fireEvent.click(screen.getByRole("button", { name: "按功能组" }));
      expect(screen.getByText("测试部件")).toBeTruthy();

      const builtinsToggle = screen.getByRole("button", { name: "基础组件" });
      expect(builtinsToggle.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(builtinsToggle);
      expect(builtinsToggle.getAttribute("aria-pressed")).toBe("true");
      expect(screen.getByText("SummaryChart")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /筛选/ }));

      const search = screen.getByPlaceholderText("搜索部件名、插件或功能组...");
      fireEvent.change(search, { target: { value: "GalleryDemoChip" } });
      expect(screen.queryByText("SummaryChart")).toBeNull();
      expect(screen.getByText("GalleryDemoChip")).toBeTruthy();

      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      const openDetail = () => screen.getByRole("button", { name: "查看 GalleryDemoChip 详情" });
      fireEvent.click(openDetail());
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(screen.getByRole("region", { name: "GalleryDemoChip 部件详情" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "复制示例" }));
      await waitFor(() =>
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('GalleryDemoChip("Hi")')),
      );
      expect(screen.getByText("GalleryDemoChip(label*: string)")).toBeTruthy();
      expect(screen.getByText("Display label")).toBeTruthy();

      fireEvent.keyDown(window, { key: "Escape" });
      expect(screen.getByDisplayValue("GalleryDemoChip")).toBeTruthy();
      expect(document.activeElement).toBe(openDetail());
      fireEvent.click(openDetail());
      fireEvent.click(screen.getByRole("button", { name: "返回部件列表" }));
      expect(document.activeElement).toBe(openDetail());
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      unregisterOpenUIByOwner(owner);
    }
  });

  it("omits Card outer coco-surface-card box when rendering self-framed plugin widgets", async () => {
    registerOpenUIComponent(
      defineComponent({
        name: "SelfFramedDemo",
        description: "Self-framed widget",
        props: z.object({ label: z.string() }),
        component: ({ props }) =>
          createElement("div", { "data-testid": "self-framed-child" }, props.label),
      }),
      { ownerId: "test.interactive", selfFramed: true },
    );

    const { container } = render(
      createElement(OpenUIBlock, {
        lang: "openui",
        code: 'root = Card("深圳天气", null, [], null, null, [w])\nw = SelfFramedDemo("Sunny")',
        closed: true,
        messageId: "m4",
        blockIndex: 0,
        sessionId: "s1",
        onAction: () => {},
      }),
    );

    const child = await screen.findByTestId("self-framed-child");
    expect(child.textContent).toBe("Sunny");
    const rootSection = container.querySelector("section[data-openui-source='root']");
    expect(rootSection?.getAttribute("data-frameless")).toBe("true");
    expect(rootSection?.className).not.toContain("coco-surface-card");
    expect(rootSection?.className).not.toContain("p-4");
  });
});
