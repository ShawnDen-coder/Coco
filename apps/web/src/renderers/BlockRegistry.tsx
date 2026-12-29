import { Check, Copy } from "lucide-react";
import {
  Component,
  type ErrorInfo,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { MessageSegment } from "./splitter";

const REMARK_PLUGINS = [remarkGfm];

export interface BlockRendererProps {
  lang: string;
  code: string;
  closed: boolean;
  messageId: string;
  blockIndex: number;
  onAction: (action: CocoUIAction) => void;
}

export type CocoUIAction =
  | { layer: "local"; type: "copy"; text: string }
  | { layer: "local"; type: "open_url"; url: string }
  | { layer: "local"; type: "prefill_input"; text: string }
  | {
      layer: "rpc";
      type: string;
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

/**
 * Extension seam for generative UI blocks.
 * When adopting OpenUI later, register:
 *   openui: lazy(() => import("../genui/OpenUIBlock"))
 */
const blockRegistry: Record<string, BlockRendererComponent> = {};

export function registerBlockRenderer(lang: string, renderer: BlockRendererComponent) {
  blockRegistry[lang.toLowerCase()] = renderer;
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
        <div className="my-2 rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-xs">
          <div className="mb-1.5 font-medium text-red-600 dark:text-red-400">
            渲染块 `{this.props.lang || "code"}` 失败：{this.state.message}
          </div>
          <pre className="overflow-x-auto rounded bg-muted/60 p-2 font-mono text-[12px]">
            {this.props.fallbackCode}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function DefaultCodeBlock({
  lang,
  code,
  closed,
  onAction,
}: {
  lang: string;
  code: string;
  closed: boolean;
  onAction: (action: CocoUIAction) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    onAction({ layer: "local", type: "copy", text: code });
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
  };

  return (
    <div className="coco-surface-card my-2.5 overflow-hidden rounded-xl">
      <div className="flex items-center justify-between border-b border-border/70 bg-muted/35 px-3.5 py-1.5 text-[11px] text-muted-foreground">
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
        className="overflow-x-auto p-3.5 font-mono text-[13px] leading-relaxed"
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MessageSegmentsView({
  messageId,
  segments,
  onAction,
}: {
  messageId: string;
  segments: MessageSegment[];
  onAction: (action: CocoUIAction) => void;
}) {
  return (
    <div className="@container min-w-0">
      {segments.map((segment, index) => {
        if (segment.type === "markdown") {
          return (
            <div key={`${messageId}-${segment.id}`} className="coco-prose">
              <Markdown
                remarkPlugins={REMARK_PLUGINS}
                components={{
                  a: ({ href, children }) => (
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

        const CustomRenderer = blockRegistry[segment.lang];
        if (!CustomRenderer) {
          return (
            <DefaultCodeBlock
              key={`${messageId}-${segment.id}`}
              lang={segment.lang}
              code={segment.code}
              closed={segment.closed}
              onAction={onAction}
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
                <div className="my-2 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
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
                onAction={onAction}
              />
            </Suspense>
          </BlockErrorBoundary>
        );
      })}
    </div>
  );
}
