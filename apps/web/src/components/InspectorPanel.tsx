import {
  Archive,
  ArchiveRestore,
  Cpu,
  MessageSquare,
  PanelRightClose,
  Pin,
  PinOff,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { CocoState } from "@/hooks/useCoco";
import { formatRelativeTime } from "@/sidebar/SessionRow";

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
  if (!open) return null;

  const activeSession = state.sessions.find((s) => s.sessionId === state.sessionId);
  const completedToolCount = state.messages.reduce(
    (sum, msg) => sum + (msg.toolCalls?.length ?? 0),
    0,
  );
  const totalTools = completedToolCount + state.activeTools.length;

  return (
    <aside className="coco-glass-inspector hidden h-full w-[268px] shrink-0 flex-col overflow-hidden text-[13px] md:my-2 md:mr-2 md:h-[calc(100%-1rem)] md:rounded-2xl md:border md:border-border/80 lg:flex">
      <div className="flex h-12 shrink-0 items-center justify-between px-3.5">
        <span className="text-[13px] font-medium text-foreground">会话详情</span>
        <button
          type="button"
          onClick={onClose}
          title="收起面板"
          aria-label="收起会话详情面板"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3.5 pb-4 pt-1">
        {/* Session facts in one quiet lifted card with inset hairlines */}
        <section className="space-y-1.5">
          <div className="px-1 text-[11px] font-medium text-muted-foreground">概览</div>
          <div className="coco-surface-card rounded-xl text-[12px]">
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
            <div className="flex items-center gap-1.5 px-1 text-[11px] font-medium text-amber-500">
              <ShieldAlert className="h-3.5 w-3.5" />
              待审批 ({state.pendingApprovals.length})
            </div>
            <div className="coco-surface-card rounded-xl border-amber-500/30 bg-amber-500/10">
              {state.pendingApprovals.map((ap, idx) => (
                <div key={ap.approvalId}>
                  {idx > 0 && <div className="mx-3 border-t border-amber-500/20" />}
                  <div className="p-3">
                    <div className="font-mono text-[12px] font-medium text-foreground">
                      {ap.toolName}
                    </div>
                    <div
                      data-text-selectable
                      className="mt-1 line-clamp-2 font-mono text-[11px] text-muted-foreground"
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
            <div className="px-1 text-[11px] font-medium text-muted-foreground">操作</div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => void onPinSession(activeSession.sessionId, !activeSession.pinned)}
                className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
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
                className="coco-surface-card flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] text-foreground/90 transition-colors hover:bg-muted cursor-pointer"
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
    </aside>
  );
}
