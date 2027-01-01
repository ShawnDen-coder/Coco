import type { AppViewSelection, ResourceTableOptions } from "@coco/plugin-sdk/renderer";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { orpc } from "@/lib/orpc";
import { DataTableView, formatCell, formatDuration } from "@/renderers/data-views";
import type { TableRow } from "@/renderers/table-controls";

type Props = {
  sessionId: string;
  owner: string;
  provider: string;
  options?: ResourceTableOptions;
  onSettings?: () => void;
  prepareSelection?: () => {
    title: string;
    open(
      selection: AppViewSelection,
      displayRows: { id: string; items: { label: string; value: string }[] }[],
    ): void;
  } | null;
};
type BrowserPage = Awaited<ReturnType<typeof orpc.resources.readPage>> & {
  offset: number;
  sourceHasMore: boolean | null;
};
type ResourceField = BrowserPage["resource"]["fields"][string];
type Directory = Awaited<ReturnType<typeof orpc.resources.discover>>;
type Columns = Awaited<ReturnType<typeof orpc.resources.describe>>;
const limit = 20;

function display(field: ResourceField, value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "空";
  if (Array.isArray(value)) return value.map((item) => display(field, item)).join("、") || "无";
  if (typeof value === "object" && "label" in value) return String(value.label);
  if (field.type === "enum")
    return field.options.find((option) => option.value === value)?.label ?? "—";
  if (field.type === "duration" && typeof value === "number")
    return formatDuration(value, field.minutesPerWorkday);
  return formatCell(value);
}

