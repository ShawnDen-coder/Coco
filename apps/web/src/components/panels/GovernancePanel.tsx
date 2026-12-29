import { Check, GitCompareArrows, KeyRound, Plus, ScrollText, ShieldCheck, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PanelEmptyState, PanelShell, PanelTabs } from "@/components/PanelLayout";
import { GovernancePanelSkeleton } from "@/components/skeletons";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_APPROVAL_LIST_LIMIT, DEFAULT_CHANGESET_LIST_LIMIT } from "@/lib/constants";
import {
  type AuditLogDto,
  type ChangeSetDto,
  orpc,
  type PersistentApprovalDto,
  type StandingGrantDto,
} from "@/lib/orpc";
import { riskTone } from "@/lib/presentation";

type GovernanceTab = "approvals" | "changesets" | "grants" | "audit";

const AUDIT_OUTCOME_LABEL: Record<string, string> = {
  all: "全部结果",
  ok: "成功",
  denied: "已拒绝",
  error: "错误",
  unknown: "未知",
};

const RISK_LABEL: Record<string, string> = {
  read: "只读",
  draft_write: "草稿写入",
  prod_write: "生产写入",
  destructive: "高危破坏",
};

const GRANT_RISK_LABEL: Record<"read" | "draft_write", string> = {
  read: "只读 (read)",
  draft_write: "草稿写入 (draft_write)",
};

const APPROVAL_STATUS_LABEL: Record<string, string> = {
  pending: "待处理",
  approved: "已批准",
  denied: "已拒绝",
  expired: "已过期",
  superseded: "已失效",
};

const CHANGESET_STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  waiting_approval: "待审批",
  running: "执行中",
  completed: "已完成",
  partial_failed: "部分失败",
  blocked_unknown: "熔断待核验",
  cancelled: "已取消",
};

const STEP_OUTCOME_LABEL: Record<string, string> = {
  not_attempted: "未执行",
  in_flight: "执行中",
  confirmed: "已确认",
  rejected: "已拒绝",
  unknown: "结果不确定",
};

interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  busyKey: string;
  onConfirm: () => Promise<void>;
}

const MAX_GRANT_TTL_MINUTES = 7 * 24 * 60;

