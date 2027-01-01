import { Crosshair, Eye, Layers, Play, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { OpenPluginView } from "@/components/PluginViewHost";
import { Badge } from "@/components/ui/badge";
import { listTurnDataReadTraces } from "@/genui/turn-previews";
import type { CocoState } from "@/hooks/useCoco";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type TurnDebugContext } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { buildTurnComposition, type OpenUINodeTrace } from "./composition";
import { ReplayPane } from "./ReplayPane";

type Tab = "parts" | "context" | "events" | "replay";

interface PickedElement {
  kind: string;
  owner: string;
  component?: string;
  lang?: string;
  op?: string;
  view?: string;
  dataRef?: string;
  dataSource?: string;
  cardMode?: string;
  uri?: string;
  linkKind?: string;
  entry?: string;
  disabledReason?: string;
  key?: string;
  messageId?: string;
}

const DECISION_TONE: Record<string, "success" | "warning" | "neutral" | "info"> = {
  kept: "success",
  kept_safety: "warning",
  kept_custom_renderer: "info",
  folded_process_table: "neutral",
  deferred_streaming: "info",
  suppressed_by_widget: "info",
  suppressed_by_data_ref: "info",
  deduped: "neutral",
  no_pinned_hint: "neutral",
};

const DROP_REASON_LABEL: Record<TurnDebugContext["droppedWidgets"][number]["reason"], string> = {
  owner_not_relevant: "未命中相关性",
  not_installed_by_client: "客户端未安装",
  budget_or_limit: "超出 4KB/8 个上限",
};

function readPickedMeta(el: HTMLElement): PickedElement | null {
  const target = el.closest<HTMLElement>("[data-ui-owner], [data-ui-component], [data-ui-kind]");
  if (!target || target.closest("[data-coco-devtools]")) return null;
  const msg = target.closest<HTMLElement>("[data-ui-message-id]");
  return {
    kind: target.dataset.uiKind || (target.dataset.uiComponent ? "openui-node" : "unknown"),
    owner: target.dataset.uiOwner || "unknown",
    component: target.dataset.uiComponent,
    lang: target.dataset.uiLang,
    op: target.dataset.uiOp,
    view: target.dataset.uiView,
    dataRef: target.dataset.uiDataRef,
    dataSource: target.dataset.uiDataSource,
    cardMode: target.dataset.uiCardMode,
    uri: target.dataset.uiUri,
    linkKind: target.dataset.uiLinkKind,
    entry: target.dataset.uiEntry,
    disabledReason: target.dataset.uiDisabledReason,
    key: target.dataset.uiKey,
    messageId: msg?.dataset.uiMessageId,
  };
}

