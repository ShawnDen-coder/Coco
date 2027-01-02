import type { CocoBridge } from "./bridge/index.js";
import type { UserPrincipal } from "./domain/auth.js";
import type { PromptExecutionContext, PromptJobExecutor } from "./domain/scheduler.js";
import { toErrorMessage } from "./errors.js";
import { ThinkingLevelSchema } from "./rpc/types.js";

function ownerPrincipal(ownerActorId: string): UserPrincipal {
  return {
    kind: "user",
    actorId: ownerActorId,
    displayName: "Scheduled Task",
    roles: ["operator"],
    scopes: ["*"],
    authMode: "local",
  };
}

function sameModelSelection(
  current: {
    provider: string;
    modelId: string;
    connectionId?: string;
    thinkingLevel?: string;
  } | null,
  desired: NonNullable<PromptExecutionContext["model"]>,
): boolean {
  if (!current) return false;
  return (
    current.provider === desired.provider &&
    current.modelId === desired.modelId &&
    (desired.connectionId === undefined || current.connectionId === desired.connectionId) &&
    (desired.thinkingLevel === undefined || current.thinkingLevel === desired.thinkingLevel)
  );
}

/**
 * Executes a scheduled prompt job directly through CocoBridge:
 * - creates a new session or validates an existing target session
 * - records `sessionId` on the run BEFORE dispatching so interrupted runs stay traceable
 * - never auto-approves high-risk tools; pauses as `waiting_approval` and marks session unread
 * - never blindly replays on abort/shutdown
 */
export function createScheduledPromptExecutor(
  getBridge: () => CocoBridge | undefined,
): PromptJobExecutor {
  return async (ctx) => {
    const bridge = getBridge();
    if (!bridge) {
      return { status: "failed", errorMessage: "对话运行时未就绪" };
    }
    const prompt = ctx.prompt.trim();
    if (!prompt) {
      return { status: "failed", errorMessage: "请先编辑任务并填写提示词" };
    }

    const actor = ownerPrincipal(ctx.ownerActorId);
    let sessionId: string;

    if (ctx.targetMode === "existing_session") {
      if (!ctx.targetSessionId) {
        return { status: "failed", errorMessage: "未指定目标对话" };
      }
      try {
        bridge.assertSessionAccess(ctx.targetSessionId, actor);
        sessionId = ctx.targetSessionId;
      } catch {
        return { status: "failed", errorMessage: "目标对话已删除或不可访问" };
      }
    } else {
      const created = await bridge.createSession({ title: ctx.title || "定时任务" }, actor);
      sessionId = created.sessionId;
    }

    if (!ctx.recordSession(sessionId)) {
      return { status: "interrupted_unknown", errorMessage: "租约已失效，请打开对话核验" };
    }

    let snapshot: Awaited<ReturnType<CocoBridge["getSnapshotOrLoad"]>>;
    try {
      snapshot = await bridge.getSnapshotOrLoad(sessionId, actor);
    } catch {
      return { status: "failed", errorMessage: "目标对话已删除或无法加载" };
    }

    if (snapshot.status !== "idle") {
      return { status: "failed", errorMessage: "目标对话正在运行中，请稍后重试" };
    }

    if (ctx.model && !sameModelSelection(snapshot.activeModel, ctx.model)) {
      const parsedLevel = ctx.model.thinkingLevel
        ? ThinkingLevelSchema.safeParse(ctx.model.thinkingLevel)
        : null;
      if (parsedLevel && !parsedLevel.success) {
        return { status: "failed", errorMessage: "配置的推理强度无效，请重新选择模型" };
      }
      try {
        await bridge.selectModel(
          {
            sessionId,
            provider: ctx.model.provider,
            modelId: ctx.model.modelId,
            connectionId: ctx.model.connectionId,
            ...(parsedLevel?.success ? { thinkingLevel: parsedLevel.data } : {}),
            confirmConnectionChange: true,
          },
          actor,
        );
      } catch (err) {
        return {
          status: "failed",
          errorMessage: toErrorMessage(err, "指定模型不可用，请重新选择模型"),
        };
      }
    }

    const listenerAbort = new AbortController();
    const onParentAbort = () => listenerAbort.abort();
    ctx.signal.addEventListener("abort", onParentAbort, { once: true });

    let sawRunning = false;
    let capturedError: string | undefined;
    let blockedMessage: string | undefined;
    let resolveDone!: () => void;
    const readyToListen = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });

    const waitForTurn = (async () => {
      const stream = bridge.subscribe(snapshot.lastSeq, listenerAbort.signal, sessionId, actor);
      resolveDone();
      try {
        for await (const event of stream) {
          if (event.sessionId !== sessionId) continue;
          if (event.type === "session_deleted") {
            return { status: "failed" as const, errorMessage: "运行期间目标对话已被删除" };
          }
          if (event.type === "turn_failure" && event.failure) {
            bridge.markSessionUnread(sessionId);
            return { status: "failed" as const, errorMessage: event.failure.message };
          }
          if (event.type === "turn_attention") {
            blockedMessage =
              event.attention?.kind === "blocked" ? event.attention.message : undefined;
          }
          if (event.type === "error") {
            capturedError = event.message;
          }
          if (event.type === "session_status") {
            if (event.status === "running") {
              sawRunning = true;
            } else if (event.status === "waiting_approval") {
              bridge.markSessionUnread(sessionId);
              return {
                status: "waiting_approval" as const,
                errorMessage: "等待在对话中审批高风险操作",
              };
            } else if (event.status === "idle" && sawRunning) {
              bridge.markSessionUnread(sessionId);
              if (capturedError) {
                return { status: "failed" as const, errorMessage: capturedError };
              }
              if (blockedMessage) {
                return { status: "failed" as const, errorMessage: blockedMessage };
              }
              return undefined;
            }
          }
        }
      } catch (err) {
        if (!listenerAbort.signal.aborted) {
          return { status: "failed" as const, errorMessage: toErrorMessage(err) };
        }
      }
      if (ctx.signal.aborted) {
        return {
          status: "interrupted_unknown" as const,
          errorMessage: "运行期间应用停止或租约失效，请打开对话核验",
        };
      }
      return undefined;
    })();

    try {
      await readyToListen;
      await bridge.send(
        {
          sessionId,
          text: prompt,
          mode: "auto",
          capabilities: { genui: "openui" },
          clientRequestId: `schedule:${ctx.runId}`,
        },
        undefined,
        actor,
      );
      return await waitForTurn;
    } catch (err) {
      listenerAbort.abort();
      await waitForTurn.catch(() => {});
      return {
        status: ctx.signal.aborted ? "interrupted_unknown" : "failed",
        errorMessage: toErrorMessage(err, "发送定时提示词失败"),
      };
    } finally {
      listenerAbort.abort();
      ctx.signal.removeEventListener("abort", onParentAbort);
    }
  };
}
