import { APP_LINK_PREFIX } from "@coco/app-protocol";
import { Check, Copy } from "lucide-react";
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { AnswerEntry, AppViewButton } from "@/components/AppViewButton";
import { COPY_FEEDBACK_MS } from "@/lib/constants";
import type { UiActionStateDto } from "@/lib/orpc";
import { createOwnerMapRegistry } from "@/lib/owner-registry";
import type { BlockRendererProps, CocoUIAction, InvalidatedEntityInfo } from "./block-types";
import { RenderBoundary } from "./RenderBoundary";
import type { MessageSegment } from "./splitter";

const REMARK_PLUGINS = [remarkGfm];

export type { BlockRendererProps, CocoUIAction, InvalidatedEntityInfo } from "./block-types";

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

export const checkBlockNames = blockRegistry.checkNames;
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

export function getBlockRendererOwner(lang: string): string | undefined {
  return blockRegistry.getEntry(lang)?.ownerId;
}

export function listBlockRenderers(): Array<{ lang: string; ownerId: string }> {
  return blockRegistry.entries().map(({ key, ownerId }) => ({
    lang: key,
    ownerId: ownerId ?? "plugin",
  }));
}

export function subscribeBlockRegistry(listener: () => void): () => void {
  return blockRegistry.subscribe(listener);
}

export function getBlockRegistryVersion(): number {
  return blockRegistry.getVersion();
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
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;
  const stableUrlTransform = useCallback(
    (url: string, key: string, node: { tagName: string }) =>
      key === "href" && node.tagName === "a" && url.startsWith(APP_LINK_PREFIX)
        ? url
        : defaultUrlTransform(url),
    [],
  );
  // Keep component identity stable per streaming phase so unrelated parent state
  // updates (e.g. opening SettingsDialog) never unmount AppViewButton or lose focus.
  const isStreaming = Boolean(isTurnStreaming);
  const markdownComponents = useMemo(
    () => ({
      a: ({ href, children }: { href?: string; children?: ReactNode }) =>
        href?.startsWith(APP_LINK_PREFIX) ? (
          <AppViewButton
            uri={href}
            linkKind="markdown"
            pending={isStreaming}
            onAction={(action) => onActionRef.current(action)}
          />
        ) : (
          <a
            href={href}
            onClick={(e) => {
              if (href) {
                e.preventDefault();
                onActionRef.current({ layer: "local", type: "open_url", url: href });
              }
            }}
          >
            {children}
          </a>
        ),
    }),
    [isStreaming],
  );

  return (
    <div className="@container min-w-0">
      <div className="coco-response-parts">
        {segments.map((segment, index) => {
          if (segment.type === "markdown") {
            if (!segment.text.trim()) return null;
            return (
              <div
                key={`${messageId}-${segment.id}`}
                className="coco-prose"
                data-ui-kind="markdown"
                data-ui-owner="builtin"
                data-ui-key={`${messageId}:${segment.id}`}
              >
                <Markdown
                  remarkPlugins={REMARK_PLUGINS}
                  urlTransform={stableUrlTransform}
                  components={markdownComponents}
                >
                  {segment.text}
                </Markdown>
              </div>
            );
          }

          const CustomRenderer = getBlockRenderer(segment.lang);
          const blockOwner = getBlockRendererOwner(segment.lang);
          if (
            CustomRenderer &&
            segment.lang.toLowerCase() !== "openui" &&
            (!segment.closed || isTurnStreaming)
          ) {
            return (
              <span
                role="status"
                key={segment.id}
                data-ui-kind="block-streaming"
                data-ui-lang={segment.lang}
                data-ui-owner={blockOwner ?? "plugin"}
                data-ui-key={`${messageId}:${segment.id}`}
              >
                正在生成内容…
              </span>
            );
          }
          if (!CustomRenderer) {
            return (
              <div
                key={`${messageId}-${segment.id}`}
                data-ui-kind="code"
                data-ui-lang={segment.lang || "text"}
                data-ui-owner="builtin"
                data-ui-closed={segment.closed ? "true" : "false"}
                data-ui-key={`${messageId}:${segment.id}`}
              >
                <DefaultCodeBlock lang={segment.lang} code={segment.code} closed={segment.closed} />
              </div>
            );
          }

          return (
            <div
              key={`${messageId}-${segment.id}`}
              className="min-w-0"
              data-ui-kind={segment.lang.toLowerCase() === "openui" ? "openui" : "block"}
              data-ui-lang={segment.lang}
              data-ui-owner={blockOwner ?? "plugin"}
              data-ui-closed={segment.closed ? "true" : "false"}
              data-ui-key={`${messageId}:${segment.id}`}
            >
              <RenderBoundary
                fallback={(message) => (
                  <div className="my-2 rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-footnote">
                    <div className="mb-1.5 font-medium text-red-600 dark:text-red-400">
                      渲染块 `{segment.lang || "code"}` 失败：{message}
                    </div>
                    <pre className="overflow-x-auto rounded bg-muted/60 p-2 font-mono text-footnote">
                      {segment.code}
                    </pre>
                  </div>
                )}
              >
                <Suspense
                  fallback={
                    <div className="my-2 rounded-lg border border-border bg-muted/40 p-3 text-footnote text-muted-foreground">
                      正在加载 `{segment.lang}` 组件...
                    </div>
                  }
                >
                  <AnswerEntry.Provider
                    value={{
                      source: () => JSON.stringify([messageId, index]),
                      pending: !segment.closed || Boolean(isTurnStreaming),
                      onAction,
                    }}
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
                  </AnswerEntry.Provider>
                </Suspense>
              </RenderBoundary>
            </div>
          );
        })}
        {pinned}
      </div>
    </div>
  );
}
