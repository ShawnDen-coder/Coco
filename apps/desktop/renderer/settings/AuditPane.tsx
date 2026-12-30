import { ChevronDown, ChevronRight, FileText, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelEmptyState, PanelErrorBanner } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { type AuditLogDto, orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";
import { SettingSection } from "./controls";

type OutcomeFilter = "all" | AuditLogDto["outcome"];

const OUTCOME_OPTIONS: { value: OutcomeFilter; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "ok", label: "成功" },
  { value: "denied", label: "已拒绝" },
  { value: "error", label: "失败" },
  { value: "unknown", label: "待核验" },
];

const OUTCOME_BADGE: Record<
  AuditLogDto["outcome"],
  { label: string; tone: "success" | "danger" | "warning" }
> = {
  ok: { label: "成功", tone: "success" },
  denied: { label: "已拒绝", tone: "warning" },
  error: { label: "失败", tone: "danger" },
  unknown: { label: "待核验", tone: "warning" },
};

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function AuditPane() {
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [outcome, setOutcome] = useState<OutcomeFilter>("all");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { loading, error, runLoad } = useAsyncPanel();

  const load = useCallback(
    () =>
      runLoad(async () => {
        const trimmed = search.trim();
        const items = await orpc.audit.list({
          limit: 50,
          ...(outcome !== "all" ? { outcome } : {}),
          ...(trimmed ? { search: trimmed } : {}),
        });
        setLogs(items);
      }, "加载审计日志失败"),
    [runLoad, outcome, search],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const isInitialLoading = loading && logs.length === 0;

  return (
    <div className="w-full space-y-5">
      <div className="flex items-center gap-1 pr-10">
        <h2 className="mr-auto text-[18px] font-semibold leading-6 tracking-[-0.02em]">审计日志</h2>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          title="刷新"
          aria-label="刷新审计日志"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} aria-hidden="true" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="搜索审计记录"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索动作、命令或目标..."
            className="h-8 pl-8 text-[12px]"
          />
        </div>
        <fieldset
          aria-label="按结果筛选"
          className="inline-flex items-center rounded-lg border border-border/70 bg-muted/30 p-0.5 text-[11.5px]"
        >
          {OUTCOME_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={outcome === opt.value}
              onClick={() => setOutcome(opt.value)}
              className={cn(
                "rounded-md px-2 py-1 transition-colors cursor-pointer",
                outcome === opt.value
                  ? "coco-glass-active-pill font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </fieldset>
      </div>

      {error && <PanelErrorBanner message={error} />}

      {isInitialLoading ? (
        <PanelListSkeleton rows={4} />
      ) : logs.length === 0 ? (
        <PanelEmptyState
          icon={FileText}
          title={search.trim() || outcome !== "all" ? "没有匹配的审计记录" : "暂无审计记录"}
          description={
            search.trim() || outcome !== "all"
              ? "尝试清除筛选条件或切换结果分类。"
              : "工具调用、插件操作与授权变更记录将自动出现在这里。"
          }
        />
      ) : (
        <SettingSection title={`最近记录（${logs.length}）`}>
          {logs.map((entry) => {
            const badge = OUTCOME_BADGE[entry.outcome];
            const expanded = expandedId === entry.auditId;
            return (
              <div key={entry.auditId} className="py-2">
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : entry.auditId)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-1 py-1 text-left transition-colors hover:bg-muted/40 cursor-pointer"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {expanded ? (
                      <ChevronDown
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-mono text-[12px] font-medium text-foreground">
                          {entry.commandPath || entry.action}
                        </span>
                        <Badge tone={badge.tone}>{badge.label}</Badge>
                      </div>
                      <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
                        {entry.cliName ? `${entry.cliName} · ` : ""}
                        {formatTimestamp(entry.ts)}
                        {entry.durationMs !== null ? ` · ${entry.durationMs}ms` : ""}
                      </div>
                    </div>
                  </div>
                </button>
                {expanded && (
                  <div
                    data-text-selectable
                    className="mt-1.5 space-y-1.5 rounded-lg bg-muted/35 px-3 py-2 font-mono text-[11px] text-muted-foreground"
                  >
                    <div>action: {entry.action}</div>
                    <div>actor: {entry.actorId}</div>
                    {entry.targetUri && <div className="break-all">target: {entry.targetUri}</div>}
                    {entry.sessionId && <div>session: {entry.sessionId}</div>}
                    {entry.exitCode !== null && <div>exitCode: {entry.exitCode}</div>}
                    {entry.detail && (
                      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all text-foreground/85">
                        {JSON.stringify(entry.detail, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </SettingSection>
      )}
    </div>
  );
}
