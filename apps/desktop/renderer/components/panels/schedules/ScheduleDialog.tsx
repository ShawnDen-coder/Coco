import { Menu } from "@base-ui/react/menu";
import { Popover } from "@base-ui/react/popover";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  History,
  Loader2,
  MoreHorizontal,
  Play,
  Plug,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { findCurrentModel, ModelBrowser } from "@/components/chat/ModelBrowser";
import { PanelEmptyState } from "@/components/PanelLayout";
import { ProviderIcon } from "@/components/ProviderIcon";
import { DataTableSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getErrorMessage } from "@/lib/errors";
import type {
  JobRunSummaryDto,
  JobSummaryDto,
  ModelInfo,
  ScheduleDraft,
  ScheduledModelDto,
  ScheduleTargetModeDto,
  SessionSummary,
  ThinkingLevel,
} from "@/lib/orpc";
import {
  formatDateTime,
  parseScheduledFor,
  RUN_STATUS_LABEL,
  TRIGGER_SOURCE_LABEL,
} from "@/lib/presentation";
import { cn } from "@/lib/utils";
import {
  buildNextRunPreview,
  createInitialFormState,
  createInitialFormStateFromDraft,
  formatShortWeekdayTime,
  formToTrigger,
  REPEAT_MODE_LABEL,
  type RepeatMode,
  type ScheduleFieldError,
  type ScheduleFormState,
  WEEKDAY_OPTIONS,
} from "./schedule-form-helpers";
import { moveTabFocus } from "./schedules-helpers";

type DialogTab = "settings" | "runs";
const DIALOG_TABS: readonly DialogTab[] = ["settings", "runs"];
const REPEAT_OPTIONS: readonly RepeatMode[] = ["daily", "weekly", "interval", "once", "cron"];
const NEW_SESSION_VALUE = "__new_session__";

const DARK_SAFE_SWITCH_CLASS =
  "dark:data-checked:bg-success/85 dark:[&_[data-slot=switch-thumb]]:data-checked:bg-white dark:data-unchecked:bg-muted-foreground/25 dark:[&_[data-slot=switch-thumb]]:data-unchecked:bg-white/75";

