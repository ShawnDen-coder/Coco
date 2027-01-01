import { buildAppLink } from "@coco/app-protocol";
import { Renderer } from "@openuidev/react-lang";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  PanelRight,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import {
  Component,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { AnswerEntry, AppViewButton, AppViewLinksEnabled } from "@/components/AppViewButton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { OpenUICardContext, type OpenUICardContextValue } from "@/genui/card-context";
import {
  getActiveOpenUILibrary,
  getOpenUILibraryVersion,
  listOpenUIComponentCatalog,
  type OpenUICatalogEntryMeta,
  subscribeOpenUILibrary,
} from "@/genui/library";
import { getAppViewsVersion, listAllAppViews, subscribeAppViews } from "@/lib/app-views";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import {
  getBlockRegistryVersion,
  listBlockRenderers,
  subscribeBlockRegistry,
} from "@/renderers/BlockRegistry";
import {
  getToolCardRegistryVersion,
  listToolCardRenderers,
  subscribeToolCardRegistry,
} from "@/renderers/ToolCardRegistry";
import {
  PLUGIN_MOCK_PRESETS,
  PluginMockShowcase,
  TOOL_CARD_PRESETS,
  ToolCardShowcase,
  UI_KIT_ITEMS,
  type UiKitItemId,
  UiKitShowcase,
} from "./DevWorkbenchShowcase";

type Selection =
  | { kind: "openui"; name: string }
  | { kind: "app-view"; path: string }
  | { kind: "tool-card"; id: string }
  | { kind: "block"; lang: string }
  | { kind: "ui-kit"; id: UiKitItemId }
  | { kind: "mock"; id: string };

type ViewportPreset = "360" | "640" | "full";

function snippetFor(entry: OpenUICatalogEntryMeta): string {
  return entry.example ?? `root = Card("${entry.name}", null, [], null, null, [${entry.name}()])`;
}

function formatSignature(entry: OpenUICatalogEntryMeta): string {
  const args = entry.args
    .map((arg) => `${arg.name}${arg.required ? "*" : ""}: ${arg.type}`)
    .join(", ");
  return `${entry.name}(${args})`;
}

function createReadOnlyContext(
  cardId: string,
  onCapture: (label: string) => void,
): OpenUICardContextValue {
  const store = new Map<string, unknown>();
  return {
    cardId,
    sessionId: "dev-workbench",
    closed: true,
    isStreaming: false,
    entityUris: [],
    stale: false,
    expired: false,
    actionStates: {},
    markExpired: () => onCapture("markExpired()"),
    getField: (name) => store.get(name),
    setField: (name, value) => {
      store.set(name, value);
    },
    declareField: (name, value) => {
      if (!store.has(name)) store.set(name, value);
    },
    getDirtyFields: () => Object.fromEntries(store.entries()),
    dispatchAction: (action) => onCapture(`action: ${JSON.stringify(action)}`),
  };
}

class WorkbenchErrorBoundary extends Component<
  { resetKey: string; fallbackLabel: string; children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: "" };

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: "" });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl bg-destructive/8 p-4 text-footnote text-destructive">
          <div className="font-semibold">{this.props.fallbackLabel} 渲染失败</div>
          <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-caption opacity-85">
            {this.state.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function SidebarSection({
  id,
  title,
  count,
  expanded,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  count: number;
  expanded: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
}) {
  if (count === 0) return null;
  return (
    <div className="space-y-0.5">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => onToggle(id)}
        className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-caption font-medium text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground cursor-pointer"
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {expanded ? (
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          )}
          <span className="truncate">{title}</span>
        </span>
        <span className="font-mono tabular-nums opacity-75">{count}</span>
      </button>
      {expanded && <div className="space-y-0.5 pb-1 pl-2">{children}</div>}
    </div>
  );
}

