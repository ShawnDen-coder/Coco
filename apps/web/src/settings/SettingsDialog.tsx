import {
  ArrowDown,
  ArrowUp,
  Cpu,
  Info,
  LogOut,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type ProviderInfo } from "@/lib/orpc";
import type { AppPreferences, FontSizePreference } from "@/lib/preferences";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import {
  createDefaultSidebarPreferences,
  getAllSidebarNavItems,
  getAllSidebarSections,
  moveItemId,
  orderByIds,
} from "@/sidebar/registry";
import type { SidebarPreferences } from "@/sidebar/types";

export type SettingsTabId = "preferences" | "providers" | "about";

/** Clean Apple HIG / Lody toggle switch */
function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-150 cursor-pointer disabled:opacity-45",
        checked ? "bg-primary" : "bg-muted-foreground/28",
      )}
    >
      <span
        className={cn(
          "h-[18px] w-[18px] rounded-full bg-white shadow-sm transition-transform duration-150 dark:bg-[#141416]",
          checked ? "translate-x-[16px]" : "translate-x-0",
          !checked && "dark:bg-white/85",
        )}
      />
    </button>
  );
}

/**
 * Open, flat Lody-style settings section: no heavy outer card boxes inside the
 * settings sheet — spacing and calm horizontal rhythm carry the hierarchy.
 */
function SettingSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

