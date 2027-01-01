import { type ActionEvent, type OpenUIError, Renderer } from "@openuidev/react-lang";
import {
  Component,
  type ReactNode,
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Badge } from "@/components/ui/badge";
import { OpenUICardContext, type OpenUICardContextValue } from "@/genui/card-context";
import {
  getActiveOpenUILibrary,
  getOpenUILibraryVersion,
  subscribeOpenUILibrary,
} from "@/genui/library";
import { normalizeOpenUIStatements } from "@/genui/OpenUIBlock";

interface InterceptedAction {
  id: string;
  source: string;
  summary: string;
  at: string;
}

class ReplayErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: string | null }
> {
  state: { error: string | null } = { error: null };

  static getDerivedStateFromError(err: unknown) {
    return { error: err instanceof Error ? err.message : String(err) };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2 font-mono text-caption text-red-600 dark:text-red-300">
          渲染异常：{this.state.error}
        </div>
      );
    }
    return this.props.children;
  }
}

export function ReplayPane({
  code,
  onChangeCode,
}: {
  code: string;
  onChangeCode: (next: string) => void;
}) {
  const libraryVersion = useSyncExternalStore(
    subscribeOpenUILibrary,
    getOpenUILibraryVersion,
    getOpenUILibraryVersion,
  );
  const library = useMemo(() => {
    void libraryVersion;
    return getActiveOpenUILibrary();
  }, [libraryVersion]);
  const [parseErrors, setParseErrors] = useState<OpenUIError[]>([]);
  const [actions, setActions] = useState<InterceptedAction[]>([]);
  const [, setStateTick] = useState(0);
  const fieldsRef = useRef<Map<string, unknown>>(new Map());
  const normalizedCode = useMemo(() => normalizeOpenUIStatements(code), [code]);

  const recordAction = useCallback((source: string, payload: unknown) => {
    let summary = "";
    try {
      summary = JSON.stringify(payload).slice(0, 240);
    } catch {
      summary = String(payload);
    }
    setActions((prev) =>
      [
        {
          id: `${Date.now()}-${prev.length}`,
          source,
          summary,
          at: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        },
        ...prev,
      ].slice(0, 12),
    );
  }, []);

  const replayCtx: OpenUICardContextValue = useMemo(
    () => ({
      cardId: "devtools-replay",
      sessionId: "devtools-replay",
      closed: true,
      isStreaming: false,
      entityUris: [],
      stale: false,
      expired: false,
      actionStates: {},
      markExpired: () => {},
      getField: (name) => fieldsRef.current.get(name),
      setField: (name, value) => {
        fieldsRef.current.set(name, value);
        setStateTick((v) => v + 1);
      },
      declareField: (name, initialValue) => {
        if (!fieldsRef.current.has(name)) {
          fieldsRef.current.set(name, initialValue);
        }
      },
      getDirtyFields: () => Object.fromEntries(fieldsRef.current.entries()),
      dispatchAction: (action) => recordAction("card-context", action),
    }),
    [recordAction],
  );

  const handleRendererAction = (event: ActionEvent) => {
    recordAction(`renderer:${event.type}`, event.params ?? event);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-muted-foreground">OpenUI 离线重放</span>
        <Badge tone="warning">只读沙盒 · 写操作已拦截</Badge>
      </div>

      <textarea
        aria-label="OpenUI 重放源码"
        value={code}
        onChange={(e) => onChangeCode(e.target.value)}
        placeholder={
          'root = Card("标题", null, [], null, null, [info])\ninfo = Callout("info", "说明", "输入 OpenUI Lang 实时预览")'
        }
        spellCheck={false}
        className="coco-field-well h-36 w-full resize-y rounded-lg p-2 font-mono text-caption text-foreground outline-none"
      />

      {parseErrors.length > 0 && (
        <ul className="space-y-0.5 rounded-lg border border-red-500/30 bg-red-500/10 p-2 font-mono text-caption text-red-600 dark:text-red-300">
          {parseErrors.map((err) => (
            <li key={`${err.code}:${err.message}`}>
              {err.code}: {err.message}
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-xl border border-dashed border-border/80 bg-muted/15 p-2.5">
        {normalizedCode.trim() ? (
          <ReplayErrorBoundary resetKey={normalizedCode}>
            <OpenUICardContext.Provider value={replayCtx}>
              <Renderer
                response={normalizedCode}
                library={library}
                isStreaming={false}
                onAction={handleRendererAction}
                onError={setParseErrors}
              />
            </OpenUICardContext.Provider>
          </ReplayErrorBoundary>
        ) : (
          <div className="py-4 text-center text-muted-foreground">
            在 Parts 中点击 OpenUI 段落的 Replay，或直接粘贴源码。
          </div>
        )}
      </div>

      {actions.length > 0 && (
        <section className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-muted-foreground">已拦截动作 ({actions.length})</span>
            <button
              type="button"
              onClick={() => setActions([])}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
            >
              清空
            </button>
          </div>
          <div className="space-y-1">
            {actions.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-border/60 bg-background/60 p-1.5 font-mono"
              >
                <div className="flex items-center justify-between gap-2 text-muted-foreground">
                  <span className="text-foreground">{item.source}</span>
                  <span className="tabular-nums">{item.at}</span>
                </div>
                <div className="break-all text-muted-foreground">{item.summary}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
