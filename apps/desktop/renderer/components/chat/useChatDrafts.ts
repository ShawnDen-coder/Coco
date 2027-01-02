import { useCallback, useState } from "react";
import { MAX_QUOTES_PER_DRAFT, readSessionQuotes, writeSessionQuotes } from "@/lib/message-quotes";
import type { AttachmentRef, MessageQuote } from "@/lib/orpc";

export type SendMode = "steer" | "follow_up" | "interrupt";

/**
 * Keeps unsent text drafts, uploaded attachments, message quotes, send modes,
 * and failed-send recovery text isolated per session.
 */
export function useChatDrafts(sessionId: string, defaultSendMode: "steer" | "follow_up") {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, string>>({});
  const [attachmentsBySession, setAttachmentsBySession] = useState<Record<string, AttachmentRef[]>>(
    {},
  );
  const [quotesBySession, setQuotesBySession] = useState<Record<string, MessageQuote[]>>({});
  const [sendModeBySession, setSendModeBySession] = useState<Record<string, SendMode>>({});
  const [editingQueuedBySession, setEditingQueuedBySession] = useState<
    Record<string, string | null>
  >({});

  const input = draftsBySession[sessionId] ?? "";
  const attachments = attachmentsBySession[sessionId] ?? [];
  const quotes = quotesBySession[sessionId] ?? readSessionQuotes(sessionId);
  const sendMode = sendModeBySession[sessionId] ?? defaultSendMode;
  const editingQueuedId = editingQueuedBySession[sessionId] ?? null;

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

  const setSessionQuotes = useCallback(
    (targetSessionId: string, updater: (prev: MessageQuote[]) => MessageQuote[]) => {
      setQuotesBySession((prev) => {
        const current = prev[targetSessionId] ?? readSessionQuotes(targetSessionId);
        const next = updater(current).slice(0, MAX_QUOTES_PER_DRAFT);
        writeSessionQuotes(targetSessionId, next);
        return { ...prev, [targetSessionId]: next };
      });
    },
    [],
  );

  const addQuote = useCallback(
    (targetSessionId: string, quote: MessageQuote) => {
      setSessionQuotes(targetSessionId, (prev) =>
        prev.some((q) => q.sourceMessageId === quote.sourceMessageId && q.text === quote.text)
          ? prev
          : [...prev, quote],
      );
    },
    [setSessionQuotes],
  );

  const removeQuote = useCallback(
    (quoteId: string) => {
      setSessionQuotes(sessionId, (prev) => prev.filter((q) => q.id !== quoteId));
    },
    [sessionId, setSessionQuotes],
  );

  const setSendMode = useCallback(
    (mode: SendMode) => {
      setSendModeBySession((prev) => ({ ...prev, [sessionId]: mode }));
    },
    [sessionId],
  );

  const setEditingQueuedId = useCallback((targetSessionId: string, itemId: string | null) => {
    setEditingQueuedBySession((prev) => ({ ...prev, [targetSessionId]: itemId }));
  }, []);

  const consumeSubmitted = useCallback(
    (
      targetSessionId: string,
      submittedText: string,
      submittedAttachmentIds: ReadonlySet<string>,
      submittedQuoteIds?: ReadonlySet<string>,
    ) => {
      setDraftsBySession((prev) =>
        prev[targetSessionId] === submittedText ? { ...prev, [targetSessionId]: "" } : prev,
      );
      if (submittedAttachmentIds.size > 0) {
        setSessionAttachments(targetSessionId, (prev) =>
          prev.filter((a) => !submittedAttachmentIds.has(a.attachmentId)),
        );
      }
      if (submittedQuoteIds && submittedQuoteIds.size > 0) {
        setSessionQuotes(targetSessionId, (prev) =>
          prev.filter((q) => !submittedQuoteIds.has(q.id)),
        );
      }
    },
    [setSessionAttachments, setSessionQuotes],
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
    quotes,
    sendMode,
    editingQueuedId,
    setInput,
    setDraftForSession,
    setSessionAttachments,
    addQuote,
    removeQuote,
    setSessionQuotes,
    setSendMode,
    setEditingQueuedId,
    consumeSubmitted,
    prependDraft,
  };
}
