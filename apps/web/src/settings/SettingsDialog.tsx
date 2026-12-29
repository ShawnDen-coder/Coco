import { Blocks, Cpu, Info, ShieldCheck, SlidersHorizontal, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PanelListSkeleton } from "@/components/skeletons";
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
const GovernancePanel = lazy(() =>
  import("@/components/panels/GovernancePanel").then((m) => ({ default: m.GovernancePanel })),
);

export type SettingsTabId = "preferences" | "providers" | "extensions" | "governance" | "about";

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
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) setActiveTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement as HTMLElement | null;
    const dialogEl = dialogRef.current;
    const getFocusable = () =>
      dialogEl
        ? Array.from(
            dialogEl.querySelectorAll<HTMLElement>(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          )
        : [];
    const focusables = getFocusable();
    focusables[0]?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        return;
      }
      if (e.key === "Tab" && dialogEl) {
        const items = getFocusable();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const navButtonClass = (active: boolean) =>
    cn(
      "flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-left transition-colors sm:w-full sm:gap-2.5 cursor-pointer",
      active
        ? "coco-glass-active-pill font-medium text-sidebar-foreground"
        : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6"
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

      <div
        ref={dialogRef}
        className="coco-glass-sheet relative z-10 flex h-[min(640px,90dvh)] w-full max-w-[820px] flex-col overflow-hidden rounded-xl sm:h-[min(640px,86dvh)] sm:flex-row"
      >
        <nav className="flex shrink-0 flex-row items-center gap-2 overflow-x-auto border-b border-sidebar-border bg-sidebar/55 p-2.5 sm:w-[200px] sm:flex-col sm:items-stretch sm:border-b-0 sm:border-r sm:p-2.5">
          <div className="hidden items-center gap-2 px-2 py-1 sm:mb-3 sm:flex">
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-foreground">
              C
            </div>
            <span className="text-[13px] font-semibold tracking-[-0.01em] text-sidebar-foreground">
              Coco
            </span>
          </div>

          <div className="flex flex-row items-center gap-1 text-[13px] sm:flex-col sm:items-stretch sm:gap-0 sm:space-y-5">
            <button
              type="button"
              onClick={() => setActiveTab("preferences")}
              className={navButtonClass(activeTab === "preferences")}
            >
              <SlidersHorizontal className="h-4 w-4 text-sidebar-muted" />
              偏好设置
            </button>

            <div className="flex flex-row items-center gap-1 sm:flex-col sm:items-stretch sm:space-y-1">
              <div className="hidden px-2.5 text-[11px] font-medium text-sidebar-muted sm:block">
                Agent
              </div>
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
              <button
                type="button"
                onClick={() => setActiveTab("governance")}
                className={navButtonClass(activeTab === "governance")}
              >
                <ShieldCheck className="h-4 w-4 text-sidebar-muted" />
                治理
              </button>
            </div>

            <div className="flex flex-row items-center gap-1 sm:flex-col sm:items-stretch sm:space-y-1">
              <div className="hidden px-2.5 text-[11px] font-medium text-sidebar-muted sm:block">
                其他
              </div>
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
          <div className="flex h-10 shrink-0 items-center justify-end px-2.5">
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
              <Suspense fallback={<PanelListSkeleton rows={3} />}>
                <ExtensionsPanel embedded />
              </Suspense>
            )}
            {activeTab === "governance" && (
              <Suspense fallback={<PanelListSkeleton rows={3} />}>
                <GovernancePanel embedded />
              </Suspense>
            )}
            {activeTab === "about" && <AboutPane />}
          </div>
        </div>
      </div>
    </div>
  );
}