export function ResourceBrowser({ options, onSettings, ...props }: Props) {
  const errorId = useId();
  const [scope, setScope] = useState(options?.initialScope ?? "");
  const [current, setCurrent] = useState<{ label: string; type?: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const initial = useRef(options).current;
  const [request, setRequest] = useState(() =>
    initial?.initialScope || initial?.bindDefaultScope
      ? { value: initial.initialScope, type: initial.initialType }
      : undefined,
  );
  useEffect(() => {
    if (!initial || !request) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    // Defer until commit so a discarded Strict Mode mount cannot bind a project.
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      try {
        const result = request.value
          ? await initial.bindScope(request.value)
          : await initial.bindDefaultScope?.();
        if (cancelled || !result) return;
        if ("error" in result) setError(result.error);
        else setCurrent({ label: result.label, type: request.type });
      } catch {
        if (!cancelled) setError("连接不可用，请检查账号和访问权限。");
      } finally {
        if (!cancelled) setBusy(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [initial, request]);
  if (!initial || current)
    return (
      <Records
        {...props}
        options={initial}
        initialType={current?.type}
        scope={
          current && (
            <Button
              variant="ghost"
              size="sm"
              title={`切换${initial?.scopeName ?? "范围"}`}
              onClick={() => {
                setCurrent(undefined);
                setRequest(undefined);
              }}
            >
              {current.label}
            </Button>
          )
        }
      />
    );
  return (
    <form
      data-table-toolbar=""
      className="flex flex-wrap items-center gap-2 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (scope.trim() && !busy) setRequest({ value: scope.trim(), type: initial.initialType });
      }}
    >
      <Input
        aria-label={initial.scopeLabel}
        aria-describedby={error ? errorId : undefined}
        placeholder={initial.scopeLabel}
        className="h-8 min-w-28 flex-1"
        value={scope}
        disabled={busy}
        onChange={(e) => {
          setScope(e.target.value);
          setError("");
        }}
      />
      <Button className="min-w-20" type="submit" disabled={busy || !scope.trim()}>
        {busy ? "读取中…" : "查看记录"}
      </Button>
      {error && (
        <div
          id={errorId}
          role="alert"
          className="flex w-full flex-wrap items-center gap-2 text-footnote text-muted-foreground"
        >
          {error}
          {onSettings && (
            <Button variant="secondary" size="sm" onClick={onSettings}>
              前往设置
            </Button>
          )}
        </div>
      )}
    </form>
  );
}

function Records({
  sessionId,
  owner,
  provider,
  initialType,
  scope,
  options,
  prepareSelection,
}: Props & { initialType?: string; scope?: React.ReactNode }) {
  const viewId = useId();
  const api = useRef(orpc.resources).current;
  const [directory, setDirectory] = useState<Directory>();
  const [typeRef, setType] = useState("");
  const [columns, setColumns] = useState<Columns>();
  const [selected, setSelected] = useState<string[]>([]);
  const [page, setPage] = useState<BrowserPage>();
  const [checked, setChecked] = useState<{ page: BrowserPage; refs: string[] }>();
  const refs = checked && checked.page === page ? checked.refs : [];
  const destination = prepareSelection?.();
  const firstFieldKey = page && Object.keys(page.resource.fields)[0];
  const rowRefsByValues = new Map(page?.rows.map((item) => [item.values, item.rowRef] as const));
  const [detail, setDetail] = useState<{ row: TableRow; values: TableRow }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const request = useRef(0);
  useLayoutEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  useEffect(() => {
    let cancelled = false;
    setBusy(true);
    setError("");
    setPage(undefined);
    setColumns(undefined);
    setDirectory(undefined);
    setType("");
    const discover = async () => {
      // Explicit reload bypasses the cached directory.
      const refresh = reload > 0 || Boolean(initialType);
      const input = { sessionId, owner, provider };
      const result = await api.discover({ ...input, refresh });
      if (cancelled) return;
      let choice = initialType
        ? result.matches.find((item) => item.key === initialType)
        : undefined;
      if (initialType && !choice && result.nextOffset !== null) {
        const found = await api.discover({ ...input, query: initialType });
        if (cancelled) return;
        choice = found.matches.find((item) => item.key === initialType);
        if (choice) result.matches.unshift(choice);
      }
      if (initialType && !choice) setError("当前范围内没有这个记录类型，请选择其他类型。");
      if (!initialType && result.nextOffset === null && result.matches.length === 1)
        choice = result.matches[0];
      setDirectory(result);
      setType(choice?.typeRef ?? "");
    };
    void discover()
      .catch(() => {
        if (!cancelled) setError("无法读取记录类型，请检查范围和访问权限。");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
      request.current++;
    };
  }, [api, sessionId, owner, provider, initialType, reload]);

  async function run<T>(load: () => Promise<T>, apply: (result: T) => void) {
    const id = ++request.current;
    setBusy(true);
    setError("");
    setDetail(undefined);
    try {
      const result = await load();
      if (request.current === id) apply(result);
    } catch {
      if (request.current === id) {
        setPage(undefined);
        setColumns(undefined);
        setType("");
        setError("无法读取记录。请刷新表格，或重新选择范围。");
      }
    } finally {
      if (request.current === id) setBusy(false);
    }
  }

  useEffect(() => {
    if (!typeRef) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    setColumns(undefined);
    setPage(undefined);
    setDetail(undefined);
    void api
      .describe({ sessionId, typeRef, refresh: true })
      .then(async (schema) => {
        if (cancelled) return;
        const fields = [
          ...new Set([
            ...(schema.titleField ? [schema.titleField] : []),
            ...schema.matches.map((f) => f.key),
          ]),
        ];
        const result = await fetchPage(sessionId, schema.schemaRef, fields, 0, viewId);
        if (cancelled) return;
        setColumns(schema);
        setSelected(fields);
        setPage(result);
      })
      .catch(() => {
        if (!cancelled) setError("无法读取记录。请检查范围和访问权限后刷新表格。");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
      request.current++;
    };
  }, [typeRef, api, sessionId, viewId]);
  function query(offset: number, fields = Object.keys(page?.resource.fields ?? {})) {
    if (columns)
      void run(
        () => fetchPage(sessionId, columns.schemaRef, fields, offset, viewId),
        (result) => {
          setSelected(fields);
          setPage(result);
        },
      );
  }
  async function withWorkspace<T>(
    pageRef: string,
    dataRef: string,
    load: (work: { sessionId: string; workspaceRef: string }) => Promise<T>,
  ) {
    const { workspaceRef } = await api.open({ sessionId, pageRef, dataRef, exclusive: true });
    const work = { sessionId, workspaceRef };
    let result: T;
    try {
      result = await load(work);
    } catch (error) {
      // A release failure must not replace the original verification error.
      await api.discard(work).catch(() => undefined);
      throw error;
    }
    await api.discard(work);
    return result;
  }
  function inspect(row: TableRow | null) {
    if (!row) {
      setDetail(undefined);
      return;
    }
    const rowRef = rowRefsByValues.get(row);
    if (!rowRef || !page?.pageRef) return;
    const { pageRef, dataRef } = page;
    void run(
      () =>
        withWorkspace(pageRef, dataRef, async (workspace) => ({
          row,
          values: (await api.detail({ ...workspace, rowRef })).remote,
        })),
      setDetail,
    );
  }
  async function openSelection() {
    const target = prepareSelection?.();
    const viewId = options?.selectionView;
    if (!target || !page?.pageRef || !viewId || !refs.length || busy) return;
    const id = ++request.current;
    setBusy(true);
    setError("");
    try {
      const selection = await withWorkspace(page.pageRef, page.dataRef, async (work) => {
        if (id !== request.current) return;
        const handoff = await api.handoff({ ...work, viewId, rowRefs: [...refs] });
        if (id !== request.current) return;
        if (handoff.owner !== owner || handoff.viewId !== viewId)
          throw Error("Invalid destination");
        return api.takeContext({
          sessionId,
          owner,
          viewId,
          contextRef: handoff.contextRef,
        });
      });
      if (selection && id === request.current)
        target.open(
          selection,
          selection.records.map((record, index) => ({
            id: refs[index] ?? "",
            items: Object.entries(page.resource.fields).map(([key, field]) => ({
              label: field.label,
              value: display(field, record[key]),
            })),
          })),
        );
    } catch {
      if (id === request.current) setError("无法核对所选记录。请刷新表格，重新选择后再试。");
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  const toolbar = (
    <>
      {scope}
      {destination && refs.length > 0 && (
        <Button size="sm" disabled={busy} onClick={() => void openSelection()}>
          {destination.title}（{refs.length}）
        </Button>
      )}
      {directory &&
        (directory.matches.length ? (
          <select
            aria-label="记录类型"
            value={typeRef}
            disabled={busy}
            className="coco-field-well h-8 max-w-full rounded-lg px-2 text-footnote"
            onChange={(e) => {
              setPage(undefined);
              setType(e.target.value);
            }}
          >
            <option value="" disabled>
              选择记录类型
            </option>
            {directory.matches.map((type) => (
              <option key={type.typeRef} value={type.typeRef}>
                {type.label}
              </option>
            ))}
          </select>
        ) : (
          <span>没有可浏览的记录类型</span>
        ))}
      {directory?.nextOffset != null && (
        <Button
          size="sm"
          variant="ghost"
          disabled={busy}
          onClick={() =>
            void run(
              () => api.discover({ sessionId, owner, provider, offset: directory.nextOffset ?? 0 }),
              (next) =>
                setDirectory({
                  ...next,
                  matches: directory.matches.concat(
                    next.matches.filter(
                      (t) => !directory.matches.some((prev) => prev.key === t.key),
                    ),
                  ),
                }),
            )
          }
        >
          更多类型
        </Button>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="刷新表格"
        disabled={busy}
        onClick={() => (page ? query(page.offset) : setReload((n) => n + 1))}
      >
        <RefreshCw
          aria-hidden
          className={busy ? "size-3.5 motion-safe:animate-spin" : "size-3.5"}
        />
      </Button>
    </>
  );
  const picker = columns && (
    <fieldset
      disabled={busy}
      className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-muted/40 px-3 py-2"
    >
      <legend className="sr-only">显示列</legend>
      {columns.matches.map(({ key, field }) => (
        <label key={key} className="inline-flex min-h-7 items-center gap-1.5">
          <input
            type="checkbox"
            checked={selected.includes(key)}
            disabled={
              key === columns.titleField || (!selected.includes(key) && selected.length >= 64)
            }
            onChange={(e) =>
              setSelected(e.target.checked ? [...selected, key] : selected.filter((k) => k !== key))
            }
          />
          {field.label}
        </label>
      ))}
      {columns.nextOffset !== null && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            void run(async () => {
              const next = await api.describe({
                sessionId,
                typeRef,
                offset: columns.nextOffset ?? 0,
              });
              if (next.schemaRef !== columns.schemaRef) throw Error("Schema changed");
              return { ...next, matches: columns.matches.concat(next.matches) };
            }, setColumns)
          }
        >
          更多字段
        </Button>
      )}
      <Button size="sm" onClick={() => query(page?.offset ?? 0, selected)}>
        更新表格
      </Button>
    </fieldset>
  );
  return (
    <div aria-busy={busy} className="min-w-0 space-y-2 p-3 text-footnote">
      {!page && (
        <div data-table-toolbar="" className="flex min-h-8 flex-wrap items-center gap-2">
          {toolbar}
        </div>
      )}
      {busy && (
        <p role="status" className={page ? "sr-only" : "text-muted-foreground"}>
          读取中…
        </p>
      )}
      {error && (
        <p role="alert" className="text-muted-foreground">
          {error}
        </p>
      )}
      {page && (
        <>
          <DataTableView
            key={page.dataRef}
            explore={{
              label: `${options?.scopeName ?? ""}记录`,
              toolbar,
              columns: picker,
              busy,
              detail,
              onInspect: inspect,
              cellText: (row, key) => {
                const field = page.resource.fields[key];
                return field ? display(field, row[key]) : "—";
              },
            }}
            rows={page.rows.map((row) => row.values)}
            columns={Object.entries(page.resource.fields).map(([key, f]) => ({
              key,
              label: f.label,
            }))}
            renderCell={(row, { key }) => {
              const field = page.resource.fields[key];
              const value = field ? display(field, row[key]) : "—";
              if (!destination || key !== firstFieldKey) return value;
              const ref = rowRefsByValues.get(row);
              if (!ref) return value;
              return (
                <>
                  <label className="inline-flex min-h-6 min-w-6 items-center justify-center align-middle">
                    <input
                      type="checkbox"
                      aria-label={`选择记录：${value}`}
                      checked={refs.includes(ref)}
                      disabled={busy}
                      className="size-4 cursor-pointer"
                      onChange={(event) =>
                        setChecked({
                          page,
                          refs: event.currentTarget.checked
                            ? [...refs, ref]
                            : refs.filter((r) => r !== ref),
                        })
                      }
                    />
                  </label>
                  <span>{value}</span>
                </>
              );
            }}
            page={null}
            limit={limit}
            offset={page.offset}
            onOffsetChange={query}
            loading={false}
            error={null}
          />
          <div className="flex flex-wrap items-center justify-between gap-1 text-footnote tabular-nums text-muted-foreground">
            <span>
              第 {page.offset / limit + 1} 页 · {page.rows.length} 条
            </span>
            <div className="flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || !page.offset}
                onClick={() => query(page.offset - limit)}
              >
                <ChevronLeft className="size-3.5" aria-hidden />
                上一页
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={busy || page.sourceHasMore === false || !page.rows.length}
                onClick={() => query(page.offset + limit)}
              >
                {page.sourceHasMore === null ? "检查下一页" : "下一页"}
                <ChevronRight className="size-3.5" aria-hidden />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

async function fetchPage(
  sessionId: string,
  schemaRef: string,
  fields: string[],
  offset: number,
  viewId: string,
): Promise<BrowserPage> {
  const api = orpc.resources;
  const result = await api.query({ sessionId, schemaRef, fields, offset, limit });
  const local = await api.readPage({ sessionId, dataRef: result.dataRef, viewId });
  const sourceHasMore =
    "sourceHasMore" in result && typeof result.sourceHasMore === "boolean"
      ? result.sourceHasMore
      : null;
  return { ...local, offset, sourceHasMore };
}
