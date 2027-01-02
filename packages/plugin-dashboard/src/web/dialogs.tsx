import {
  BENTO_LAYOUT_META,
  BENTO_LAYOUTS,
  BOARD_THEME_META,
  BOARD_THEMES,
  CARD_KIND_META,
  CARD_KINDS,
  CARD_SIZE_META,
  CARD_SIZES,
  type DashboardBoard,
  type DashboardCard,
  type DashboardCardConfig,
  type DashboardCardKind,
  type DashboardCardSize,
  type DashboardFolder,
  type DashboardLayoutPreset,
  type DashboardMetricTone,
  type DashboardThemeMode,
  METRIC_TONE_LABELS,
  METRIC_TONES,
} from "../contract.js";
import { LAYOUT_SHORT_LABELS } from "./hig-theme.js";
import { createDashboardIcons } from "./icons.js";
import type { ReactApi } from "./types.js";
import { cls, createDashboardUi } from "./ui.js";

const inputCls =
  "h-9 w-full rounded-lg border border-input bg-background px-3 text-footnote text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";
const textareaCls =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-footnote text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";
const labelCls = "block text-caption font-medium text-foreground/85";
const cancelBtnCls =
  "inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-footnote font-medium text-foreground hover:bg-muted cursor-pointer";
const primaryBtnCls =
  "inline-flex h-8 items-center rounded-lg bg-primary px-3 text-footnote font-medium text-primary-foreground hover:opacity-90 cursor-pointer";

