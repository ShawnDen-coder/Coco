import { Skeleton } from "@/components/ui/skeleton";

const ROW_KEYS = ["r1", "r2", "r3", "r4"] as const;
const SHORT_ROW_KEYS = ["s1", "s2", "s3"] as const;

/** ReUI-style app boot skeleton mirroring Coco's sidebar + transcript shell. */
export function AppBootSkeleton() {
  return (
    <div
      className="coco-ambient-canvas flex min-h-dvh w-full overflow-hidden"
      role="status"
      aria-label="正在连接 Coco"
    >
      <aside className="hidden w-[280px] shrink-0 flex-col gap-5 border-r border-sidebar-border bg-sidebar p-3 md:flex">
        <div className="flex items-center gap-2.5 px-1 py-1">
          <Skeleton className="h-6 w-6 rounded-full" />
          <Skeleton className="h-4 w-16" />
        </div>
        <div className="space-y-2">
          {SHORT_ROW_KEYS.map((key) => (
            <div key={key} className="flex items-center gap-2.5 px-2 py-1.5">
              <Skeleton className="h-4 w-4 rounded" />
              <Skeleton className="h-3.5 flex-1" />
            </div>
          ))}
        </div>
        <div className="mt-2 space-y-2">
          <Skeleton className="mx-2 h-3 w-14" />
          {ROW_KEYS.map((key) => (
            <div key={key} className="flex items-center gap-2.5 px-2 py-2">
              <Skeleton className="h-3.5 flex-1" />
            </div>
          ))}
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col items-center justify-between px-6 py-8">
        <div className="flex w-full max-w-3xl flex-1 flex-col justify-center gap-6">
          <div className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 rounded-xl" />
            <div className="space-y-2">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-3 w-64" />
            </div>
          </div>
          <div className="space-y-2.5">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-5/6" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        </div>
        <Skeleton className="h-20 w-full max-w-3xl rounded-xl" />
      </main>
    </div>
  );
}

/** Lazy view suspense fallback mimicking a management panel frame. */
export function ViewPaneSkeleton() {
  return (
    <main
      className="min-h-0 flex-1 overflow-y-auto px-5 pt-12 pb-10 sm:px-8"
      role="status"
      aria-label="正在加载视图"
    >
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-3 w-64" />
          </div>
          <Skeleton className="h-7 w-7 rounded-md" />
        </div>
        <PanelListSkeleton rows={3} />
      </div>
    </main>
  );
}

export function PanelListSkeleton({ rows = 3 }: { rows?: number }) {
  const keys = ROW_KEYS.slice(0, Math.min(rows, ROW_KEYS.length));
  return (
    <div
      className="coco-surface-card divide-y divide-border/60 rounded-2xl"
      role="status"
      aria-label="正在加载列表"
    >
      {keys.map((key) => (
        <div key={key} className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center gap-2">
                <Skeleton className="h-3.5 w-36" />
                <Skeleton className="h-4 w-12 rounded-full" />
              </div>
              <Skeleton className="h-3 w-56 max-w-full" />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton className="h-6 w-10 rounded-full" />
            <Skeleton className="h-7 w-7 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Adapted from ReUI c-skeleton-5 pattern for tabular snapshots and run logs. */
export function DataTableSkeleton({ rows = 4 }: { rows?: number }) {
  const keys = ROW_KEYS.slice(0, Math.min(rows, ROW_KEYS.length));
  return (
    <div className="coco-surface-card rounded-2xl p-4" role="status" aria-label="正在加载表格">
      <div className="flex gap-4 border-b border-border/60 pb-2.5">
        <Skeleton className="h-3.5 flex-1" />
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-3.5 w-16" />
      </div>
      <div className="divide-y divide-border/45">
        {keys.map((key) => (
          <div key={key} className="flex gap-4 py-3">
            <Skeleton className="h-3.5 flex-1" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="h-3.5 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function DatasetsPanelSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="正在加载数据集">
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <PanelListSkeleton rows={2} />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <PanelListSkeleton rows={2} />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-36" />
        <DataTableSkeleton rows={3} />
      </div>
    </div>
  );
}

export function SchedulesPanelSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="正在加载定时任务">
      <div className="space-y-2">
        <Skeleton className="h-3 w-20" />
        <PanelListSkeleton rows={2} />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <DataTableSkeleton rows={3} />
      </div>
    </div>
  );
}

export function GovernancePanelSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="正在加载治理记录">
      {SHORT_ROW_KEYS.map((key) => (
        <div key={key} className="coco-surface-card space-y-2.5 rounded-2xl p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-5 w-14 rounded-full" />
              <Skeleton className="h-5 w-14 rounded-full" />
            </div>
            <div className="flex items-center gap-2">
              <Skeleton className="h-7 w-14 rounded-full" />
              <Skeleton className="h-7 w-14 rounded-full" />
            </div>
          </div>
          <Skeleton className="h-3 w-72 max-w-full" />
        </div>
      ))}
    </div>
  );
}

export function ProvidersPaneSkeleton() {
  return (
    <div className="space-y-4 py-1" role="status" aria-label="正在加载提供方配置">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-8 rounded-lg" />
          <div className="space-y-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
        <Skeleton className="h-8 w-20 rounded-lg" />
      </div>
      <div className="space-y-2 pl-11">
        <Skeleton className="h-3 w-28" />
        <div className="flex gap-2">
          <Skeleton className="h-9 flex-1 rounded-lg" />
          <Skeleton className="h-9 w-16 rounded-lg" />
        </div>
      </div>
    </div>
  );
}
