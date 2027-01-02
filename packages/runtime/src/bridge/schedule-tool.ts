import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { z } from "zod";
import type { AuditLogger } from "../domain/audit.js";
import { computeCanonicalArgsHash, sanitizeInline } from "../domain/canonical.js";
import { validateTrigger } from "../domain/cron.js";
import type { HeadlessUiBridge } from "../domain/pi-ui-bridge.js";
import type { JobSummary, Scheduler } from "../domain/scheduler.js";
import { AppError, toErrorMessage } from "../errors.js";
import {
  type CanonicalUri,
  type DiffEntry,
  type ScheduleDraft,
  type ScheduleTargetMode,
  ScheduleTargetModeSchema,
  type ScheduleTrigger,
  ScheduleTriggerSchema,
} from "../types/primitives.js";

export const SCHEDULE_LIST = "schedule_list";
export const SCHEDULE_CHANGE = "schedule_change";

const PROMPT_PREVIEW_LEN = 240;

const ScheduleChangeInputSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"),
    title: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(20_000),
    trigger: ScheduleTriggerSchema,
    targetMode: ScheduleTargetModeSchema.default("new_session"),
    targetSessionId: z.string().trim().min(1).optional(),
    enabled: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("update"),
    jobId: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(120).optional(),
    prompt: z.string().trim().min(1).max(20_000).optional(),
    trigger: ScheduleTriggerSchema.optional(),
    targetMode: ScheduleTargetModeSchema.optional(),
    targetSessionId: z.string().trim().min(1).nullable().optional(),
    enabled: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("set_enabled"),
    jobId: z.string().trim().min(1).max(120),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal("delete"),
    jobId: z.string().trim().min(1).max(120),
  }),
]);

type ScheduleChangeInput = z.infer<typeof ScheduleChangeInputSchema>;

export interface ScheduleToolOptions {
  scheduler: Scheduler;
  uiBridge?: HeadlessUiBridge;
  audit?: AuditLogger;
  sessionId: string;
  ownerActorId: string;
  getTimezone?: () => string;
}

function localTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function formatTriggerSummary(trigger: ScheduleTrigger): string {
  switch (trigger.type) {
    case "manual":
      return "仅手动";
    case "once":
      return `单次 (${trigger.runAt})`;
    case "interval": {
      const minutes = Math.round(trigger.everyMs / 60_000);
      if (minutes >= 60 && minutes % 60 === 0) return `每 ${minutes / 60} 小时`;
      if (minutes >= 1 && trigger.everyMs % 60_000 === 0) return `每 ${minutes} 分钟`;
      return `每 ${Math.round(trigger.everyMs / 1000)} 秒`;
    }
    case "cron":
      return `Cron ${trigger.expr} (${trigger.timezone})`;
  }
}

function formatTargetSummary(
  targetMode: ScheduleTargetMode,
  targetSessionId: string | null | undefined,
  currentSessionId: string,
): string {
  if (targetMode === "existing_session") {
    if (targetSessionId === currentSessionId) return "当前对话";
    return targetSessionId ? `指定对话 (${targetSessionId})` : "指定对话";
  }
  return "每次新建对话";
}

function rejectResult(text: string) {
  return {
    content: [{ type: "text" as const, text }],
    details: { outcome: "rejected" as const },
  };
}

function jsonResult(
  data: Record<string, unknown>,
  outcome: "confirmed" | "rejected" = "confirmed",
) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
    details: { outcome, ...data },
  };
}

function jobToUri(jobId: string): CanonicalUri {
  return `coco:schedule:job/${jobId}`;
}

function serializeJobSummary(job: JobSummary) {
  return {
    jobId: job.jobId,
    title: job.title,
    promptPreview: sanitizeInline(job.prompt, PROMPT_PREVIEW_LEN),
    enabled: job.enabled,
    trigger: job.trigger,
    triggerSummary: formatTriggerSummary(job.trigger),
    targetMode: job.targetMode,
    targetSessionId: job.targetSessionId,
    nextRunAt: job.nextRunAt,
    lastSuccessAt: job.lastSuccessAt,
    consecutiveFailures: job.consecutiveFailures,
  };
}

