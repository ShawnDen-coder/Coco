import { type LucideIcon, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PanelErrorBanner({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-4 py-2 text-xs text-red-600 dark:text-red-300">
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
  if (!Icon && !title) {
    return (
      <div className="coco-surface-card rounded-2xl px-4 py-12 text-center text-xs text-muted-foreground">
        {description}
      </div>
    );
  }
  return (
    <div className="coco-surface-card flex flex-col items-center gap-2 rounded-2xl px-4 py-12 text-center">
      {Icon && <Icon className="h-6 w-6 text-muted-foreground/70" />}
      {title && <div className="text-sm font-medium text-foreground">{title}</div>}
      <p className="max-w-md text-xs text-muted-foreground">{description}</p>
    </div>
  );
}

export function PanelTabs<T extends string>({
  tabs,
  activeTab,
  onSelect,
}: {
  tabs: ReadonlyArray<{ id: T; label: string; icon: LucideIcon }>;
  activeTab: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="inline-flex rounded-xl border border-border/70 bg-muted/40 p-1">
      {tabs.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() => onSelect(id)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors cursor-pointer",
            activeTab === id
              ? "bg-background font-medium text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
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
  description: string;
  loading: boolean;
  onRefresh: () => void;
  error: string | null;
  children: ReactNode;
}) {
  return (
    <main className="min-h-0 flex-1 overflow-y-auto px-4 pt-16 pb-10 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-foreground">
              {title}
            </h1>
            <p className="mt-1 text-xs text-muted-foreground">{description}</p>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            刷新
          </Button>
        </div>

        {error && <PanelErrorBanner message={error} />}
        {children}
      </div>
    </main>
  );
}
