import { Blocks, Cpu, Info, SlidersHorizontal, X } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import type { AppPreferences } from "@/lib/preferences";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { SidebarPreferences } from "@/sidebar/types";
import { AboutPane } from "./AboutPane";
import { PreferencesPane } from "./PreferencesPane";
import { ProvidersSettingsPane } from "./ProvidersPane";

const ExtensionsPanel = lazy(() =>
  import("@/components/panels/ExtensionsPanel").then((m) => ({ default: m.ExtensionsPanel })),
);

export type SettingsTabId = "preferences" | "providers" | "extensions" | "about";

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

  const navButtonClass = (active: boolean) =>
    cn(
      "flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left transition-colors cursor-pointer",
      active
        ? "coco-glass-active-pill font-medium text-sidebar-foreground"
        : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
    );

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

      <div className="coco-glass-sheet relative z-10 flex h-[min(680px,88dvh)] w-full max-w-[860px] overflow-hidden rounded-2xl">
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
              className={navButtonClass(activeTab === "preferences")}
            >
              <SlidersHorizontal className="h-4 w-4 text-sidebar-muted" />
              偏好设置
            </button>

            <div className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-sidebar-muted">Agent</div>
              <button
                type="button"
                onClick={() => setActiveTab("providers")}
                className={navButtonClass(activeTab === "providers")}
              >
                <Cpu className="h-4 w-4 text-sidebar-muted" />
                AI 提供方
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("extensions")}
                className={navButtonClass(activeTab === "extensions")}
              >
                <Blocks className="h-4 w-4 text-sidebar-muted" />
                扩展
              </button>
            </div>

            <div className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-sidebar-muted">其他</div>
              <button
                type="button"
                onClick={() => setActiveTab("about")}
                className={navButtonClass(activeTab === "about")}
              >
                <Info className="h-4 w-4 text-sidebar-muted" />
                关于
              </button>
            </div>
          </div>
        </nav>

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
              <PreferencesPane
                theme={theme}
                onChangeTheme={onChangeTheme}
                appPrefs={appPrefs}
                onChangeAppPrefs={onChangeAppPrefs}
                sidebarPrefs={sidebarPrefs}
                onChangeSidebarPrefs={onChangeSidebarPrefs}
              />
            )}
            {activeTab === "providers" && <ProvidersSettingsPane onChanged={onProvidersChanged} />}
            {activeTab === "extensions" && (
              <Suspense
                fallback={<div className="py-6 text-[13px] text-muted-foreground">正在加载...</div>}
              >
                <ExtensionsPanel embedded />
              </Suspense>
            )}
            {activeTab === "about" && <AboutPane />}
          </div>
        </div>
      </div>
    </div>
  );
}
