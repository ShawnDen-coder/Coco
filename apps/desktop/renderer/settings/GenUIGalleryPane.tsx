import { Renderer } from "@openuidev/react-lang";
import {
  ArrowLeft,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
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
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import { cn } from "@/lib/utils";

type GroupMode = "plugin" | "group";

const DevWorkbenchOverlay = import.meta.env.DEV
  ? lazy(() => import("./DevWorkbenchOverlay").then((m) => ({ default: m.DevWorkbenchOverlay })))
  : null;

function snippetFor(entry: OpenUICatalogEntryMeta): string {
  return entry.example ?? `root = Card("${entry.name}", null, [], null, null, [${entry.name}()])`;
}

function formatSignature(entry: OpenUICatalogEntryMeta): string {
  const args = entry.args
    .map((arg) => `${arg.name}${arg.required ? "*" : ""}: ${arg.type}`)
    .join(", ");
  return `${entry.name}(${args})`;
}

function createReadOnlyPreviewContext(cardId: string): OpenUICardContextValue {
  const store = new Map<string, unknown>();
  return {
    cardId,
    sessionId: "gallery-preview",
    closed: true,
    isStreaming: false,
    entityUris: [],
    stale: false,
    expired: false,
    actionStates: {},
    markExpired: () => {},
    getField: (name) => store.get(name),
    setField: (name, value) => {
      store.set(name, value);
    },
    declareField: (name, value) => {
      if (!store.has(name)) store.set(name, value);
    },
    getDirtyFields: () => ({}),
    dispatchAction: () => {},
  };
}

class PreviewErrorBoundary extends Component<
  { fallbackLabel: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full items-center justify-center rounded-lg bg-muted/40 px-3 text-center text-caption text-muted-foreground">
          {this.props.fallbackLabel} 预览暂不可用
        </div>
      );
    }
    return this.props.children;
  }
}

function WidgetLivePreview({
  entry,
  library,
  compact = true,
}: {
  entry: OpenUICatalogEntryMeta;
  library: ReturnType<typeof getActiveOpenUILibrary>;
  compact?: boolean;
}) {
  const previewCtx = useMemo(
    () => createReadOnlyPreviewContext(`gallery:${entry.ownerId}:${entry.name}`),
    [entry.ownerId, entry.name],
  );

  // A plugin can capture invokeOperation in its factory. Never mount it just to preview syntax.
  if (!entry.isBuiltin && entry.example) {
    return (
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-muted/25 p-3 font-mono text-caption">
        {entry.example}
      </pre>
    );
  }
  if (!entry.example) {
    return (
      <div className="flex h-full min-h-[88px] items-center justify-center rounded-lg border border-dashed border-border/70 bg-muted/25 px-3 text-center font-mono text-caption text-muted-foreground">
        {entry.name}(...)
      </div>
    );
  }

  return (
    <PreviewErrorBoundary fallbackLabel={entry.name}>
      <OpenUICardContext.Provider value={previewCtx}>
        {compact ? (
          <div className="relative h-[124px] overflow-hidden rounded-lg bg-muted/20 p-1.5">
            <div
              className="pointer-events-none origin-top-left"
              style={{ width: "145%", transform: "scale(0.68)" }}
            >
              <Renderer response={entry.example} library={library} isStreaming={false} />
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-border/60 bg-muted/15 p-3">
            <Renderer response={entry.example} library={library} isStreaming={false} />
          </div>
        )}
      </OpenUICardContext.Provider>
    </PreviewErrorBoundary>
  );
}

