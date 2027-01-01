import { type AppViewIntent, pluginViewOwner } from "@coco/app-protocol";
import { X } from "lucide-react";
import {
  Component,
  createContext,
  type ReactNode,
  Suspense,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { AppViewLinksEnabled } from "@/components/AppViewButton";
import { ResourceBrowser } from "@/components/ResourceBrowser";
import type { PluginView } from "@/lib/app-views";
import type { CocoUIAction } from "@/renderers/BlockRegistry";

export interface OpenPluginView {
  view: PluginView;
  intent: AppViewIntent;
  uri: string;
  sessionId: string;
  messageId?: string;
}

const InlineTarget = createContext<{ target: OpenPluginView; close(): void } | null>(null);

export function InlinePluginView({
  messageId,
  onAction,
}: {
  messageId: string;
  onAction: (action: CocoUIAction) => void;
}) {
  const active = useContext(InlineTarget);
  if (!active || active.target.messageId !== messageId) return null;
  return <PluginViewHost key={active.target.uri} {...active} onAction={onAction} />;
}

class ViewErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <p role="alert" className="p-4">
        插件界面加载失败，请关闭后重试。
      </p>
    ) : (
      this.props.children
    );
  }
}

/** Keep the transcript mounted so view navigation never discards a draft or local card state. */
export function ChatViewLayout({
  target,
  close,
  children,
}: {
  target: OpenPluginView | null;
  close: () => void;
  children: ReactNode;
}) {
  const placement = target?.view.presentation;
  const chatClass =
    placement === "workspace"
      ? "hidden"
      : placement === "panel"
        ? "relative flex min-w-0 flex-1 flex-col"
        : "contents";
  return (
    <div className={placement === "panel" ? "flex min-h-0 flex-1" : "contents"}>
      <div className={chatClass}>
        <InlineTarget.Provider value={target && placement === "inline" ? { target, close } : null}>
          <AppViewLinksEnabled.Provider value={true}>{children}</AppViewLinksEnabled.Provider>
        </InlineTarget.Provider>
      </div>
      {target && placement !== "inline" && (
        <PluginViewHost key={target.uri} target={target} close={close} />
      )}
    </div>
  );
}

export function PluginViewHost({
  target,
  close,
  onAction,
}: {
  target: OpenPluginView;
  close: () => void;
  onAction?: (action: CocoUIAction) => void;
}) {
  const { view, intent } = target;
  const View = view.component;
  const owner = pluginViewOwner(view.route.path);
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (modal) {
      modal.showModal();
      return () => modal.close();
    }
    closeButton.current?.focus();
  }, []);

  const content = (
    <>
      <header
        className={
          view.presentation === "inline"
            ? "absolute right-2 top-3 z-10"
            : "flex items-center justify-between gap-3 border-b px-4 py-2"
        }
      >
        <h2
          className={
            view.presentation === "inline" ? "sr-only" : "truncate text-body font-semibold"
          }
          id={titleId}
        >
          {view.title}
        </h2>
        <button
          ref={closeButton}
          type="button"
          aria-label={view.presentation === "inline" ? `收起${view.title}` : "关闭插件界面"}
          onClick={close}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <ViewErrorBoundary>
          <Suspense fallback={<p className="p-4">正在加载…</p>}>
            <View
              params={intent.params}
              close={close}
              renderResources={
                owner
                  ? (provider, options) => (
                      <ResourceBrowser
                        key={JSON.stringify([target.sessionId, owner, provider])}
                        owner={owner}
                        sessionId={target.sessionId}
                        provider={provider}
                        options={options}
                        onSettings={
                          onAction
                            ? () => {
                                close();
                                onAction({
                                  layer: "local",
                                  type: "open_plugin_settings",
                                  pluginName: owner,
                                });
                              }
                            : undefined
                        }
                      />
                    )
                  : undefined
              }
            />
          </Suspense>
        </ViewErrorBoundary>
      </div>
    </>
  );

  if (view.presentation === "inline")
    return (
      <section
        aria-labelledby={titleId}
        className="coco-surface-card relative mt-3 min-w-0 overflow-hidden rounded-xl [&_[data-table-toolbar]]:mr-9"
        onKeyDown={(event) => {
          if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
            if (
              event.target instanceof HTMLInputElement &&
              event.target.type === "search" &&
              event.target.value
            )
              return;
            event.stopPropagation();
            close();
          }
        }}
      >
        {content}
      </section>
    );
  if (view.presentation === "dialog") {
    return (
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onCancel={close}
        className="m-auto h-[80dvh] w-[min(92vw,960px)] overflow-hidden overscroll-contain rounded-xl border bg-background text-foreground shadow-lg backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/40"
      >
        <div className="flex h-full flex-col">{content}</div>
      </dialog>
    );
  }
  if (view.presentation === "panel") {
    return (
      <aside
        aria-labelledby={titleId}
        className="flex min-h-0 w-[min(42%,480px)] shrink-0 flex-col border-l bg-background pt-12"
      >
        {content}
      </aside>
    );
  }
  return (
    <section aria-labelledby={titleId} className="flex min-h-0 min-w-0 flex-1 flex-col pt-12">
      {content}
    </section>
  );
}
