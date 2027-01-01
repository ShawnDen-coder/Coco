import {
  type ActionEvent,
  type ElementNode,
  type OpenUIError,
  type ParseResult,
  Renderer,
} from "@openuidev/react-lang";
import { AlertTriangle, Check, RefreshCw, ShieldAlert, X } from "lucide-react";
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type UiActionStateDto } from "@/lib/orpc";
import type { BlockRendererProps } from "@/renderers/block-types";
import { DiffListView } from "@/renderers/data-views";
import { sharedSurfaceState } from "@/renderers/surface-state";
import { buildAgentAction, buildRpcAction } from "./action-builders";
import { OpenUICardContext, type OpenUICardContextValue } from "./card-context";
import { getActiveOpenUILibrary, getOpenUILibraryVersion, subscribeOpenUILibrary } from "./library";

interface ParsedCardMeta {
  entityUris: string[];
  sourceDataRef?: string;
  expectedPreimageHash?: string;
}

interface PendingApprovalPayload {
  approvalId: string;
  expiresAt?: string;
  targetScope: string;
  riskLevel: string;
  requiredRole: string;
  canonicalArgsHash: string;
  preimageHash?: string | null;
  serverComputedDiff: Array<{
    targetUri: string;
    field: string;
    before: unknown;
    after: unknown;
  }>;
  params?: Record<string, unknown>;
  request?: { entityUris: string[]; expectedPreimageHash?: string };
}

const ASSIGN_AFTER_PAREN_RE = /^\s+([A-Za-z_][A-Za-z0-9_]*\s*=)/;

/**
 * Splits multiple OpenUI Lang assignments packed onto a single line (e.g.
 * `root = Card(...) uv = WeatherUv("深圳")`) while leaving quoted strings intact.
 * Backend storage remains untouched and raw.
 */
export function normalizeOpenUIStatements(raw: string): string {
  if (!raw || (!raw.includes(") ") && !raw.includes(")\t"))) return raw;
  let out = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    out += ch;
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ")") {
      const rest = raw.slice(i + 1);
      if (ASSIGN_AFTER_PAREN_RE.test(rest)) {
        out += "\n";
        while (i + 1 < raw.length && (raw[i + 1] === " " || raw[i + 1] === "\t")) {
          i += 1;
        }
      }
    }
  }
  return out;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function extractCardMeta(result: ParseResult | null): ParsedCardMeta {
  const root = result?.root as ElementNode | null | undefined;
  const props = root?.props as Record<string, unknown> | undefined;
  if (!props) return { entityUris: [] };
  return {
    entityUris: readStringArray(props.entityUris),
    sourceDataRef: typeof props.sourceDataRef === "string" ? props.sourceDataRef : undefined,
    expectedPreimageHash:
      typeof props.expectedPreimageHash === "string" ? props.expectedPreimageHash : undefined,
  };
}

function isPendingApprovalPayload(value: unknown): value is PendingApprovalPayload {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.approvalId === "string" &&
    typeof candidate.targetScope === "string" &&
    typeof candidate.canonicalArgsHash === "string" &&
    Array.isArray(candidate.serverComputedDiff)
  );
}

/**
 * Host-governed OpenUI Lang block renderer built on `@openuidev/react-lang`.
 * Adds Card-Bound Context (`entityUris`, `sourceDataRef`, `expectedPreimageHash`),
 * Revision-safe `SurfaceStateStore` persistence, server-computed approval diffs,
 * stale/expired read-only locking, and read-only verification for `unknown` outcomes.
 */
