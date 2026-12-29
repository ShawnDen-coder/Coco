import { AlertCircle, type LucideIcon, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

export function PanelErrorBanner({ message }: { message: string }) {
  return (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription data-text-selectable>{message}</AlertDescription>
    </Alert>
  );
}

export function PanelEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon?: LucideIcon;
  title?: string;
  description: string;
  action?: ReactNode;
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
      {action && <div className="mt-2">{action}</div>}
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
    <Tabs value={activeTab} onValueChange={(value) => onSelect(value as T)} className="gap-0">
      <TabsList variant="line">
        {tabs.map(({ id, label, count, icon: Icon }) => (
          <TabsTrigger key={id} value={id}>
            {Icon && <Icon className="h-3.5 w-3.5" />}
            <span>{label}</span>
            {count !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-px text-[11px] leading-4 tabular-nums",
                  activeTab === id ? "bg-muted text-foreground/85" : "text-muted-foreground/80",
                )}
              >
                {count}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

export function PanelShell({
  title,
  description,
  loading,
  onRefresh,
  error,
  embedded = false,
  children,
}: {
  title: string;
  description?: string;
  loading: boolean;
  onRefresh: () => void;
  error: string | null;
  embedded?: boolean;
  children: ReactNode;
}) {
  const body = (
    <div
      className={
        embedded
          ? "mx-auto w-full max-w-[min(100%,860px)] space-y-5"
          : "mx-auto max-w-4xl space-y-5"
      }
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">{title}</h1>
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
  );

  return embedded ? (
    body
  ) : (
    <main className="min-h-0 flex-1 overflow-y-auto px-5 pt-12 pb-10 sm:px-8">{body}</main>
  );
}
