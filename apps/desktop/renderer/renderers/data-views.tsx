import { AlertTriangle, BarChart3, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { getErrorMessage, hasErrorCode } from "@/lib/errors";
import { type DataSnapshotPageDto, orpc, type ToolCallView } from "@/lib/orpc";
import { renderPeople } from "./person";
import { TableControls, type TableExplorer, type TableRow } from "./table-controls";

export function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (typeof value === "object") {
    const rec = value as Record<string, unknown>;
    if (
      typeof rec.type === "string" &&
      (typeof rec.id === "number" || typeof rec.id === "string")
    ) {
      return `${rec.type}/${String(rec.id)}`;
    }
    if (typeof rec.name === "string") return rec.name;
    if (typeof rec.code === "string") return rec.code;
  }
  return JSON.stringify(value);
}

export function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === "object" && !Array.isArray(item)),
  );
}

export interface DataSnapshotState {
  page: DataSnapshotPageDto | null;
  loading: boolean;
  expired: boolean;
  error: string | null;
  offset: number;
  setOffset: (updater: number | ((prev: number) => number)) => void;
}

/**
 * Shared hook for paginated `dataRef` snapshot loading and expiry detection.
 * Reused across `PinnedToolOutputCard` and OpenUI `KvList`/`DataTable`/`SummaryChart`/`DiffCard`.
 */
export function useDataSnapshot(
  dataRef: string | undefined,
  options?: {
    enabled?: boolean;
    limit?: number;
    expiredMessage?: string;
    onExpired?: () => void;
  },
): DataSnapshotState {
  const enabled = options?.enabled ?? Boolean(dataRef);
  const limit = options?.limit ?? 20;
  const expiredMessage = options?.expiredMessage ?? "数据快照已过期";
  const onExpired = options?.onExpired;
  const ref = enabled ? dataRef : undefined;
  const [request, setRequest] = useState({ ref, limit, offset: 0 });
  const [result, setResult] = useState<{
    request: typeof request;
    page: DataSnapshotPageDto | null;
    error: string | null;
    expired: boolean;
  } | null>(null);
  // Reset before children render. The request object distinguishes A → B → A,
  // including a return to the same page while an earlier read is outstanding.
  if (request.ref !== ref || request.limit !== limit) setRequest({ ref, limit, offset: 0 });
  const setOffset: DataSnapshotState["setOffset"] = (update) => {
    setRequest((current) => {
      const offset = typeof update === "function" ? update(current.offset) : update;
      return current === request && current.offset !== offset ? { ...current, offset } : current;
    });
  };
  useEffect(() => {
    if (!request.ref) return;
    let cancelled = false;
    const { ref: dataRef, offset, limit } = request;
    orpc.dataRef
      .getPage({ dataRef, offset, limit })
      .then((page) => {
        if (cancelled) return;
        if (page.dataRef !== dataRef || page.offset !== offset)
          throw Error("快照不匹配，请重新查询。");
        setResult({ request, page, error: null, expired: false });
      })
      .catch((err) => {
        if (cancelled) return;
        const expired = hasErrorCode(err, "NOT_FOUND");
        setResult({
          request,
          page: null,
          expired,
          error: expired ? expiredMessage : getErrorMessage(err, "加载快照失败"),
        });
        if (expired) onExpired?.();
      });
    return () => {
      cancelled = true;
    };
  }, [request, expiredMessage, onExpired]);
  const current = result?.request === request ? result : null;
  return {
    page: current?.page ?? null,
    loading: Boolean(ref && !current),
    expired: current?.expired ?? false,
    error: current?.error ?? null,
    offset: request.offset,
    setOffset,
  };
}