export function OpenUIBlock({
  code,
  closed,
  messageId,
  blockIndex,
  sessionId = "",
  isTurnStreaming = false,
  actionStates = {},
  invalidatedEntities = {},
  onAction,
}: BlockRendererProps) {
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  const activeLibrary = useMemo(() => {
    void libraryVersion;
    return getActiveOpenUILibrary();
  }, [libraryVersion]);
  const cardId = `${messageId}:${blockIndex}`;
  const stateKey = `${sessionId || "default"}:${cardId}`;
  const [meta, setMeta] = useState<ParsedCardMeta>({ entityUris: [] });
  const [expired, setExpired] = useState(false);
  const [parseErrors, setParseErrors] = useState<OpenUIError[]>([]);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [, setStateVersion] = useState(0);
  const submittedParamsRef = useRef<Map<string, Record<string, unknown>>>(new Map());
  const resolvedApprovalsRef = useRef<Set<string>>(new Set());

  const isTargetStale = useCallback(
    (uris: string[], expected?: string) =>
      uris.some((uri) => {
        const info = invalidatedEntities[uri];
        return !!info && (!expected || info.newPreimageHash !== expected);
      }),
    [invalidatedEntities],
  );
  const stale = isTargetStale(meta.entityUris, meta.expectedPreimageHash);

  const markExpired = useCallback(() => {
    setExpired(true);
  }, []);

  const getField = useCallback(
    (name: string) => sharedSurfaceState.get(stateKey, name),
    [stateKey],
  );

  const setField = useCallback(
    (name: string, value: unknown) => {
      sharedSurfaceState.set(stateKey, name, value);
      setStateVersion((v) => v + 1);
    },
    [stateKey],
  );

  const declareField = useCallback(
    (name: string, initialValue: unknown) => {
      sharedSurfaceState.declare(stateKey, name, initialValue);
    },
    [stateKey],
  );

  const getDirtyFields = useCallback(
    () => sharedSurfaceState.getDirtySnapshot(stateKey),
    [stateKey],
  );

  const handleParseResult = useCallback((result: ParseResult | null) => {
    const next = extractCardMeta(result);
    setMeta((prev) => {
      if (
        prev.sourceDataRef === next.sourceDataRef &&
        prev.expectedPreimageHash === next.expectedPreimageHash &&
        prev.entityUris.join("|") === next.entityUris.join("|")
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  const handleStateUpdate = useCallback(
    (state: Record<string, unknown>) => {
      sharedSurfaceState.hydrate(stateKey, state);
    },
    [stateKey],
  );

  const handleRendererAction = useCallback(
    (event: ActionEvent) => {
      const params =
        event.params && typeof event.params === "object"
          ? (event.params as Record<string, unknown>)
          : undefined;
      const actionType = typeof params?.actionType === "string" ? params.actionType : event.type;
      const label =
        typeof params?.label === "string" ? params.label : event.humanFriendlyMessage || actionType;

      const fields = {
        actionType,
        label,
        params:
          params?.params && typeof params.params === "object"
            ? (params.params as Record<string, unknown>)
            : undefined,
      };
      const dirty = sharedSurfaceState.getDirtySnapshot(stateKey);
      if (event.type === "coco_agent") {
        onAction(buildAgentAction(cardId, fields, dirty));
      } else if (event.type === "coco_rpc") {
        const action = buildRpcAction(
          {
            cardId,
            closed,
            isTargetStale,
            stale,
            expired,
            entityUris: meta.entityUris,
            expectedPreimageHash: meta.expectedPreimageHash,
          },
          {
            ...fields,
            actionId: typeof params?.actionId === "string" ? params.actionId : undefined,
            operationId: typeof params?.operationId === "string" ? params.operationId : undefined,
            targetScope: typeof params?.targetScope === "string" ? params.targetScope : undefined,
            entityUris: readStringArray(params?.entityUris),
            expectedPreimageHash:
              typeof params?.expectedPreimageHash === "string"
                ? params.expectedPreimageHash
                : undefined,
            isWrite: params?.isWrite !== false,
          },
          dirty,
        );
        submittedParamsRef.current.set(action.actionId, action.params);
        onAction(action);
      }
    },
    [
      cardId,
      closed,
      expired,
      isTargetStale,
      meta.entityUris,
      meta.expectedPreimageHash,
      onAction,
      stale,
      stateKey,
    ],
  );

  const cardActions = useMemo(
    () =>
      Object.values(actionStates).filter(
        (item) => item.cardId === cardId || item.actionId.startsWith(`${cardId}:`),
      ),
    [actionStates, cardId],
  );

  const approvalActions = cardActions.filter(
    (item) => item.status === "needs_approval" && isPendingApprovalPayload(item.result),
  );
  const conflictActions = cardActions.filter((item) => item.status === "conflict");
  const unknownActions = cardActions.filter((item) => item.status === "unknown");

  const handleResolveApproval = async (
    actionState: UiActionStateDto,
    payload: PendingApprovalPayload,
    decision: "approve" | "deny",
  ) => {
    if (
      decision === "approve" &&
      payload.expiresAt &&
      Date.parse(payload.expiresAt) <= Date.now()
    ) {
      setPanelError("审批已过期，请重新提交。");
      return;
    }
    setPanelError(null);
    setBusyActionId(actionState.actionId);
    try {
      const alreadyApproved =
        decision === "approve" && resolvedApprovalsRef.current.has(payload.approvalId);
      if (!alreadyApproved) {
        await orpc.approval.resolve({
          approvalId: payload.approvalId,
          targetScope: payload.targetScope,
          decision,
          expectedCanonicalArgsHash: payload.canonicalArgsHash,
        });
        if (decision === "approve") {
          resolvedApprovalsRef.current.add(payload.approvalId);
        }
      }
      if (decision === "approve") {
        // Replay exact server-captured (or in-memory submitted) params so canonicalArgsHash matches.
        const replayParams =
          payload.params && typeof payload.params === "object"
            ? payload.params
            : (submittedParamsRef.current.get(actionState.actionId) ?? {});
        onAction({
          layer: "rpc",
          type: "action.runUi",
          actionId: actionState.actionId,
          cardId,
          operationId: actionState.operationId ?? actionState.actionType,
          targetScope: payload.targetScope,
          entityUris: payload.request?.entityUris ?? actionState.entityUris ?? meta.entityUris,
          expectedPreimageHash: payload.request
            ? payload.request.expectedPreimageHash
            : (actionState.expectedPreimageHash ?? payload.preimageHash ?? undefined),
          approvalId: payload.approvalId,
          isWrite: true,
          cardClosed: true,
          cardStale: false,
          cardExpired: false,
          params: replayParams,
        });
      }
    } catch (err) {
      setPanelError(getErrorMessage(err, "提交审批失败"));
    } finally {
      setBusyActionId(null);
    }
  };

  const handleVerifyUnknown = async (actionState: UiActionStateDto) => {
    if (!sessionId) return;
    setPanelError(null);
    setBusyActionId(actionState.actionId);
    try {
      await orpc.action.verifyUi({
        sessionId,
        actionId: actionState.actionId,
      });
    } catch (err) {
      setPanelError(getErrorMessage(err, "只读核实失败"));
    } finally {
      setBusyActionId(null);
    }
  };

  const ctxValue: OpenUICardContextValue = useMemo(
    () => ({
      cardId,
      sessionId,
      closed,
      isStreaming: !closed || isTurnStreaming,
      entityUris: meta.entityUris,
      sourceDataRef: meta.sourceDataRef,
      expectedPreimageHash: meta.expectedPreimageHash,
      stale,
      isTargetStale,
      expired,
      actionStates,
      markExpired,
      getField,
      setField,
      declareField,
      getDirtyFields,
      dispatchAction: onAction,
    }),
    [
      actionStates,
      cardId,
      closed,
      declareField,
      expired,
      getDirtyFields,
      getField,
      isTurnStreaming,
      isTargetStale,
      markExpired,
      meta.entityUris,
      meta.expectedPreimageHash,
      meta.sourceDataRef,
      onAction,
      sessionId,
      setField,
      stale,
    ],
  );

  const normalizedCode = useMemo(() => normalizeOpenUIStatements(code), [code]);

  return (
    <OpenUICardContext.Provider value={ctxValue}>
      <div className="space-y-2">
        <Renderer
          response={normalizedCode}
          library={activeLibrary}
          isStreaming={!closed || isTurnStreaming}
          initialState={sharedSurfaceState.getSnapshot(stateKey)}
          onStateUpdate={handleStateUpdate}
          onParseResult={handleParseResult}
          onAction={handleRendererAction}
          onError={setParseErrors}
        />

        {(stale || expired) && (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-footnote text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">
              {expired
                ? "关联数据快照已过期，当前卡片已转为只读。"
                : "关联数据已被更新，当前卡片已锁定为只读以防覆盖新数据。"}
            </span>
          </div>
        )}

        {approvalActions.map((item) => {
          const payload = item.result as PendingApprovalPayload;
          const busy = busyActionId === item.actionId;
          const invalid =
            stale ||
            expired ||
            isTargetStale(
              [...(item.entityUris ?? []), ...(payload.request?.entityUris ?? [])],
              item.expectedPreimageHash ?? payload.preimageHash ?? undefined,
            );
          return (
            <div
              key={item.actionId}
              className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-3 text-footnote"
            >
              <div className="mb-2 flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-200">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  本地核验改动清单（{payload.riskLevel} · 需 {payload.requiredRole} 确认）
                </span>
              </div>
              <div className="mb-2">
                <DiffListView
                  title="字段变更明细"
                  hash={payload.preimageHash ?? undefined}
                  rows={payload.serverComputedDiff.map((entry) => ({
                    targetUri: entry.targetUri,
                    field: `${entry.targetUri} · ${entry.field}`,
                    before: entry.before,
                    after: entry.after,
                  }))}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-caption text-muted-foreground">
                  argsHash: {payload.canonicalArgsHash.slice(0, 12)}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleResolveApproval(item, payload, "deny")}
                    className="h-7 px-2.5 text-footnote"
                  >
                    <X className="h-3 w-3" />
                    取消
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    disabled={busy || invalid}
                    onClick={() => void handleResolveApproval(item, payload, "approve")}
                    className="h-7 px-2.5 text-footnote"
                  >
                    <Check className="h-3 w-3" />
                    确认执行
                  </Button>
                </div>
              </div>
            </div>
          );
        })}

        {conflictActions.map((item) => (
          <div
            key={item.actionId}
            className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-footnote text-amber-800 dark:text-amber-200"
          >
            版本冲突：数据在卡片生成后已被修改，本次写入已拒绝以防覆盖。
          </div>
        ))}

        {unknownActions.map((item) => {
          const detail = item.result as { recoveryHint?: string; error?: string } | null;
          return (
            <div
              key={item.actionId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-footnote text-amber-800 dark:text-amber-200"
            >
              <span className="min-w-0 flex-1">
                执行结果不确定，已禁止自动重试。
                {detail?.recoveryHint ? ` ${detail.recoveryHint}` : ""}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busyActionId === item.actionId || !sessionId}
                onClick={() => void handleVerifyUnknown(item)}
                className="h-7 shrink-0 border-amber-500/40 px-2.5 text-caption"
              >
                <RefreshCw className="h-3 w-3" />
                只读核实
              </Button>
            </div>
          );
        })}

        {panelError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-caption text-red-700 dark:text-red-300">
            {panelError}
          </div>
        )}

        {closed && parseErrors.length > 0 && (
          <details className="rounded-lg border border-border/70 bg-muted/30 px-3 py-1.5 text-caption text-muted-foreground">
            <summary className="cursor-pointer">OpenUI 解析提示（{parseErrors.length}）</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 font-mono">
              {parseErrors.map((err) => (
                <li key={`${err.code}:${err.message}`}>
                  {err.code}: {err.message}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </OpenUICardContext.Provider>
  );
}

export default OpenUIBlock;
