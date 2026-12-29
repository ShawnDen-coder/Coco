import { Renderer } from "@openuidev/react-lang";
import { Check, ChevronDown, ChevronRight, Copy, LayoutGrid, Search, X } from "lucide-react";
import {
  Component,
  type ReactNode,
  useEffect,
  useMemo,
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
        <div className="flex h-full items-center justify-center rounded-lg bg-muted/40 px-3 text-center text-[11px] text-muted-foreground">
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

  if (!entry.example) {
    return (
      <div className="flex h-full min-h-[88px] items-center justify-center rounded-lg border border-dashed border-border/70 bg-muted/25 px-3 text-center font-mono text-[11px] text-muted-foreground">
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
  const [selected, setSelected] = useState<OpenUICatalogEntryMeta | null>(null);
  const [copiedName, setCopiedName] = useState<string | null>(null);

  const activeLibrary = useMemo(() => {
    void libraryVersion;
    return getActiveOpenUILibrary();
  }, [libraryVersion]);

  const allEntries = useMemo(() => {
    void libraryVersion;
    return listOpenUIComponentCatalog();
  }, [libraryVersion]);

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
      { key: string; title: string; subtitle?: string; entries: OpenUICatalogEntryMeta[] }
    >();
    for (const entry of filteredEntries) {
      const key =
        groupMode === "plugin" ? `${entry.ownerId}::${entry.group}` : `group::${entry.group}`;
      const title =
        groupMode === "plugin" ? (entry.isBuiltin ? "内置基础组件" : entry.ownerId) : entry.group;
      const subtitle = groupMode === "plugin" ? entry.group : undefined;
      const existing = sections.get(key);
      if (existing) {
        existing.entries.push(entry);
      } else {
        sections.set(key, { key, title, subtitle, entries: [entry] });
      }
    }
    return [...sections.values()];
  }, [filteredEntries, groupMode]);

  const pluginWidgetCount = allEntries.filter((entry) => !entry.isBuiltin).length;

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    if (!selected) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [selected]);

  const handleCopySnippet = (entry: OpenUICatalogEntryMeta) => {
    const text =
      entry.example ?? `root = Card("${entry.name}", null, [], null, null, [${entry.name}()])`;
    void Promise.resolve()
      .then(() => navigator.clipboard?.writeText(text))
      .then(() => {
        setCopiedName(entry.name);
        setTimeout(
          () => setCopiedName((cur) => (cur === entry.name ? null : cur)),
          COPY_FEEDBACK_MS,
        );
      })
      .catch(() => setCopiedName(null));
  };

  return (
    <div className="w-full space-y-5">
      <div className="space-y-1 pr-10">
        <div className="flex items-center gap-2">
          <LayoutGrid className="h-4.5 w-4.5 text-muted-foreground" />
          <h2 className="text-[18px] font-semibold leading-6 tracking-[-0.02em]">生成式 UI</h2>
          <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10.5px] text-muted-foreground tabular-nums">
            {pluginWidgetCount} 个插件部件
          </span>
        </div>
        <p className="text-[12px] text-muted-foreground">
          按插件或功能组预览所有已注册的 OpenUI 可组合部件，点击缩略图查看完整渲染与调用签名。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索部件名、插件或功能组..."
            className="h-8 pl-8 text-[12px]"
          />
        </div>

        <fieldset
          aria-label="分组方式"
          className="inline-flex items-center rounded-lg border border-border/70 bg-muted/30 p-0.5 text-[11.5px]"
        >
          <button
            type="button"
            onClick={() => setGroupMode("plugin")}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
              groupMode === "plugin"
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            按插件
          </button>
          <button
            type="button"
            onClick={() => setGroupMode("group")}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
              groupMode === "group"
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            按功能组
          </button>
        </fieldset>

        <button
          type="button"
          onClick={() => setShowBuiltins((prev) => !prev)}
          aria-pressed={showBuiltins}
          className={cn(
            "h-8 rounded-lg border px-2.5 text-[11.5px] transition-colors cursor-pointer",
            showBuiltins
              ? "border-primary/40 bg-primary/10 font-medium text-foreground"
              : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground",
          )}
        >
          {showBuiltins ? "隐藏基础组件" : "显示基础组件"}
        </button>
      </div>

      {groupedSections.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/70 bg-muted/15 px-4 py-10 text-center text-[12.5px] text-muted-foreground">
          {pluginWidgetCount === 0 && !showBuiltins
            ? "当前没有已启用的插件声明 OpenUI 部件，可点击「显示基础组件」查看内置组件。"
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
                    <span className="truncate text-[12.5px] font-semibold text-foreground">
                      {section.title}
                    </span>
                    {section.subtitle && (
                      <span className="rounded-md bg-background/80 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                        {section.subtitle}
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10.5px] text-muted-foreground tabular-nums">
                    {section.entries.length}
                  </span>
                </button>

                {!collapsed && (
                  <div className="grid grid-cols-1 gap-2.5 border-t border-border/50 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {section.entries.map((entry) => (
                      <div
                        key={`${entry.ownerId}:${entry.name}`}
                        className="group relative flex flex-col gap-2 rounded-xl border border-border/60 bg-background/75 p-2.5 text-left transition-colors hover:border-border hover:bg-background"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(entry)}
                          aria-label={`查看 ${entry.name} 详情`}
                          className="absolute inset-0 z-10 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        />
                        <div className="pointer-events-none">
                          <WidgetLivePreview entry={entry} library={activeLibrary} compact />
                        </div>
                        <div className="space-y-1 px-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-[12px] font-semibold text-foreground">
                              {entry.name}
                            </span>
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[9.5px] text-muted-foreground">
                              {groupMode === "group" ? entry.ownerId : entry.group}
                            </span>
                          </div>
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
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

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`${selected.name} 部件详情`}
        >
          <button
            type="button"
            aria-label="关闭部件详情"
            onClick={() => setSelected(null)}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm cursor-default"
          />
          <div className="coco-glass-sheet relative z-10 max-h-[82dvh] w-full max-w-[600px] overflow-y-auto rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-mono text-[16px] font-semibold text-foreground">
                    {selected.name}
                  </h3>
                  <span className="rounded-md bg-muted px-2 py-0.5 text-[10.5px] text-muted-foreground">
                    {selected.ownerId}
                  </span>
                  <span className="rounded-md border border-border/70 px-2 py-0.5 text-[10.5px] text-muted-foreground">
                    {selected.group}
                  </span>
                </div>
                <p className="text-[12px] text-muted-foreground">{selected.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="关闭部件详情"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <WidgetLivePreview entry={selected} library={activeLibrary} compact={false} />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-muted-foreground">位置参数签名</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => handleCopySnippet(selected)}
                  className="h-7 gap-1 px-2.5 text-[11px]"
                >
                  {copiedName === selected.name ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  {copiedName === selected.name ? "已复制" : "复制示例"}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border/60 bg-muted/35 px-3 py-2 font-mono text-[11.5px] text-foreground">
                {formatSignature(selected)}
              </pre>
            </div>

            {selected.args.length > 0 && (
              <div className="overflow-hidden rounded-xl border border-border/60">
                <table className="w-full text-left text-[11.5px]">
                  <thead className="bg-muted/40 text-muted-foreground">
                    <tr>
                      <th className="px-3 py-1.5 font-medium">参数</th>
                      <th className="px-3 py-1.5 font-medium">类型</th>
                      <th className="px-3 py-1.5 font-medium">必填</th>
                      <th className="px-3 py-1.5 font-medium">说明</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {selected.args.map((arg) => (
                      <tr key={arg.name}>
                        <td className="px-3 py-1.5 font-mono text-foreground">{arg.name}</td>
                        <td className="px-3 py-1.5 font-mono text-muted-foreground">{arg.type}</td>
                        <td className="px-3 py-1.5 text-muted-foreground">
                          {arg.required ? "是" : "否"}
                        </td>
                        <td className="px-3 py-1.5 text-muted-foreground">
                          {arg.description ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