export function KvListView({
  items,
  monoKeys = false,
  emptyLabel = "暂无字段数据",
}: {
  items: Array<{ label: string; value: string }>;
  monoKeys?: boolean;
  emptyLabel?: string;
}) {
  if (items.length === 0) {
    return <div className="text-footnote text-muted-foreground">{emptyLabel}</div>;
  }
  const seen = new Map<string, number>();
  return (
    <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 rounded-lg bg-muted/35 p-3 text-footnote">
      {items.map((item) => {
        const base = `${item.label}:${item.value}`;
        const count = (seen.get(base) ?? 0) + 1;
        seen.set(base, count);
        return (
          <div key={`${base}#${count}`} className="contents">
            <dt className={monoKeys ? "font-mono text-muted-foreground" : "text-muted-foreground"}>
              {item.label}
            </dt>
            <dd className="min-w-0 break-words font-medium text-foreground">{item.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function SnapshotStatusNotice({
  loading,
  error,
}: {
  loading?: boolean;
  error?: string | null;
}) {
  if (!loading && !error) return null;
  return (
    <div className="space-y-1.5">
      {loading && (
        <div className="inline-flex items-center gap-1.5 text-caption text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          正在读取快照...
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-caption text-amber-700 dark:text-amber-300">
          {error}
        </div>
      )}
    </div>
  );
}

type ColumnFormats = NonNullable<ToolCallView["uiHint"]>["columnFormats"];

export function formatDuration(value: unknown, minutesPerWorkday?: number, legacy = false) {
  if (value == null || value === "") return "—";
  const minutes =
    typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  if (typeof minutes !== "number" || !Number.isFinite(minutes)) return formatCell(value);
  if (!minutesPerWorkday) return `${minutes} 分钟`;
  const days = minutes / minutesPerWorkday;
  const rounded = Number(days.toFixed(2));
  const text =
    rounded === 0 && minutes !== 0 ? (minutes > 0 ? "<0.01" : ">-0.01") : String(rounded);
  return legacy ? text : `${text} 人天`;
}

export function DataTableView({
  columns,
  columnFormats,
  rows,
  page,
  limit,
  offset,
  loading,
  error,
  onOffsetChange,
  renderCell,
  rowKeyFor,
  explore,
}: {
  explore?: TableExplorer;
  columns: Array<{ key: string; label: string }>;
  columnFormats?: ColumnFormats;
  rows: Array<Record<string, unknown>>;
  page: DataSnapshotPageDto | null;
  limit: number;
  offset: number;
  loading: boolean;
  error: string | null;
  onOffsetChange: (nextOffset: number) => void;
  renderCell?: (
    row: Record<string, unknown>,
    col: { key: string; label: string },
    colIdx: number,
  ) => ReactNode;
  rowKeyFor?: (row: Record<string, unknown>, rowIdx: number) => string;
}) {
  const available = columns.map((col) => {
    const format = columnFormats?.[col.key];
    return { ...col, format, label: format === "workMinutes" ? "工时（天）" : col.label };
  });
  const [search, setSearch] = useState("");
  const [hidden, setHidden] = useState<string[]>([]);
  const [snapshotRow, setSnapshotRow] = useState<TableRow>();
  const displayColumns = available.filter((col) => !hidden.includes(col.key));
  function cell(row: TableRow, col: (typeof available)[number], index: number) {
    if (col.format === "workMinutes")
      return (
        <span className="tabular-nums" title={`${row[col.key]} 分钟`}>
          {formatDuration(row[col.key], 480, true)}
        </span>
      );
    if (typeof col.format === "object")
      return formatDuration(row[col.key], col.format.minutesPerWorkday);
    return (
      renderPeople(row[col.key], col.format === "person") ??
      (renderCell ? renderCell(row, col, index) : formatCell(row[col.key]))
    );
  }
  function text(row: TableRow, key: string) {
    if (explore?.cellText) return explore.cellText(row, key);
    const value = row[key];
    const label = (item: unknown) =>
      item && typeof item === "object" && "name" in item && typeof item.name === "string"
        ? item.name
        : formatCell(item);
    return Array.isArray(value) ? value.map(label).join("、") : label(value);
  }
  const term = search.trim().toLowerCase();
  const matches = term
    ? rows.filter((row) =>
        displayColumns.some(({ key }) => text(row, key).toLowerCase().includes(term)),
      )
    : rows;
  const selected = explore?.onInspect ? explore.detail?.row : snapshotRow;
  function filter(value: string) {
    setSearch(value);
    setSnapshotRow(undefined);
    explore?.onInspect?.(null);
  }
  return (
    <div className="min-w-0 space-y-2">
      <SnapshotStatusNotice loading={loading} error={error} />
      {explore && (
        <TableControls
          explore={explore}
          columns={available}
          search={search}
          onSearch={filter}
          total={rows.length}
          matched={matches.length}
          hidden={hidden}
          setHidden={setHidden}
        />
      )}
      <div
        className={
          explore
            ? "@container max-h-[min(56vh,32rem)] overflow-auto rounded-lg border border-border/70"
            : "overflow-x-auto rounded-lg border border-border/70"
        }
      >
        <table
          aria-label={explore?.label}
          className={
            explore
              ? "w-full border-collapse text-left text-subheadline tabular-nums"
              : "w-full border-collapse text-left text-footnote"
          }
        >
          <thead
            className={
              explore
                ? "sticky top-0 z-10 bg-background text-footnote text-muted-foreground"
                : "text-muted-foreground"
            }
          >
            <tr className="bg-muted/45">
              {displayColumns.map((col) => (
                <th scope="col" key={col.key} className="whitespace-nowrap px-3 py-2 font-medium">
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={explore ? undefined : "divide-y divide-border/60"}>
            {matches.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, displayColumns.length)}
                  className="px-3 py-4 text-center text-muted-foreground"
                >
                  {term ? "本页没有匹配的记录" : explore ? "本页没有记录" : "暂无数据"}
                </td>
              </tr>
            ) : (
              matches.map((row, rowIdx) => {
                const rowKey =
                  rowKeyFor?.(row, rowIdx) ??
                  (typeof row.id === "string" || typeof row.id === "number"
                    ? `id:${String(row.type ?? "")}:${row.id}:${rowIdx}`
                    : `${columns.map((c) => formatCell(row[c.key])).join("|")}:${rowIdx}`);
                const expanded = selected === row;
                return (
                  <Fragment key={rowKey}>
                    <tr className={expanded ? "bg-muted/45" : "hover:bg-muted/25"}>
                      {displayColumns.map((col, colIdx) => (
                        <td
                          key={col.key}
                          className={
                            explore
                              ? "max-w-64 truncate px-3 py-2 align-top text-foreground"
                              : "px-3 py-1.5 align-top text-foreground"
                          }
                        >
                          {explore && colIdx === 0 ? (
                            <span className="inline-flex items-start gap-1.5">
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="-ml-2 -my-1"
                                disabled={loading || explore.busy}
                                aria-expanded={expanded}
                                aria-label={`${expanded ? "收起" : "查看"}详情：${text(row, col.key)}`}
                                onClick={() =>
                                  explore.onInspect
                                    ? explore.onInspect(expanded ? null : row)
                                    : setSnapshotRow(expanded ? undefined : row)
                                }
                              >
                                <ChevronRight
                                  aria-hidden
                                  className={
                                    expanded
                                      ? "size-4 rotate-90 motion-safe:transition-transform"
                                      : "size-4 motion-safe:transition-transform"
                                  }
                                />
                              </Button>
                              <span className="max-w-64 truncate">{cell(row, col, colIdx)}</span>
                            </span>
                          ) : (
                            cell(row, col, colIdx)
                          )}
                        </td>
                      ))}
                    </tr>
                    {explore && expanded && (
                      <tr>
                        <td colSpan={displayColumns.length} className="bg-muted/20 px-4 py-3">
                          <section
                            className="sticky left-4 w-[calc(100cqi-2rem)]"
                            aria-label={explore.onInspect ? "最新详情" : "本次查询详情"}
                          >
                            <dl className="grid grid-cols-[fit-content(35%)_minmax(0,1fr)] gap-x-4 gap-y-2">
                              {displayColumns.map((col, i) => (
                                <div className="contents" key={col.key}>
                                  <dt className="break-words text-muted-foreground">{col.label}</dt>
                                  <dd className="whitespace-pre-wrap break-words">
                                    {cell(explore.detail?.values ?? row, col, i)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </section>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {page && page.totalRows !== null && page.totalRows > limit && (
        <div className="flex items-center justify-between text-caption text-muted-foreground">
          <span className="tabular-nums">
            {page.offset + 1}–{Math.min(page.offset + limit, page.totalRows)} / {page.totalRows}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={offset <= 0 || loading}
              onClick={() => {
                filter("");
                onOffsetChange(Math.max(0, offset - limit));
              }}
              className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40 cursor-pointer"
            >
              上一页
            </button>
            <button
              type="button"
              disabled={!page.hasMore || loading}
              onClick={() => {
                filter("");
                onOffsetChange(offset + limit);
              }}
              className="rounded border border-border px-2 py-0.5 hover:bg-muted disabled:opacity-40 cursor-pointer"
            >
              下一页
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function BarChartView({
  title,
  items,
  unit,
  onSelectItem,
  headerAction,
}: {
  title?: string;
  items: Array<{ label: string; value: number }>;
  unit?: string;
  onSelectItem?: (item: { label: string; value: number }) => void;
  headerAction?: ReactNode;
}) {
  const hasNegative = items.some((item) => item.value < 0);
  const minVal = hasNegative ? Math.min(0, ...items.map((item) => item.value)) : 0;
  const maxVal = hasNegative
    ? Math.max(0, ...items.map((item) => item.value))
    : Math.max(1, ...items.map((item) => item.value));
  const span = Math.max(1, maxVal - minVal);
  const zeroPct = ((0 - minVal) / span) * 100;

  return (
    <div className="space-y-2 rounded-lg border border-border/70 bg-muted/20 p-3 text-footnote">
      {(title || headerAction) && (
        <div className="flex items-center justify-between gap-2">
          {title && (
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <BarChart3 className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{title}</span>
            </div>
          )}
          {headerAction}
        </div>
      )}
      {items.length === 0 ? (
        <div className="text-muted-foreground">暂无聚合数据</div>
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const leftPct = item.value < 0 ? ((item.value - minVal) / span) * 100 : zeroPct;
            const widthPct = Math.max(2, (Math.abs(item.value) / span) * 100);
            const content = (
              <>
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="truncate text-foreground">{item.label}</span>
                  <span className="font-mono text-caption text-muted-foreground tabular-nums">
                    {item.value}
                    {unit ? ` ${unit}` : ""}
                  </span>
                </div>
                <div className="relative h-2 overflow-hidden rounded-full bg-muted">
                  {hasNegative && (
                    <div
                      className="absolute inset-y-0 w-px bg-border"
                      style={{ left: `${zeroPct}%` }}
                    />
                  )}
                  <div
                    className={`absolute inset-y-0 rounded-full transition-all ${
                      item.value < 0 ? "bg-sky-500/80" : "bg-primary"
                    }`}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  />
                </div>
              </>
            );
            if (!onSelectItem) {
              return (
                <div key={item.label} className="block w-full text-left">
                  {content}
                </div>
              );
            }
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => onSelectItem(item)}
                className="block w-full text-left hover:opacity-85 cursor-pointer"
              >
                {content}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function DiffListView({
  title,
  hash,
  rows,
}: {
  title: string;
  hash?: string;
  rows: Array<Record<string, unknown>>;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 text-footnote">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-foreground">{title}</span>
        {hash && (
          <span className="font-mono text-caption text-muted-foreground">
            hash: {hash.slice(0, 12)}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="text-muted-foreground">无字段变更</div>
      ) : (
        <div className="space-y-1 rounded-md bg-background/75 p-2 font-mono text-caption">
          {rows.map((entry, idx) => {
            const field = formatCell(entry.field ?? entry.path ?? `#${idx + 1}`);
            const op = typeof entry.operation === "string" ? `[${entry.operation}] ` : "";
            const before = entry.before ?? entry.observed;
            const after = entry.after ?? entry.proposed;
            const rowKey = `${formatCell(entry.targetUri ?? "")}:${field}:${op}${formatCell(before)}:${formatCell(after)}`;
            return (
              <div key={rowKey} className="break-all">
                <span className="text-muted-foreground">
                  {op}
                  {field}:{" "}
                </span>
                <span className="line-through opacity-60">{formatCell(before)}</span>
                {" → "}
                <span className="font-semibold text-foreground">{formatCell(after)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function RecoveryCardView({
  title,
  message,
  recoveryCommand,
  onVerify,
  onCopy,
}: {
  title: string;
  message?: string;
  recoveryCommand?: string[];
  onVerify: () => void;
  onCopy?: (cmdText: string) => void;
}) {
  const cmdText = recoveryCommand?.join(" ") ?? "";
  return (
    <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-footnote text-amber-800 dark:text-amber-200">
      <div className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0" />
        <span>{title}</span>
      </div>
      {message && <p className="opacity-90">{message}</p>}
      {cmdText && (
        <pre
          data-text-selectable
          className="overflow-x-auto rounded border border-amber-500/25 bg-background/80 px-2.5 py-1.5 font-mono text-caption text-foreground"
        >
          {cmdText}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onVerify}
          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-background px-2.5 py-1 text-caption font-medium text-foreground hover:bg-muted cursor-pointer"
        >
          <RefreshCw className="h-3 w-3" />
          只读核实
        </button>
        {cmdText && onCopy && (
          <button
            type="button"
            onClick={() => onCopy(cmdText)}
            className="rounded-lg px-2 py-1 text-caption text-foreground/80 hover:bg-muted cursor-pointer"
          >
            复制命令
          </button>
        )}
      </div>
    </div>
  );
}