function NodeTree({ nodes, depth = 0 }: { nodes: OpenUINodeTrace[]; depth?: number }) {
  return (
    <ul className={cn("space-y-1", depth > 0 && "ml-3 border-l border-border/70 pl-2")}>
      {nodes.map((node) => (
        <li key={node.id} className="space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-caption">
            <span className="font-medium text-foreground">{node.name}</span>
            <Badge tone={node.owner === "builtin" ? "neutral" : "info"}>{node.owner}</Badge>
            {node.dataSource && (
              <span className="rounded bg-muted px-1 py-0.5 text-muted-foreground">
                {node.dataSource}
              </span>
            )}
            {node.uri && (
              <span className="truncate text-muted-foreground" title={node.uri}>
                {node.uri}
              </span>
            )}
          </div>
          {node.children.length > 0 && <NodeTree nodes={node.children} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

/**
 * DEV-only, zero-dependency drawer for inspecting how each assistant turn's UI
 * is stitched together (segments, OpenUI AST ownership, pinned tool decisions,
 * server turn context snapshot, offline OpenUI replay, implicit plugin reads,
 * DOM picking, and CSS X-Ray outlines).
 */
export function CocoGenUIDevtools({
  state,
  pluginView,
}: {
  state: CocoState;
  pluginView: OpenPluginView | null;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("parts");
  const [xray, setXray] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<PickedElement | null>(null);
  const [selectedMessageId, setSelectedMessageId] = useState<string>("");
  const [replayCode, setReplayCode] = useState<string>("");
  const [debugContext, setDebugContext] = useState<TurnDebugContext | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState<string | null>(null);

  // Ctrl/Cmd+Shift+G or Alt+Shift+D avoids colliding with Electron DevTools (Ctrl+Shift+I/J).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const toggle =
        ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "g") ||
        (e.altKey && e.shiftKey && e.key.toLowerCase() === "d");
      if (!toggle) return;
      e.preventDefault();
      setOpen((prev) => !prev);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (xray) {
      document.documentElement.dataset.cocoXray = "true";
    } else {
      delete document.documentElement.dataset.cocoXray;
    }
    return () => {
      delete document.documentElement.dataset.cocoXray;
    };
  }, [xray]);

  useEffect(() => {
    if (!picking) return;
    document.documentElement.dataset.cocoPicking = "true";
    const onClick = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest("[data-coco-devtools]")) return;
      e.preventDefault();
      e.stopPropagation();
      const meta = readPickedMeta(target);
      setPicked(meta);
      if (meta?.messageId) setSelectedMessageId(meta.messageId);
      setTab("parts");
      setPicking(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPicking(false);
      }
    };
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      delete document.documentElement.dataset.cocoPicking;
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [picking]);

  const loadDebugContext = useCallback(async () => {
    if (!state.sessionId) {
      setDebugContext(null);
      return;
    }
    setContextLoading(true);
    setContextError(null);
    try {
      const next = await orpc.chat.getTurnDebugContext({ sessionId: state.sessionId });
      setDebugContext(next);
    } catch (err) {
      setContextError(getErrorMessage(err, "读取本轮 Context 快照失败"));
    } finally {
      setContextLoading(false);
    }
  }, [state.sessionId]);

  useEffect(() => {
    void state.activeTurnId;
    if (open && tab === "context") {
      void loadDebugContext();
    }
  }, [open, tab, state.activeTurnId, loadDebugContext]);

  const assistantMessages = useMemo(() => {
    const list = state.messages
      .filter((m) => m.role === "assistant")
      .map((m) => ({
        id: m.id,
        text: m.text,
        toolCalls: m.toolCalls,
        streaming: false,
      }));
    if (state.activeTurnText || state.activeTools.length > 0) {
      list.push({
        id: state.activeTurnId || "active-turn",
        text: state.activeTurnText,
        toolCalls: state.activeTools,
        streaming: state.status === "running",
      });
    }
    return list;
  }, [state.activeTools, state.activeTurnId, state.activeTurnText, state.messages, state.status]);

  const activeTarget = useMemo(() => {
    if (selectedMessageId) {
      const found = assistantMessages.find((m) => m.id === selectedMessageId);
      if (found) return found;
    }
    return assistantMessages.at(-1);
  }, [assistantMessages, selectedMessageId]);

  const composition = useMemo(() => {
    if (!open || !activeTarget) return null;
    return buildTurnComposition({
      messageId: activeTarget.id,
      text: activeTarget.text,
      toolCalls: activeTarget.toolCalls,
      streaming: activeTarget.streaming,
    });
  }, [activeTarget, open]);

  const actionStates = Object.values(state.uiActionStates);
  const invalidatedEntries = Object.entries(state.invalidatedEntities);
  const readTraces = open && tab === "events" ? listTurnDataReadTraces() : [];

  if (!open) {
    return (
      <div data-coco-devtools="true" className="fixed bottom-3 right-3 z-[90]">
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="打开 UI 构成调试器 (Ctrl/Cmd+Shift+G)"
          aria-label="打开 UI 构成调试器"
          className="coco-glass-popover inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 font-mono text-caption text-muted-foreground hover:text-foreground cursor-pointer"
        >
          <Layers className="h-3 w-3" aria-hidden="true" />
          <span>UI</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      data-coco-devtools="true"
      aria-label="Coco GenUI 调试器"
      className="coco-glass-sheet fixed bottom-3 right-3 z-[90] flex h-[min(600px,80vh)] w-[min(460px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-border text-footnote text-foreground"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate font-mono text-footnote font-semibold">GenUI Devtools</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-pressed={picking}
            onClick={() => setPicking((v) => !v)}
            title="拾取对话元素 (Esc 取消)"
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-caption transition-colors cursor-pointer",
              picking
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Crosshair className="h-3 w-3" aria-hidden="true" />
            <span>Pick</span>
          </button>
          <button
            type="button"
            aria-pressed={xray}
            onClick={() => setXray((v) => !v)}
            title="显示归属边框透视"
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-caption transition-colors cursor-pointer",
              xray
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Eye className="h-3 w-3" aria-hidden="true" />
            <span>X-Ray</span>
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="关闭 GenUI 调试器"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
        <div role="tablist" className="inline-flex items-center gap-1">
          {(
            [
              ["parts", "Parts"],
              ["context", "Context"],
              ["events", `State (${actionStates.length + invalidatedEntries.length})`],
              ["replay", "Replay"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "rounded-md px-2 py-1 text-caption cursor-pointer whitespace-nowrap",
                tab === id
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "parts" && assistantMessages.length > 0 && (
          <select
            aria-label="选择回答轮次"
            value={activeTarget?.id ?? ""}
            onChange={(e) => setSelectedMessageId(e.target.value)}
            className="coco-field-well h-6 max-w-[140px] rounded px-1.5 font-mono text-caption text-foreground outline-none"
          >
            {assistantMessages.map((m, i) => (
              <option key={m.id} value={m.id}>
                #{i + 1} · {m.id.slice(0, 8)}
                {m.streaming ? " *" : ""}
              </option>
            ))}
          </select>
        )}
      </div>

      <div
        data-text-selectable
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-caption"
      >
        {picking && (
          <div className="rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-foreground">
            点击对话中任意卡片、工具或链接以反查归属（按 Esc 取消）。
          </div>
        )}

        {picked && tab === "parts" && (
          <section className="space-y-1 rounded-lg border border-border/70 bg-muted/30 p-2.5 font-mono">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">Picked</span>
              <button
                type="button"
                onClick={() => setPicked(null)}
                className="text-muted-foreground hover:text-foreground cursor-pointer"
              >
                清除
              </button>
            </div>
            <div>kind: {picked.kind}</div>
            <div>owner: {picked.owner}</div>
            {picked.component && <div>component: {picked.component}</div>}
            {picked.cardMode && <div>cardMode: {picked.cardMode}</div>}
            {picked.dataSource && <div>dataSource: {picked.dataSource}</div>}
            {picked.op && <div>op: {picked.op}</div>}
            {picked.view && <div>view: {picked.view}</div>}
            {picked.dataRef && <div>dataRef: {picked.dataRef}</div>}
            {picked.linkKind && <div>linkKind: {picked.linkKind}</div>}
            {picked.uri && <div className="break-all">uri: {picked.uri}</div>}
            {picked.entry && <div>entry: {picked.entry}</div>}
            {picked.disabledReason && <div>disabledReason: {picked.disabledReason}</div>}
            {picked.key && <div className="break-all text-muted-foreground">key: {picked.key}</div>}
          </section>
        )}

        {tab === "parts" &&
          (!composition ? (
            <div className="py-6 text-center text-muted-foreground">当前会话暂无助手回答。</div>
          ) : (
            <>
              <section className="space-y-1 rounded-lg border border-border/60 bg-muted/20 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">布局与概览</span>
                  {composition.errorCount > 0 && (
                    <Badge tone="danger">{composition.errorCount} 解析错误</Badge>
                  )}
                </div>
                <div className="text-muted-foreground">{composition.layoutHint}</div>
                {pluginView && (
                  <div className="mt-1 font-mono text-muted-foreground">
                    AppView: {pluginView.uri} ({pluginView.view.presentation}
                    {pluginView.entry?.selection
                      ? ", selection"
                      : pluginView.entry?.draft
                        ? ", draft"
                        : ""}
                    )
                  </div>
                )}
              </section>

              <section className="space-y-1.5">
                <div className="font-medium text-muted-foreground">
                  Segments ({composition.segments.length})
                </div>
                {composition.segments.map((seg) => (
                  <div
                    key={seg.id}
                    className="space-y-1.5 rounded-lg border border-border/60 bg-background/60 p-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono">
                        <span className="font-semibold text-foreground">{seg.id}</span>
                        <Badge tone={seg.kind === "openui" ? "info" : "neutral"}>
                          {seg.kind}
                          {seg.lang && seg.lang !== seg.kind ? `:${seg.lang}` : ""}
                        </Badge>
                        <Badge tone={seg.owner === "builtin" ? "neutral" : "info"}>
                          {seg.owner}
                        </Badge>
                        {!seg.closed && <Badge tone="warning">unclosed</Badge>}
                      </div>
                      {seg.kind === "openui" && seg.rawCode && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplayCode(seg.rawCode ?? "");
                            setTab("replay");
                          }}
                          className="inline-flex h-6 items-center gap-1 rounded border border-border/70 px-1.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                        >
                          <Play className="h-2.5 w-2.5" aria-hidden="true" />
                          <span>Replay</span>
                        </button>
                      )}
                    </div>
                    {seg.openuiNodes && seg.openuiNodes.length > 0 && (
                      <NodeTree nodes={seg.openuiNodes} />
                    )}
                    {seg.parseErrors && seg.parseErrors.length > 0 && (
                      <ul className="space-y-0.5 rounded bg-red-500/10 p-1.5 font-mono text-red-600 dark:text-red-300">
                        {seg.parseErrors.map((err) => (
                          <li key={`${err.code}:${err.message}`}>
                            {err.code}: {err.message}
                          </li>
                        ))}
                      </ul>
                    )}
                    {!seg.openuiNodes && seg.preview && (
                      <div className="truncate font-mono text-muted-foreground">{seg.preview}</div>
                    )}
                  </div>
                ))}
              </section>

              <section className="space-y-1.5">
                <div className="font-medium text-muted-foreground">
                  Tool / Pinned Decisions ({composition.toolDecisions.length})
                </div>
                {composition.toolDecisions.length === 0 ? (
                  <div className="text-muted-foreground">本轮无工具调用。</div>
                ) : (
                  composition.toolDecisions.map((d) => (
                    <div
                      key={d.toolCallId}
                      className="space-y-1 rounded-lg border border-border/60 bg-background/60 p-2"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 font-mono">
                        <span className="font-medium text-foreground">
                          {d.operationId ?? d.toolName}
                        </span>
                        <Badge tone={DECISION_TONE[d.status] ?? "neutral"}>{d.status}</Badge>
                        {d.dataRef && <span className="text-muted-foreground">{d.dataRef}</span>}
                      </div>
                      <div className="text-muted-foreground">{d.reason}</div>
                    </div>
                  ))
                )}
              </section>

              {composition.appLinks.length > 0 && (
                <section className="space-y-1">
                  <div className="font-medium text-muted-foreground">
                    App Links ({composition.appLinks.length})
                  </div>
                  <ul className="space-y-0.5 font-mono text-muted-foreground">
                    {composition.appLinks.map((uri) => (
                      <li key={uri} className="break-all">
                        {uri}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ))}

        {tab === "context" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-muted-foreground">服务端最近一轮能力注入快照</span>
              <button
                type="button"
                onClick={() => void loadDebugContext()}
                disabled={contextLoading}
                className="inline-flex h-6 items-center gap-1 rounded border border-border/70 px-1.5 text-caption text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
              >
                <RefreshCw
                  className={cn("h-2.5 w-2.5", contextLoading && "animate-spin")}
                  aria-hidden="true"
                />
                <span>刷新</span>
              </button>
            </div>

            {contextError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-red-600 dark:text-red-300">
                {contextError}
              </div>
            )}

            {!debugContext ? (
              <div className="py-6 text-center text-muted-foreground">
                {contextLoading ? "读取中…" : "当前会话尚无已触发的回合快照（发送消息后生成）。"}
              </div>
            ) : (
              <>
                <section className="space-y-1 rounded-lg border border-border/60 bg-muted/20 p-2.5 font-mono">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={debugContext.genui === "openui" ? "success" : "neutral"}>
                      genui: {debugContext.genui}
                    </Badge>
                    <Badge tone="neutral">{debugContext.widgetPromptBytes} / 4096 B</Badge>
                  </div>
                  <div className="text-muted-foreground">
                    capturedAt: {new Date(debugContext.capturedAt).toLocaleTimeString("zh-CN")}
                  </div>
                </section>

                <section className="space-y-1">
                  <div className="font-medium text-muted-foreground">
                    Relevant Owners ({debugContext.relevantOwners.length})
                  </div>
                  {debugContext.relevantOwners.length === 0 ? (
                    <div className="text-muted-foreground">无命中插件 owner。</div>
                  ) : (
                    <div className="flex flex-wrap gap-1 font-mono">
                      {debugContext.relevantOwners.map((owner) => (
                        <Badge key={owner} tone="info">
                          {owner}
                        </Badge>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-1.5">
                  <div className="font-medium text-muted-foreground">
                    Selected Widgets ({debugContext.selectedWidgets.length})
                  </div>
                  {debugContext.selectedWidgets.length === 0 ? (
                    <div className="text-muted-foreground">本轮未注入插件 OpenUI 部件。</div>
                  ) : (
                    <ul className="space-y-1 font-mono">
                      {debugContext.selectedWidgets.map((w) => (
                        <li
                          key={`${w.ownerId}:${w.name}`}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/60 px-2 py-1"
                        >
                          <span className="font-medium text-foreground">{w.name}</span>
                          <Badge tone="success">{w.ownerId}</Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                {debugContext.droppedWidgets.length > 0 && (
                  <section className="space-y-1.5">
                    <div className="font-medium text-muted-foreground">
                      Dropped Widgets ({debugContext.droppedWidgets.length})
                    </div>
                    <ul className="space-y-1 font-mono">
                      {debugContext.droppedWidgets.map((w) => (
                        <li
                          key={`${w.ownerId}:${w.name}:${w.reason}`}
                          className="flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2 py-1"
                        >
                          <span className="text-muted-foreground">
                            {w.ownerId} · {w.name}
                          </span>
                          <Badge tone="neutral">{DROP_REASON_LABEL[w.reason]}</Badge>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <section className="space-y-1">
                  <div className="font-medium text-muted-foreground">
                    Direct Tools ({debugContext.directTools.length} plugin /{" "}
                    {debugContext.directMcpTools.length} MCP)
                  </div>
                  {debugContext.directTools.length === 0 &&
                  debugContext.directMcpTools.length === 0 ? (
                    <div className="text-muted-foreground">无直连工具。</div>
                  ) : (
                    <div className="flex flex-wrap gap-1 font-mono">
                      {debugContext.directTools.map((t) => (
                        <Badge key={`op:${t}`} tone="neutral">
                          {t}
                        </Badge>
                      ))}
                      {debugContext.directMcpTools.map((t) => (
                        <Badge key={`mcp:${t}`} tone="info">
                          mcp:{t}
                        </Badge>
                      ))}
                    </div>
                  )}
                </section>

                <section className="space-y-1">
                  <div className="font-medium text-muted-foreground">
                    Visible App Views ({debugContext.appViews.length})
                  </div>
                  {debugContext.appViews.length === 0 ? (
                    <div className="text-muted-foreground">无可见 App View。</div>
                  ) : (
                    <ul className="space-y-0.5 font-mono text-muted-foreground">
                      {debugContext.appViews.map((v) => (
                        <li key={v.path} className="break-all">
                          {v.path} <span className="opacity-70">({v.owner})</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </>
            )}
          </div>
        )}

        {tab === "events" && (
          <>
            <section className="space-y-1.5">
              <div className="font-medium text-muted-foreground">
                Implicit Turn Reads ({readTraces.length})
              </div>
              {readTraces.length === 0 ? (
                <div className="text-muted-foreground">
                  暂无插件通过 useTurnDataRef / useTurnPreviews 隐式读取工具收据。
                </div>
              ) : (
                readTraces.map((trace) => (
                  <div
                    key={trace.key}
                    className="space-y-0.5 rounded-lg border border-border/60 bg-background/60 p-2 font-mono"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{trace.operationId}</span>
                      <Badge tone="info">{trace.kind}</Badge>
                      <Badge tone="neutral">{trace.owner}</Badge>
                    </div>
                    <div className="text-muted-foreground">
                      {trace.dataRef ?? `${trace.previewCount ?? 0} 条 preview`}
                    </div>
                  </div>
                ))
              )}
            </section>

            <section className="space-y-1.5">
              <div className="font-medium text-muted-foreground">
                UI Action States ({actionStates.length})
              </div>
              {actionStates.length === 0 ? (
                <div className="text-muted-foreground">暂无持久化 UI 动作。</div>
              ) : (
                actionStates.map((item) => (
                  <div
                    key={item.actionId}
                    className="space-y-0.5 rounded-lg border border-border/60 bg-background/60 p-2 font-mono"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-foreground">{item.actionType}</span>
                      <Badge
                        tone={
                          item.status === "applied"
                            ? "success"
                            : item.status === "needs_approval" ||
                                item.status === "conflict" ||
                                item.status === "unknown"
                              ? "warning"
                              : item.status === "failed" || item.status === "rejected"
                                ? "danger"
                                : "neutral"
                        }
                      >
                        {item.status}
                      </Badge>
                    </div>
                    <div className="break-all text-muted-foreground">{item.actionId}</div>
                  </div>
                ))
              )}
            </section>

            <section className="space-y-1.5">
              <div className="font-medium text-muted-foreground">
                Invalidated Entities ({invalidatedEntries.length})
              </div>
              {invalidatedEntries.length === 0 ? (
                <div className="text-muted-foreground">无失效实体标记。</div>
              ) : (
                invalidatedEntries.map(([uri, info]) => (
                  <div
                    key={uri}
                    className="space-y-0.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 font-mono"
                  >
                    <div className="break-all text-foreground">{uri}</div>
                    <div className="text-muted-foreground">
                      {info.reason}
                      {info.newPreimageHash ? ` · ${info.newPreimageHash.slice(0, 12)}` : ""}
                    </div>
                  </div>
                ))
              )}
            </section>
          </>
        )}

        {tab === "replay" && <ReplayPane code={replayCode} onChangeCode={setReplayCode} />}
      </div>
    </aside>
  );
}