export function createDashboardDialogs(React: ReactApi) {
  const icons = createDashboardIcons(React);
  const { Segmented } = createDashboardUi(React);

  function useEscape(open: boolean, onClose: () => void) {
    React.useEffect(() => {
      if (!open) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") onClose();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);
  }

  function ModalShell({
    open,
    title,
    onClose,
    maxWidth = "max-w-sm",
    role = "dialog",
    children,
  }: {
    open: boolean;
    title: string;
    onClose: () => void;
    maxWidth?: string;
    role?: "dialog" | "alertdialog";
    children: React.ReactNode;
  }) {
    useEscape(open, onClose);
    if (!open) return null;
    const inner = (
      <>
        <div
          aria-hidden="true"
          onClick={onClose}
          className="fixed inset-0 bg-black/40 backdrop-blur-md"
        />
        <div
          className={cls(
            "coco-glass-sheet relative z-10 w-full rounded-2xl p-5 text-subheadline text-popover-foreground",
            maxWidth,
          )}
        >
          <div className="mb-4 flex items-center justify-between gap-2">
            <h2 className="text-headline font-semibold text-foreground">{title}</h2>
            {role === "dialog" && (
              <button
                type="button"
                aria-label="关闭"
                onClick={onClose}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
              >
                <icons.X size={15} />
              </button>
            )}
          </div>
          {children}
        </div>
      </>
    );
    const wrapCls = "fixed inset-0 z-50 flex items-center justify-center p-4";
    return role === "alertdialog" ? (
      <div role="alertdialog" aria-modal="true" aria-label={title} className={wrapCls}>
        {inner}
      </div>
    ) : (
      <div role="dialog" aria-modal="true" aria-label={title} className={wrapCls}>
        {inner}
      </div>
    );
  }

  function Footer({
    error,
    cancelLabel = "取消",
    confirmLabel,
    onCancel,
  }: {
    error?: string | null;
    cancelLabel?: string;
    confirmLabel: string;
    onCancel: () => void;
  }) {
    return (
      <>
        <div className="min-h-[1lh] text-caption text-destructive">{error}</div>
        <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
          <button type="button" onClick={onCancel} className={cancelBtnCls}>
            {cancelLabel}
          </button>
          <button type="submit" className={primaryBtnCls}>
            {confirmLabel}
          </button>
        </div>
      </>
    );
  }

  function ConfirmDialog({
    open,
    title,
    description,
    cancelLabel,
    confirmLabel,
    onCancel,
    onConfirm,
  }: {
    open: boolean;
    title: string;
    description: string;
    cancelLabel: string;
    confirmLabel: string;
    onCancel: () => void;
    onConfirm: () => void;
  }) {
    return (
      <ModalShell open={open} title={title} onClose={onCancel} role="alertdialog">
        <p className="mb-4 text-footnote leading-relaxed text-muted-foreground">{description}</p>
        <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
          <button type="button" onClick={onCancel} className={cancelBtnCls}>
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex h-8 items-center rounded-lg bg-destructive px-3 text-footnote font-medium text-destructive-foreground hover:opacity-90 cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </ModalShell>
    );
  }

  function FolderDialog({
    open,
    mode,
    initialFolder,
    onClose,
    onSave,
  }: {
    open: boolean;
    mode: "create" | "edit";
    initialFolder?: DashboardFolder | null;
    onClose: () => void;
    onSave: (payload: { folderId?: string; name: string }) => Promise<void>;
  }) {
    const [name, setName] = React.useState("");
    const [error, setError] = React.useState<string | null>(null);
    const [saving, setSaving] = React.useState(false);
    const ref = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
      if (!open) return;
      setName(mode === "edit" ? (initialFolder?.name ?? "") : "");
      setError(null);
      setSaving(false);
      ref.current?.focus();
    }, [open, mode, initialFolder]);

    const submit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmed = name.trim();
      if (!trimmed) return setError("请填写文件夹名称。");
      setSaving(true);
      try {
        await onSave({ folderId: initialFolder?.folderId, name: trimmed });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "保存文件夹失败。");
      } finally {
        setSaving(false);
      }
    };

    return (
      <ModalShell
        open={open}
        title={mode === "edit" ? "重命名文件夹" : "新建文件夹"}
        onClose={onClose}
      >
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="pd-folder-name" className={labelCls}>
              名称
            </label>
            <input
              ref={ref}
              id="pd-folder-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              placeholder="例如：运营指标"
              className={inputCls}
            />
          </div>
          <Footer
            error={error}
            confirmLabel={saving ? "保存中…" : mode === "edit" ? "保存" : "创建"}
            onCancel={onClose}
          />
        </form>
      </ModalShell>
    );
  }

  function BoardDialog({
    open,
    mode,
    initialBoard,
    defaultFolderId,
    folders,
    onClose,
    onSave,
  }: {
    open: boolean;
    mode: "create" | "edit";
    initialBoard?: DashboardBoard | null;
    defaultFolderId?: string | null;
    folders: DashboardFolder[];
    onClose: () => void;
    onSave: (payload: {
      dashboardId?: string;
      title: string;
      folderId: string | null;
      description?: string;
      layout: DashboardLayoutPreset;
      theme: DashboardThemeMode;
    }) => Promise<void>;
  }) {
    const [title, setTitle] = React.useState("");
    const [folderId, setFolderId] = React.useState("");
    const [description, setDescription] = React.useState("");
    const [layout, setLayout] = React.useState<DashboardLayoutPreset>("balanced");
    const [theme, setTheme] = React.useState<DashboardThemeMode>("system");
    const [error, setError] = React.useState<string | null>(null);
    const [saving, setSaving] = React.useState(false);
    const ref = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
      if (!open) return;
      if (mode === "edit" && initialBoard) {
        setTitle(initialBoard.title);
        setFolderId(initialBoard.folderId ?? "");
        setDescription(initialBoard.description ?? "");
        setLayout(initialBoard.layout);
        setTheme(initialBoard.theme);
      } else {
        setTitle("");
        setFolderId(defaultFolderId ?? "");
        setDescription("");
        setLayout("balanced");
        setTheme("system");
      }
      setError(null);
      setSaving(false);
      ref.current?.focus();
    }, [open, mode, initialBoard, defaultFolderId]);

    const submit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmed = title.trim();
      if (!trimmed) return setError("请填写看板名称。");
      setSaving(true);
      try {
        await onSave({
          dashboardId: initialBoard?.dashboardId,
          title: trimmed,
          folderId: folderId || null,
          description: description.trim() || undefined,
          layout,
          theme,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "保存看板失败。");
      } finally {
        setSaving(false);
      }
    };

    return (
      <ModalShell
        open={open}
        title={mode === "edit" ? "编辑 .board 文件" : "新建 .board 文件"}
        onClose={onClose}
      >
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="pd-board-title" className={labelCls}>
              名称
            </label>
            <input
              ref={ref}
              id="pd-board-title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="例如：本周复盘"
              className={inputCls}
            />
          </div>
          {mode === "edit" && (
            <>
              <div className="space-y-1">
                <label htmlFor="pd-board-folder" className={labelCls}>
                  所属文件夹
                </label>
                <select
                  id="pd-board-folder"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">根目录</option>
                  {folders.map((f) => (
                    <option key={f.folderId} value={f.folderId}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="pd-board-desc" className={labelCls}>
                  描述（可选）
                </label>
                <input
                  id="pd-board-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="导出网页时显示在标题下方"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1">
                <span className={labelCls}>Bento 排版</span>
                <Segmented
                  label="Bento 排版"
                  value={layout}
                  onChange={setLayout}
                  options={BENTO_LAYOUTS.map((p) => ({
                    value: p,
                    content: LAYOUT_SHORT_LABELS[p],
                    title: BENTO_LAYOUT_META[p].description,
                  }))}
                />
              </div>
              <div className="space-y-1">
                <span className={labelCls}>外观主题</span>
                <Segmented
                  label="外观主题"
                  value={theme}
                  onChange={setTheme}
                  options={BOARD_THEMES.map((t) => ({
                    value: t,
                    content: BOARD_THEME_META[t].label,
                  }))}
                />
              </div>
            </>
          )}
          <Footer
            error={error}
            confirmLabel={saving ? "保存中…" : mode === "edit" ? "保存" : "创建"}
            onCancel={onClose}
          />
        </form>
      </ModalShell>
    );
  }

  function CardDialog({
    open,
    mode,
    initialCard,
    initialKind,
    targetDashboardId,
    onClose,
    onSave,
  }: {
    open: boolean;
    mode: "create" | "edit";
    initialCard?: DashboardCard | null;
    initialKind?: DashboardCardKind;
    targetDashboardId?: string | null;
    onClose: () => void;
    onSave: (payload: {
      dashboardId: string;
      cardId?: string;
      kind: DashboardCardKind;
      title: string;
      size: DashboardCardSize;
      config: DashboardCardConfig;
    }) => Promise<void>;
  }) {
    const [kind, setKind] = React.useState<DashboardCardKind>("metric");
    const [title, setTitle] = React.useState("");
    const [size, setSize] = React.useState<DashboardCardSize>("sm");
    const [config, setConfig] = React.useState<DashboardCardConfig>({});
    const [error, setError] = React.useState<string | null>(null);
    const [saving, setSaving] = React.useState(false);

    React.useEffect(() => {
      if (!open) return;
      setError(null);
      setSaving(false);
      if (mode === "edit" && initialCard) {
        setKind(initialCard.kind);
        setTitle(initialCard.title);
        setSize(initialCard.size);
        setConfig({ ...initialCard.config });
      } else {
        const nextKind = initialKind ?? "metric";
        setKind(nextKind);
        setTitle("");
        setSize(CARD_KIND_META[nextKind].defaultSize);
        setConfig({ tone: "neutral" });
      }
    }, [open, mode, initialCard, initialKind]);

    const patch = (next: Partial<DashboardCardConfig>) =>
      setConfig((prev) => ({ ...prev, ...next }));

    const submit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmedTitle = title.trim();
      if (!trimmedTitle) return setError("请填写卡片标题。");
      const dashboardId = initialCard?.dashboardId ?? targetDashboardId ?? "";
      if (!dashboardId) return setError("未找到目标看板。");

      const cleaned: DashboardCardConfig =
        kind === "metric"
          ? {
              value: config.value?.trim() || undefined,
              unit: config.unit?.trim() || undefined,
              delta: config.delta?.trim() || undefined,
              caption: config.caption?.trim() || undefined,
              tone: config.tone ?? "neutral",
            }
          : kind === "prompt"
            ? { prompt: config.prompt?.trim() || undefined, hint: config.hint?.trim() || undefined }
            : kind === "note"
              ? { body: config.body?.trim() || undefined }
              : { code: config.code?.trim() || undefined };

      setSaving(true);
      try {
        await onSave({
          dashboardId,
          cardId: initialCard?.cardId,
          kind,
          title: trimmedTitle,
          size,
          config: cleaned,
        });
        onClose();
      } catch (err) {
        setError(err instanceof Error ? err.message : "保存卡片失败。");
      } finally {
        setSaving(false);
      }
    };

    return (
      <ModalShell
        open={open}
        title={mode === "edit" ? "编辑卡片" : "添加卡片"}
        onClose={onClose}
        maxWidth="max-w-lg"
      >
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <div className="grid grid-cols-4 gap-1.5">
            {CARD_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => {
                  setKind(k);
                  if (mode === "create") setSize(CARD_KIND_META[k].defaultSize);
                }}
                className={cls(
                  "rounded-lg border px-2 py-2 text-caption transition-colors cursor-pointer",
                  kind === k
                    ? "border-foreground/30 bg-muted font-medium text-foreground"
                    : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {CARD_KIND_META[k].label}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1">
              <label htmlFor="pd-card-title" className={labelCls}>
                标题
              </label>
              <input
                id="pd-card-title"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="例如：本周发布数"
                className={inputCls}
              />
            </div>
            <div className="space-y-1">
              <span className={labelCls}>尺寸</span>
              <Segmented
                label="卡片尺寸"
                value={size}
                onChange={setSize}
                options={CARD_SIZES.map((s) => ({
                  value: s,
                  content: <span className="font-mono">{CARD_SIZE_META[s].shortLabel}</span>,
                  title: CARD_SIZE_META[s].label,
                }))}
              />
            </div>
          </div>

          {kind === "metric" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <input
                  aria-label="数值"
                  value={config.value ?? ""}
                  onChange={(e) => patch({ value: e.target.value })}
                  placeholder="数值（如 42）"
                  className={inputCls}
                />
                <input
                  aria-label="单位"
                  value={config.unit ?? ""}
                  onChange={(e) => patch({ unit: e.target.value })}
                  placeholder="单位（如 %）"
                  className={inputCls}
                />
                <input
                  aria-label="变化"
                  value={config.delta ?? ""}
                  onChange={(e) => patch({ delta: e.target.value })}
                  placeholder="变化（如 +12%）"
                  className={inputCls}
                />
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <input
                  aria-label="说明"
                  value={config.caption ?? ""}
                  onChange={(e) => patch({ caption: e.target.value })}
                  placeholder="说明（可选）"
                  className={inputCls}
                />
                <select
                  aria-label="色调"
                  value={config.tone ?? "neutral"}
                  onChange={(e) => patch({ tone: e.target.value as DashboardMetricTone })}
                  className={inputCls}
                >
                  {METRIC_TONES.map((t) => (
                    <option key={t} value={t}>
                      {METRIC_TONE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {kind === "prompt" && (
            <div className="space-y-2.5">
              <textarea
                aria-label="指令"
                rows={3}
                value={config.prompt ?? ""}
                onChange={(e) => patch({ prompt: e.target.value })}
                placeholder="发送给 Coco 的指令"
                className={textareaCls}
              />
              <input
                aria-label="备注"
                value={config.hint ?? ""}
                onChange={(e) => patch({ hint: e.target.value })}
                placeholder="备注（可选）"
                className={inputCls}
              />
            </div>
          )}

          {kind === "note" && (
            <textarea
              aria-label="笔记内容"
              rows={5}
              value={config.body ?? ""}
              onChange={(e) => patch({ body: e.target.value })}
              placeholder="输入笔记要点…"
              className={textareaCls}
            />
          )}

          {kind === "openui" && (
            <textarea
              aria-label="OpenUI 代码"
              rows={6}
              value={config.code ?? ""}
              onChange={(e) => patch({ code: e.target.value })}
              placeholder='root = Card("趋势", null, [], null, null, [chart])'
              className={cls(textareaCls, "font-mono text-caption")}
            />
          )}

          <Footer
            error={error}
            confirmLabel={saving ? "保存中…" : mode === "edit" ? "保存" : "添加"}
            onCancel={onClose}
          />
        </form>
      </ModalShell>
    );
  }

  return { FolderDialog, BoardDialog, CardDialog, ConfirmDialog };
}
