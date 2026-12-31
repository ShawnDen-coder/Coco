import type { AppViewIntent } from "@coco/app-protocol";
import { X } from "lucide-react";
import { Component, type ReactNode, Suspense, useId, useLayoutEffect, useRef } from "react";
import { AppViewLinksEnabled } from "@/components/AppViewButton";
import type { PluginView } from "@/lib/app-views";

export interface OpenPluginView {
  view: PluginView;
  intent: AppViewIntent;
  uri: string;
  sessionId: string;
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
        <AppViewLinksEnabled.Provider value={true}>{children}</AppViewLinksEnabled.Provider>
      </div>
      {target && <PluginViewHost key={target.uri} target={target} close={close} />}
    </div>
  );
}

export function PluginViewHost({ target, close }: { target: OpenPluginView; close: () => void }) {
  const { view, intent } = target;
  const View = view.component;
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
      <header className="flex items-center justify-between gap-3 border-b px-4 py-2">
        <h2 className="truncate text-body font-semibold" id={titleId}>
          {view.title}
        </h2>
        <button
          ref={closeButton}
          type="button"
          aria-label="关闭插件界面"
          onClick={close}
          className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-accent"
        >
          <X className="size-4" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <ViewErrorBoundary>
          <Suspense fallback={<p className="p-4">正在加载…</p>}>
            <View params={intent.params} close={close} />
          </Suspense>
        </ViewErrorBoundary>
      </div>
    </>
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
