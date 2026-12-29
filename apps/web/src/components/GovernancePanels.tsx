import {
  AlertOctagon,
  Blocks,
  Check,
  GitCompareArrows,
  KeyRound,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { PanelEmptyState, PanelShell, PanelTabs } from "@/components/PanelLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import {
  DEFAULT_APPROVAL_LIST_LIMIT,
  DEFAULT_CHANGESET_LIST_LIMIT,
  DEFAULT_FINDING_LIST_LIMIT,
} from "@/lib/constants";
import {
  type ChangeSetDto,
  type ExtensionRevisionDto,
  type FindingDto,
  orpc,
  type PersistentApprovalDto,
  type StandingGrantDto,
} from "@/lib/orpc";
import { riskTone } from "@/lib/presentation";

type GovernanceTab = "approvals" | "changesets" | "grants";
type ExtensionsTab = "revisions" | "findings";

export function GovernancePanel() {
  const [tab, setTab] = useState<GovernanceTab>("approvals");
  const [approvals, setApprovals] = useState<PersistentApprovalDto[]>([]);
  const [changesets, setChangesets] = useState<ChangeSetDto[]>([]);
  const [grants, setGrants] = useState<StandingGrantDto[]>([]);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextApprovals, nextChangesets, nextGrants] = await Promise.all([
        orpc.approval.list({ limit: DEFAULT_APPROVAL_LIST_LIMIT }),
        orpc.changeset.list({ limit: DEFAULT_CHANGESET_LIST_LIMIT }),
        orpc.grant.list(),
      ]);
      setApprovals(nextApprovals);
      setChangesets(nextChangesets);
      setGrants(nextGrants);
    }, "加载治理数据失败");
  }, [runLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleResolveApproval = (item: PersistentApprovalDto, decision: "approve" | "deny") =>
    runMutation(
      item.approvalId,
      async () => {
        await orpc.approval.resolve({
          approvalId: item.approvalId,
          targetScope: item.targetScope,
          decision,
          expectedCanonicalArgsHash: item.canonicalArgsHash,
        });
        await load();
      },
      "提交审批决定失败",
    );

  const handleSettleUnknown = (
    changesetId: string,
    stepId: string,
    resolution: "confirmed" | "rejected",
  ) =>
    runMutation(
      `${changesetId}:${stepId}`,
      async () => {
        await orpc.changeset.settleUnknown({ changesetId, stepId, resolution });
        await load();
      },
      "核验变更步骤失败",
    );

  const handleRevokeGrant = (grantId: string) =>
    runMutation(
      grantId,
      async () => {
        await orpc.grant.revoke({ grantId });
        await load();
      },
      "吊销预授权失败",
    );

  return (
    <PanelShell
      title="治理"
      description="持久化审批、多步变更单（unknown 熔断核验）与最小权限预授权策略。"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
    >
      <PanelTabs
        activeTab={tab}
        onSelect={setTab}
        tabs={[
          { id: "approvals", label: `审批 (${approvals.length})`, icon: ShieldCheck },
          { id: "changesets", label: `变更单 (${changesets.length})`, icon: GitCompareArrows },
          { id: "grants", label: `预授权 (${grants.length})`, icon: KeyRound },
        ]}
      />

      {tab === "approvals" &&
        (approvals.length === 0 ? (
          <PanelEmptyState description="暂无持久化审批记录。" />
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
                  <div className="text-xs text-muted-foreground tabular-nums" data-text-selectable>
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
          <PanelEmptyState description="暂无变更单记录。" />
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
                                  void handleSettleUnknown(cs.changesetId, step.stepId, "rejected")
                                }
                              >
                                确认未生效
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={busyId === key}
                                onClick={() =>
                                  void handleSettleUnknown(cs.changesetId, step.stepId, "confirmed")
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
          <PanelEmptyState description="暂无预授权策略。" />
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
    </PanelShell>
  );
}

export function ExtensionsPanel() {
  const [tab, setTab] = useState<ExtensionsTab>("revisions");
  const [revisions, setRevisions] = useState<ExtensionRevisionDto[]>([]);
  const [findings, setFindings] = useState<FindingDto[]>([]);
  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextRevs, nextFindings] = await Promise.all([
        orpc.extension.listRevisions(),
        orpc.finding.list({ limit: DEFAULT_FINDING_LIST_LIMIT }),
      ]);
      setRevisions(nextRevs);
      setFindings(nextFindings);
    }, "加载扩展与发现队列失败");
  }, [runLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleActivate = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.activate({ extensionId: rev.extensionId, version: rev.version });
        await load();
      },
      "启用扩展失败",
    );

  const handleRollback = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.rollback({ extensionId: rev.extensionId, targetVersion: rev.version });
        await load();
      },
      "回滚扩展失败",
    );

  const handleDisable = (extensionId: string) =>
    runMutation(
      extensionId,
      async () => {
        await orpc.extension.disable({ extensionId });
        await load();
      },
      "停用扩展失败",
    );

  const handleFindingStatus = (findingId: string, status: FindingDto["status"]) =>
    runMutation(
      findingId,
      async () => {
        await orpc.finding.transitionStatus({ findingId, status });
        await load();
      },
      "更新发现状态失败",
    );

  return (
    <PanelShell
      title="扩展"
      description="管理声明式扩展包版本（校验 / 启用 / 回滚）以及通用巡检发现队列。"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
    >
      <PanelTabs
        activeTab={tab}
        onSelect={setTab}
        tabs={[
          { id: "revisions", label: `扩展版本 (${revisions.length})`, icon: Blocks },
          { id: "findings", label: `异常发现 (${findings.length})`, icon: AlertOctagon },
        ]}
      />

      {tab === "revisions" &&
        (revisions.length === 0 ? (
          <PanelEmptyState description="暂无扩展包版本记录。" />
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
          <PanelEmptyState description="暂无异常发现记录。" />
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
    </PanelShell>
  );
}
