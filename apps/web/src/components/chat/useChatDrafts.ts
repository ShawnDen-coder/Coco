import { useCallback, useState } from "react";
import type { AttachmentRef } from "@/lib/orpc";

export type SendMode = "steer" | "follow_up" | "interrupt";

/**
 * Keeps unsent text drafts, uploaded attachments, and send modes isolated per session.
 */
export function useChatDrafts(sessionId: string, defaultSendMode: "steer" | "follow_up") {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [attachmentsBySession, setAttachmentsBySession] = useState<Record<string, AttachmentRef[]>>(
    {},
  );
  const [sendModeBySession, setSendModeBySession] = useState<Record<string, SendMode>>({});

  const input = draftsBySession[sessionId] ?? "";
  const attachments = attachmentsBySession[sessionId] ?? [];
  const sendMode = sendModeBySession[sessionId] ?? defaultSendMode;

  const setInput = useCallback(
    (next: string) => {
      setDraftsBySession((prev) =>
        prev[sessionId] === next ? prev : { ...prev, [sessionId]: next },
      );
    },
    [sessionId],
  );

  const setDraftForSession = useCallback((targetSessionId: string, next: string) => {
    setDraftsBySession((prev) => ({ ...prev, [targetSessionId]: next }));
  }, []);

  const setSessionAttachments = useCallback(
    (targetSessionId: string, updater: (prev: AttachmentRef[]) => AttachmentRef[]) => {
      setAttachmentsBySession((prev) => ({
        ...prev,
        [targetSessionId]: updater(prev[targetSessionId] ?? []),
      }));
    },
    [],
  );

  const setSendMode = useCallback(
    (mode: SendMode) => {
      setSendModeBySession((prev) => ({ ...prev, [sessionId]: mode }));
    },
    [sessionId],
  );

  const consumeSubmitted = useCallback(
    (
      targetSessionId: string,
      submittedText: string,
      submittedAttachmentIds: ReadonlySet<string>,
    ) => {
      setDraftsBySession((prev) =>
        prev[targetSessionId] === submittedText ? { ...prev, [targetSessionId]: "" } : prev,
      );
      if (submittedAttachmentIds.size > 0) {
        setSessionAttachments(targetSessionId, (prev) =>
          prev.filter((a) => !submittedAttachmentIds.has(a.attachmentId)),
        );
      }
    },
    [setSessionAttachments],
  );

  const prependDraft = useCallback((targetSessionId: string, text: string) => {
    setDraftsBySession((prev) => {
      const existing = prev[targetSessionId] ?? "";
      return {
        ...prev,
        [targetSessionId]: existing.trim() ? `${text}\n${existing}` : text,
      };
    });
  }, []);

  return {
    input,
    attachments,
    sendMode,
    setInput,
    setDraftForSession,
    setSessionAttachments,
    setSendMode,
    consumeSubmitted,
    prependDraft,
  };
}
