import { SquarePaddingLeft, SquarePaddingRight, SquarePen } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { WindowControls } from "@/components/WindowControls";
import type { SessionStatus } from "@/lib/orpc";
import { cn } from "@/lib/utils";

export function ChatHeader({
  sessionId,
  sessionTitle,
  viewTitle,
  status,
  connected,
  sidebarCollapsed,
  inspectorOpen,
  showInspectorToggle = true,
  showSessionTitle = true,
  backgroundActivity,
  onOpenMobileSidebar,
  onExpandSidebar,
  onCreateSession,
  onRenameSession,
  onOpenInspector,
}: {
  sessionId: string;
  sessionTitle: string;
  viewTitle?: string;
  status: SessionStatus;
  connected: boolean;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  showInspectorToggle?: boolean;
  showSessionTitle?: boolean;
  backgroundActivity: {
    failed?: boolean;
    waiting: boolean;
    attention?: boolean;
    running: boolean;
    unread: boolean;
  };
  onOpenMobileSidebar: () => void;
  onExpandSidebar: () => void;
  onCreateSession: () => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onOpenInspector: () => void;
}) {
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingTitle) {
      setTitleDraft(sessionTitle);
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle, sessionTitle]);

  useEffect(() => {
    void sessionId;
    setEditingTitle(false);
  }, [sessionId]);

  const commitTitleRename = async (e?: FormEvent) => {
    e?.preventDefault();
    const trimmed = titleDraft.trim();
    setEditingTitle(false);
    if (!trimmed || trimmed === sessionTitle || !sessionId) return;
    await onRenameSession(sessionId, trimmed);
  };

  const hasBgDot =
    backgroundActivity.failed ||
    backgroundActivity.waiting ||
    backgroundActivity.attention ||
    backgroundActivity.running ||
    backgroundActivity.unread;
  const bgDotClass = backgroundActivity.failed
    ? "bg-destructive"
    : backgroundActivity.waiting
      ? "bg-warning animate-pulse"
      : backgroundActivity.attention
        ? "bg-warning"
        : "bg-indicator";

  return (
    <header className="coco-glass-bar pointer-events-none absolute inset-x-0 top-0 z-20 flex h-12 shrink-0 items-start">
      <div
        className="coco-header-blur pointer-events-none absolute inset-0 -z-10"
        aria-hidden="true"
      />
      <div className="flex h-10 w-full min-w-0 items-center justify-between gap-2 pl-3 pr-3 sm:pl-4 sm:pr-4">
        <div
          className={cn(
            "coco-no-drag pointer-events-auto flex min-w-0 items-center gap-1.5",
            sidebarCollapsed && "coco-header-left-pad",
          )}
        >
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="打开侧边栏"
            className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:hidden cursor-pointer"
          >
            <SquarePaddingLeft className="h-[15px] w-[15px]" />
            {hasBgDot && (
              <span
                className={cn("absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full", bgDotClass)}
              />
            )}
          </button>

          {sidebarCollapsed && (
            <div className="hidden items-center gap-0.5 md:flex">
              <button
                type="button"
                onClick={onExpandSidebar}
                title="展开侧边栏 (⌘B)"
                aria-label="展开侧边栏"
                className="relative inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <SquarePaddingLeft className="h-[15px] w-[15px]" />
                {hasBgDot && (
                  <span
                    className={cn("absolute right-1 top-1 h-1.5 w-1.5 rounded-full", bgDotClass)}
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => void onCreateSession()}
                title="新对话"
                aria-label="新对话"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <SquarePen className="h-[15px] w-[15px]" />
              </button>
            </div>
          )}

          {viewTitle && (
            <span className="min-w-0 truncate px-1.5 py-0.5 text-subheadline font-medium text-foreground/90">
              {viewTitle}
            </span>
          )}

          {!viewTitle &&
            showSessionTitle &&
            (editingTitle ? (
              <form onSubmit={(e) => void commitTitleRename(e)} className="min-w-0 flex-1">
                <input
                  ref={titleInputRef}
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void commitTitleRename()}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingTitle(false);
                  }}
                  className="h-7 w-56 max-w-full rounded-md border border-border bg-muted/60 px-2 text-subheadline font-medium outline-none focus:ring-2 focus:ring-ring"
                />
              </form>
            ) : (
              <button
                type="button"
                onDoubleClick={() => setEditingTitle(true)}
                title="双击重命名对话"
                className="min-w-0 truncate rounded-md px-1.5 py-0.5 text-subheadline font-medium text-foreground/90 transition-colors hover:bg-muted/60 cursor-text"
              >
                {sessionTitle || "新对话"}
              </button>
            ))}

          {status === "waiting_approval" && <Badge tone="warning">待审批</Badge>}
          {status === "running" && <Badge tone="info">运行中</Badge>}
          {!connected && <Badge tone="warning">重连中...</Badge>}
        </div>

        <div
          className="coco-drag-region pointer-events-auto h-full min-w-4 flex-1"
          aria-hidden="true"
        />

        <div className="coco-no-drag pointer-events-auto flex h-full shrink-0 items-center gap-0.5">
          {showInspectorToggle && !inspectorOpen && (
            <button
              type="button"
              onClick={onOpenInspector}
              title="会话详情"
              aria-label="打开会话详情面板"
              className="hidden h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:inline-flex cursor-pointer"
            >
              <SquarePaddingRight className="h-[15px] w-[15px]" />
            </button>
          )}
          {/* Keep WindowControls visible below `lg` even when Inspector state is open,
              since InspectorPanel is hidden below `lg`. */}
          <div className={cn("flex h-full items-center", inspectorOpen && "lg:hidden")}>
            <WindowControls withDivider={showInspectorToggle && !inspectorOpen} />
          </div>
        </div>
      </div>
    </header>
  );
}
