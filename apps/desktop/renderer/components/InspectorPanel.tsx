import {
  Archive,
  ArchiveRestore,
  Cpu,
  MessageSquare,
  Pin,
  PinOff,
  ShieldAlert,
  SquarePaddingRight,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { SideChatTab } from "@/components/chat/SideChatTab";
import { Badge } from "@/components/ui/badge";
import { WindowControls } from "@/components/WindowControls";
import type { CocoState } from "@/hooks/useCoco";
import { formatRelativeTime } from "@/lib/presentation";
import { cn } from "@/lib/utils";

export function InspectorPanel({
  open,
  onClose,
  state,
  onPinSession,
  onArchiveSession,
}: {
  open: boolean;
  onClose: () => void;
  state: CocoState;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onArchiveSession: (sessionId: string, archived: boolean) => Promise<void>;
}) {
  const [tab, setTab] = useState<"details" | "side_chat">("details");

  const activeSession = state.sessions.find((s) => s.sessionId === state.sessionId);
  const completedToolCount = state.messages.reduce(
    (sum, msg) => sum + (msg.toolCalls?.length ?? 0),
    0,
  );
  const totalTools = completedToolCount + state.activeTools.length;

  return (
    <div
      style={{ width: open ? 288 : 0 }}
      aria-hidden={!open}
      inert={!open || undefined}
      className="relative hidden h-full shrink-0 overflow-hidden transition-[width] duration-200 ease-out lg:block"
    >
      <aside
        className={cn(
          "coco-glass-inspector flex h-full w-[288px] flex-col overflow-hidden border-l border-border text-subheadline transition-opacity duration-200 ease-out",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="coco-drag-region flex h-10 shrink-0 items-center justify-between gap-1 pl-3.5 pr-3">
          <div className="coco-no-drag inline-flex items-center rounded-lg bg-muted/60 p-0.5 text-caption">
            <button
              type="button"
              onClick={() => setTab("details")}
              className={cn(
                "rounded-md px-2 py-0.5 transition-colors cursor-pointer",
                tab === "details"
                  ? "bg-background font-medium text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              概览
            </button>
            <button
              type="button"
              onClick={() => setTab("side_chat")}
              className={cn(
                "rounded-md px-2 py-0.5 transition-colors cursor-pointer",
                tab === "side_chat"
                  ? "bg-background font-medium text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              侧边对话
            </button>
          </div>
          <div className="coco-no-drag flex h-full shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={onClose}
              title="收起面板"
              aria-label="收起会话详情面板"
              aria-pressed={true}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-muted/80 text-foreground transition-colors hover:bg-muted cursor-pointer"
            >
              <SquarePaddingRight className="h-[15px] w-[15px]" />
            </button>
            <WindowControls withDivider />
          </div>
        </div>

        {tab === "side_chat" ? (
          open ? (
            <SideChatTab parentSessionId={state.sessionId} activeModel={state.activeModel} />
          ) : null
        ) : (
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3.5 pb-4 pt-1">
            {/* Session facts in one quiet lifted card with inset hairlines */}
            <section className="space-y-1.5">
              <div className="px-1 text-caption font-medium text-muted-foreground">概览</div>
              <div className="coco-surface-card rounded-xl text-footnote">
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="text-muted-foreground">状态</span>
                  <Badge
                    tone={
                      state.status === "waiting_approval"
                        ? "warning"
                        : state.status === "running"
                          ? "info"
                          : "neutral"
                    }
                  >
                    {state.status === "waiting_approval"
                      ? "待审批"
                      : state.status === "running"
                        ? "运行中"
                        : "空闲"}
                  </Badge>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <MessageSquare className="h-3.5 w-3.5" />
                    消息
                  </span>
                  <span className="tabular-nums text-foreground">{state.messages.length}</span>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Wrench className="h-3.5 w-3.5" />
                    工具
                  </span>
                  <span className="tabular-nums text-foreground">{totalTools}</span>
                </div>
                <div className="mx-3 border-t border-border/60" />
                <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Cpu className="h-3.5 w-3.5" />
                    模型
                  </span>
                  <span className="max-w-[140px] truncate text-foreground">
                    {state.activeModel?.modelId ?? "未选择"}
                  </span>
                </div>
                {activeSession && (
                  <>
                    <div className="mx-3 border-t border-border/60" />
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <span className="text-muted-foreground">更新</span>
                      <span className="tabular-nums text-foreground">
                        {formatRelativeTime(activeSession.updatedAt)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </section>

            {/* Pending approvals */}
            {state.pendingApprovals.length > 0 && (
              <section className="space-y-1.5">
                <div className="flex items-center gap-1.5 px-1 text-caption font-medium text-amber-500">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  待审批 ({state.pendingApprovals.length})
                </div>
                <div className="coco-surface-card rounded-xl border-amber-500/30 bg-amber-500/10">
                  {state.pendingApprovals.map((ap, idx) => (
                    <div key={ap.approvalId}>
                      {idx > 0 && <div className="mx-3 border-t border-amber-500/20" />}
                      <div className="p-3">
                        <div className="font-mono text-footnote font-medium text-foreground">
                          {ap.toolName}
                        </div>
                        <div
                          data-text-selectable
                          className="mt-1 line-clamp-2 font-mono text-caption text-muted-foreground"
                        >
                          {ap.preview}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Quick actions */}
            {activeSession && (
              <section className="space-y-1.5">
                <div className="px-1 text-caption font-medium text-muted-foreground">操作</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void onPinSession(activeSession.sessionId, !activeSession.pinned)
                    }
                    className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-footnote text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
                  >
                    {activeSession.pinned ? (
                      <PinOff className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Pin className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {activeSession.pinned ? "取消置顶" : "置顶"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onArchiveSession(activeSession.sessionId, !activeSession.archived)
                    }
                    className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-footnote text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
                  >
                    {activeSession.archived ? (
                      <ArchiveRestore className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    {activeSession.archived ? "恢复" : "归档"}
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