function SettingRow({
  label,
  description,
  control,
}: {
  label: string;
  description?: string;
  control: ReactNode;
}) {
  return (
    <div className="flex min-h-[42px] items-center justify-between gap-4 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] text-foreground/90">{label}</div>
        {description && (
          <div className="mt-0.5 text-[12px] text-muted-foreground">{description}</div>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

function ProvidersSettingsPane({ onChanged }: { onChanged: () => Promise<void> }) {
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [editingKey, setEditingKey] = useState(false);

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, fallback: string): Promise<T | undefined> => {
      setError(null);
      try {
        return await fn();
      } catch (err) {
        setError(getErrorMessage(err, fallback));
        return undefined;
      }
    },
    [],
  );

  const loadProvider = useCallback(async () => {
    setLoading(true);
    try {
      const list = await run(() => orpc.provider.list(), "加载 DeepSeek 状态失败");
      const first = list?.[0] ?? null;
      setProvider(first);
      setEditingKey(!first?.configured);
    } finally {
      setLoading(false);
    }
  }, [run]);

  useEffect(() => {
    void loadProvider();
  }, [loadProvider]);

  const handleSaveApiKey = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyValue.trim();
    if (!trimmed) return;
    setSavingKey(true);
    try {
      const next = await run(
        () => orpc.provider.setApiKey({ providerId: DEFAULT_PROVIDER_ID, apiKey: trimmed }),
        "保存 DeepSeek API Key 失败",
      );
      if (next) {
        setProvider(next[0] ?? null);
        setApiKeyValue("");
        setEditingKey(false);
        await onChanged();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const handleDisconnect = async () => {
    const next = await run(
      () => orpc.provider.logout({ providerId: DEFAULT_PROVIDER_ID }),
      "断开 DeepSeek 连接失败",
    );
    if (next) {
      setProvider(next[0] ?? null);
      setEditingKey(true);
      await onChanged();
    }
  };

  const configured = Boolean(provider?.configured);

  return (
    <div className="space-y-7">
      <div className="space-y-1">
        <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">AI 提供方</h2>
        <p className="text-[12px] text-muted-foreground">API Key 仅驻留内存，不写入磁盘。</p>
      </div>

      {error && (
        <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-6 text-[13px] text-muted-foreground">正在加载...</div>
      ) : (
        <section className="space-y-4">
          {/* Open provider row */}
          <div className="flex items-center justify-between gap-4 py-1">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-[13px] font-semibold text-foreground">
                D
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-medium text-foreground">
                    {provider?.name ?? "DeepSeek"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-1.5 w-1.5 rounded-full",
                      configured ? "bg-emerald-500" : "bg-muted-foreground/40",
                    )}
                    title={configured ? "已连接" : "未配置"}
                  />
                </div>
                <div className="text-[12px] text-muted-foreground">
                  {configured ? (
                    <span className="tabular-nums">{provider?.modelCount ?? 0} 个模型</span>
                  ) : (
                    "未配置密钥"
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {configured && !editingKey && (
                <button
                  type="button"
                  onClick={() => setEditingKey(true)}
                  className="h-8 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  更新密钥
                </button>
              )}
              {configured && (
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-500 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  断开
                </button>
              )}
            </div>
          </div>

          {/* Inline recessed key input well */}
          {editingKey && (
            <form
              onSubmit={(e) => void handleSaveApiKey(e)}
              className="flex items-center gap-2 pl-11"
            >
              <div className="coco-field-well flex h-9 flex-1 items-center rounded-lg px-3">
                <input
                  type="password"
                  placeholder="sk-..."
                  value={apiKeyValue}
                  onChange={(e) => setApiKeyValue(e.target.value)}
                  className="w-full bg-transparent font-mono text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
                />
              </div>
              <button
                type="submit"
                disabled={!apiKeyValue.trim() || savingKey}
                className="h-9 shrink-0 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                {savingKey ? "保存中..." : "保存"}
              </button>
              {configured && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(false);
                    setApiKeyValue("");
                  }}
                  className="h-9 shrink-0 rounded-lg px-2.5 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  取消
                </button>
              )}
            </form>
          )}
        </section>
      )}
    </div>
  );
}

export function SettingsDialog({
  open,
  initialTab = "preferences",
  onClose,
  theme,
  onChangeTheme,
  appPrefs,
  onChangeAppPrefs,
  sidebarPrefs,
  onChangeSidebarPrefs,
  onProvidersChanged,
}: {
  open: boolean;
  initialTab?: SettingsTabId;
  onClose: () => void;
  theme: ThemePreference;
  onChangeTheme: (next: ThemePreference) => void;
  appPrefs: AppPreferences;
  onChangeAppPrefs: (next: AppPreferences) => void;
  sidebarPrefs: SidebarPreferences;
  onChangeSidebarPrefs: (next: SidebarPreferences) => void;
  onProvidersChanged: () => Promise<void>;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);

  useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const navItems = orderByIds(getAllSidebarNavItems(), sidebarPrefs.navOrder);
  const sections = orderByIds(getAllSidebarSections(), sidebarPrefs.sectionOrder);

  const toggleHidden = (list: string[], id: string) =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  const selectClass =
    "h-8 min-w-[132px] rounded-lg border border-border bg-muted/40 px-2.5 text-[13px] text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring cursor-pointer";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      <button
        type="button"
        aria-label="关闭设置"
        onClick={onClose}
        className="fixed inset-0 bg-black/40 backdrop-blur-md cursor-default"
      />

      <div className="coco-glass-sheet relative z-10 flex h-[min(660px,88dvh)] w-full max-w-[820px] overflow-hidden rounded-2xl">
        {/* Left navigation rail (Lody flat calm structure) */}
        <nav className="flex w-[196px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar/55 p-3 sm:w-[216px]">
          <div className="mb-3 flex items-center gap-2 px-2 py-1">
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
              C
            </div>
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-sidebar-foreground">
              Coco
            </span>
          </div>

          <div className="space-y-5 text-[13px]">
            <button
              type="button"
              onClick={() => setActiveTab("preferences")}
              className={cn(
                "flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors cursor-pointer",
                activeTab === "preferences"
                  ? "coco-glass-active-pill font-medium text-sidebar-foreground"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
              )}
            >
              <SlidersHorizontal className="h-4 w-4 text-sidebar-muted" />
              偏好设置
            </button>

            <div className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-sidebar-muted">Agent</div>
              <button
                type="button"
                onClick={() => setActiveTab("providers")}
                className={cn(
                  "flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors cursor-pointer",
                  activeTab === "providers"
                    ? "coco-glass-active-pill font-medium text-sidebar-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
                )}
              >
                <Cpu className="h-4 w-4 text-sidebar-muted" />
                AI 提供方
              </button>
            </div>

            <div className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-sidebar-muted">其他</div>
              <button
                type="button"
                onClick={() => setActiveTab("about")}
                className={cn(
                  "flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors cursor-pointer",
                  activeTab === "about"
                    ? "coco-glass-active-pill font-medium text-sidebar-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
                )}
              >
                <Info className="h-4 w-4 text-sidebar-muted" />
                关于
              </button>
            </div>
          </div>
        </nav>

        {/* Right open content pane (dedicated close bar prevents overlap with scrolled rows) */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center justify-end px-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭设置"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="coco-scroll-fade-top min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-4 sm:px-10">
            {activeTab === "preferences" && (
              <div className="max-w-[540px] space-y-8">
                <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">
                  偏好设置
                </h2>

                <SettingSection title="外观">
                  <SettingRow
                    label="主题"
                    control={
                      <select
                        value={theme}
                        onChange={(e) => onChangeTheme(e.target.value as ThemePreference)}
                        aria-label="主题"
                        className={selectClass}
                      >
                        <option value="dark">深色</option>
                        <option value="light">浅色</option>
                        <option value="system">跟随系统</option>
                      </select>
                    }
                  />
                  <SettingRow
                    label="字号"
                    control={
                      <select
                        value={appPrefs.fontSize}
                        onChange={(e) =>
                          onChangeAppPrefs({
                            ...appPrefs,
                            fontSize: e.target.value as FontSizePreference,
                          })
                        }
                        aria-label="字号"
                        className={selectClass}
                      >
                        <option value="compact">紧凑</option>
                        <option value="default">默认</option>
                        <option value="large">宽松</option>
                      </select>
                    }
                  />
                  <SettingRow
                    label="全宽显示"
                    control={
                      <ToggleSwitch
                        checked={appPrefs.fullWidth}
                        onChange={(fullWidth) => onChangeAppPrefs({ ...appPrefs, fullWidth })}
                        label="全宽显示"
                      />
                    }
                  />
                </SettingSection>

                <SettingSection title="会话">
                  <SettingRow
                    label="排队消息行为"
                    control={
                      <div className="inline-flex items-center rounded-lg border border-border bg-muted/50 p-0.5 text-[12px]">
                        <button
                          type="button"
                          onClick={() =>
                            onChangeAppPrefs({ ...appPrefs, defaultSendMode: "follow_up" })
                          }
                          className={cn(
                            "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
                            appPrefs.defaultSendMode === "follow_up"
                              ? "coco-glass-active-pill font-medium text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          排队
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onChangeAppPrefs({ ...appPrefs, defaultSendMode: "steer" })
                          }
                          className={cn(
                            "rounded-md px-2.5 py-1 transition-colors cursor-pointer",
                            appPrefs.defaultSendMode === "steer"
                              ? "coco-glass-active-pill font-medium text-foreground"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          引导
                        </button>
                      </div>
                    }
                  />
                  <SettingRow
                    label="折叠已完成回合过程"
                    control={
                      <ToggleSwitch
                        checked={appPrefs.foldCompletedTurns}
                        onChange={(foldCompletedTurns) =>
                          onChangeAppPrefs({ ...appPrefs, foldCompletedTurns })
                        }
                        label="折叠已完成回合过程"
                      />
                    }
                  />
                  <SettingRow
                    label="键盘快捷键"
                    control={
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                            ⌘B
                          </kbd>
                          侧栏
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <kbd className="rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono">
                            ⌘K
                          </kbd>
                          搜索
                        </span>
                      </div>
                    }
                  />
                </SettingSection>

                <SettingSection title="侧边栏">
                  {navItems.map((item, idx) => {
                    const hidden = sidebarPrefs.hiddenNavIds.includes(item.id);
                    return (
                      <SettingRow
                        key={item.id}
                        label={item.label}
                        control={
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              title="上移"
                              onClick={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  navOrder: moveItemId(sidebarPrefs.navOrder, item.id, "up"),
                                })
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === navItems.length - 1}
                              title="下移"
                              onClick={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  navOrder: moveItemId(sidebarPrefs.navOrder, item.id, "down"),
                                })
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <ToggleSwitch
                              checked={!hidden}
                              onChange={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  hiddenNavIds: toggleHidden(sidebarPrefs.hiddenNavIds, item.id),
                                })
                              }
                              label={`显示 ${item.label}`}
                            />
                          </div>
                        }
                      />
                    );
                  })}

                  {sections.map((section, idx) => {
                    const hidden = sidebarPrefs.hiddenSectionIds.includes(section.id);
                    return (
                      <SettingRow
                        key={section.id}
                        label={section.label}
                        control={
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              title="上移"
                              onClick={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  sectionOrder: moveItemId(
                                    sidebarPrefs.sectionOrder,
                                    section.id,
                                    "up",
                                  ),
                                })
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === sections.length - 1}
                              title="下移"
                              onClick={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  sectionOrder: moveItemId(
                                    sidebarPrefs.sectionOrder,
                                    section.id,
                                    "down",
                                  ),
                                })
                              }
                              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <ToggleSwitch
                              checked={!hidden}
                              onChange={() =>
                                onChangeSidebarPrefs({
                                  ...sidebarPrefs,
                                  hiddenSectionIds: toggleHidden(
                                    sidebarPrefs.hiddenSectionIds,
                                    section.id,
                                  ),
                                })
                              }
                              label={`显示 ${section.label}`}
                            />
                          </div>
                        }
                      />
                    );
                  })}
                </SettingSection>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSidebarPrefs({
                        ...createDefaultSidebarPreferences(),
                        collapsed: sidebarPrefs.collapsed,
                      })
                    }
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    恢复侧边栏默认配置
                  </button>
                </div>
              </div>
            )}

            {activeTab === "providers" && (
              <div className="max-w-[540px]">
                <ProvidersSettingsPane onChanged={onProvidersChanged} />
              </div>
            )}

            {activeTab === "about" && (
              <div className="max-w-[540px] space-y-7">
                <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">
                  关于 Coco
                </h2>
                <SettingSection title="信息">
                  <SettingRow
                    label="引擎"
                    control={
                      <span className="font-mono text-[12px] text-muted-foreground">
                        pi-coding-agent
                      </span>
                    }
                  />
                  <SettingRow
                    label="会话"
                    control={
                      <span className="text-[12px] text-muted-foreground">
                        并发运行 · 本地 JSONL
                      </span>
                    }
                  />
                </SettingSection>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
