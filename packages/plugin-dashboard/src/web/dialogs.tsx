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

function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

export function createDashboardDialogs(React: ReactApi) {
  const icons = createDashboardIcons(React);

  function ModalShell({
    open,
    title,
    onClose,
    maxWidth = "max-w-md",
    children,
  }: {
    open: boolean;
    title: string;
    onClose: () => void;
    maxWidth?: string;
    children: React.ReactNode;
  }) {
    React.useEffect(() => {
      if (!open) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") onClose();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open, onClose]);

    if (!open) return null;
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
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
            <button
              type="button"
              aria-label="关闭"
              onClick={onClose}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <icons.X size={15} />
            </button>
          </div>
          {children}
        </div>
      </div>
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
    React.useEffect(() => {
      if (!open) return;
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") onCancel();
      };
      window.addEventListener("keydown", onKey);
      return () => window.removeEventListener("keydown", onKey);
    }, [open, onCancel]);

    if (!open) return null;
    return (
      <div
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
        <div
          aria-hidden="true"
          onClick={onCancel}
          className="fixed inset-0 bg-black/40 backdrop-blur-md"
        />
        <div className="coco-glass-sheet relative z-10 w-full max-w-sm space-y-4 rounded-2xl p-5 text-subheadline text-popover-foreground">
          <div className="space-y-1.5">
            <h2 className="text-headline font-semibold text-foreground">{title}</h2>
            <p className="text-footnote leading-relaxed text-muted-foreground">{description}</p>
          </div>
          <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-footnote font-medium text-foreground hover:bg-muted cursor-pointer"
            >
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
        </div>
      </div>
    );
  }

  const inputCls =
    "h-9 w-full rounded-lg border border-input bg-background px-3 text-footnote text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring";
  const labelCls = "block text-caption font-medium text-foreground/85";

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
    onSave: (payload: { folderId?: string; name: string; description?: string }) => Promise<void>;
  }) {
    const [name, setName] = React.useState("");
    const [description, setDescription] = React.useState("");
    const [error, setError] = React.useState<string | null>(null);
    const [saving, setSaving] = React.useState(false);

    React.useEffect(() => {
      if (!open) return;
      setName(mode === "edit" ? (initialFolder?.name ?? "") : "");
      setDescription(mode === "edit" ? (initialFolder?.description ?? "") : "");
      setError(null);
      setSaving(false);
    }, [open, mode, initialFolder]);

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmed = name.trim();
      if (!trimmed) {
        setError("请填写文件夹名称。");
        return;
      }
      setSaving(true);
      setError(null);
      try {
        await onSave({
          folderId: initialFolder?.folderId,
          name: trimmed,
          description: description.trim() || undefined,
        });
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
        maxWidth="max-w-sm"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="pd-folder-name" className={labelCls}>
              名称
            </label>
            <input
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
          <div className="space-y-1">
            <label htmlFor="pd-folder-desc" className={labelCls}>
              说明（可选）
            </label>
            <input
              id="pd-folder-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="简短描述用途"
              className={inputCls}
            />
          </div>
          <div className="min-h-[1lh] text-caption text-destructive">{error}</div>
          <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-footnote font-medium text-foreground hover:bg-muted cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              aria-disabled={saving}
              className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-footnote font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
            >
              {saving ? "保存中…" : mode === "edit" ? "保存" : "创建"}
            </button>
          </div>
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
      tags: string[];
      layout: DashboardLayoutPreset;
      theme: DashboardThemeMode;
    }) => Promise<void>;
  }) {
    const [title, setTitle] = React.useState("");
    const [folderId, setFolderId] = React.useState("");
    const [description, setDescription] = React.useState("");
    const [tagsText, setTagsText] = React.useState("");
    const [layout, setLayout] = React.useState<DashboardLayoutPreset>("balanced");
    const [theme, setTheme] = React.useState<DashboardThemeMode>("system");
    const [error, setError] = React.useState<string | null>(null);
    const [saving, setSaving] = React.useState(false);
    const titleInputRef = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
      if (!open) return;
      if (mode === "edit" && initialBoard) {
        setTitle(initialBoard.title);
        setFolderId(initialBoard.folderId ?? "");
        setDescription(initialBoard.description ?? "");
        setTagsText(initialBoard.tags.join(", "));
        setLayout(initialBoard.layout);
        setTheme(initialBoard.theme);
      } else {
        setTitle("");
        setFolderId(defaultFolderId ?? "");
        setDescription("");
        setTagsText("");
        setLayout("balanced");
        setTheme("system");
      }
      setError(null);
      setSaving(false);
      titleInputRef.current?.focus();
    }, [open, mode, initialBoard, defaultFolderId]);

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmed = title.trim();
      if (!trimmed) {
        setError("请填写看板名称。");
        return;
      }
      const tags = tagsText
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12);
      setSaving(true);
      setError(null);
      try {
        await onSave({
          dashboardId: initialBoard?.dashboardId,
          title: trimmed,
          folderId: folderId || null,
          description: description.trim() || undefined,
          tags,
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
        maxWidth="max-w-sm"
      >
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="pd-board-title" className={labelCls}>
              名称
            </label>
            <input
              ref={titleInputRef}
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
                  placeholder="简短记录看板用途"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pd-board-tags" className={labelCls}>
                  标签（逗号分隔，可选）
                </label>
                <input
                  id="pd-board-tags"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="例如：周报, 研发"
                  className={inputCls}
                />
              </div>
              <div className="space-y-1">
                <span className={labelCls}>Bento 排版</span>
                <div className="grid grid-cols-5 gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
                  {BENTO_LAYOUTS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={layout === preset}
                      title={BENTO_LAYOUT_META[preset].description}
                      onClick={() => setLayout(preset)}
                      className={cls(
                        "h-7 rounded-md text-caption transition-colors cursor-pointer",
                        layout === preset
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {LAYOUT_SHORT_LABELS[preset]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <span className={labelCls}>外观主题</span>
                <div className="grid grid-cols-3 gap-1 rounded-lg border border-border bg-muted/40 p-0.5">
                  {BOARD_THEMES.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-pressed={theme === item}
                      onClick={() => setTheme(item)}
                      className={cls(
                        "h-7 rounded-md text-caption transition-colors cursor-pointer",
                        theme === item
                          ? "bg-background font-medium text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {BOARD_THEME_META[item].label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
          <div className="min-h-[1lh] text-caption text-destructive">{error}</div>
          <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-footnote font-medium text-foreground hover:bg-muted cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              aria-disabled={saving}
              className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-footnote font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
            >
              {saving ? "保存中…" : mode === "edit" ? "保存" : "创建"}
            </button>
          </div>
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
    const [value, setValue] = React.useState("");
    const [unit, setUnit] = React.useState("");
    const [delta, setDelta] = React.useState("");
    const [caption, setCaption] = React.useState("");
    const [tone, setTone] = React.useState<DashboardMetricTone>("neutral");
    const [prompt, setPrompt] = React.useState("");
    const [hint, setHint] = React.useState("");
    const [body, setBody] = React.useState("");
    const [code, setCode] = React.useState("");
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
        setValue(initialCard.config.value ?? "");
        setUnit(initialCard.config.unit ?? "");
        setDelta(initialCard.config.delta ?? "");
        setCaption(initialCard.config.caption ?? "");
        setTone(initialCard.config.tone ?? "neutral");
        setPrompt(initialCard.config.prompt ?? "");
        setHint(initialCard.config.hint ?? "");
        setBody(initialCard.config.body ?? "");
        setCode(initialCard.config.code ?? "");
        return;
      }
      const nextKind = initialKind ?? "metric";
      setKind(nextKind);
      setTitle("");
      setSize(CARD_KIND_META[nextKind].defaultSize);
      setValue("");
      setUnit("");
      setDelta("");
      setCaption("");
      setTone("neutral");
      setPrompt("");
      setHint("");
      setBody("");
      setCode("");
    }, [open, mode, initialCard, initialKind]);

    const handleSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (saving) return;
      const trimmedTitle = title.trim();
      if (!trimmedTitle) {
        setError("请填写卡片标题。");
        return;
      }
      const dashboardId = initialCard?.dashboardId ?? targetDashboardId ?? "";
      if (!dashboardId) {
        setError("未找到目标看板。");
        return;
      }
      const config: DashboardCardConfig =
        kind === "metric"
          ? {
              value: value.trim() || undefined,
              unit: unit.trim() || undefined,
              delta: delta.trim() || undefined,
              caption: caption.trim() || undefined,
              tone,
            }
          : kind === "prompt"
            ? { prompt: prompt.trim() || undefined, hint: hint.trim() || undefined }
            : kind === "note"
              ? { body: body.trim() || undefined }
              : { code: code.trim() || undefined };

      setSaving(true);
      setError(null);
      try {
        await onSave({
          dashboardId,
          cardId: initialCard?.cardId,
          kind,
          title: trimmedTitle,
          size,
          config,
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
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <div className="space-y-1">
            <span className={labelCls}>类型</span>
            <div className="grid grid-cols-4 gap-1.5">
              {CARD_KINDS.map((itemKind) => {
                const active = kind === itemKind;
                return (
                  <button
                    key={itemKind}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setKind(itemKind);
                      if (mode === "create") setSize(CARD_KIND_META[itemKind].defaultSize);
                    }}
                    className={cls(
                      "rounded-lg border px-2 py-2 text-caption transition-colors cursor-pointer",
                      active
                        ? "border-foreground/30 bg-muted font-medium text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    {CARD_KIND_META[itemKind].label}
                  </button>
                );
              })}
            </div>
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
              <div className="flex h-9 items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5">
                {CARD_SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={size === s}
                    title={CARD_SIZE_META[s].label}
                    onClick={() => setSize(s)}
                    className={cls(
                      "h-full rounded-md px-2 font-mono text-caption cursor-pointer",
                      size === s
                        ? "bg-background font-medium text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {CARD_SIZE_META[s].shortLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {kind === "metric" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label htmlFor="pd-metric-val" className={labelCls}>
                    数值
                  </label>
                  <input
                    id="pd-metric-val"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    placeholder="42"
                    className={inputCls}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pd-metric-unit" className={labelCls}>
                    单位
                  </label>
                  <input
                    id="pd-metric-unit"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="项 / %"
                    className={inputCls}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pd-metric-delta" className={labelCls}>
                    变化
                  </label>
                  <input
                    id="pd-metric-delta"
                    value={delta}
                    onChange={(e) => setDelta(e.target.value)}
                    placeholder="+12%"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                <div className="space-y-1">
                  <label htmlFor="pd-metric-cap" className={labelCls}>
                    说明（可选）
                  </label>
                  <input
                    id="pd-metric-cap"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="对比上周同期"
                    className={inputCls}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="pd-metric-tone" className={labelCls}>
                    色调
                  </label>
                  <select
                    id="pd-metric-tone"
                    value={tone}
                    onChange={(e) => setTone(e.target.value as DashboardMetricTone)}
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
            </div>
          )}

          {kind === "prompt" && (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label htmlFor="pd-prompt-body" className={labelCls}>
                  发送给 Coco 的指令
                </label>
                <textarea
                  id="pd-prompt-body"
                  rows={3}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="例如：汇总本周已完成的任务并给出下周优先级建议"
                  className="w-full rounded-lg border border-input bg-background px-3 py-2 text-footnote text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="pd-prompt-hint" className={labelCls}>
                  备注（可选）
                </label>
                <input
                  id="pd-prompt-hint"
                  value={hint}
                  onChange={(e) => setHint(e.target.value)}
                  placeholder="例如：每周五复盘前执行"
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {kind === "note" && (
            <div className="space-y-1">
              <label htmlFor="pd-note-body" className={labelCls}>
                内容
              </label>
              <textarea
                id="pd-note-body"
                rows={5}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="输入笔记要点…"
                className="w-full rounded-lg border border-input bg-background px-3 py-2 text-footnote text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          {kind === "openui" && (
            <div className="space-y-1">
              <label htmlFor="pd-openui-code" className={labelCls}>
                OpenUI Lang 代码
              </label>
              <textarea
                id="pd-openui-code"
                rows={6}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={
                  'root = Card("趋势", null, [], null, null, [chart])\nchart = SummaryChart("完成数", [{ label: "周一", value: 4 }], null, null, null, "个")'
                }
                className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          <div className="min-h-[1lh] text-caption text-destructive">{error}</div>
          <div className="-mx-5 -mb-5 flex justify-end gap-2 rounded-b-2xl border-t border-border/60 bg-muted/40 px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 items-center rounded-lg border border-border bg-background px-3 text-footnote font-medium text-foreground hover:bg-muted cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              aria-disabled={saving}
              className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-footnote font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
            >
              {saving ? "保存中…" : mode === "edit" ? "保存" : "添加"}
            </button>
          </div>
        </form>
      </ModalShell>
    );
  }

  return { FolderDialog, BoardDialog, CardDialog, ConfirmDialog };
}