function buildUpdateDiff(
  existing: JobSummary,
  next: {
    title: string;
    prompt: string;
    trigger: ScheduleTrigger;
    targetMode: ScheduleTargetMode;
    targetSessionId: string | null;
    enabled: boolean;
  },
): DiffEntry[] {
  const targetUri = jobToUri(existing.jobId);
  const diffs: DiffEntry[] = [];
  if (existing.title !== next.title) {
    diffs.push({ targetUri, field: "title", before: existing.title, after: next.title });
  }
  if (existing.prompt !== next.prompt) {
    diffs.push({
      targetUri,
      field: "prompt",
      before: sanitizeInline(existing.prompt, 120),
      after: sanitizeInline(next.prompt, 120),
    });
  }
  if (JSON.stringify(existing.trigger) !== JSON.stringify(next.trigger)) {
    diffs.push({
      targetUri,
      field: "trigger",
      before: formatTriggerSummary(existing.trigger),
      after: formatTriggerSummary(next.trigger),
    });
  }
  if (
    existing.targetMode !== next.targetMode ||
    existing.targetSessionId !== next.targetSessionId
  ) {
    diffs.push({
      targetUri,
      field: "target",
      before: existing.targetSessionId ?? existing.targetMode,
      after: next.targetSessionId ?? next.targetMode,
    });
  }
  if (existing.enabled !== next.enabled) {
    diffs.push({ targetUri, field: "enabled", before: existing.enabled, after: next.enabled });
  }
  return diffs;
}

export function scheduleListTool(options: Pick<ScheduleToolOptions, "scheduler">): ToolDefinition {
  return {
    name: SCHEDULE_LIST,
    label: "List scheduled tasks",
    description:
      "List Coco's built-in scheduled prompt tasks (left sidebar: 定时任务). Read-only. Use before updating, pausing, or deleting an existing task.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    } as ToolDefinition["parameters"],
    async execute() {
      const jobs = options.scheduler.listJobs().map(serializeJobSummary);
      return jsonResult({
        count: jobs.length,
        jobs,
      });
    },
  };
}

