import { APP_LINK_PREFIX } from "@coco/app-protocol";
import { Check, Copy } from "lucide-react";
import {
  Component,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AppViewButton } from "@/components/AppViewButton";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { UiActionStateDto } from "@/lib/orpc";
import { createOwnerMapRegistry } from "@/lib/owner-registry";
import type { MessageSegment } from "./splitter";

const REMARK_PLUGINS = [remarkGfm];

export interface InvalidatedEntityInfo {
  at: string;
  newPreimageHash?: string;
  reason: string;
}

export interface BlockRendererProps {
  lang: string;
  code: string;
  closed: boolean;
  messageId: string;
  blockIndex: number;
  sessionId?: string;
  isTurnStreaming?: boolean;
  actionStates?: Record<string, UiActionStateDto>;
  invalidatedEntities?: Record<string, InvalidatedEntityInfo>;
  onAction: (action: CocoUIAction) => void;
}

export type CocoUIAction =
  | { layer: "local"; type: "open_view"; uri: string; messageId?: string }
  | { layer: "local"; type: "open_plugin_settings"; pluginName?: string }
  | { layer: "local"; type: "copy"; text: string }
  | { layer: "local"; type: "open_url"; url: string }
  | { layer: "local"; type: "prefill_input"; text: string }
  | {
      layer: "rpc";
      type: string;
      actionId?: string;
      cardId?: string;
      operationId?: string;
      targetScope?: string;
      entityUris?: string[];
      expectedPreimageHash?: string;
      approvalId?: string;
      label?: string;
      isWrite?: boolean;
      cardClosed?: boolean;
      cardStale?: boolean;
      cardExpired?: boolean;
      params?: Record<string, unknown>;
    }
  | {
      layer: "agent";
      id: string;
      actionType: string;
      label?: string;
      params?: Record<string, unknown>;
      formState?: Record<string, unknown>;
    };

export type BlockRendererComponent = (props: BlockRendererProps) => ReactNode;

const LazyOpenUIBlock = lazy(() =>
  import("@/genui/OpenUIBlock").then((m) => ({ default: m.OpenUIBlock })),
);

/**
 * Map-backed extension seam for generative UI blocks (immune to prototype keys
 * such as `constructor` or `toString`), with owner-scoped unregistration and
 * subscription hooks so dynamic plugin toggles re-render immediately.
 */
const blockRegistry = createOwnerMapRegistry<BlockRendererComponent>({
  normalizeKey: (lang) => lang.toLowerCase(),
  initialEntries: [["openui", (props) => <LazyOpenUIBlock {...props} />, "builtin"]],
});

export function registerBlockRenderer(
  lang: string,
  renderer: BlockRendererComponent,
  options?: { ownerId?: string },
) {
  blockRegistry.set(lang, renderer, options?.ownerId);
}

export function unregisterBlockRenderersByOwner(ownerId: string): number {
  return blockRegistry.unregisterByOwner(ownerId);
}

export function getBlockRenderer(lang: string): BlockRendererComponent | undefined {
  return blockRegistry.get(lang);
}

export function subscribeBlockRegistry(listener: () => void): () => void {
  return blockRegistry.subscribe(listener);
}

export function getBlockRegistryVersion(): number {
  return blockRegistry.getVersion();
}

class BlockErrorBoundary extends Component<
  { fallbackCode: string; lang: string; children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Kept silent in MVP; hook error reporting here when needed.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="my-2 rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-footnote">
          <div className="mb-1.5 font-medium text-red-600 dark:text-red-400">
            渲染块 `{this.props.lang || "code"}` 失败：{this.state.message}
          </div>
          <pre className="overflow-x-auto rounded bg-muted/60 p-2 font-mono text-footnote">
            {this.props.fallbackCode}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function DefaultCodeBlock({ lang, code, closed }: { lang: string; code: string; closed: boolean }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    void Promise.resolve()
      .then(() => {
        if (!navigator.clipboard?.writeText) {
          throw new Error("Clipboard API unavailable");
        }
        return navigator.clipboard.writeText(code);
      })
      .then(() => {
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
      })
      .catch(() => {
        setCopied(false);
      });
  };

  return (
    <div className="coco-surface-card my-2.5 overflow-hidden rounded-xl">
      <div className="flex items-center justify-between border-b border-border/70 bg-muted/35 px-3.5 py-1.5 text-caption text-muted-foreground">
        <span className="font-mono">
          {lang || "text"}
          {!closed ? " · streaming..." : ""}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground cursor-pointer"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? "已复制" : "复制"}
        </button>
      </div>
      <pre
        data-text-selectable
        className="overflow-x-auto p-3.5 font-mono text-subheadline leading-relaxed"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MessageSegmentsView({
  pinned,
  messageId,
  segments,
  sessionId,
  isTurnStreaming,
  actionStates,
  invalidatedEntities,
  onAction,
}: {
  messageId: string;
  segments: MessageSegment[];
  pinned?: ReactNode;
  sessionId?: string;
  isTurnStreaming?: boolean;
  actionStates?: Record<string, UiActionStateDto>;
  invalidatedEntities?: Record<string, InvalidatedEntityInfo>;
  onAction: (action: CocoUIAction) => void;
}) {
  useSyncExternalStore(subscribeBlockRegistry, getBlockRegistryVersion);

  return (
    <div className="@container min-w-0">
      <div className="coco-response-parts">
        {segments.map((segment, index) => {
          if (segment.type === "markdown") {
            if (!segment.text.trim()) return null;
            return (
              <div key={`${messageId}-${segment.id}`} className="coco-prose">
                <Markdown
                  remarkPlugins={REMARK_PLUGINS}
                  urlTransform={(url, key, node) =>
                    key === "href" && node.tagName === "a" && url.startsWith(APP_LINK_PREFIX)
                      ? url
                      : defaultUrlTransform(url)
                  }
                  components={{
                    a: ({ href, children }) =>
                      href?.startsWith(APP_LINK_PREFIX) ? (
                        <AppViewButton
                          uri={href}
                          pending={Boolean(isTurnStreaming)}
                          onAction={onAction}
                        />
                      ) : (
                        <a
                          href={href}
                          onClick={(e) => {
                            if (href) {
                              e.preventDefault();
                              onAction({ layer: "local", type: "open_url", url: href });
                            }
                          }}
                        >
                          {children}
                        </a>
                      ),
                  }}
                >
                  {segment.text}
                </Markdown>
              </div>
            );
          }

          const CustomRenderer = getBlockRenderer(segment.lang);
          if (!CustomRenderer) {
            return (
              <DefaultCodeBlock
                key={`${messageId}-${segment.id}`}
                lang={segment.lang}
                code={segment.code}
                closed={segment.closed}
              />
            );
          }

          return (
            <BlockErrorBoundary
              key={`${messageId}-${segment.id}`}
              lang={segment.lang}
              fallbackCode={segment.code}
            >
              <Suspense
                fallback={
                  <div className="my-2 rounded-lg border border-border bg-muted/40 p-3 text-footnote text-muted-foreground">
                    正在加载 `{segment.lang}` 组件...
                  </div>
                }
              >
                <CustomRenderer
                  lang={segment.lang}
                  code={segment.code}
                  closed={segment.closed}
                  messageId={messageId}
                  blockIndex={index}
                  sessionId={sessionId}
                  isTurnStreaming={isTurnStreaming}
                  actionStates={actionStates}
                  invalidatedEntities={invalidatedEntities}
                  onAction={onAction}
                />
              </Suspense>
            </BlockErrorBoundary>
          );
        })}
        {pinned}
      </div>
    </div>
  );
}