function WidgetDetails({
  entry,
  library,
}: {
  entry: OpenUICatalogEntryMeta;
  library: ReturnType<typeof getActiveOpenUILibrary>;
}) {
  const snippet = snippetFor(entry);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyExample = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="space-y-4" aria-label={`${entry.name} 部件详情`}>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-title font-semibold text-foreground">{entry.name}</h2>
          <span className="rounded-md bg-muted px-2 py-0.5 text-caption text-muted-foreground">
            {entry.ownerId}
          </span>
          <span className="rounded-md border border-border/70 px-2 py-0.5 text-caption text-muted-foreground">
            {entry.group}
          </span>
        </div>
        <p className="text-footnote text-muted-foreground">{entry.description}</p>
      </div>

      <WidgetLivePreview entry={entry} library={library} compact={false} />

      <div className="space-y-1.5">
        <h3 className="text-caption font-medium text-muted-foreground">调用签名</h3>
        <pre
          data-text-selectable
          className="overflow-x-auto rounded-lg border border-border/60 bg-muted/35 px-3 py-2 font-mono text-footnote text-foreground"
        >
          {formatSignature(entry)}
        </pre>
      </div>

      {entry.args.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border/60">
          <table className="w-full text-left text-footnote">
            <thead className="bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5 font-medium">参数</th>
                <th className="px-3 py-1.5 font-medium">类型</th>
                <th className="px-3 py-1.5 font-medium">必填</th>
                <th className="px-3 py-1.5 font-medium">说明</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {entry.args.map((arg) => (
                <tr key={arg.name}>
                  <td className="px-3 py-1.5 font-mono text-foreground">{arg.name}</td>
                  <td className="px-3 py-1.5 font-mono text-muted-foreground">{arg.type}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">
                    {arg.required ? "是" : "否"}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">{arg.description ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-caption font-medium text-muted-foreground">调用示例</h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={copyExample}
            className="h-7 gap-1 px-2.5 text-caption"
          >
            {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
            {copied ? "已复制" : "复制示例"}
          </Button>
        </div>
        <pre
          data-text-selectable
          className="overflow-x-auto rounded-lg bg-muted/35 px-3 py-2 text-footnote"
        >
          {snippet}
        </pre>
      </div>
    </section>
  );
}

export function GenUIGalleryPane() {
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  const [groupMode, setGroupMode] = useState<GroupMode>("plugin");
  const [showBuiltins, setShowBuiltins] = useState(false);
  const [query, setQuery] = useState("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const returnTarget = useRef<{ id: string; scrollTop: number } | null>(null);

  const activeLibrary = useMemo(() => {
    void libraryVersion;
    return getActiveOpenUILibrary();
  }, [libraryVersion]);

  const allEntries = useMemo(() => {
    void libraryVersion;
    return listOpenUIComponentCatalog();
  }, [libraryVersion]);

  const selected = allEntries.find((entry) => entry.name === selectedName);
  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (!showBuiltins && entry.isBuiltin) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        entry.description.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        entry.ownerId.toLowerCase().includes(q)
      );
    });
  }, [allEntries, showBuiltins, query]);

  const groupedSections = useMemo(() => {
    const sections = new Map<
      string,
      { key: string; title: string; entries: OpenUICatalogEntryMeta[] }
    >();
    for (const entry of filteredEntries) {
      const key = groupMode === "plugin" ? `plugin::${entry.ownerId}` : `group::${entry.group}`;
      const title =
        groupMode === "plugin" ? (entry.isBuiltin ? "内置基础组件" : entry.ownerId) : entry.group;
      const existing = sections.get(key);
      if (existing) {
        existing.entries.push(entry);
      } else {
        sections.set(key, { key, title, entries: [entry] });
      }
    }
    return [...sections.values()];
  }, [filteredEntries, groupMode]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Both views share the settings pane's scroll container.
  useLayoutEffect(() => {
    const scroller = paneRef.current?.parentElement;
    if (!scroller) return;
    if (selected?.name) {
      scroller.scrollTop = 0;
      backButtonRef.current?.focus({ preventScroll: true });
    } else if (returnTarget.current) {
      const { id, scrollTop } = returnTarget.current;
      returnTarget.current = null;
      scroller.scrollTop = scrollTop;
      document.getElementById(id)?.focus({ preventScroll: true });
      setSelectedName(null);
    }
  }, [selected?.name]);

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedName(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selected]);

  useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!filterRef.current?.contains(e.target as Node)) setFilterOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setFilterOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [filterOpen]);

  const activeFilterCount = (groupMode !== "plugin" ? 1 : 0) + (showBuiltins ? 1 : 0);

  const debugFab = DevWorkbenchOverlay ? (
    <div className="pointer-events-none sticky bottom-0 z-20 mt-auto flex justify-end pt-3">
      <button
        type="button"
        onClick={() => setWorkbenchOpen(true)}
        aria-label="打开组件调试画板"
        title="UI Workbench (DEV)"
        className="coco-glass-popover pointer-events-auto inline-flex h-10 w-10 items-center justify-center rounded-full border border-border/60 text-foreground transition-transform hover:scale-105 hover:bg-accent active:scale-95 cursor-pointer"
      >
        <Bug className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  ) : null;

  if (selected) {
    return (
      <div ref={paneRef} className="flex min-h-full w-full flex-col gap-4">
        <div className="pr-10">
          <Button
            ref={backButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2 gap-1 text-muted-foreground"
            onClick={() => setSelectedName(null)}
          >
            <ArrowLeft className="h-4 w-4" />
            返回部件列表
          </Button>
        </div>
        <WidgetDetails entry={selected} library={activeLibrary} />
        {debugFab}
        {DevWorkbenchOverlay && workbenchOpen && (
          <Suspense fallback={null}>
            <DevWorkbenchOverlay
              initialComponentName={selected.name}
              onClose={() => setWorkbenchOpen(false)}
            />
          </Suspense>
        )}
      </div>
    );
  }

  return (
    <div ref={paneRef} className="flex min-h-full w-full flex-col gap-5">
      <h2 className="pr-10 text-title font-semibold">生成式 UI</h2>

      <div className="flex items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="搜索生成式 UI 部件"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索部件名、插件或功能组..."
            className="h-8 pl-8 text-footnote"
          />
        </div>

        <div ref={filterRef} className="relative shrink-0">
          <button
            type="button"
            aria-expanded={filterOpen}
            aria-haspopup="true"
            onClick={() => setFilterOpen((prev) => !prev)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-footnote transition-colors cursor-pointer",
              filterOpen || activeFilterCount > 0
                ? "border-border bg-accent text-foreground"
                : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
            )}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>筛选</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-caption text-primary-foreground tabular-nums">
                {activeFilterCount}
              </span>
            )}
          </button>

          {filterOpen && (
            <div className="coco-glass-popover absolute right-0 top-full z-30 mt-1.5 w-56 space-y-3 rounded-xl p-3">
              <fieldset aria-label="分组方式" className="space-y-1.5">
                <legend className="text-caption font-medium text-muted-foreground">分组方式</legend>
                <div className="grid grid-cols-2 rounded-lg bg-muted/55 p-0.5 text-footnote">
                  <button
                    type="button"
                    aria-pressed={groupMode === "plugin"}
                    onClick={() => setGroupMode("plugin")}
                    className={cn(
                      "rounded-md py-1 transition-colors cursor-pointer",
                      groupMode === "plugin"
                        ? "coco-glass-active-pill text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    按插件
                  </button>
                  <button
                    type="button"
                    aria-pressed={groupMode === "group"}
                    onClick={() => setGroupMode("group")}
                    className={cn(
                      "rounded-md py-1 transition-colors cursor-pointer",
                      groupMode === "group"
                        ? "coco-glass-active-pill text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    按功能组
                  </button>
                </div>
              </fieldset>

              <div className="space-y-1.5">
                <div className="text-caption font-medium text-muted-foreground">显示范围</div>
                <button
                  type="button"
                  onClick={() => setShowBuiltins((prev) => !prev)}
                  aria-pressed={showBuiltins}
                  className={cn(
                    "flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-footnote transition-colors cursor-pointer",
                    showBuiltins
                      ? "coco-glass-active-pill text-foreground"
                      : "bg-muted/40 text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  <span>基础组件</span>
                  {showBuiltins && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {groupedSections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 bg-muted/15 px-4 py-10 text-center text-balance text-subheadline text-muted-foreground">
          {!showBuiltins && allEntries.every((entry) => entry.isBuiltin)
            ? "当前没有已启用的插件声明 OpenUI 部件，可点击「筛选」开启「基础组件」查看内置组件。"
            : "没有匹配的生成式 UI 部件。"}
        </div>
      ) : (
        <div className="space-y-4">
          {groupedSections.map((section) => {
            const collapsed = Boolean(collapsedGroups[section.key]);
            return (
              <section
                key={section.key}
                className="overflow-hidden rounded-2xl border border-border/60 bg-muted/15"
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(section.key)}
                  aria-expanded={!collapsed}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/35 cursor-pointer"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate text-subheadline font-semibold text-foreground">
                      {section.title}
                    </span>
                  </div>
                  <span className="font-mono text-caption text-muted-foreground tabular-nums">
                    {section.entries.length}
                  </span>
                </button>

                {!collapsed && (
                  <div className="grid grid-cols-1 gap-2.5 border-t border-border/50 p-2 sm:grid-cols-2 lg:grid-cols-3">
                    {section.entries.map((entry) => (
                      <div
                        key={`${entry.ownerId}:${entry.name}`}
                        className="group relative flex flex-col gap-2 rounded-lg border border-border/60 bg-background/75 p-2.5 text-left transition-colors hover:border-border hover:bg-background"
                      >
                        <button
                          type="button"
                          id={`gallery-${entry.name}`}
                          onClick={(event) => {
                            returnTarget.current = {
                              id: event.currentTarget.id,
                              scrollTop: paneRef.current?.parentElement?.scrollTop ?? 0,
                            };
                            setSelectedName(entry.name);
                          }}
                          aria-label={`查看 ${entry.name} 详情`}
                          className="absolute inset-0 z-10 rounded-lg cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <div inert className="pointer-events-none">
                          <WidgetLivePreview entry={entry} library={activeLibrary} compact />
                        </div>
                        <div className="space-y-1 px-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-footnote font-semibold text-foreground">
                              {entry.name}
                            </span>
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
                              {groupMode === "group" ? entry.ownerId : entry.group}
                            </span>
                          </div>
                          <p className="line-clamp-2 text-caption leading-relaxed text-muted-foreground">
                            {entry.description}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      {debugFab}
      {DevWorkbenchOverlay && workbenchOpen && (
        <Suspense fallback={null}>
          <DevWorkbenchOverlay
            initialComponentName={selectedName}
            onClose={() => setWorkbenchOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