export function GovernancePanel({ embedded = false }: { embedded?: boolean } = {}) {
  const [tab, setTab] = useState<GovernanceTab>("approvals");
  const [approvals, setApprovals] = useState<PersistentApprovalDto[]>([]);
  const [changesets, setChangesets] = useState<ChangeSetDto[]>([]);
  const [grants, setGrants] = useState<StandingGrantDto[]>([]);
  const [audits, setAudits] = useState<AuditLogDto[]>([]);
  const [auditOutcome, setAuditOutcome] = useState<"all" | "ok" | "denied" | "error" | "unknown">(
    "all",
  );
  const [auditCliFilter, setAuditCliFilter] = useState("");
  const [auditSearch, setAuditSearch] = useState("");
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [createGrantOpen, setCreateGrantOpen] = useState(false);
  const [opsInput, setOpsInput] = useState("");
  const [scopesInput, setScopesInput] = useState("");
  const [maxRiskLevel, setMaxRiskLevel] = useState<"read" | "draft_write">("read");
  const [maxAffectedRows, setMaxAffectedRows] = useState("10");
  const [ttlMinutes, setTtlMinutes] = useState("60");
  const [grantFormErrors, setGrantFormErrors] = useState<{
    ops?: string;
    scopes?: string;
    rows?: string;
    ttl?: string;
  }>({});

  const { loading, busyId, error, runLoad, runMutation } = useAsyncPanel();

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextApprovals, nextChangesets, nextGrants, nextAudits] = await Promise.all([
        orpc.approval.list({ limit: DEFAULT_APPROVAL_LIST_LIMIT }),
        orpc.changeset.list({ limit: DEFAULT_CHANGESET_LIST_LIMIT }),
        orpc.grant.list(),
        orpc.audit.list({
          limit: 100,
          ...(auditOutcome !== "all" ? { outcome: auditOutcome } : {}),
          ...(auditCliFilter.trim() ? { cliName: auditCliFilter.trim() } : {}),
          ...(auditSearch.trim() ? { search: auditSearch.trim() } : {}),
        }),
      ]);
      setApprovals(nextApprovals);
      setChangesets(nextChangesets);
      setGrants(nextGrants);
      setAudits(nextAudits);
    }, "加载治理数据失败");
  }, [runLoad, auditOutcome, auditCliFilter, auditSearch]);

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

  const requestSettleUnknown = (
    changesetId: string,
    stepId: string,
    resolution: "confirmed" | "rejected",
  ) => {
    const label = resolution === "confirmed" ? "确认已生效" : "确认未生效";
    const key = `${changesetId}:${stepId}`;
    setConfirmState({
      title: `核验未知步骤：${stepId}`,
      description: `确定将步骤 ${stepId} 标记为「${label}」吗？该操作会解锁后续变更单流程。`,
      confirmLabel: label,
      destructive: resolution === "rejected",
      busyKey: key,
      onConfirm: async () => {
        await runMutation(
          key,
          async () => {
            await orpc.changeset.settleUnknown({ changesetId, stepId, resolution });
            setConfirmState(null);
            await load();
          },
          "核验变更步骤失败",
        );
      },
    });
  };

  const requestRevokeGrant = (grantId: string) => {
    setConfirmState({
      title: "吊销预授权",
      description: `确定吊销预授权 ${grantId.slice(0, 8)} 吗？吊销后立即失效且无法恢复。`,
      confirmLabel: "吊销",
      destructive: true,
      busyKey: grantId,
      onConfirm: async () => {
        await runMutation(
          grantId,
          async () => {
            await orpc.grant.revoke({ grantId });
            setConfirmState(null);
            await load();
          },
          "吊销预授权失败",
        );
      },
    });
  };

  const resetGrantForm = () => {
    setOpsInput("");
    setScopesInput("");
    setMaxRiskLevel("read");
    setMaxAffectedRows("10");
    setTtlMinutes("60");
    setGrantFormErrors({});
  };

  const handleCreateGrantSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const ops = opsInput
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const scopes = scopesInput
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const rowsNum = Number(maxAffectedRows);
    const ttlNum = Number(ttlMinutes);
    const nextErrors: typeof grantFormErrors = {};

    if (ops.length === 0) nextErrors.ops = "请至少填写一个操作 ID";
    if (scopes.length === 0) nextErrors.scopes = "请至少填写一个作用域";
    if (!Number.isInteger(rowsNum) || rowsNum < 0) {
      nextErrors.rows = "行数上限须为大于或等于 0 的整数";
    }
    if (!Number.isFinite(ttlNum) || ttlNum <= 0 || ttlNum > MAX_GRANT_TTL_MINUTES) {
      nextErrors.ttl = `有效期须在 1 到 ${MAX_GRANT_TTL_MINUTES} 分钟之间`;
    }

    if (Object.keys(nextErrors).length > 0) {
      setGrantFormErrors(nextErrors);
      return;
    }

    setGrantFormErrors({});
    await runMutation(
      "__create_grant__",
      async () => {
        await orpc.grant.create({
          allowedOperationIds: ops,
          allowedScopes: scopes,
          maxRiskLevel,
          maxAffectedRows: rowsNum,
          ttlMs: Math.round(ttlNum * 60_000),
        });
        setCreateGrantOpen(false);
        resetGrantForm();
        await load();
      },
      "创建预授权失败",
    );
  };

  const isInitialLoading =
    loading &&
    approvals.length === 0 &&
    changesets.length === 0 &&
    grants.length === 0 &&
    audits.length === 0;

  return (
    <PanelShell
      title="治理"
      loading={loading}
      onRefresh={() => void load()}
      error={error}
      embedded={embedded}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PanelTabs
          activeTab={tab}
          onSelect={setTab}
          tabs={[
            { id: "approvals", label: "审批", count: approvals.length, icon: ShieldCheck },
            {
              id: "changesets",
              label: "变更单",
              count: changesets.length,
              icon: GitCompareArrows,
            },
            { id: "grants", label: "预授权", count: grants.length, icon: KeyRound },
            { id: "audit", label: "审计", count: audits.length, icon: ScrollText },
          ]}
        />
        {tab === "grants" && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              resetGrantForm();
              setCreateGrantOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建预授权
          </Button>
        )}
      </div>

      {isInitialLoading ? (
        <GovernancePanelSkeleton />
      ) : (
        <>
          {tab === "approvals" &&
            (approvals.length === 0 ? (
              <PanelEmptyState
                icon={ShieldCheck}
                title="暂无持久化审批记录"
                description="需要人工复核的高风险操作会在此队列中等待批准或拒绝。"
              />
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
                        <Badge tone={riskTone(item.riskLevel)}>
                          {RISK_LABEL[item.riskLevel] ?? item.riskLevel}
                        </Badge>
                        <Badge tone={item.status === "pending" ? "warning" : "neutral"}>
                          {APPROVAL_STATUS_LABEL[item.status] ?? item.status}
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
              <PanelEmptyState
                icon={GitCompareArrows}
                title="暂无变更单记录"
                description="多步写入操作与 unknown 熔断核验步骤将在此统一展示。"
              />
            ) : (
              <div className="space-y-3">
                {changesets.map((cs) => (
                  <div key={cs.changesetId} className="coco-surface-card space-y-3 rounded-2xl p-4">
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
                        {CHANGESET_STATUS_LABEL[cs.status] ?? cs.status}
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
                                {STEP_OUTCOME_LABEL[step.outcome] ?? step.outcome}
                              </Badge>
                              {step.outcome === "unknown" && (
                                <>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={busyId === key}
                                    onClick={() =>
                                      requestSettleUnknown(cs.changesetId, step.stepId, "rejected")
                                    }
                                  >
                                    确认未生效
                                  </Button>
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    disabled={busyId === key}
                                    onClick={() =>
                                      requestSettleUnknown(cs.changesetId, step.stepId, "confirmed")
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
              <PanelEmptyState
                icon={KeyRound}
                title="暂无预授权策略"
                description="为低风险或草稿写入操作创建有时效与行数上限的最小权限授权。"
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      resetGrantForm();
                      setCreateGrantOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建预授权
                  </Button>
                }
              />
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
                          {grant.revokedAt
                            ? "已吊销"
                            : (RISK_LABEL[grant.maxRiskLevel] ?? grant.maxRiskLevel)}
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
                        onClick={() => requestRevokeGrant(grant.grantId)}
                      >
                        吊销
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            ))}

          {tab === "audit" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={auditCliFilter}
                  onChange={(e) => setAuditCliFilter(e.target.value)}
                  placeholder="按 CLI / 插件筛选"
                  className="h-8 w-44 text-xs"
                />
                <Input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="搜索动作 / 目标 / dataRef"
                  className="h-8 min-w-48 flex-1 text-xs"
                />
                <Select
                  value={auditOutcome}
                  onValueChange={(value) => {
                    if (
                      value === "all" ||
                      value === "ok" ||
                      value === "denied" ||
                      value === "error" ||
                      value === "unknown"
                    ) {
                      setAuditOutcome(value);
                    }
                  }}
                >
                  <SelectTrigger className="h-8 w-32 text-xs">
                    <SelectValue>{AUDIT_OUTCOME_LABEL[auditOutcome]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">全部结果</SelectItem>
                    <SelectItem value="ok">成功</SelectItem>
                    <SelectItem value="denied">已拒绝</SelectItem>
                    <SelectItem value="error">错误</SelectItem>
                    <SelectItem value="unknown">未知</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {audits.length === 0 ? (
                <PanelEmptyState
                  icon={ScrollText}
                  title="暂无匹配审计日志"
                  description="CLI 调用、工具快照与审批记录会按时间倒序汇总在此。"
                />
              ) : (
                <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
                  {audits.map((row) => (
                    <div key={row.auditId} className="space-y-1 px-4 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-medium text-foreground">
                            {row.action}
                          </span>
                          {row.cliName && (
                            <Badge tone="neutral">
                              {row.cliName}
                              {row.commandPath ? ` · ${row.commandPath}` : ""}
                            </Badge>
                          )}
                          <Badge
                            tone={
                              row.outcome === "ok"
                                ? "success"
                                : row.outcome === "unknown"
                                  ? "warning"
                                  : row.outcome === "denied" || row.outcome === "error"
                                    ? "danger"
                                    : "neutral"
                            }
                          >
                            {AUDIT_OUTCOME_LABEL[row.outcome] ?? row.outcome}
                          </Badge>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {new Date(row.ts).toLocaleTimeString()}
                        </span>
                      </div>
                      <div
                        className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted-foreground"
                        data-text-selectable
                      >
                        <span>actor={row.actorId}</span>
                        {row.targetUri && <span>{row.targetUri}</span>}
                        {row.exitCode !== null && <span>exit={row.exitCode}</span>}
                        {row.durationMs !== null && <span>{row.durationMs}ms</span>}
                        {row.dataRef && <span>ref={row.dataRef.slice(0, 12)}</span>}
                        {row.sessionId && <span>sess={row.sessionId.slice(0, 8)}</span>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <Dialog open={createGrantOpen} onOpenChange={setCreateGrantOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>新建预授权</DialogTitle>
            <DialogDescription>
              按最小权限原则限定允许的操作、作用域、风险上限与有效期。
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateGrantSubmit(e)} noValidate className="space-y-4">
            <FieldGroup>
              <Field data-invalid={Boolean(grantFormErrors.ops)}>
                <FieldLabel htmlFor="grant-ops-input">允许的操作 ID</FieldLabel>
                <Textarea
                  id="grant-ops-input"
                  value={opsInput}
                  aria-invalid={Boolean(grantFormErrors.ops)}
                  onChange={(e) => {
                    setOpsInput(e.target.value);
                    if (grantFormErrors.ops) {
                      setGrantFormErrors((prev) => ({ ...prev, ops: undefined }));
                    }
                  }}
                  placeholder="例如：acme.demo.sync, acme.demo.draft"
                  className="min-h-16 font-mono text-xs"
                />
                {grantFormErrors.ops ? (
                  <FieldError>{grantFormErrors.ops}</FieldError>
                ) : (
                  <FieldDescription>多个操作请用逗号或换行分隔。</FieldDescription>
                )}
              </Field>

              <Field data-invalid={Boolean(grantFormErrors.scopes)}>
                <FieldLabel htmlFor="grant-scopes-input">允许的作用域</FieldLabel>
                <Input
                  id="grant-scopes-input"
                  value={scopesInput}
                  aria-invalid={Boolean(grantFormErrors.scopes)}
                  onChange={(e) => {
                    setScopesInput(e.target.value);
                    if (grantFormErrors.scopes) {
                      setGrantFormErrors((prev) => ({ ...prev, scopes: undefined }));
                    }
                  }}
                  placeholder="例如：plugin:acme.demo"
                  className="font-mono text-xs"
                />
                {grantFormErrors.scopes ? (
                  <FieldError>{grantFormErrors.scopes}</FieldError>
                ) : (
                  <FieldDescription>多个作用域请用逗号分隔。</FieldDescription>
                )}
              </Field>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="grant-risk-select">最高风险等级</FieldLabel>
                  <Select
                    value={maxRiskLevel}
                    onValueChange={(value) => {
                      if (value === "read" || value === "draft_write") {
                        setMaxRiskLevel(value);
                      }
                    }}
                  >
                    <SelectTrigger id="grant-risk-select" className="w-full">
                      <SelectValue>{GRANT_RISK_LABEL[maxRiskLevel]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="read">只读 (read)</SelectItem>
                      <SelectItem value="draft_write">草稿写入 (draft_write)</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>

                <Field data-invalid={Boolean(grantFormErrors.rows)}>
                  <FieldLabel htmlFor="grant-rows-input">影响行数上限</FieldLabel>
                  <Input
                    id="grant-rows-input"
                    type="number"
                    min={0}
                    step={1}
                    aria-invalid={Boolean(grantFormErrors.rows)}
                    value={maxAffectedRows}
                    onChange={(e) => {
                      setMaxAffectedRows(e.target.value);
                      if (grantFormErrors.rows) {
                        setGrantFormErrors((prev) => ({ ...prev, rows: undefined }));
                      }
                    }}
                  />
                  {grantFormErrors.rows && <FieldError>{grantFormErrors.rows}</FieldError>}
                </Field>
              </div>

              <Field data-invalid={Boolean(grantFormErrors.ttl)}>
                <FieldLabel htmlFor="grant-ttl-input">有效期（分钟）</FieldLabel>
                <Input
                  id="grant-ttl-input"
                  type="number"
                  min={1}
                  max={MAX_GRANT_TTL_MINUTES}
                  step={1}
                  aria-invalid={Boolean(grantFormErrors.ttl)}
                  value={ttlMinutes}
                  onChange={(e) => {
                    setTtlMinutes(e.target.value);
                    if (grantFormErrors.ttl) {
                      setGrantFormErrors((prev) => ({ ...prev, ttl: undefined }));
                    }
                  }}
                />
                {grantFormErrors.ttl ? (
                  <FieldError>{grantFormErrors.ttl}</FieldError>
                ) : (
                  <FieldDescription>最长支持 7 天（10080 分钟）。</FieldDescription>
                )}
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCreateGrantOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" size="sm" disabled={busyId === "__create_grant__"}>
                {busyId === "__create_grant__" ? "创建中..." : "创建预授权"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(confirmState)}
        onOpenChange={(open) => {
          if (!open) setConfirmState(null);
        }}
        title={confirmState?.title ?? ""}
        description={confirmState?.description ?? ""}
        confirmLabel={confirmState?.confirmLabel ?? "确认"}
        destructive={confirmState?.destructive}
        busy={Boolean(confirmState && busyId === confirmState.busyKey)}
        onConfirm={() => confirmState?.onConfirm()}
      />
    </PanelShell>
  );
}