export function scheduleChangeTool(options: ScheduleToolOptions): ToolDefinition {
  const tz = () => options.getTimezone?.() ?? localTimezone();

  return {
    name: SCHEDULE_CHANGE,
    label: "Manage scheduled tasks",
    description:
      "Create, update, enable/pause, or delete Coco's built-in scheduled prompt tasks (left sidebar: 定时任务). Every change always requires user approval via confirmation card. For cron triggers use 5-field expressions with an IANA timezone (default local timezone).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["create", "update", "set_enabled", "delete"],
        },
        jobId: {
          type: "string",
          description: "Required for update, set_enabled, and delete.",
        },
        title: {
          type: "string",
          description: "Short human-readable task title (required for create).",
        },
        prompt: {
          type: "string",
          description:
            "The prompt Coco will run on each scheduled execution (required for create).",
        },
        trigger: {
          type: "object",
          description:
            'Schedule trigger: { type: "manual" } | { type: "once", runAt: ISO } | { type: "interval", everyMs: number } | { type: "cron", expr: "0 9 * * 1", timezone: "Asia/Shanghai" }.',
        },
        targetMode: {
          type: "string",
          enum: ["new_session", "existing_session"],
          description:
            'Where scheduled results go. Defaults to "new_session". Use "existing_session" only when the user wants replies sent into a specific or current chat.',
        },
        targetSessionId: {
          type: "string",
          description:
            'Target session ID when targetMode is "existing_session". Omit on create with existing_session to use the current chat.',
        },
        enabled: {
          type: "boolean",
          description: "Whether the task is enabled (required for set_enabled).",
        },
      },
      required: ["action"],
      additionalProperties: false,
    } as ToolDefinition["parameters"],
    async execute(_toolCallId, rawParams, signal) {
      const parsed = ScheduleChangeInputSchema.safeParse(rawParams);
      if (!parsed.success) {
        return rejectResult(
          `Invalid schedule_change input: ${parsed.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ")}`,
        );
      }

      const input: ScheduleChangeInput = parsed.data;
      const existing =
        input.action === "create"
          ? undefined
          : options.scheduler.listJobs().find((j) => j.jobId === input.jobId);

      if (input.action !== "create" && !existing) {
        return rejectResult(`未找到定时任务：${input.jobId}`);
      }

      // Normalize and validate BEFORE asking the user for approval.
      let approvalTitle: string;
      let approvalMessage: string;
      let riskLevel: "draft_write" | "destructive" = "draft_write";
      let diffs: DiffEntry[] = [];
      let entityUris: CanonicalUri[] = [];
      let scheduleDraft: ScheduleDraft | undefined;
      let normalizedCreateOrUpdate:
        | {
            jobId?: string;
            title: string;
            prompt: string;
            trigger: ScheduleTrigger;
            targetMode: ScheduleTargetMode;
            targetSessionId: string | null;
            enabled: boolean;
          }
        | undefined;

      if (input.action === "create") {
        const trigger: ScheduleTrigger =
          input.trigger.type === "cron"
            ? { ...input.trigger, timezone: input.trigger.timezone.trim() || tz() }
            : input.trigger;
        try {
          validateTrigger(trigger);
        } catch (err) {
          return rejectResult(toErrorMessage(err, "触发规则无效"));
        }
        const targetMode: ScheduleTargetMode = input.targetMode;
        const targetSessionId =
          targetMode === "existing_session"
            ? input.targetSessionId?.trim() || options.sessionId
            : null;
        const enabled = input.enabled !== false;
        normalizedCreateOrUpdate = {
          title: input.title,
          prompt: input.prompt,
          trigger,
          targetMode,
          targetSessionId,
          enabled,
        };
        scheduleDraft = {
          mode: "create",
          title: input.title,
          prompt: input.prompt,
          model: null,
          targetMode,
          targetSessionId,
          trigger,
          enabled,
        };
        approvalTitle = `创建定时任务：${sanitizeInline(input.title, 80)}`;
        approvalMessage = [
          `规则：${formatTriggerSummary(trigger)}`,
          `发送到：${formatTargetSummary(targetMode, targetSessionId, options.sessionId)}`,
          `状态：${enabled ? "启用" : "创建后暂停"}`,
          `提示词：${sanitizeInline(input.prompt, 320)}`,
        ].join("\n");
      } else if (input.action === "update" && existing) {
        const triggerRaw = input.trigger ?? existing.trigger;
        const trigger: ScheduleTrigger =
          triggerRaw.type === "cron"
            ? { ...triggerRaw, timezone: triggerRaw.timezone.trim() || tz() }
            : triggerRaw;
        try {
          validateTrigger(trigger);
        } catch (err) {
          return rejectResult(toErrorMessage(err, "触发规则无效"));
        }
        const targetMode: ScheduleTargetMode = input.targetMode ?? existing.targetMode;
        const targetSessionId =
          targetMode === "existing_session"
            ? input.targetSessionId === undefined
              ? existing.targetSessionId || options.sessionId
              : input.targetSessionId
            : null;
        if (targetMode === "existing_session" && !targetSessionId) {
          return rejectResult("targetMode 为 existing_session 时必须提供 targetSessionId");
        }
        const next = {
          jobId: existing.jobId,
          title: input.title ?? existing.title,
          prompt: input.prompt ?? existing.prompt,
          trigger,
          targetMode,
          targetSessionId,
          enabled: input.enabled ?? existing.enabled,
        };
        diffs = buildUpdateDiff(existing, next);
        if (diffs.length === 0) {
          return jsonResult({
            unchanged: true,
            job: serializeJobSummary(existing),
            note: "任务配置未发生变化。",
          });
        }
        normalizedCreateOrUpdate = next;
        scheduleDraft = {
          mode: "update",
          jobId: existing.jobId,
          title: next.title,
          prompt: next.prompt,
          model: existing.model,
          targetMode: next.targetMode,
          targetSessionId: next.targetSessionId,
          trigger: next.trigger,
          enabled: next.enabled,
        };
        entityUris = [jobToUri(existing.jobId)];
        approvalTitle = `修改定时任务：${sanitizeInline(existing.title, 80)}`;
        approvalMessage = [
          `规则：${formatTriggerSummary(next.trigger)}`,
          `发送到：${formatTargetSummary(next.targetMode, next.targetSessionId, options.sessionId)}`,
        ].join("\n");
      } else if (input.action === "set_enabled" && existing) {
        entityUris = [jobToUri(existing.jobId)];
        approvalTitle = `${input.enabled ? "启用" : "暂停"}定时任务：${sanitizeInline(existing.title, 80)}`;
        approvalMessage = `规则：${formatTriggerSummary(existing.trigger)}`;
        diffs = [
          {
            targetUri: jobToUri(existing.jobId),
            field: "enabled",
            before: existing.enabled,
            after: input.enabled,
          },
        ];
      } else if (input.action === "delete" && existing) {
        entityUris = [jobToUri(existing.jobId)];
        riskLevel = "destructive";
        approvalTitle = `删除定时任务：${sanitizeInline(existing.title, 80)}`;
        approvalMessage = "将停止后续计划并删除全部历史运行记录，无法撤销。";
      } else {
        return rejectResult("不支持的操作");
      }

      if (!options.uiBridge?.confirmWithId) {
        return rejectResult("当前环境无法发起审批确认，已阻止修改定时任务。");
      }

      const approval = await options.uiBridge.confirmWithId({
        kind: "schedule_change",
        title: approvalTitle,
        message: approvalMessage,
        targetScope: "scheduler",
        sessionId: options.sessionId,
        requesterActorId: `agent:${options.sessionId}`,
        ownerActorId: options.ownerActorId,
        riskLevel,
        entityUris,
        canonicalArgsHash: computeCanonicalArgsHash(normalizedCreateOrUpdate ?? input),
        serverComputedDiff: diffs,
        ...(scheduleDraft ? { scheduleDraft } : {}),
        signal,
      });

      if (!approval.approved) {
        return rejectResult("用户未批准该定时任务变更，未做任何修改。");
      }

      if (approval.appliedJobId) {
        const saved = options.scheduler.listJobs().find((j) => j.jobId === approval.appliedJobId);
        if (saved) {
          return jsonResult({
            action: input.action,
            editedInDialog: true,
            job: serializeJobSummary(saved),
            note: "用户已在编辑窗口中确认并保存定时任务，可在左侧边栏「定时任务」查看与管理。",
          });
        }
      }

      try {
        if ((input.action === "create" || input.action === "update") && normalizedCreateOrUpdate) {
          const saved = options.scheduler.upsertJob({
            ...normalizedCreateOrUpdate,
            model: existing?.model ?? null,
            ownerActorId: existing?.ownerActorId ?? options.ownerActorId,
            misfirePolicy: existing?.misfirePolicy ?? "skip",
            staleAfterMs: existing?.staleAfterMs,
          });
          options.audit?.record({
            actorId: options.ownerActorId,
            ownerActorId: saved.ownerActorId,
            action: input.action === "create" ? "scheduler.agent_create" : "scheduler.agent_update",
            targetUri: jobToUri(saved.jobId),
            outcome: "ok",
            sessionId: options.sessionId,
            approvalId: approval.approvalId,
            detail: { title: saved.title, trigger: saved.trigger, targetMode: saved.targetMode },
          });
          return jsonResult({
            action: input.action,
            job: serializeJobSummary(saved),
            note: "已保存定时任务，可在左侧边栏「定时任务」查看与管理。",
          });
        }

        if (input.action === "set_enabled" && existing) {
          const updated = options.scheduler.setEnabled(existing.jobId, input.enabled);
          options.audit?.record({
            actorId: options.ownerActorId,
            ownerActorId: updated.ownerActorId,
            action: "scheduler.agent_setEnabled",
            targetUri: jobToUri(updated.jobId),
            outcome: "ok",
            sessionId: options.sessionId,
            approvalId: approval.approvalId,
            detail: { enabled: input.enabled },
          });
          return jsonResult({
            action: "set_enabled",
            job: serializeJobSummary(updated),
            note: input.enabled ? "已启用定时任务。" : "已暂停定时任务。",
          });
        }

        if (input.action === "delete" && existing) {
          const deleted = options.scheduler.deleteJob(existing.jobId);
          options.audit?.record({
            actorId: options.ownerActorId,
            ownerActorId: deleted.ownerActorId,
            action: "scheduler.agent_delete",
            targetUri: jobToUri(deleted.jobId),
            outcome: "ok",
            sessionId: options.sessionId,
            approvalId: approval.approvalId,
            detail: { title: deleted.title },
          });
          return jsonResult({
            action: "delete",
            deletedJobId: deleted.jobId,
            title: deleted.title,
            note: "已删除定时任务及其历史运行记录。",
          });
        }

        return rejectResult("不支持的操作");
      } catch (err) {
        const message =
          err instanceof AppError ? err.message : toErrorMessage(err, "修改定时任务失败");
        return rejectResult(message);
      }
    },
  };
}
