import { OP_ENTITIES, OP_FIND, OP_RECENT_CREATES } from "../contract.js";

function statusMeta(status) {
  if (status === "confirmed") return { label: "已创建", dot: "bg-emerald-500" };
  if (status === "unknown") return { label: "待核实", dot: "bg-amber-400" };
  if (status === "rejected") return { label: "失败", dot: "bg-red-500" };
  return { label: status, dot: "bg-zinc-400" };
}

export function createWorkbenchView(React, invokeOperation, ShotGridSchemaForm, ShotGridAuthCard) {
  const h = React.createElement;

  return function ShotGridWorkbench(props) {
    const embedded = Boolean(props?.embedded);
    const [tab, setTab] = React.useState("create");
    const [auth, setAuth] = React.useState(null);
    const [entities, setEntities] = React.useState([]);
    const [queryEntity, setQueryEntity] = React.useState("Project");
    const [records, setRecords] = React.useState([]);
    const [recent, setRecent] = React.useState([]);
    const [error, setError] = React.useState("");
    const [schemaRefreshKey, setSchemaRefreshKey] = React.useState(0);

    const lastAuthKeyRef = React.useRef("");
    const handleAuthStatusChange = React.useCallback(async (nextAuth) => {
      setAuth(nextAuth);
      const authKey = nextAuth?.authenticated
        ? `in:${nextAuth.info?.source || ""}:${nextAuth.info?.name || ""}:${nextAuth.info?.site || ""}`
        : "out";
      if (authKey === lastAuthKeyRef.current) return;
      lastAuthKeyRef.current = authKey;
      if (nextAuth?.authenticated) {
        setSchemaRefreshKey((k) => k + 1);
        const ent = await invokeOperation(OP_ENTITIES, {}).catch(() => null);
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

    const runFind = React.useCallback(async () => {
      setError("");
      const res = await invokeOperation(OP_FIND, { entity: queryEntity.trim(), limit: 25 });
      if (res?.outcome === "confirmed") {
        setRecords(Array.isArray(res.data?.records) ? res.data.records : []);
      } else {
        setError(res?.errorMessage || "查询失败");
      }
    }, [queryEntity]);

    React.useEffect(() => {
      void loadRecent();
    }, [loadRecent]);

    const tabs = [
      { id: "create", label: "建单" },
      { id: "find", label: "查询" },
      { id: "recent", label: `最近 (${recent.length})` },
    ];

    const body = h(
      "div",
      { className: embedded ? "space-y-4" : "mx-auto max-w-4xl space-y-5" },
      !embedded
        ? h(
            "div",
            { className: "flex flex-wrap items-center justify-between gap-3" },
            h("h1", { className: "text-title font-semibold text-foreground" }, "ShotGrid"),
            auth
              ? h(
                  "span",
                  {
                    className:
                      "inline-flex items-center gap-1.5 text-footnote text-muted-foreground",
                  },
                  h("span", {
                    className: `h-1.5 w-1.5 rounded-full ${auth.authenticated ? "bg-emerald-500" : "bg-amber-400"}`,
                  }),
                  auth.authenticated ? "已连接" : "未登录",
                )
              : null,
          )
        : null,
      h(ShotGridAuthCard, {
        embedded,
        auth,
        onStatusChange: (next) => {
          void handleAuthStatusChange(next);
        },
      }),
      !embedded || auth?.authenticated
        ? h(
            React.Fragment,
            null,
            h(
              "div",
              { className: "flex items-center gap-1 border-b border-border/70" },
              ...tabs.map((item) =>
                h(
                  "button",
                  {
                    key: item.id,
                    type: "button",
                    onClick: () => setTab(item.id),
                    className: `relative px-3 pb-2 pt-1 text-footnote transition-colors cursor-pointer ${
                      tab === item.id
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`,
                  },
                  item.label,
                  tab === item.id
                    ? h("span", {
                        className:
                          "absolute inset-x-2 bottom-[-1px] h-[1.5px] rounded-full bg-foreground",
                      })
                    : null,
                ),
              ),
            ),
            tab === "create"
              ? h(
                  "div",
                  { className: "space-y-4" },
                  entities.length > 0
                    ? h(
                        "div",
                        { className: "text-caption text-muted-foreground" },
                        `站点共可用 ${entities.length} 种实体，可直接输入任意实体 API 名。`,
                      )
                    : null,
                  auth && !auth.authenticated
                    ? h(
                        "div",
                        {
                          className:
                            "rounded-xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground",
                        },
                        "请先在上方连接 ShotGrid 后再查询或创建记录。",
                      )
                    : h(ShotGridSchemaForm, {
                        key: `workbench-form-${schemaRefreshKey}`,
                        entity: "Ticket",
                        hideAuthCard: true,
                        onCreated: () => void loadRecent(),
                      }),
                )
              : null,
            tab === "find"
              ? h(
                  "div",
                  { className: "space-y-4" },
                  h(
                    "div",
                    { className: "flex items-center gap-2" },
                    h(
                      "div",
                      {
                        className:
                          "coco-field-well flex flex-1 items-center rounded-lg px-3 py-1.5",
                      },
                      h("input", {
                        value: queryEntity,
                        onChange: (e) => setQueryEntity(e.target.value),
                        placeholder: "输入实体名，如 Project / Shot / Asset / Task / Ticket",
                        className:
                          "w-full bg-transparent text-subheadline text-foreground outline-none",
                      }),
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        onClick: () => void runFind(),
                        className:
                          "rounded-lg bg-secondary px-3 py-1.5 text-footnote font-medium text-foreground cursor-pointer",
                      },
                      "查询",
                    ),
                  ),
                  error
                    ? h(
                        "div",
                        {
                          className:
                            "rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-400",
                        },
                        error,
                      )
                    : null,
                  records.length === 0
                    ? h(
                        "div",
                        {
                          className:
                            "rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground",
                        },
                        "点击「查询」拉取记录。",
                      )
                    : h(
                        "div",
                        {
                          className: "coco-surface-card rounded-2xl py-1",
                          "data-text-selectable": "true",
                        },
                        ...records.map((rec, index) =>
                          h(
                            "div",
                            { key: `${rec.type}/${rec.id}` },
                            index > 0 ? h("div", { className: "mx-4 h-px bg-border/60" }) : null,
                            h(
                              "div",
                              {
                                className:
                                  "flex items-center justify-between gap-3 px-4 py-2.5 text-footnote",
                              },
                              h(
                                "span",
                                { className: "font-mono text-foreground" },
                                `${rec.type}/${rec.id}`,
                              ),
                              h(
                                "span",
                                { className: "truncate text-muted-foreground" },
                                rec.name || rec.code || rec.content || rec.title || "",
                              ),
                            ),
                          ),
                        ),
                      ),
                )
              : null,
            tab === "recent"
              ? recent.length === 0
                ? h(
                    "div",
                    {
                      className:
                        "rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-footnote text-muted-foreground",
                    },
                    "本次会话还没有创建记录。",
                  )
                : h(
                    "div",
                    {
                      className: "coco-surface-card rounded-xl py-1",
                      "data-text-selectable": "true",
                    },
                    ...recent.map((item, idx) => {
                      const meta = statusMeta(item.status);
                      return h(
                        "div",
                        { key: item.seq ?? `${item.entity}:${item.at}:${item.id ?? "none"}` },
                        idx > 0 ? h("div", { className: "mx-4 h-px bg-border/60" }) : null,
                        h(
                          "div",
                          {
                            className:
                              "flex items-center justify-between gap-3 px-4 py-3 text-footnote",
                          },
                          h(
                            "div",
                            { className: "min-w-0 space-y-0.5" },
                            h(
                              "div",
                              { className: "flex items-center gap-2" },
                              h(
                                "span",
                                { className: "font-mono text-foreground" },
                                item.id ? `${item.entity}/${item.id}` : item.entity,
                              ),
                              item.summary
                                ? h(
                                    "span",
                                    { className: "truncate text-muted-foreground" },
                                    item.summary,
                                  )
                                : null,
                            ),
                            item.errorMessage
                              ? h(
                                  "div",
                                  { className: "text-caption text-muted-foreground" },
                                  item.errorMessage,
                                )
                              : null,
                          ),
                          h(
                            "span",
                            {
                              className:
                                "inline-flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground",
                            },
                            h("span", { className: `h-1.5 w-1.5 rounded-full ${meta.dot}` }),
                            meta.label,
                          ),
                        ),
                      );
                    }),
                  )
              : null,
          )
        : null,
    );

    return embedded
      ? body
      : h("main", { className: "min-h-0 flex-1 overflow-y-auto px-5 pt-12 pb-10 sm:px-8" }, body);
  };
}