export function ScheduleDialog({
  open,
  mode,
  job,
  draft = null,
  sessions,
  models,
  runs,
  loadingRuns,
  loadFailed,
  busyId,
  nowMs,
  onClose,
  onSave,
  onToggleEnabled,
  onTrigger,
  onDelete,
  onOpenRun,
  onRetryRuns,
  onManageProviders,
}: {
  open: boolean;
  mode: "create" | "edit";
  job: JobSummaryDto | null;
  draft?: ScheduleDraft | null;
  sessions: SessionSummary[];
  models: ModelInfo[];
  runs: JobRunSummaryDto[];
  loadingRuns: boolean;
  loadFailed: boolean;
  busyId: string | null;
  nowMs: number;
  onClose: () => void;
  onSave: (input: {
    jobId?: string;
    title: string;
    prompt: string;
    model: ScheduledModelDto | null;
    targetMode: ScheduleTargetModeDto;
    targetSessionId: string | null;
    trigger: JobSummaryDto["trigger"];
    misfirePolicy: JobSummaryDto["misfirePolicy"];
    enabled: boolean;
  }) => Promise<void>;
  onToggleEnabled: (job: JobSummaryDto, nextEnabled: boolean) => Promise<void>;
  onTrigger: (jobId: string) => Promise<boolean>;
  onDelete: (jobId: string) => Promise<void>;
  onOpenRun: (run: JobRunSummaryDto) => void;
  onRetryRuns: () => void;
  onManageProviders?: () => void;
}) {
  const isDraft = draft !== null;
  const isEdit = !isDraft && mode === "edit" && job !== null;
  const [activeTab, setActiveTab] = useState<DialogTab>("settings");
  const [form, setForm] = useState<ScheduleFormState>(() =>
    draft
      ? createInitialFormStateFromDraft(draft, nowMs)
      : createInitialFormState(isEdit ? job : null, nowMs),
  );
  const [fieldError, setFieldError] = useState<ScheduleFieldError | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const tabListRef = useRef<HTMLDivElement | null>(null);

  const configuredModels = useMemo(() => models.filter((m) => m.configured), [models]);
  const selectedModelInfo = useMemo(
    () => (form.model ? findCurrentModel(configuredModels, form.model) : undefined),
    [configuredModels, form.model],
  );
  const availableSessions = useMemo(
    () => sessions.filter((s) => !s.archived && s.messageCount > 0),
    [sessions],
  );
  const missingTargetSession =
    form.targetMode === "existing_session" &&
    Boolean(form.targetSessionId) &&
    !availableSessions.some((s) => s.sessionId === form.targetSessionId);

  const preview = buildNextRunPreview(form, nowMs);
  const isBusy = isEdit && busyId === job.jobId;
  const headerEnabled = isEdit ? job.enabled : form.enabled;
  const displayTitle =
    form.title.trim() ||
    (isEdit ? job.title : draft?.mode === "update" ? "修改定时任务" : "新建定时任务");
  const headerSubtitle = isEdit
    ? job.nextRunAt
      ? `${formatShortWeekdayTime(job.nextRunAt)} 运行`
      : job.trigger.type === "manual"
        ? "仅手动运行"
        : job.enabled
          ? "已结束"
          : "已暂停"
    : (preview?.summary ?? "仅手动运行");

  const updateForm = <K extends keyof ScheduleFormState>(key: K, value: ScheduleFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldError(null);
  };

  const toggleWeekday = (day: number) => {
    setForm((prev) => {
      const exists = prev.weekdays.includes(day);
      const next = exists
        ? prev.weekdays.filter((d) => d !== day)
        : [...prev.weekdays, day].sort((a, b) => a - b);
      return { ...prev, weekdays: next };
    });
    setFieldError(null);
  };

  const handleChooseModel = (m: ModelInfo, thinkingLevel?: ThinkingLevel) => {
    updateForm("model", {
      provider: m.provider,
      modelId: m.modelId,
      connectionId: m.connectionId,
      ...(thinkingLevel ? { thinkingLevel } : {}),
    });
    setModelPickerOpen(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const title = form.title.trim();
    const prompt = form.prompt.trim();
    if (!title) {
      setFieldError({ field: "title", message: "请填写任务标题" });
      return;
    }
    if (!prompt) {
      setFieldError({ field: "prompt", message: "请输入提示词" });
      return;
    }
    if (form.targetMode === "existing_session" && !form.targetSessionId.trim()) {
      setFieldError({ field: "targetSessionId", message: "请选择目标对话" });
      return;
    }
    const converted = formToTrigger(form);
    if (!converted.ok) {
      setFieldError(converted.error);
      return;
    }

    setSaving(true);
    setFieldError(null);
    try {
      const targetJobId = isEdit ? job.jobId : draft?.mode === "update" ? draft.jobId : undefined;
      await onSave({
        ...(targetJobId ? { jobId: targetJobId } : {}),
        title,
        prompt,
        model: form.model,
        targetMode: form.targetMode,
        targetSessionId: form.targetMode === "existing_session" ? form.targetSessionId : null,
        trigger: converted.trigger,
        misfirePolicy: form.misfirePolicy,
        enabled: isEdit ? job.enabled : form.enabled,
      });
    } catch (err) {
      setFieldError({ field: "form", message: getErrorMessage(err, "保存失败，请重试") });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!isEdit || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await onDelete(job.jobId);
      setConfirmDeleteOpen(false);
    } catch (err) {
      setDeleteError(getErrorMessage(err, "删除失败，请重试"));
    } finally {
      setDeleting(false);
    }
  };

  const handleRunNowFromMenu = async () => {
    if (!isEdit || isBusy) return;
    const ok = await onTrigger(job.jobId);
    if (ok) setActiveTab("runs");
  };

  const targetSelectValue =
    form.targetMode === "existing_session" && form.targetSessionId
      ? form.targetSessionId
      : NEW_SESSION_VALUE;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) onClose();
        }}
      >
        <DialogContent
          showCloseButton={false}
          className={cn(
            "flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-[660px]",
            isEdit && "sm:min-h-[560px]",
          )}
        >
          {/* Lody-style modal header */}
          <div className="shrink-0 space-y-2.5 border-b border-border/60 px-6 pt-4 pb-3">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-0.5">
                <p className="text-footnote text-muted-foreground">定时任务</p>
                <DialogTitle className="truncate text-title font-semibold text-foreground">
                  {displayTitle}
                </DialogTitle>
                <p className="truncate text-footnote text-muted-foreground tabular-nums">
                  {headerSubtitle}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2 pt-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-footnote text-muted-foreground whitespace-nowrap">
                    {headerEnabled ? "已启用" : "已暂停"}
                  </span>
                  <Switch
                    size="sm"
                    checked={headerEnabled}
                    disabled={isBusy || saving}
                    aria-label={headerEnabled ? "暂停定时任务" : "启用定时任务"}
                    onCheckedChange={(checked) => {
                      const next = Boolean(checked);
                      if (isEdit) {
                        void onToggleEnabled(job, next);
                      } else {
                        updateForm("enabled", next);
                      }
                    }}
                    className={DARK_SAFE_SWITCH_CLASS}
                  />
                </div>

                {isEdit && (
                  <Menu.Root>
                    <Menu.Trigger
                      aria-label="更多操作"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </Menu.Trigger>
                    <Menu.Portal>
                      <Menu.Positioner side="bottom" align="end" sideOffset={6} className="z-[60]">
                        <Menu.Popup className="coco-glass-popover min-w-[148px] rounded-xl p-1 text-subheadline text-popover-foreground outline-none">
                          <Menu.Item
                            disabled={isBusy}
                            onClick={() => void handleRunNowFromMenu()}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-45"
                          >
                            <Play
                              className="h-3.5 w-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span>立即运行</span>
                          </Menu.Item>
                          <Menu.Separator className="-mx-1 my-1 h-px bg-border/60" />
                          <Menu.Item
                            onClick={() => {
                              setDeleteError(null);
                              setConfirmDeleteOpen(true);
                            }}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-destructive outline-none select-none data-highlighted:bg-destructive/12"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>删除</span>
                          </Menu.Item>
                        </Menu.Popup>
                      </Menu.Positioner>
                    </Menu.Portal>
                  </Menu.Root>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {isEdit && (
              <div
                ref={tabListRef}
                role="tablist"
                aria-label="任务详情视图"
                onKeyDown={(e) => {
                  if (
                    moveTabFocus(e.key, DIALOG_TABS, activeTab, setActiveTab, tabListRef.current)
                  ) {
                    e.preventDefault();
                  }
                }}
                className="inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/35 p-0.5"
              >
                <DialogTabButton
                  active={activeTab === "settings"}
                  label="设置"
                  onClick={() => setActiveTab("settings")}
                />
                <DialogTabButton
                  active={activeTab === "runs"}
                  label="运行记录"
                  onClick={() => setActiveTab("runs")}
                />
              </div>
            )}
          </div>

          {/* Scrollable dialog body */}
          {activeTab === "settings" || !isEdit ? (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 space-y-3 overflow-y-auto px-6 py-3.5">
                {fieldError?.field === "form" && (
                  <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                    <AlertDescription data-text-selectable>{fieldError.message}</AlertDescription>
                  </Alert>
                )}

                {/* Lody-style prompt & model composer card */}
                <div
                  className={cn(
                    "overflow-hidden rounded-xl border bg-muted/20 transition-colors focus-within:border-ring/50",
                    fieldError?.field === "title" || fieldError?.field === "prompt"
                      ? "border-destructive/60"
                      : "border-border/60",
                  )}
                >
                  <input
                    id="schedule-title"
                    type="text"
                    value={form.title}
                    onChange={(e) => updateForm("title", e.target.value)}
                    placeholder="任务标题，如：每周开源 PR 巡检"
                    aria-label="任务标题"
                    aria-invalid={fieldError?.field === "title"}
                    className="w-full bg-transparent px-4 pt-3 pb-1 text-body font-semibold text-foreground placeholder:font-normal placeholder:text-muted-foreground/65 outline-none"
                  />
                  <textarea
                    id="schedule-prompt"
                    value={form.prompt}
                    onChange={(e) => updateForm("prompt", e.target.value)}
                    placeholder="输入希望 Coco 定期执行的提示词…"
                    aria-label="提示词"
                    aria-invalid={fieldError?.field === "prompt"}
                    rows={4}
                    className="max-h-60 min-h-[108px] w-full resize-none bg-transparent px-4 pt-0.5 pb-1.5 text-subheadline leading-relaxed text-foreground/95 placeholder:text-muted-foreground/65 outline-none"
                  />
                  <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
                    <div className="flex min-w-0 items-center gap-1">
                      {configuredModels.length === 0 && onManageProviders ? (
                        <button
                          type="button"
                          onClick={onManageProviders}
                          className="inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-footnote text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground cursor-pointer"
                        >
                          <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>连接模型</span>
                        </button>
                      ) : (
                        <Popover.Root open={modelPickerOpen} onOpenChange={setModelPickerOpen}>
                          <Popover.Trigger
                            type="button"
                            aria-label="选择模型"
                            className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-2 text-footnote text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                          >
                            {selectedModelInfo ? (
                              <ProviderIcon
                                provider={selectedModelInfo.presetId ?? selectedModelInfo.provider}
                                size={14}
                              />
                            ) : (
                              <Sparkles
                                className="h-3.5 w-3.5 text-muted-foreground"
                                aria-hidden="true"
                              />
                            )}
                            <span className="max-w-52 truncate">
                              {selectedModelInfo
                                ? `${selectedModelInfo.label}${form.model?.thinkingLevel ? ` · ${form.model.thinkingLevel}` : ""}`
                                : form.model
                                  ? `${form.model.modelId}（不可用）`
                                  : "默认模型"}
                            </span>
                            <ChevronDown
                              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </Popover.Trigger>
                          <Popover.Portal>
                            <Popover.Positioner
                              side="bottom"
                              align="start"
                              sideOffset={6}
                              className="z-[60]"
                            >
                              <Popover.Popup className="coco-glass-popover max-h-[min(420px,var(--available-height))] w-[500px] max-w-[90vw] overflow-y-auto rounded-xl shadow-lg outline-none">
                                <Popover.Title className="sr-only">选择定时任务模型</Popover.Title>
                                <div className="flex items-center justify-between border-b border-border/60 px-3 py-2">
                                  <span className="text-footnote text-muted-foreground">
                                    指定运行模型，或留空跟随默认设置
                                  </span>
                                  {form.model && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        updateForm("model", null);
                                        setModelPickerOpen(false);
                                      }}
                                      className="rounded-md px-2 py-1 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                                    >
                                      使用默认模型
                                    </button>
                                  )}
                                </div>
                                {configuredModels.length === 0 ? (
                                  <div className="p-4 text-footnote text-muted-foreground">
                                    暂无可用模型，运行时将使用当前默认设置。
                                  </div>
                                ) : (
                                  <ModelBrowser
                                    models={configuredModels}
                                    value={form.model}
                                    onChoose={handleChooseModel}
                                    disabled={saving}
                                  />
                                )}
                              </Popover.Popup>
                            </Popover.Positioner>
                          </Popover.Portal>
                        </Popover.Root>
                      )}
                    </div>

                    {(fieldError?.field === "title" || fieldError?.field === "prompt") && (
                      <p role="alert" className="text-caption text-destructive">
                        {fieldError.message}
                      </p>
                    )}
                  </div>
                </div>

                {/* Lody-style grouped schedule settings card */}
                <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-muted/20">
                  {/* 发送到 */}
                  <FormRow
                    label="发送到"
                    error={
                      fieldError?.field === "targetSessionId"
                        ? fieldError.message
                        : missingTargetSession
                          ? "原目标对话已删除，请重新选择"
                          : undefined
                    }
                  >
                    <Select
                      value={targetSelectValue}
                      onValueChange={(value) => {
                        if (!value || value === NEW_SESSION_VALUE) {
                          setForm((prev) => ({
                            ...prev,
                            targetMode: "new_session",
                            targetSessionId: "",
                          }));
                        } else {
                          setForm((prev) => ({
                            ...prev,
                            targetMode: "existing_session",
                            targetSessionId: String(value),
                          }));
                        }
                        setFieldError(null);
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label="发送到"
                        className="h-8 min-h-8 w-full max-w-[240px] text-footnote"
                      >
                        <SelectValue placeholder="每次新建对话">
                          {(value: string) => {
                            if (!value || value === NEW_SESSION_VALUE) return "每次新建对话";
                            const matched = availableSessions.find((s) => s.sessionId === value);
                            return matched?.title ?? "已删除的对话";
                          }}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent align="end" className="max-w-[300px]">
                        <SelectItem value={NEW_SESSION_VALUE}>每次新建对话</SelectItem>
                        {availableSessions.map((session) => (
                          <SelectItem key={session.sessionId} value={session.sessionId}>
                            <span className="truncate">{session.title}</span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FormRow>

                  {/* 触发 */}
                  <FormRow label="触发">
                    <fieldset
                      aria-label="触发方式"
                      className="inline-flex items-center gap-0.5 rounded-lg border border-border/70 bg-muted/40 p-0.5"
                    >
                      {(["scheduled", "manual"] as const).map((kind) => {
                        const active = form.triggerKind === kind;
                        return (
                          <button
                            key={kind}
                            type="button"
                            aria-pressed={active}
                            onClick={() => updateForm("triggerKind", kind)}
                            className={cn(
                              "inline-flex h-6.5 items-center rounded-md px-3 text-footnote transition-colors cursor-pointer",
                              active
                                ? "coco-glass-active-pill font-medium text-foreground"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {kind === "scheduled" ? "定时" : "手动"}
                          </button>
                        );
                      })}
                    </fieldset>
                  </FormRow>

                  {form.triggerKind === "scheduled" && (
                    <>
                      {/* 重复 */}
                      <FormRow label="重复">
                        <Select
                          value={form.repeatMode}
                          onValueChange={(value) => {
                            if (value) updateForm("repeatMode", value as RepeatMode);
                          }}
                        >
                          <SelectTrigger
                            size="sm"
                            aria-label="重复方式"
                            className="h-8 min-h-8 min-w-[112px] text-footnote"
                          >
                            <SelectValue>{REPEAT_MODE_LABEL[form.repeatMode]}</SelectValue>
                          </SelectTrigger>
                          <SelectContent align="end">
                            {REPEAT_OPTIONS.map((option) => (
                              <SelectItem key={option} value={option}>
                                {REPEAT_MODE_LABEL[option]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormRow>

                      {/* 每周 weekday pills */}
                      {form.repeatMode === "weekly" && (
                        <FormRow
                          label="在"
                          error={fieldError?.field === "weekdays" ? fieldError.message : undefined}
                        >
                          <fieldset
                            aria-label="运行星期"
                            className="flex flex-wrap items-center gap-1.5"
                          >
                            {WEEKDAY_OPTIONS.map((day) => {
                              const active = form.weekdays.includes(day.value);
                              return (
                                <button
                                  key={day.value}
                                  type="button"
                                  aria-pressed={active}
                                  aria-label={day.short}
                                  onClick={() => toggleWeekday(day.value)}
                                  className={cn(
                                    "inline-flex h-7 w-7 items-center justify-center rounded-md text-footnote font-medium transition-colors cursor-pointer",
                                    active
                                      ? "bg-[var(--app-link-bg)] text-[var(--app-link-fg)] ring-1 ring-[var(--app-link-fg)]/25 dark:bg-[var(--app-link-fg)]/90 dark:text-background dark:ring-0"
                                      : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                                  )}
                                >
                                  {day.label}
                                </button>
                              );
                            })}
                          </fieldset>
                        </FormRow>
                      )}

                      {/* 每天 / 每周 time */}
                      {(form.repeatMode === "daily" || form.repeatMode === "weekly") && (
                        <FormRow
                          label="时间"
                          htmlFor="schedule-time-of-day"
                          error={fieldError?.field === "timeOfDay" ? fieldError.message : undefined}
                        >
                          <Input
                            id="schedule-time-of-day"
                            type="time"
                            value={form.timeOfDay}
                            onChange={(e) => updateForm("timeOfDay", e.target.value)}
                            className="h-8 w-auto min-w-[96px] font-mono text-footnote tabular-nums"
                          />
                        </FormRow>
                      )}

                      {/* 间隔 */}
                      {form.repeatMode === "interval" && (
                        <FormRow
                          label="间隔"
                          htmlFor="schedule-interval-value"
                          error={fieldError?.field === "interval" ? fieldError.message : undefined}
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-footnote text-muted-foreground">每</span>
                            <Input
                              id="schedule-interval-value"
                              type="number"
                              min={1}
                              step={1}
                              value={form.intervalValue}
                              onChange={(e) => updateForm("intervalValue", e.target.value)}
                              className="h-8 w-[84px] font-mono text-footnote tabular-nums"
                            />
                            <Select
                              value={form.intervalUnit}
                              onValueChange={(value) => {
                                if (value === "minutes" || value === "hours") {
                                  updateForm("intervalUnit", value);
                                }
                              }}
                            >
                              <SelectTrigger
                                size="sm"
                                aria-label="间隔单位"
                                className="h-8 min-h-8 w-[88px] text-footnote"
                              >
                                <SelectValue>
                                  {form.intervalUnit === "hours" ? "小时" : "分钟"}
                                </SelectValue>
                              </SelectTrigger>
                              <SelectContent align="end">
                                <SelectItem value="minutes">分钟</SelectItem>
                                <SelectItem value="hours">小时</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                        </FormRow>
                      )}

                      {/* 单次 */}
                      {form.repeatMode === "once" && (
                        <FormRow
                          label="时间"
                          htmlFor="schedule-once-at"
                          error={fieldError?.field === "once" ? fieldError.message : undefined}
                        >
                          <Input
                            id="schedule-once-at"
                            type="datetime-local"
                            value={form.onceDateTime}
                            onChange={(e) => updateForm("onceDateTime", e.target.value)}
                            className="h-8 w-[210px] font-mono text-footnote tabular-nums"
                          />
                        </FormRow>
                      )}

                      {/* Cron */}
                      {form.repeatMode === "cron" && (
                        <>
                          <FormRow
                            label="表达式"
                            htmlFor="schedule-cron-expr"
                            error={fieldError?.field === "cron" ? fieldError.message : undefined}
                          >
                            <Input
                              id="schedule-cron-expr"
                              value={form.cronExpr}
                              onChange={(e) => updateForm("cronExpr", e.target.value)}
                              placeholder="*/15 * * * *"
                              className="h-8 w-full max-w-[200px] font-mono text-footnote tabular-nums"
                            />
                          </FormRow>
                          <FormRow label="时区" htmlFor="schedule-timezone">
                            <Input
                              id="schedule-timezone"
                              value={form.timezone}
                              onChange={(e) => updateForm("timezone", e.target.value)}
                              placeholder="Asia/Shanghai"
                              className="h-8 w-full max-w-[200px] font-mono text-footnote"
                            />
                          </FormRow>
                        </>
                      )}
                    </>
                  )}

                  {/* 接下来的运行 */}
                  {preview && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-footnote tabular-nums">
                      <span className="shrink-0 text-muted-foreground">接下来的运行</span>
                      <span className="font-medium text-foreground">{preview.summary}</span>
                      {preview.note && (
                        <span className="text-muted-foreground/75">{preview.note}</span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Footer matching Lody */}
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/60 bg-muted/25 px-6 py-2.5">
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                  取消
                </Button>
                <Button type="submit" variant="primary" size="sm" aria-disabled={saving}>
                  {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {saving ? "保存中…" : "保存定时任务"}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
              {loadFailed && runs.length === 0 ? (
                <PanelEmptyState
                  icon={AlertCircle}
                  title="加载失败"
                  description="检查运行时状态后重试。"
                  action={
                    <Button type="button" variant="secondary" size="sm" onClick={onRetryRuns}>
                      重试
                    </Button>
                  }
                />
              ) : loadingRuns && runs.length === 0 ? (
                <DataTableSkeleton rows={4} />
              ) : runs.length === 0 ? (
                <PanelEmptyState
                  icon={History}
                  title="暂无运行记录"
                  description="运行后结果会显示在这里。"
                />
              ) : (
                <>
                  <p className="px-1 text-footnote text-muted-foreground tabular-nums">
                    共 {runs.length} 条运行记录
                  </p>
                  <div
                    className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border/60 bg-muted/20"
                    data-text-selectable
                  >
                    {runs.map((run) => {
                      const parsed = parseScheduledFor(run.scheduledFor);
                      const displayIso = parsed.iso ?? run.startedAt;
                      const rightTime = displayIso ? formatShortWeekdayTime(displayIso) : "—";
                      const fullTime = displayIso ? formatDateTime(displayIso) : run.scheduledFor;
                      const rowLabel =
                        (run.status === "failed" || run.status === "interrupted_unknown") &&
                        run.errorMessage
                          ? run.errorMessage
                          : job.title;

                      return (
                        <button
                          key={run.runId}
                          type="button"
                          onClick={() => onOpenRun(run)}
                          aria-label={`查看 ${run.runId} 详情`}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/35 cursor-pointer"
                        >
                          <RunStatusIcon status={run.status} />
                          <span
                            className="min-w-0 flex-1 truncate text-subheadline font-medium text-foreground"
                            title={rowLabel}
                          >
                            {rowLabel}
                          </span>
                          {run.triggerSource === "manual" && (
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">
                              {TRIGGER_SOURCE_LABEL.manual}
                            </span>
                          )}
                          <span
                            className="shrink-0 text-footnote text-muted-foreground tabular-nums whitespace-nowrap"
                            title={fullTime}
                          >
                            {rightTime}
                          </span>
                          <ChevronRight
                            className="h-3.5 w-3.5 shrink-0 text-muted-foreground/50"
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <AlertDialog
        open={confirmDeleteOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !deleting) {
            setConfirmDeleteOpen(false);
            setDeleteError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除“{isEdit ? job.title : ""}”？</AlertDialogTitle>
            <AlertDialogDescription>
              将停止后续计划并删除全部历史运行记录，此操作无法撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
              <AlertDescription data-text-selectable>{deleteError}</AlertDescription>
            </Alert>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>保留</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              aria-disabled={deleting}
              onClick={() => void handleConfirmDelete()}
            >
              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {deleting ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function DialogTabButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      tabIndex={active ? 0 : -1}
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "inline-flex h-6.5 items-center rounded-md px-3 text-footnote whitespace-nowrap transition-colors cursor-pointer",
        active
          ? "coco-glass-active-pill font-medium text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

function FormRow({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1 px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="shrink-0 text-footnote text-muted-foreground">
            {label}
          </label>
        ) : (
          <span className="shrink-0 text-footnote text-muted-foreground">{label}</span>
        )}
        <div className="flex min-w-0 justify-end">{children}</div>
      </div>
      {error && (
        <p role="alert" className="text-right text-caption text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function RunStatusIcon({ status }: { status: JobRunSummaryDto["status"] }) {
  const label = RUN_STATUS_LABEL[status];
  if (status === "succeeded") {
    return (
      <span title={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <Check className="h-3.5 w-3.5 text-success" aria-label={label} />
      </span>
    );
  }
  if (status === "failed" || status === "interrupted_unknown") {
    return (
      <span title={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <AlertTriangle className="h-3.5 w-3.5 text-destructive" aria-label={label} />
      </span>
    );
  }
  if (status === "waiting_approval") {
    return (
      <span title={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <Clock className="h-3.5 w-3.5 text-warning" aria-label={label} />
      </span>
    );
  }
  if (status === "running") {
    return (
      <span title={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground/80" aria-label={label} />
      </span>
    );
  }
  return (
    <span title={label} className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
      <Clock className="h-3.5 w-3.5 text-muted-foreground/60" aria-label={label} />
    </span>
  );
}