export function DevWorkbenchOverlay({
  initialComponentName,
  onClose,
}: {
  initialComponentName?: string | null;
  onClose: () => void;
}) {
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  const appViewsVersion = useSyncExternalStore(
    subscribeAppViews,
    getAppViewsVersion,
    getAppViewsVersion,
  );
  const blockVersion = useSyncExternalStore(
    subscribeBlockRegistry,
    getBlockRegistryVersion,
    getBlockRegistryVersion,
  );
  const toolCardVersion = useSyncExternalStore(
    subscribeToolCardRegistry,
    getToolCardRegistryVersion,
    getToolCardRegistryVersion,
  );

  const activeLibrary = useMemo(() => {
    void libraryVersion;
    return getActiveOpenUILibrary();
  }, [libraryVersion]);
  const allOpenUI = useMemo(() => {
    void libraryVersion;
    return listOpenUIComponentCatalog();
  }, [libraryVersion]);
  const allAppViews = useMemo(() => {
    void appViewsVersion;
    return listAllAppViews();
  }, [appViewsVersion]);
  const allBlocks = useMemo(() => {
    void blockVersion;
    return listBlockRenderers();
  }, [blockVersion]);
  const registeredToolCards = useMemo(() => {
    void toolCardVersion;
    return listToolCardRenderers();
  }, [toolCardVersion]);

  const pluginOpenUI = useMemo(() => allOpenUI.filter((e) => !e.isBuiltin), [allOpenUI]);
  const builtinOpenUI = useMemo(() => allOpenUI.filter((e) => e.isBuiltin), [allOpenUI]);

  const [query, setQuery] = useState("");
  const [viewport, setViewport] = useState<ViewportPreset>("640");
  // Progressive disclosure: keep canvas uncluttered by default for react-grab.
  const [showEditor, setShowEditor] = useState(false);
  const [showInspector, setShowInspector] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => ({
    "openui-plugin": true,
    "openui-builtin": false,
    "app-views": false,
    "tool-cards": false,
    blocks: false,
    "ui-kit": true,
    mocks: true,
  }));
  const [selection, setSelection] = useState<Selection>(() => {
    if (initialComponentName && allOpenUI.some((e) => e.name === initialComponentName)) {
      return { kind: "openui", name: initialComponentName };
    }
    if (pluginOpenUI[0]) return { kind: "openui", name: pluginOpenUI[0].name };
    if (builtinOpenUI[0]) return { kind: "openui", name: builtinOpenUI[0].name };
    return { kind: "ui-kit", id: "button" };
  });
  const [draftCode, setDraftCode] = useState("");
  const [capturedLog, setCapturedLog] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!initialComponentName) return;
    const match = allOpenUI.find((e) => e.name === initialComponentName);
    if (!match) return;
    setExpanded((prev) => ({
      ...prev,
      [match.isBuiltin ? "openui-builtin" : "openui-plugin"]: true,
    }));
  }, [initialComponentName, allOpenUI]);

  useEffect(() => {
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus({ preventScroll: true });
    return () => previousFocusRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = setTimeout(() => setCopiedKey(null), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copiedKey]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
    } catch {
      setCopiedKey(null);
    }
  };

  const q = query.trim().toLowerCase();
  const hasQuery = q.length > 0;
  const isSectionOpen = (id: string) => hasQuery || Boolean(expanded[id]);
  const toggleSection = (id: string) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));

  const filteredPluginOpenUI = useMemo(
    () =>
      !q
        ? pluginOpenUI
        : pluginOpenUI.filter(
            (e) => e.name.toLowerCase().includes(q) || e.ownerId.toLowerCase().includes(q),
          ),
    [pluginOpenUI, q],
  );
  const filteredBuiltinOpenUI = useMemo(
    () =>
      !q
        ? builtinOpenUI
        : builtinOpenUI.filter(
            (e) => e.name.toLowerCase().includes(q) || e.group.toLowerCase().includes(q),
          ),
    [builtinOpenUI, q],
  );
  const filteredAppViews = useMemo(
    () =>
      !q
        ? allAppViews
        : allAppViews.filter(
            (v) =>
              v.title.toLowerCase().includes(q) ||
              v.route.path.toLowerCase().includes(q) ||
              v.ownerId.toLowerCase().includes(q),
          ),
    [allAppViews, q],
  );
  const filteredToolCards = useMemo(
    () =>
      !q
        ? TOOL_CARD_PRESETS
        : TOOL_CARD_PRESETS.filter(
            (p) => p.label.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q),
          ),
    [q],
  );
  const filteredBlocks = useMemo(
    () =>
      !q
        ? allBlocks
        : allBlocks.filter(
            (b) => b.lang.toLowerCase().includes(q) || b.ownerId.toLowerCase().includes(q),
          ),
    [allBlocks, q],
  );
  const filteredUiKit = useMemo(
    () => (!q ? UI_KIT_ITEMS : UI_KIT_ITEMS.filter((i) => i.label.toLowerCase().includes(q))),
    [q],
  );
  const filteredMocks = useMemo(
    () =>
      !q
        ? PLUGIN_MOCK_PRESETS
        : PLUGIN_MOCK_PRESETS.filter(
            (m) => m.title.toLowerCase().includes(q) || m.plugin.toLowerCase().includes(q),
          ),
    [q],
  );

  const selectedOpenUI =
    selection.kind === "openui" ? allOpenUI.find((e) => e.name === selection.name) : undefined;
  const selectedAppView =
    selection.kind === "app-view"
      ? allAppViews.find((v) => v.route.path === selection.path)
      : undefined;
  const selectedBlock =
    selection.kind === "block" ? allBlocks.find((b) => b.lang === selection.lang) : undefined;
  const selectedMock =
    selection.kind === "mock" ? PLUGIN_MOCK_PRESETS.find((m) => m.id === selection.id) : undefined;
  const selectedToolCard =
    selection.kind === "tool-card"
      ? TOOL_CARD_PRESETS.find((p) => p.id === selection.id)
      : undefined;
  const selectedUiKit =
    selection.kind === "ui-kit" ? UI_KIT_ITEMS.find((i) => i.id === selection.id) : undefined;

  useEffect(() => {
    setCapturedLog("");
    if (selectedOpenUI) {
      setDraftCode(snippetFor(selectedOpenUI));
    }
  }, [selectedOpenUI]);

  const previewCtx = useMemo(
    () =>
      createReadOnlyContext(
        `dev-workbench:${selection.kind}:${selectedOpenUI?.name ?? ""}`,
        setCapturedLog,
      ),
    [selection.kind, selectedOpenUI?.name],
  );

  const answerEntryValue = useMemo(
    () => ({
      source: () => "dev-workbench",
      pending: false,
      onAction: (action: unknown) => setCapturedLog(`answerAction: ${JSON.stringify(action)}`),
    }),
    [],
  );

  const pick = (next: Selection) => {
    setSelection(next);
    setCapturedLog("");
  };

  const navItemClass = (active: boolean) =>
    cn(
      "flex w-full items-center rounded-lg px-2 py-1.5 text-left text-footnote transition-colors cursor-pointer",
      active
        ? "coco-glass-active-pill text-sidebar-foreground font-medium"
        : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
    );

  const headerTitle =
    selectedOpenUI?.name ??
    selectedAppView?.title ??
    selectedToolCard?.label ??
    (selectedBlock ? `\`\`\`${selectedBlock.lang}` : undefined) ??
    selectedUiKit?.label ??
    selectedMock?.title ??
    "UI Workbench";

  const headerMeta =
    selectedOpenUI?.ownerId ??
    selectedAppView?.ownerId ??
    selectedBlock?.ownerId ??
    selectedMock?.plugin ??
    "";

  const canvasWidthClass =
    viewport === "360" ? "max-w-[360px]" : viewport === "640" ? "max-w-[640px]" : "max-w-none";

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="组件调试画板"
      className="coco-ambient-canvas fixed inset-0 z-[70] flex text-foreground"
    >
      {/* Single unified navigation sidebar */}
      <aside className="coco-glass-sidebar flex w-[236px] shrink-0 flex-col border-r border-sidebar-border p-3">
        <div className="relative mb-3">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="搜索组件"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索..."
            className="h-8 pl-8 text-footnote"
          />
        </div>

        <nav aria-label="组件目录" className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
          <SidebarSection
            id="openui-plugin"
            title="插件 OpenUI"
            count={filteredPluginOpenUI.length}
            expanded={isSectionOpen("openui-plugin")}
            onToggle={toggleSection}
          >
            {filteredPluginOpenUI.map((entry) => (
              <button
                key={`${entry.ownerId}:${entry.name}`}
                type="button"
                onClick={() => pick({ kind: "openui", name: entry.name })}
                className={cn(
                  navItemClass(selection.kind === "openui" && selection.name === entry.name),
                  "font-mono",
                )}
              >
                <span className="truncate">{entry.name}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="openui-builtin"
            title="内置 OpenUI"
            count={filteredBuiltinOpenUI.length}
            expanded={isSectionOpen("openui-builtin")}
            onToggle={toggleSection}
          >
            {filteredBuiltinOpenUI.map((entry) => (
              <button
                key={entry.name}
                type="button"
                onClick={() => pick({ kind: "openui", name: entry.name })}
                className={cn(
                  navItemClass(selection.kind === "openui" && selection.name === entry.name),
                  "font-mono",
                )}
              >
                <span className="truncate">{entry.name}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="app-views"
            title="App Views"
            count={filteredAppViews.length}
            expanded={isSectionOpen("app-views")}
            onToggle={toggleSection}
          >
            {filteredAppViews.map((view) => (
              <button
                key={view.route.path}
                type="button"
                onClick={() => pick({ kind: "app-view", path: view.route.path })}
                className={navItemClass(
                  selection.kind === "app-view" && selection.path === view.route.path,
                )}
              >
                <span className="truncate">{view.title}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="tool-cards"
            title="Tool Cards"
            count={filteredToolCards.length}
            expanded={isSectionOpen("tool-cards")}
            onToggle={toggleSection}
          >
            {filteredToolCards.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => pick({ kind: "tool-card", id: preset.id })}
                className={navItemClass(
                  selection.kind === "tool-card" && selection.id === preset.id,
                )}
              >
                <span className="truncate">{preset.label}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="blocks"
            title="Block Renderers"
            count={filteredBlocks.length}
            expanded={isSectionOpen("blocks")}
            onToggle={toggleSection}
          >
            {filteredBlocks.map((block) => (
              <button
                key={block.lang}
                type="button"
                onClick={() => pick({ kind: "block", lang: block.lang })}
                className={cn(
                  navItemClass(selection.kind === "block" && selection.lang === block.lang),
                  "font-mono",
                )}
              >
                <span className="truncate">{block.lang}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="ui-kit"
            title="基础控件"
            count={filteredUiKit.length}
            expanded={isSectionOpen("ui-kit")}
            onToggle={toggleSection}
          >
            {filteredUiKit.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => pick({ kind: "ui-kit", id: item.id })}
                className={navItemClass(selection.kind === "ui-kit" && selection.id === item.id)}
              >
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </SidebarSection>

          <SidebarSection
            id="mocks"
            title="业务预览 Mock"
            count={filteredMocks.length}
            expanded={isSectionOpen("mocks")}
            onToggle={toggleSection}
          >
            {filteredMocks.map((mock) => (
              <button
                key={mock.id}
                type="button"
                onClick={() => pick({ kind: "mock", id: mock.id })}
                className={navItemClass(selection.kind === "mock" && selection.id === mock.id)}
              >
                <span className="truncate">{mock.title}</span>
              </button>
            ))}
          </SidebarSection>
        </nav>
      </aside>

      {/* Main canvas */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-background/50">
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 px-5">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="truncate font-mono text-subheadline font-semibold text-foreground">
              {headerTitle}
            </h2>
            {headerMeta && (
              <span className="truncate text-caption text-muted-foreground">{headerMeta}</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <fieldset
              aria-label="画布宽度"
              className="inline-flex items-center rounded-lg bg-muted/55 p-0.5 text-caption"
            >
              {(
                [
                  ["360", "360"],
                  ["640", "640"],
                  ["full", "全宽"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={viewport === value}
                  onClick={() => setViewport(value)}
                  className={cn(
                    "rounded-md px-2 py-0.5 transition-colors cursor-pointer tabular-nums",
                    viewport === value
                      ? "coco-glass-active-pill text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </fieldset>

            {selectedOpenUI && (
              <>
                <button
                  type="button"
                  aria-pressed={showEditor}
                  onClick={() => setShowEditor((prev) => !prev)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption transition-colors cursor-pointer",
                    showEditor
                      ? "coco-glass-active-pill text-foreground"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                  代码
                </button>
                <button
                  type="button"
                  aria-pressed={showInspector}
                  onClick={() => setShowInspector((prev) => !prev)}
                  className={cn(
                    "inline-flex h-7 items-center gap-1 rounded-lg px-2 text-caption transition-colors cursor-pointer",
                    showInspector
                      ? "coco-glass-active-pill text-foreground"
                      : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  <PanelRight className="h-3.5 w-3.5" aria-hidden="true" />
                  参数
                </button>
              </>
            )}

            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="关闭调试画板"
              className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="coco-scroll-fade-top flex min-h-0 flex-1 flex-col overflow-auto px-6 py-8">
              <div className={cn("mx-auto my-auto w-full space-y-3", canvasWidthClass)}>
                {selectedOpenUI && (
                  <div className="coco-surface-card rounded-2xl p-5">
                    <WorkbenchErrorBoundary
                      resetKey={`${selectedOpenUI.ownerId}:${selectedOpenUI.name}:${draftCode}`}
                      fallbackLabel={selectedOpenUI.name}
                    >
                      <OpenUICardContext.Provider value={previewCtx}>
                        <AppViewLinksEnabled.Provider value={true}>
                          <AnswerEntry.Provider value={answerEntryValue}>
                            <Renderer
                              response={draftCode}
                              library={activeLibrary}
                              isStreaming={false}
                            />
                          </AnswerEntry.Provider>
                        </AppViewLinksEnabled.Provider>
                      </OpenUICardContext.Provider>
                    </WorkbenchErrorBoundary>
                  </div>
                )}

                {selectedAppView && (
                  <div className="coco-surface-card space-y-4 rounded-2xl p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-caption text-muted-foreground">
                        <span className="rounded-md bg-muted px-2 py-0.5">
                          {selectedAppView.presentation}
                        </span>
                        {selectedAppView.requires && (
                          <span className="rounded-md bg-primary/10 px-2 py-0.5 text-primary">
                            requires: {selectedAppView.requires}
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 gap-1 px-2.5 text-caption"
                        onClick={() => copyText("uri", buildAppLink(selectedAppView.route))}
                      >
                        {copiedKey === "uri" ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        {copiedKey === "uri" ? "已复制" : "复制 URI"}
                      </Button>
                    </div>
                    <pre className="coco-field-well overflow-x-auto rounded-xl px-3 py-2 font-mono text-footnote text-foreground">
                      {selectedAppView.route.path}
                    </pre>
                    <div className="rounded-xl bg-muted/30 p-4">
                      <AppViewLinksEnabled.Provider value={true}>
                        <AppViewButton
                          uri={buildAppLink(selectedAppView.route)}
                          draftLink={selectedAppView.requires === "draft"}
                          pending={false}
                          onAction={(action) =>
                            setCapturedLog(`open_view: ${JSON.stringify(action)}`)
                          }
                        />
                      </AppViewLinksEnabled.Provider>
                    </div>
                  </div>
                )}

                {selectedToolCard && (
                  <div className="coco-surface-card rounded-2xl p-5">
                    <WorkbenchErrorBoundary
                      resetKey={selectedToolCard.id}
                      fallbackLabel={selectedToolCard.label}
                    >
                      <ToolCardShowcase presetId={selectedToolCard.id} onAction={setCapturedLog} />
                    </WorkbenchErrorBoundary>
                    {registeredToolCards.length > 0 && (
                      <div className="mt-4 border-t border-border/50 pt-3 text-caption text-muted-foreground">
                        插件已注册：{registeredToolCards.map((c) => c.toolName).join("、")}
                      </div>
                    )}
                  </div>
                )}

                {selectedBlock && (
                  <div className="coco-surface-card space-y-2 rounded-2xl p-6">
                    <div className="font-mono text-subheadline font-semibold text-foreground">
                      ```{selectedBlock.lang}
                    </div>
                    <p className="text-footnote text-muted-foreground">
                      由 <span className="font-mono">{selectedBlock.ownerId}</span> 注册的 fenced
                      code block 渲染器。
                    </p>
                  </div>
                )}

                {selectedUiKit && (
                  <div className="coco-surface-card rounded-2xl p-6">
                    <UiKitShowcase itemId={selectedUiKit.id} />
                  </div>
                )}

                {selectedMock && (
                  <div className="coco-surface-card rounded-2xl p-5">
                    <WorkbenchErrorBoundary
                      resetKey={selectedMock.id}
                      fallbackLabel={selectedMock.title}
                    >
                      <OpenUICardContext.Provider value={previewCtx}>
                        <AppViewLinksEnabled.Provider value={true}>
                          <AnswerEntry.Provider value={answerEntryValue}>
                            <PluginMockShowcase
                              preset={selectedMock}
                              library={activeLibrary}
                              onAction={setCapturedLog}
                            />
                          </AnswerEntry.Provider>
                        </AppViewLinksEnabled.Provider>
                      </OpenUICardContext.Provider>
                    </WorkbenchErrorBoundary>
                  </div>
                )}

                {capturedLog && (
                  <div className="rounded-xl bg-muted/45 px-3 py-2 font-mono text-caption text-muted-foreground">
                    已拦截：{capturedLog}
                  </div>
                )}
              </div>
            </div>

            {selectedOpenUI && showEditor && (
              <section
                aria-label="OpenUI 代码编辑器"
                className="flex h-[168px] shrink-0 flex-col border-t border-border/60 bg-background/70 px-4 py-2.5"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-caption font-medium text-muted-foreground">
                    OpenUI Lang
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 gap-1 px-2 text-caption"
                      onClick={() => setDraftCode(snippetFor(selectedOpenUI))}
                    >
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      重置
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 gap-1 px-2 text-caption"
                      onClick={() => copyText("code", draftCode)}
                    >
                      {copiedKey === "code" ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3 w-3" aria-hidden="true" />
                      )}
                      {copiedKey === "code" ? "已复制" : "复制"}
                    </Button>
                  </div>
                </div>
                <textarea
                  aria-label="编辑 OpenUI 示例代码"
                  value={draftCode}
                  onChange={(e) => setDraftCode(e.target.value)}
                  spellCheck={false}
                  className="coco-field-well min-h-0 flex-1 resize-none rounded-xl p-3 font-mono text-footnote text-foreground focus-visible:outline-none"
                />
              </section>
            )}
          </main>

          {selectedOpenUI && showInspector && (
            <aside className="coco-glass-inspector flex w-[264px] shrink-0 flex-col overflow-y-auto border-l border-border/60 p-4">
              <div className="space-y-4">
                <p className="text-caption leading-relaxed text-muted-foreground">
                  {selectedOpenUI.description}
                </p>
                <pre className="coco-field-well overflow-x-auto rounded-xl px-2.5 py-2 font-mono text-caption text-foreground">
                  {formatSignature(selectedOpenUI)}
                </pre>
                {selectedOpenUI.args.length > 0 && (
                  <div className="space-y-1.5">
                    {selectedOpenUI.args.map((arg) => (
                      <div
                        key={arg.name}
                        className="rounded-lg bg-muted/35 px-2.5 py-1.5 text-caption"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-medium text-foreground">
                            {arg.name}
                            {arg.required ? "*" : ""}
                          </span>
                          <span className="font-mono text-muted-foreground">{arg.type}</span>
                        </div>
                        {arg.description && (
                          <p className="mt-0.5 text-muted-foreground">{arg.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
