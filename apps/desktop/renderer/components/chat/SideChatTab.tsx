import { ArrowUp, Loader2, MessageSquarePlus } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { type ActiveModel, type ChatMessage, orpc } from "@/lib/orpc";
import { cn } from "@/lib/utils";

/**
 * Lightweight side-conversation panel inside InspectorPanel so users can ask
 * tangential questions without derailing the main session transcript.
 */
export function SideChatTab({
  parentSessionId,
  activeModel,
}: {
  parentSessionId: string;
  activeModel: ActiveModel | null;
}) {
  const [sideSessionId, setSideSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSideSession = useCallback(async (id: string) => {
    try {
      const snap = await orpc.chat.getSnapshot({ sessionId: id });
      setMessages(snap.messages);
      return snap.status !== "idle";
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;
    setSideSessionId(null);
    setMessages([]);
    setError(null);
    void orpc.session
      .list()
      .then(async (sessions) => {
        if (!active) return;
        const existing = sessions.find(
          (s) =>
            s.placement === "side-panel" && s.parentSessionId === parentSessionId && !s.archived,
        );
        if (existing) {
          setSideSessionId(existing.sessionId);
          await loadSideSession(existing.sessionId);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [parentSessionId, loadSideSession]);

  const ensureSideSession = async (): Promise<string> => {
    if (sideSessionId) return sideSessionId;
    const created = await orpc.session.create({
      title: "侧边对话",
      parentSessionId,
      placement: "side-panel",
    });
    if (activeModel) {
      await orpc.model
        .select({
          sessionId: created.sessionId,
          provider: activeModel.provider,
          connectionId: activeModel.connectionId,
          modelId: activeModel.modelId,
          thinkingLevel: activeModel.thinkingLevel as never,
          confirmConnectionChange: true,
        })
        .catch(() => {});
    }
    setSideSessionId(created.sessionId);
    return created.sessionId;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sid = await ensureSideSession();
      const res = await orpc.chat.send({
        sessionId: sid,
        text,
        mode: "auto",
        capabilities: { genui: "none" },
        clientRequestId: crypto.randomUUID(),
      });
      if (!res.accepted) {
        setError("发送失败，请重试。");
        return;
      }
      setDraft("");
      // Poll briefly until the side turn finishes without disturbing the main stream.
      for (let i = 0; i < 60; i += 1) {
        const running = await loadSideSession(sid);
        if (!running) break;
        await new Promise((r) => setTimeout(r, 800));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "侧边对话发送失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-2.5 overflow-y-auto px-3 py-2 text-footnote">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
            <MessageSquarePlus className="h-5 w-5 opacity-60" aria-hidden="true" />
            <p className="text-caption leading-relaxed">
              在这里发起独立的旁路提问，不会打断或污染主对话历史。
            </p>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                "rounded-xl px-2.5 py-2 whitespace-pre-wrap break-words",
                m.role === "user"
                  ? "coco-user-bubble ml-4 text-foreground"
                  : "coco-surface-card mr-2 text-foreground/90",
              )}
            >
              {m.text}
            </div>
          ))
        )}
        {busy && (
          <div className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
            思考中…
          </div>
        )}
        {error && <p className="text-caption text-destructive">{error}</p>}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="border-t border-border/60 p-2.5">
        <div className="flex items-end gap-1.5 rounded-xl border border-border bg-background/70 p-1.5">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSubmit(e);
              }
            }}
            rows={2}
            placeholder="提问不影响主对话…"
            aria-label="侧边对话输入框"
            className="min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-footnote outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={!draft.trim() || busy}
            aria-label="发送侧边提问"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground/60 cursor-pointer"
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}
