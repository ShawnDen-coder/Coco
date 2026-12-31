import type {
  PluginSidebarNavItem,
  RendererPluginBuilder,
  RendererPluginFacet,
  TypedRendererPluginHost,
} from "@coco/plugin-sdk/renderer";
import type { Note, NoteCalls } from "./contract.js";
import {
  OP_ADD_NOTE,
  OP_LIST_NOTES,
  OP_REMOVE_NOTE,
  PLUGIN_NAME,
  PLUGIN_VERSION,
} from "./contract.js";

type ReactApi = typeof import("react");
type Host = TypedRendererPluginHost<ReactApi, NoteCalls>;
type Nav = PluginSidebarNavItem<ReturnType<typeof createNoteIcon>, React.ReactNode>;

// biome-ignore lint/correctness/noUnusedFunctionParameters: Classic JSX calls the host's React.createElement.
function createNoteIcon(React: ReactApi) {
  return function NoteIcon(props: { className?: string }) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={props.className || "h-4 w-4"}
      >
        <path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z" />
        <path d="M15 3v4a2 2 0 0 0 2 2h4" />
        <path d="M7 13h10" />
        <path d="M7 17h6" />
      </svg>
    );
  };
}

function createNotesView(React: ReactApi, invokeOperation: Host["invokeOperation"]) {
  return function HelloNotesView() {
    const [notes, setNotes] = React.useState<Note[]>([]);
    const [draft, setDraft] = React.useState("");
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState("");

    const load = React.useCallback(async () => {
      setLoading(true);
      setError("");
      try {
        const res = await invokeOperation(OP_LIST_NOTES, {});
        setNotes(Array.isArray(res?.data?.notes) ? res.data.notes : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    }, []);

    React.useEffect(() => {
      void load();
    }, [load]);

    const handleAdd = async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const text = draft.trim();
      if (!text) return;
      setError("");
      try {
        const res = await invokeOperation(OP_ADD_NOTE, { text });
        setNotes(Array.isArray(res?.data?.notes) ? res.data.notes : []);
        setDraft("");
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    };

    const handleRemove = async (id: string) => {
      setError("");
      try {
        const res = await invokeOperation(OP_REMOVE_NOTE, { id });
        setNotes(Array.isArray(res?.data?.notes) ? res.data.notes : []);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    };

    return (
      <main className="min-h-0 flex-1 overflow-y-auto px-5 pt-14 pb-12 sm:px-8">
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="space-y-1">
            <h1 className="text-title font-semibold text-foreground">便签</h1>
            <p className="text-footnote text-muted-foreground">
              来自样例插件 acme.hello-notes，数据保存在本次服务内存中。
            </p>
          </div>
          {error ? (
            <div className="rounded-xl bg-red-500/10 px-3.5 py-2.5 text-footnote text-red-400">
              {error}
            </div>
          ) : null}
          <form onSubmit={handleAdd} className="flex items-center gap-2">
            <div className="coco-field-well flex flex-1 items-center rounded-xl px-3.5 py-2">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="写一条便签..."
                className="w-full bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
            <button
              type="submit"
              disabled={!draft.trim()}
              className="rounded-xl bg-primary px-4 py-2 text-subheadline font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
            >
              添加
            </button>
          </form>
          {loading ? (
            <div className="text-footnote text-muted-foreground">正在加载...</div>
          ) : notes.length === 0 ? (
            <div className="rounded-2xl bg-[var(--well-bg)] px-6 py-12 text-center text-footnote text-muted-foreground">
              还没有便签，先写一条吧。
            </div>
          ) : (
            <div className="coco-surface-card rounded-2xl py-1">
              {notes.map((note, index) => (
                <div key={note.id}>
                  {index > 0 ? <div className="mx-4 h-px bg-border/60" aria-hidden="true" /> : null}
                  <div className="flex items-start justify-between gap-4 px-4 py-3 text-subheadline transition-colors hover:bg-muted/35">
                    <span
                      className="min-w-0 flex-1 leading-relaxed text-foreground"
                      data-text-selectable="true"
                    >
                      {note.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRemove(note.id)}
                      className="shrink-0 rounded-md px-2 py-1 text-caption text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive cursor-pointer"
                    >
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    );
  };
}

export const webFacet: RendererPluginFacet<RendererPluginBuilder<Nav>, Host> = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const React = host.React;
    const NoteIcon = createNoteIcon(React);
    const HelloNotesView = createNotesView(host.React, host.invokeOperation);
    builder.sidebarNavItem({
      id: "hello_notes",
      label: "便签",
      description: "样例插件提供的轻量便签视图",
      icon: NoteIcon,
      defaultVisible: true,
      order: 40,
      isActive: (ctx) => ctx.activeView === "hello_notes",
      onSelect: (ctx) => {
        ctx.onSelectView?.("hello_notes");
        ctx.closeMobileDrawer();
      },
      renderView: () => <HelloNotesView />,
    });
  },
};

export default webFacet;
