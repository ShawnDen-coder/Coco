import {
  AlertOctagon,
  Blocks,
  Check,
  GitCompareArrows,
  KeyRound,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";
import {
  type ChangeSetDto,
  type ExtensionRevisionDto,
  type FindingDto,
  orpc,
  type PersistentApprovalDto,
  type StandingGrantDto,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";

type GovernanceTab = "approvals" | "changesets" | "grants";
type ExtensionsTab = "revisions" | "findings";

function riskTone(risk: string): "neutral" | "warning" | "danger" {
  if (risk === "destructive" || risk === "prod_write") return "danger";
  if (risk === "draft_write") return "warning";
  return "neutral";
}

export function GovernancePanel() {
  const [tab, setTab] = useState<GovernanceTab>("approvals");
  const [approvals, setApprovals] = useState<PersistentApprovalDto[]>([]);
  const [changesets, setChangesets] = useState<ChangeSetDto[]>([]);
  const [grants, setGrants] = useState<StandingGrantDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextApprovals, nextChangesets, nextGrants] = await Promise.all([
        orpc.approval.list({ limit: 100 }),
        orpc.changeset.list({ limit: 50 }),
        orpc.grant.list(),
      ]);
      setApprovals(nextApprovals);
      setChangesets(nextChangesets);
      setGrants(nextGrants);
    } catch (err) {
      setError(getErrorMessage(err, "加载治理数据失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResolveApproval = async (
    item: PersistentApprovalDto,
    decision: "approve" | "deny",
  ) => {
    setBusyId(item.approvalId);
    setError(null);
    try {
      await orpc.approval.resolve({
        approvalId: item.approvalId,
        targetScope: item.targetScope,
        decision,
        expectedCanonicalArgsHash: item.canonicalArgsHash,
      });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "提交审批决定失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleSettleUnknown = async (
    changesetId: string,
    stepId: string,
    resolution: "confirmed" | "rejected",
  ) => {
    setBusyId(`${changesetId}:${stepId}`);
    setError(null);
    try {
      await orpc.changeset.settleUnknown({ changesetId, stepId, resolution });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "核验变更步骤失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    setBusyId(grantId);
    setError(null);
    try {
      await orpc.grant.revoke({ grantId });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "吊销预授权失败"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-10 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">治理</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              持久化审批、多步变更单（unknown 熔断核验）与最小权限预授权策略。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </Button>
        </div>

        <div className="inline-flex rounded-xl border border-border/70 bg-muted/40 p-1">
          {(
            [
              ["approvals", `审批 (${approvals.length})`, ShieldCheck],
              ["changesets", `变更单 (${changesets.length})`, GitCompareArrows],
              ["grants", `预授权 (${grants.length})`, KeyRound],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors cursor-pointer",
                tab === id
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        {tab === "approvals" &&
          (approvals.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
              暂无持久化审批记录。
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {approvals.map((item) => (
                <div
                  key={item.approvalId}
                  className="flex flex-wrap items-start justify-between gap-4 px-4 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {item.title ?? item.kind}
                      </span>
                      <Badge tone={riskTone(item.riskLevel)}>{item.riskLevel}</Badge>
                      <Badge tone={item.status === "pending" ? "warning" : "neutral"}>
                        {item.status}
                      </Badge>
                    </div>
                    <div
                      className="text-xs text-muted-foreground tabular-nums"
                      data-text-selectable
                    >
                      作用域：{item.targetScope} · 发起人：{item.requesterActorId} · 所需角色：
                      {item.requiredRole} · 哈希：{item.canonicalArgsHash.slice(0, 10)}
                    </div>
                    {item.message && (
                      <div className="text-xs text-foreground/80" data-text-selectable>
                        {item.message}
                      </div>
                    )}
                  </div>
                  {item.status === "pending" && (
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === item.approvalId}
                        onClick={() => void handleResolveApproval(item, "deny")}
                      >
                        <X className="h-3.5 w-3.5" />
                        拒绝
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === item.approvalId}
                        onClick={() => void handleResolveApproval(item, "approve")}
                      >
                        <Check className="h-3.5 w-3.5" />
                        批准
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))}

        {tab === "changesets" &&
          (changesets.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
              暂无变更单记录。
            </div>
          ) : (
            <div className="space-y-3">
              {changesets.map((cs) => (
                <div key={cs.changesetId} className="coco-surface-card rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium text-foreground">
                      {cs.operationId}
                      <span className="ml-2 font-mono text-xs text-muted-foreground">
                        {cs.changesetId.slice(0, 8)}
                      </span>
                    </div>
                    <Badge
                      tone={
                        cs.status === "blocked_unknown"
                          ? "danger"
                          : cs.status === "completed"
                            ? "success"
                            : "warning"
                      }
                    >
                      {cs.status}
                    </Badge>
                  </div>
                  <div className="divide-y divide-border/50 rounded-xl border border-border/50">
                    {cs.steps.map((step) => {
                      const key = `${cs.changesetId}:${step.stepId}`;
                      return (
                        <div
                          key={key}
                          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0" data-text-selectable>
                            <div className="font-medium text-foreground">
                              {step.stepId} · {step.targetUri}
                            </div>
                            <div className="text-muted-foreground">
                              {step.recoveryHint ?? step.errorMessage ?? step.operationId}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge
                              tone={
                                step.outcome === "unknown"
                                  ? "danger"
                                  : step.outcome === "confirmed"
                                    ? "success"
                                    : "neutral"
                              }
                            >
                              {step.outcome}
                            </Badge>
                            {step.outcome === "unknown" && (
                              <>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={busyId === key}
                                  onClick={() =>
                                    void handleSettleUnknown(
                                      cs.changesetId,
                                      step.stepId,
                                      "rejected",
                                    )
                                  }
                                >
                                  确认未生效
                                </Button>
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={busyId === key}
                                  onClick={() =>
                                    void handleSettleUnknown(
                                      cs.changesetId,
                                      step.stepId,
                                      "confirmed",
                                    )
                                  }
                                >
                                  确认已生效
                                </Button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ))}

        {tab === "grants" &&
          (grants.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
              暂无预授权策略。
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {grants.map((grant) => (
                <div
                  key={grant.grantId}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-1" data-text-selectable>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm text-foreground">
                        {grant.grantId.slice(0, 8)}
                      </span>
                      <Badge tone={grant.revokedAt ? "neutral" : riskTone(grant.maxRiskLevel)}>
                        {grant.revokedAt ? "已吊销" : grant.maxRiskLevel}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      责任人：{grant.ownerActorId} · 行数上限：{grant.maxAffectedRows} · 到期：
                      {grant.expiresAt}
                    </div>
                  </div>
                  {!grant.revokedAt && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busyId === grant.grantId}
                      onClick={() => void handleRevokeGrant(grant.grantId)}
                    >
                      吊销
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ))}
      </div>
    </main>
  );
}

export function ExtensionsPanel() {
  const [tab, setTab] = useState<ExtensionsTab>("revisions");
  const [revisions, setRevisions] = useState<ExtensionRevisionDto[]>([]);
  const [findings, setFindings] = useState<FindingDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [nextRevs, nextFindings] = await Promise.all([
        orpc.extension.listRevisions(),
        orpc.finding.list({ limit: 100 }),
      ]);
      setRevisions(nextRevs);
      setFindings(nextFindings);
    } catch (err) {
      setError(getErrorMessage(err, "加载扩展与发现队列失败"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleActivate = async (rev: ExtensionRevisionDto) => {
    const key = `${rev.extensionId}@${rev.version}`;
    setBusyId(key);
    setError(null);
    try {
      await orpc.extension.activate({ extensionId: rev.extensionId, version: rev.version });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "启用扩展失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleRollback = async (rev: ExtensionRevisionDto) => {
    const key = `${rev.extensionId}@${rev.version}`;
    setBusyId(key);
    setError(null);
    try {
      await orpc.extension.rollback({ extensionId: rev.extensionId, targetVersion: rev.version });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "回滚扩展失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleDisable = async (extensionId: string) => {
    setBusyId(extensionId);
    setError(null);
    try {
      await orpc.extension.disable({ extensionId });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "停用扩展失败"));
    } finally {
      setBusyId(null);
    }
  };

  const handleFindingStatus = async (findingId: string, status: FindingDto["status"]) => {
    setBusyId(findingId);
    setError(null);
    try {
      await orpc.finding.transitionStatus({ findingId, status });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, "更新发现状态失败"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-10 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">扩展</h1>
            <p className="mt-1 text-xs text-muted-foreground">
              管理声明式扩展包版本（校验 / 启用 / 回滚）以及通用巡检发现队列。
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </Button>
        </div>

        <div className="inline-flex rounded-xl border border-border/70 bg-muted/40 p-1">
          {(
            [
              ["revisions", `扩展版本 (${revisions.length})`, Blocks],
              ["findings", `异常发现 (${findings.length})`, AlertOctagon],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors cursor-pointer",
                tab === id
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-300">
            {error}
          </div>
        )}

        {tab === "revisions" &&
          (revisions.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
              暂无扩展包版本记录。
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {revisions.map((rev) => {
                const key = `${rev.extensionId}@${rev.version}`;
                return (
                  <div
                    key={key}
                    className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-foreground">
                          {rev.extensionId} v{rev.version}
                        </span>
                        <Badge tone={rev.status === "active" ? "success" : "neutral"}>
                          {rev.status}
                        </Badge>
                        <Badge tone="info">{rev.scope}</Badge>
                      </div>
                      {rev.validationErrors.length > 0 && (
                        <div className="text-red-600 dark:text-red-300" data-text-selectable>
                          {rev.validationErrors.join("; ")}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {rev.status === "validated" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busyId === key}
                          onClick={() => void handleActivate(rev)}
                        >
                          启用
                        </Button>
                      )}
                      {rev.status === "disabled" && rev.validationErrors.length === 0 && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === key}
                          onClick={() => void handleRollback(rev)}
                        >
                          <RotateCcw className="h-3 w-3" />
                          回滚至此版
                        </Button>
                      )}
                      {rev.status === "active" && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === rev.extensionId}
                          onClick={() => void handleDisable(rev.extensionId)}
                        >
                          停用
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

        {tab === "findings" &&
          (findings.length === 0 ? (
            <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
              暂无异常发现记录。
            </div>
          ) : (
            <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
              {findings.map((finding) => (
                <div
                  key={finding.findingId}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs"
                >
                  <div className="min-w-0 space-y-1" data-text-selectable>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge
                        tone={
                          finding.severity === "critical"
                            ? "danger"
                            : finding.severity === "warning"
                              ? "warning"
                              : "neutral"
                        }
                      >
                        {finding.severity}
                      </Badge>
                      <span className="text-sm font-medium text-foreground">{finding.summary}</span>
                      <Badge tone="neutral">{finding.status}</Badge>
                    </div>
                    <div className="text-muted-foreground">
                      {finding.extensionId} · {finding.checkId}
                      {finding.entityUri ? ` · ${finding.entityUri}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {finding.status === "open" && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "ack")}
                      >
                        确认知悉
                      </Button>
                    )}
                    {finding.status !== "resolved" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === finding.findingId}
                        onClick={() => void handleFindingStatus(finding.findingId, "resolved")}
                      >
                        标记已解决
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ))}
      </div>
    </main>
  );
}
