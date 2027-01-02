import { AlertCircle, type LucideIcon, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  illustration,
  title,
  description,
  action,
  centered = false,
}: {
  icon?: LucideIcon;
  illustration?: ReactNode;
  title?: string;
  description: string;
  action?: ReactNode;
  centered?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 text-center",
        centered ? "flex-1 pt-8 pb-24" : "py-16",
      )}
    >
      {illustration
        ? illustration
        : Icon && (
            <Icon
              className="mb-1.5 h-6 w-6 text-muted-foreground/45"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )}
      {title && <div className="text-body font-medium text-foreground text-balance">{title}</div>}
      {description && (
        <p className="max-w-[30em] text-subheadline leading-relaxed text-muted-foreground text-pretty">
          {description}
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function PanelShell({
  title,
  titleNode,
  description,
  loading,
  onRefresh,
  error,
  actions,
  embedded = false,
  children,
}: {
  title: string;
  titleNode?: ReactNode;
  description?: string;
  loading: boolean;
  onRefresh: () => void;
  error: string | null;
  actions?: ReactNode;
  embedded?: boolean;
  children: ReactNode;
}) {
  const body = (
    <div
      className={
        embedded
          ? "w-full space-y-5"
          : "mx-auto flex min-h-full w-full max-w-4xl flex-col space-y-5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {titleNode ?? <h1 className="text-title font-semibold text-foreground">{title}</h1>}
          {description && (
            <p className="text-footnote leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {actions}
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
