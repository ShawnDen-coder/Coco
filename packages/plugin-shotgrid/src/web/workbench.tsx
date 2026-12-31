import type { AppViewProps } from "@coco/plugin-sdk/renderer";
import type { AuthState, Page, RecentCreate, RecordSummary } from "../contract.js";
import { OP_ENTITIES, OP_FIND, OP_RECENT_CREATES } from "../contract.js";
import type { AuthProps, FormProps, Invoke, ReactApi } from "./types.js";

function statusMeta(status: RecentCreate["status"]) {
  if (status === "confirmed") return { label: "已创建", dot: "bg-emerald-500" };
  if (status === "unknown") return { label: "待核实", dot: "bg-amber-400" };
  if (status === "rejected") return { label: "失败", dot: "bg-red-500" };
  return { label: status, dot: "bg-zinc-400" };
}

export function createWorkbenchView(
  React: ReactApi,
  invokeOperation: Invoke,
  ShotGridSchemaForm: React.ComponentType<FormProps>,
  ShotGridAuthCard: React.ComponentType<AuthProps>,
) {
  return function ShotGridWorkbench(props: Partial<AppViewProps> & { embedded?: boolean }) {
    const embedded = Boolean(props?.embedded);
    const [tab, setTab] = React.useState("create");
    const [auth, setAuth] = React.useState<AuthState | null>(null);
    const [entities, setEntities] = React.useState<unknown[]>([]);
    const [queryEntity, setQueryEntity] = React.useState("Project");
    const [projectId, setProjectId] = React.useState("");
    const [pagination, setPagination] = React.useState<Page | null>(null);
    const [loading, setLoading] = React.useState(false);
    const queryRevision = React.useRef(0);
    const resetResults = () => {
      queryRevision.current++;
      setPagination(null);
      setLoading(false);
      setRecords([]);
      setError("");
    };
    const [records, setRecords] = React.useState<RecordSummary[]>([]);
    const [recent, setRecent] = React.useState<RecentCreate[]>([]);
    const [error, setError] = React.useState("");
    const [schemaRefreshKey, setSchemaRefreshKey] = React.useState(0);

    const lastAuthKeyRef = React.useRef("");
    const handleAuthStatusChange = React.useCallback(async (nextAuth: AuthState) => {
      setAuth(nextAuth);
      const authKey = nextAuth?.authenticated
        ? `in:${nextAuth.info?.source || ""}:${nextAuth.info?.name || ""}:${nextAuth.info?.site || ""}`
        : "out";
      if (authKey === lastAuthKeyRef.current) return;
      lastAuthKeyRef.current = authKey;
      resetResults();
      setEntities([]);
      if (nextAuth?.authenticated) {
        setSchemaRefreshKey((k) => k + 1);
        const ent = await invokeOperation(OP_ENTITIES, {}).catch(() => null);
        if (lastAuthKeyRef.current !== authKey) return;
        if (ent?.outcome === "confirmed" && Array.isArray(ent.data?.entities)) {
          setEntities(ent.data.entities);
        }
      } else {
        setEntities([]);
      }
    }, []);

    const loadRecent = React.useCallback(async () => {
      const res = await invokeOperation(OP_RECENT_CREATES, {});
      if (res?.outcome === "confirmed" && Array.isArray(res.data?.items)) {
        setRecent(res.data.items);
      }
    }, []);

    const runFind = async (page = 1) => {
      const revision = ++queryRevision.current;
      setError("");
      setLoading(true);
      try {
        const value = projectId.trim();
        if (value && !/^[1-9]\d*$/.test(value)) throw Error("项目 ID 必须是正整数");
        const res = await invokeOperation(OP_FIND, {
          entity: queryEntity.trim(),
          ...(value ? { projectId: Number(value) } : {}),
          limit: 25,
          page,
        });
        if (revision !== queryRevision.current) return;
        if (res?.outcome !== "confirmed" || !res.data) throw Error(res?.errorMessage || "查询失败");
        setRecords(res.data.records);
        setPagination(res.data.pagination);
      } catch (err) {
        if (revision === queryRevision.current)
          setError(err instanceof Error ? err.message : "查询失败");
      } finally {
        if (revision === queryRevision.current) setLoading(false);
      }
    };

    React.useEffect(() => {
      void loadRecent();
    }, [loadRecent]);

    const tabs = [
      { id: "create", label: "建单" },
      { id: "find", label: "查询" },
      { id: "recent", label: `最近 (${recent.length})` },
    ];

    const body = (
      <div className={embedded ? "space-y-4" : "mx-auto max-w-4xl space-y-5"}>
        {!embedded ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-title font-semibold text-foreground">ShotGrid</h1>
            {auth ? (
              <span className="inline-flex items-center gap-1.5 text-footnote text-muted-foreground">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${auth.authenticated ? "bg-emerald-500" : "bg-amber-400"}`}
                />
                {auth.authenticated ? "已连接" : "未登录"}
              </span>
            ) : null}
          </div>
        ) : null}
        <ShotGridAuthCard
          embedded={embedded}
          auth={auth}
          onStatusChange={(next) => {
            void handleAuthStatusChange(next);
          }}
        />
        {auth?.authenticated ? (
          <React.Fragment>
            <div className="flex items-center gap-1 border-b border-border/70">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative px-3 pb-2 pt-1 text-footnote transition-colors cursor-pointer ${
                    tab === item.id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {item.label}
                  {tab === item.id ? (
                    <span className="absolute inset-x-2 bottom-[-1px] h-[1.5px] rounded-full bg-foreground" />
                  ) : null}
                </button>
              ))}
            </div>
            {tab === "create" ? (
              <div className="space-y-4">
                {entities.length > 0 ? (
                  <div className="text-caption text-muted-foreground">{`已加载 ${entities.length} 种实体，可直接输入任意实体 API 名。`}</div>
                ) : null}
                {auth && !auth.authenticated ? (
                  <div className="rounded-xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground">
                    请先在上方连接 ShotGrid 后再查询或创建记录。
                  </div>
                ) : (
                  <ShotGridSchemaForm
                    key={`workbench-form-${schemaRefreshKey}`}
                    entity="Ticket"
                    hideAuthCard={true}
                    onCreated={() => void loadRecent()}
                  />
                )}
              </div>
            ) : null}
            {tab === "find" ? (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <div className="coco-field-well flex flex-1 items-center rounded-lg px-3 py-1.5">
                    <input
                      value={queryEntity}
                      aria-label="实体 API 名称"
                      onChange={(e) => {
                        setQueryEntity(e.target.value);
                        resetResults();
                      }}
                      placeholder="输入实体名，如 Project / Shot / Asset / Task / Ticket"
                      className="w-full bg-transparent text-subheadline text-foreground outline-none"
                    />
                  </div>
                  <input
                    className="coco-field-well w-28 rounded-lg px-2 py-1.5 text-footnote"
                    value={projectId}
                    inputMode="numeric"
                    aria-label="项目 ID（可选）"
                    placeholder="项目 ID（可选）"
                    onChange={(e) => {
                      setProjectId(e.target.value);
                      resetResults();
                    }}
                  />
                  <button
                    type="button"
                    disabled={loading || !queryEntity.trim()}
                    onClick={() => void runFind()}
                    className="rounded-lg bg-secondary px-3 py-1.5 text-footnote font-medium text-foreground cursor-pointer"
                  >
                    查询
                  </button>
                </div>
                {error ? (
                  <div className="rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-400">
                    {error}
                  </div>
                ) : null}
                {pagination ? (
                  <div className="flex flex-wrap items-center gap-3 text-caption">
                    <span role="status">{`第 ${pagination.page} 页 · 本页 ${pagination.count} 条`}</span>
                    <button
                      type="button"
                      disabled={loading || pagination.page <= 1}
                      onClick={() => void runFind(pagination.page - 1)}
                      className="disabled:opacity-40"
                    >
                      上一页
                    </button>
                    <button
                      type="button"
                      disabled={loading || pagination.hasMore === false}
                      onClick={() => void runFind(pagination.page + 1)}
                      className="disabled:opacity-40"
                    >
                      {pagination.hasMore === null ? "检查下一页" : "下一页"}
                    </button>
                  </div>
                ) : null}
                {records.length === 0 ? (
                  <div className="rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground">
                    {loading ? "查询中…" : pagination ? "本页没有记录。" : "点击「查询」拉取记录。"}
                  </div>
                ) : (
                  <div className="coco-surface-card rounded-2xl py-1" data-text-selectable="true">
                    {records.map((rec, index) => (
                      <div key={`${rec.type}/${rec.id}`}>
                        {index > 0 ? <div className="mx-4 h-px bg-border/60" /> : null}
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-footnote">
                          <span className="font-mono text-foreground">{`${rec.type}/${rec.id}`}</span>
                          <span className="truncate text-muted-foreground">
                            {rec.name || rec.code || rec.content || rec.title || ""}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            {tab === "recent" ? (
              recent.length === 0 ? (
                <div className="rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground">
                  本次会话还没有创建记录。
                </div>
              ) : (
                <div className="coco-surface-card rounded-xl py-1" data-text-selectable="true">
                  {recent.map((item, idx) => {
                    const meta = statusMeta(item.status);
                    return (
                      <div key={item.seq ?? `${item.entity}:${item.at}:${item.id ?? "none"}`}>
                        {idx > 0 ? <div className="mx-4 h-px bg-border/60" /> : null}
                        <div className="flex items-center justify-between gap-3 px-4 py-3 text-footnote">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-foreground">
                                {item.id ? `${item.entity}/${item.id}` : item.entity}
                              </span>
                              {item.summary ? (
                                <span className="truncate text-muted-foreground">
                                  {item.summary}
                                </span>
                              ) : null}
                            </div>
                            {item.errorMessage ? (
                              <div className="text-caption text-muted-foreground">
                                {item.errorMessage}
                              </div>
                            ) : null}
                          </div>
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
                            <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : null}
          </React.Fragment>
        ) : null}
      </div>
    );

    return embedded ? (
      body
    ) : (
      <main className="min-h-0 flex-1 overflow-y-auto px-5 pt-12 pb-10 sm:px-8">{body}</main>
    );
  };
}
