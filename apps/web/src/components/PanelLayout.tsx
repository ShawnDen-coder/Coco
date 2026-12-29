import { type LucideIcon, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PanelErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-xl bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300">
      {message}
    </div>
  );
}

export function PanelEmptyState({
  icon: Icon,
  title,
  description,
}: {
  icon?: LucideIcon;
  title?: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl bg-[var(--well-bg)] px-6 py-14 text-center">
      {Icon && (
        <div className="mb-1 flex h-9 w-9 items-center justify-center rounded-xl bg-muted/80 text-muted-foreground">
          <Icon className="h-[18px] w-[18px]" />
        </div>
      )}
      {title && <div className="text-[13px] font-medium text-foreground">{title}</div>}
      <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">{description}</p>
    </div>
  );
}

export function PanelTabs<T extends string>({
  tabs,
  activeTab,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: T; label: string; count?: number; icon?: LucideIcon }>;
  activeTab: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="flex items-center gap-1 border-b border-border/70">
      {tabs.map(({ id, label, count, icon: Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            className={cn(
              "relative inline-flex items-center gap-1.5 px-3 pb-2.5 pt-1 text-[13px] transition-colors cursor-pointer",
              active
                ? "font-medium text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            <span>{label}</span>
            {count !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px text-[11px] leading-4 tabular-nums",
                  active ? "bg-muted text-foreground/85" : "text-muted-foreground/80",
                )}
              >
                {count}
              </span>
            )}
            {active && (
              <span
                className="absolute inset-x-2 bottom-[-1px] h-[1.5px] rounded-full bg-foreground"
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PanelShell({
  title,
  description,
  loading,
  onRefresh,
  error,
  children,
}: {
  title: string;
  description?: string;
  loading: boolean;
  onRefresh: () => void;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-5 pt-14 pb-12 sm:px-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
              {title}
            </h1>
            {description && (
              <p className="text-[12px] leading-relaxed text-muted-foreground">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="刷新"
            aria-label="刷新"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>

        {error && <PanelErrorBanner message={error} />}
        {children}
      </div>
    </main>
  );
}
