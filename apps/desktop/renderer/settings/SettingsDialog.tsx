import { Blocks, Cpu, FileText, Info, LayoutGrid, SlidersHorizontal, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { PanelListSkeleton } from "@/components/skeletons";
import type { AppPreferences } from "@/lib/preferences";
import type { ThemePreference } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { SidebarPreferences } from "@/sidebar/types";
import { AboutPane } from "./AboutPane";
import { AuditPane } from "./AuditPane";
import type { SettingsDestination } from "./destination";
import { GenUIGalleryPane } from "./GenUIGalleryPane";
import { PreferencesPane } from "./PreferencesPane";
import { ProvidersSettingsPane } from "./ProvidersPane";

const ExtensionsPanel = lazy(() =>
  import("@/components/panels/ExtensionsPanel").then((m) => ({ default: m.ExtensionsPanel })),
);

export type { SettingsDestination, SettingsTabId } from "./destination";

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
  initialTab?: SettingsDestination;
  onClose: () => void;
  theme: ThemePreference;
  onChangeTheme: (next: ThemePreference) => void;
  appPrefs: AppPreferences;
  onChangeAppPrefs: (next: AppPreferences) => void;
  sidebarPrefs: SidebarPreferences;
  onChangeSidebarPrefs: (next: SidebarPreferences) => void;
  onProvidersChanged: () => Promise<void>;
}) {
  const [destination, setDestination] = useState<SettingsDestination>(initialTab);
  const activeTab =
    destination === "mcp" || typeof destination === "object" ? "extensions" : destination;
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) setDestination(initialTab);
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
        if (e.defaultPrevented) return;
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
      "flex min-h-8 shrink-0 text-subheadline items-center gap-2 rounded-lg px-2.5 text-left transition-colors sm:w-full sm:gap-2.5 cursor-pointer",
      active
        ? "coco-glass-active-pill text-sidebar-foreground"
        : "text-sidebar-foreground/80 hover:bg-sidebar-hover hover:text-sidebar-foreground",
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-black/40 backdrop-blur-md"
      />

      <div
        ref={dialogRef}
        className="coco-glass-sheet relative z-10 flex h-[clamp(500px,82dvh,760px)] w-[clamp(320px,88vw,1080px)] flex-col overflow-hidden rounded-xl sm:flex-row"
      >
        <nav
          aria-label="设置导航"
          className="flex shrink-0 flex-row items-center gap-2 overflow-x-auto border-b border-sidebar-border bg-sidebar/55 p-2.5 sm:w-[216px] sm:flex-col sm:items-stretch sm:border-b-0 sm:border-r sm:p-3"
        >
          <div className="hidden items-center gap-2 px-2 py-1 sm:mb-3 sm:flex">
            <div className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-caption font-semibold text-primary-foreground">
              C
            </div>
            <span className="text-subheadline font-semibold text-sidebar-foreground">Coco</span>
          </div>

          <div className="flex flex-row items-center gap-1 text-subheadline sm:flex-col sm:items-stretch sm:gap-0 sm:space-y-4">
            <button
              type="button"
              aria-current={activeTab === "preferences" ? "page" : undefined}
              onClick={() => setDestination("preferences")}
              className={navButtonClass(activeTab === "preferences")}
            >
              <SlidersHorizontal className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
              偏好设置
            </button>

            <div className="flex flex-row items-center gap-1 sm:flex-col sm:items-stretch sm:space-y-1">
              <div className="hidden px-2.5 text-caption font-medium text-sidebar-muted sm:block">
                Agent
              </div>
              <button
                type="button"
                aria-current={activeTab === "providers" ? "page" : undefined}
                onClick={() => setDestination("providers")}
                className={navButtonClass(activeTab === "providers")}
              >
                <Cpu className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
                AI Provider
              </button>
              <button
                type="button"
                aria-current={activeTab === "extensions" ? "page" : undefined}
                onClick={() => setDestination("extensions")}
                className={navButtonClass(activeTab === "extensions")}
              >
                <Blocks className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
                扩展
              </button>
              <button
                type="button"
                aria-current={activeTab === "genui" ? "page" : undefined}
                onClick={() => setDestination("genui")}
                className={navButtonClass(activeTab === "genui")}
              >
                <LayoutGrid className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
                生成式 UI
              </button>
            </div>

            <div className="flex flex-row items-center gap-1 sm:flex-col sm:items-stretch sm:space-y-1">
              <div className="hidden px-2.5 text-caption font-medium text-sidebar-muted sm:block">
                其他
              </div>
              <button
                type="button"
                aria-current={activeTab === "audit" ? "page" : undefined}
                onClick={() => setDestination("audit")}
                className={navButtonClass(activeTab === "audit")}
              >
                <FileText className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
                审计日志
              </button>
              <button
                type="button"
                aria-current={activeTab === "about" ? "page" : undefined}
                onClick={() => setDestination("about")}
                className={navButtonClass(activeTab === "about")}
              >
                <Info className="h-4 w-4 text-sidebar-muted" aria-hidden="true" />
                关于
              </button>
            </div>
          </div>
        </nav>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="absolute right-2.5 top-2.5 z-20 inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="coco-scroll-fade-top min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-6 [scrollbar-gutter:stable] sm:px-7 sm:pb-7 sm:pt-7">
            {activeTab === "preferences" && (
              <PreferencesPane
                theme={theme}
                onChangeTheme={onChangeTheme}
                appPrefs={appPrefs}
                onChangeAppPrefs={onChangeAppPrefs}
                sidebarPrefs={sidebarPrefs}
                onChangeSidebarPrefs={onChangeSidebarPrefs}
                onOpenExtensions={() => setDestination("extensions")}
              />
            )}
            {activeTab === "providers" && <ProvidersSettingsPane onChanged={onProvidersChanged} />}
            {activeTab === "extensions" && (
              <Suspense fallback={<PanelListSkeleton rows={3} />}>
                <ExtensionsPanel
                  embedded
                  focusMcp={destination === "mcp"}
                  focusPlugin={typeof destination === "object" ? destination.pluginName : undefined}
                />
              </Suspense>
            )}
            {activeTab === "genui" && <GenUIGalleryPane />}
            {activeTab === "audit" && <AuditPane />}
            {activeTab === "about" && <AboutPane />}
          </div>
        </div>
      </div>
    </div>
  );
}
