import { AlertTriangle, CheckCircle2, Database } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PanelEmptyState, PanelShell } from "@/components/PanelLayout";
import { DatasetsPanelSkeleton, DataTableSkeleton } from "@/components/skeletons";
import { Badge } from "@/components/ui/badge";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { DEFAULT_DATASET_PREVIEW_LIMIT } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import {
  type ConnectorHealthDto,
  type DatasetRowsPageDto,
  type DatasetSummaryDto,
  orpc,
} from "@/lib/orpc";
import { CONNECTOR_STATE_LABEL } from "@/lib/presentation";
import { cn } from "@/lib/utils";

export function DatasetsPanel() {
  const [health, setHealth] = useState<ConnectorHealthDto[]>([]);
  const [datasets, setDatasets] = useState<DatasetSummaryDto[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState<DatasetRowsPageDto | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const { loading, error, setError, runLoad } = useAsyncPanel();

  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  const load = useCallback(async () => {
    await runLoad(async () => {
      const [nextHealth, nextDatasets] = await Promise.all([
        orpc.connector.listHealth(),
        orpc.dataset.list(),
      ]);
      setHealth(nextHealth);
      setDatasets(nextDatasets);
      const current = selectedIdRef.current;
      const target =
        current && nextDatasets.some((d) => d.datasetId === current)
          ? current
          : (nextDatasets[0]?.datasetId ?? null);
      setSelectedId(target);
      if (target) {
        const nextPage = await orpc.dataset.getRows({
          datasetId: target,
          offset: 0,
          limit: DEFAULT_DATASET_PREVIEW_LIMIT,
        });
        setPage(nextPage);
      } else {
        setPage(null);
      }
    }, "加载数据集状态失败");
  }, [runLoad]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSelectDataset = async (datasetId: string) => {
    setSelectedId(datasetId);
    setError(null);
    setPreviewLoading(true);
    try {
      const nextPage = await orpc.dataset.getRows({
        datasetId,
        offset: 0,
        limit: DEFAULT_DATASET_PREVIEW_LIMIT,
      });
      setPage(nextPage);
    } catch (err) {
      setError(getErrorMessage(err, "加载数据集快照失败"));
    } finally {
      setPreviewLoading(false);
    }
  };

  const columns =
    page && page.rows.length > 0 ? [...new Set(page.rows.flatMap((row) => Object.keys(row)))] : [];
  const keyedRows = (() => {
    if (!page) return [];
    const seen = new Map<string, number>();
    return page.rows.map((row) => {
      const base =
        typeof row.id === "string" || typeof row.id === "number"
          ? `id:${row.id}`
          : JSON.stringify(row);
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return { key: `${page.snapshotId ?? "none"}:${base}#${count}`, row };
    });
  })();

  const isInitialLoading = loading && health.length === 0 && datasets.length === 0;

  return (
    <PanelShell title="数据集" loading={loading} onRefresh={() => void load()} error={error}>
      {isInitialLoading ? (
        <DatasetsPanelSkeleton />
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">连接器健康状态</h2>
            {health.length === 0 ? (
              <div className="coco-surface-card rounded-2xl px-4 py-5 text-xs text-muted-foreground">
                当前未注册外部平台连接器。接入业务连接器后，会在此显示限流、熔断与凭证状态。
              </div>
            ) : (
              <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
                {health.map((item) => (
                  <div
                    key={item.system}
                    className="flex items-center justify-between gap-4 px-4 py-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground">{item.system}</div>
                      {item.lastError && (
                        <div
                          className="truncate text-xs text-muted-foreground"
                          data-text-selectable
                        >
                          {item.lastError}
                        </div>
                      )}
                    </div>
                    <Badge tone={item.state === "healthy" ? "success" : "danger"}>
                      {CONNECTOR_STATE_LABEL[item.state]}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">已注册数据集</h2>
            {datasets.length === 0 ? (
              <PanelEmptyState
                icon={Database}
                title="暂无数据集"
                description="接入数据源同步任务后，看板会直接读取已发布的本地原子快照。"
              />
            ) : (
              <div className="coco-surface-card divide-y divide-border/60 rounded-2xl">
                {datasets.map((ds) => {
                  const isSelected = ds.datasetId === selectedId;
                  return (
                    <button
                      key={ds.datasetId}
                      type="button"
                      onClick={() => void handleSelectDataset(ds.datasetId)}
                      className={cn(
                        "flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-muted/60 cursor-pointer",
                        isSelected && "bg-muted/70",
                      )}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-foreground">{ds.datasetId}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          行数：{ds.rowCount ?? 0} · 上次同步：{ds.lastSyncedAt ?? "从未"}
                        </div>
                        {ds.lastSyncStatus === "rejected" && ds.lastError && (
                          <div className="mt-0.5 truncate text-xs text-warning-foreground">
                            最近批次被质量闸门拒绝：{ds.lastError}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {ds.isStale ? (
                          <Badge tone="warning">
                            <AlertTriangle className="mr-1 h-3 w-3" />
                            已过期
                          </Badge>
                        ) : (
                          <Badge tone="success">
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            新鲜
                          </Badge>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {previewLoading ? (
            <section className="space-y-2">
              <h2 className="text-xs font-medium text-muted-foreground">快照预览加载中...</h2>
              <DataTableSkeleton rows={4} />
            </section>
          ) : (
            page && (
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-medium text-muted-foreground">
                    快照预览 · {page.datasetId}（共 {page.totalRows} 行）
                  </h2>
                </div>
                {page.rows.length === 0 ? (
                  <div className="coco-surface-card rounded-2xl px-4 py-6 text-xs text-muted-foreground">
                    当前无已发布的有效快照行。
                  </div>
                ) : (
                  <div
                    className="coco-surface-card overflow-x-auto rounded-2xl"
                    data-text-selectable
                  >
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border/60 text-muted-foreground">
                        <tr>
                          {columns.map((col) => (
                            <th key={col} className="px-3 py-2 font-medium whitespace-nowrap">
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/50">
                        {keyedRows.map(({ key, row }) => (
                          <tr key={key}>
                            {columns.map((col) => (
                              <td key={col} className="px-3 py-2 align-top text-foreground/90">
                                {row[col] === null || row[col] === undefined
                                  ? "—"
                                  : typeof row[col] === "object"
                                    ? JSON.stringify(row[col])
                                    : String(row[col])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )
          )}
        </>
      )}
    </PanelShell>
  );
}
