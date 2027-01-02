import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  MessageSquare,
  Play,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { JobRunSummaryDto } from "@/lib/orpc";
import {
  formatDateTime,
  formatDurationMs,
  parseScheduledFor,
  RUN_STATUS_LABEL,
  TRIGGER_SOURCE_LABEL,
} from "@/lib/presentation";
import { cn } from "@/lib/utils";
import { RUN_STATUS_TONE } from "./schedules-helpers";

export function RunDetailDialog({
  run,
  jobTitle,
  busyId,
  actionError,
  hideFilterByJob = false,
  onClose,
  onRerunJob,
  onFilterByJob,
  onOpenSession,
}: {
  run: JobRunSummaryDto | null;
  jobTitle?: string;
  busyId: string | null;
  actionError?: string | null;
  hideFilterByJob?: boolean;
  onClose: () => void;
  onRerunJob: (jobId: string) => Promise<void>;
  onFilterByJob: (jobId: string) => void;
  onOpenSession?: (sessionId: string) => void;
}) {
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [confirmUnknownRerun, setConfirmUnknownRerun] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"runId" | "error" | null>(null);

  const copyText = async (key: "runId" | "error", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(
        () => setCopiedKey((current) => (current === key ? null : current)),
        COPY_FEEDBACK_MS,
      );
    } catch {
      // Clipboard may be blocked in restricted environments; text stays selectable.
    }
  };

  if (!run) {
    return (
      <Dialog open={false} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="hidden" />
      </Dialog>
    );
  }

  const parsed = parseScheduledFor(run.scheduledFor);
  const displayTitle = jobTitle || run.jobId;
  const isUnknown = run.status === "interrupted_unknown";
  const isFailedOrAborted = run.status === "failed" || run.status === "aborted";
  const isWaitingApproval = run.status === "waiting_approval";
  const isBusy = busyId === run.jobId;
  const duration = formatDurationMs(run.startedAt, run.finishedAt);

  return (
    <Dialog
      open={Boolean(run)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="truncate text-balance">{displayTitle}</DialogTitle>
            <Badge tone={RUN_STATUS_TONE[run.status]}>{RUN_STATUS_LABEL[run.status]}</Badge>
            {run.triggerSource === "manual" && (
              <Badge tone="neutral">{TRIGGER_SOURCE_LABEL.manual}</Badge>
            )}
          </div>
          <DialogDescription className="flex items-center gap-1 font-mono text-caption tabular-nums">
            <span className="truncate" data-text-selectable title={run.runId}>
              {run.runId}
            </span>
            <button
              type="button"
              onClick={() => void copyText("runId", run.runId)}
              aria-label="复制运行 ID"
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            >
              {copiedKey === "runId" ? (
                <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {actionError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertTitle>重跑失败</AlertTitle>
              <AlertDescription data-text-selectable>{actionError}</AlertDescription>
            </Alert>
          )}

          {isUnknown && (
            <Alert variant="warning">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>写入中断，请先核验目标状态后再决定是否重跑。</AlertDescription>
            </Alert>
          )}

          {isWaitingApproval && (
            <Alert variant="info">
              <Clock className="h-4 w-4" aria-hidden="true" />
              <AlertDescription>等待审批中，不占用并发槽位。</AlertDescription>
            </Alert>
          )}

          {run.errorMessage && (
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-footnote font-medium text-foreground">
                  {run.status === "failed" || isUnknown ? "错误" : "说明"}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="复制错误"
                  onClick={() => void copyText("error", run.errorMessage ?? "")}
                  className="h-7 px-2 text-footnote text-muted-foreground"
                >
                  {copiedKey === "error" ? (
                    <Check className="h-3 w-3 text-success" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3" aria-hidden="true" />
                  )}
                  {copiedKey === "error" ? "已复制" : "复制"}
                </Button>
              </div>
              <pre
                data-text-selectable
                className={cn(
                  "max-h-36 overflow-auto rounded-lg bg-muted/35 p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap break-words",
                  run.status === "failed" || isUnknown
                    ? "text-destructive"
                    : "text-muted-foreground",
                )}
              >
                {run.errorMessage}
              </pre>
            </div>
          )}

          <dl
            data-text-selectable
            className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-footnote tabular-nums"
          >
            <MetaRow
              label="计划"
              value={parsed.iso ? formatDateTime(parsed.iso) : run.scheduledFor}
            />
            <MetaRow label="耗时" value={duration} mono />
            <MetaRow label="开始" value={formatDateTime(run.startedAt)} />
            <MetaRow label="结束" value={formatDateTime(run.finishedAt)} />
          </dl>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setShowTechDetails((prev) => !prev)}
              aria-expanded={showTechDetails}
              className="inline-flex min-h-6 items-center gap-1 rounded-md py-0.5 text-footnote text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
            >
              {showTechDetails ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>租约详情</span>
            </button>
            {showTechDetails && (
              <dl
                data-text-selectable
                className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-lg bg-muted/35 px-3 py-2.5 text-footnote sm:grid-cols-2"
              >
                <MetaRow label="Fencing" value={String(run.fencingToken)} mono />
                <MetaRow label="Worker" value={run.leaseOwner ?? "—"} mono />
                <MetaRow label="过期" value={formatDateTime(run.leaseExpiresAt)} />
                <MetaRow label="窗口键" value={run.scheduledFor} mono />
              </dl>
            )}
          </div>

          {isUnknown && confirmUnknownRerun && (
            <div className="space-y-2 rounded-lg bg-muted/35 p-3 text-footnote">
              <p className="font-medium text-foreground">再次运行 “{displayTitle}”？</p>
              <p className="text-muted-foreground">将新建手动运行，未核验可能重复执行。</p>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => setConfirmUnknownRerun(false)}
                >
                  先核验
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  aria-disabled={isBusy}
                  onClick={() => {
                    if (!isBusy) void onRerunJob(run.jobId);
                  }}
                >
                  {isBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                  ) : (
                    <Play className="h-3 w-3" aria-hidden="true" />
                  )}
                  {isBusy ? "触发中…" : "确认重跑"}
                </Button>
              </div>
            </div>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <div className="flex items-center gap-2">
            {run.sessionId && onOpenSession && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  const sid = run.sessionId;
                  if (sid) onOpenSession(sid);
                  onClose();
                }}
              >
                <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                打开对话
              </Button>
            )}
            {!hideFilterByJob && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onFilterByJob(run.jobId);
                  onClose();
                }}
              >
                打开任务
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isFailedOrAborted && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-disabled={isBusy}
                onClick={() => {
                  if (!isBusy) void onRerunJob(run.jobId);
                }}
              >
                {isBusy ? (
                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-3 w-3" aria-hidden="true" />
                )}
                {isBusy ? "触发中…" : "重跑"}
              </Button>
            )}
            {isUnknown && !confirmUnknownRerun && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setConfirmUnknownRerun(true)}
              >
                重跑…
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              关闭
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MetaRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-footnote text-muted-foreground">{label}</dt>
      <dd
        className={cn("truncate text-foreground/90", mono && "font-mono text-caption")}
        title={value}
      >
        {value}
      </dd>
    </div>
  );
}
