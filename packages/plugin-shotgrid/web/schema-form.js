import { OP_CREATE, OP_EXPLAIN, OP_PREVIEW_CREATE } from "../contract.js";

function parseEntityRef(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const match = /^([A-Za-z][A-Za-z0-9_]*)\/([1-9]\d*)$/.exec(text);
  if (match && Number.isSafeInteger(Number(match[2])))
    return { type: match[1], id: Number(match[2]) };
  return null;
}

function serializeFieldValue(field, rawValue) {
  if (rawValue === "" || rawValue === undefined || rawValue === null) return undefined;
  const t = String(field?.type ?? "text").toLowerCase();
  if (t === "checkbox") return Boolean(rawValue);
  if (t === "number") {
    const n = Number.parseInt(String(rawValue), 10);
    return Number.isFinite(n) ? n : rawValue;
  }
  if (t === "float" || t === "currency" || t === "percent") {
    const n = Number.parseFloat(String(rawValue));
    return Number.isFinite(n) ? n : rawValue;
  }
  if (t === "entity") {
    const ref = parseEntityRef(rawValue);
    if (ref) return ref;
    const idOnly = Number(rawValue);
    if (
      /^[1-9]\d*$/.test(String(rawValue)) &&
      Number.isSafeInteger(idOnly) &&
      field.name === "project"
    ) {
      return { type: "Project", id: idOnly };
    }
    throw Error(`${field.name} 请使用实体名/ID 格式`);
  }
  if (t === "multi_entity") {
    const refs = String(rawValue)
      .split(",")
      .map((s) => parseEntityRef(s));
    if (refs.some((ref) => !ref)) throw Error(`${field.name} 存在无效的实体引用`);
    return refs.length > 0 ? refs : undefined;
  }
  return rawValue;
}

function formatPreviewValue(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export function createSchemaFormComponent(React, invokeOperation, ShotGridAuthCard) {
  const h = React.createElement;

  return function ShotGridSchemaForm(props) {
    const initialEntity = props.entity || "Ticket";
    const initialProjectId =
      typeof props.projectId === "number" && props.projectId > 0 ? props.projectId : undefined;
    const defaults = props.defaults && typeof props.defaults === "object" ? props.defaults : {};
    const defaultsRef = React.useRef(defaults);
    defaultsRef.current = defaults;
    const schemaReqSeqRef = React.useRef(0);
    const compact = Boolean(props.compact);

    const [entity, setEntity] = React.useState(initialEntity);
    const [projectId, setProjectId] = React.useState(
      initialProjectId ? String(initialProjectId) : "",
    );
    const [fields, setFields] = React.useState([]);
    const [validValuesByField, setValidValuesByField] = React.useState({});
    const [values, setValues] = React.useState(() => {
      const next = {};
      for (const [k, v] of Object.entries(defaults)) {
        if (v && typeof v === "object" && typeof v.type === "string" && typeof v.id === "number") {
          next[k] = `${v.type}/${v.id}`;
        } else if (Array.isArray(v)) {
          next[k] = v
            .map((item) =>
              item && typeof item === "object" && item.type && item.id
                ? `${item.type}/${item.id}`
                : String(item),
            )
            .join(", ");
        } else {
          next[k] = v;
        }
      }
      if (initialProjectId && next.project === undefined) {
        next.project = `Project/${initialProjectId}`;
      }
      return next;
    });
    const [schemaLoading, setSchemaLoading] = React.useState(false);
    const [authRequired, setAuthRequired] = React.useState(false);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState("");
    const [preview, setPreview] = React.useState(null);
    const [created, setCreated] = React.useState(null);
    const [unknownOutcome, setUnknownOutcome] = React.useState(null);
    const [showOptional, setShowOptional] = React.useState(!compact);

    const parsedProjectId = React.useMemo(() => {
      const n = Number(projectId);
      return /^[1-9]\d*$/.test(projectId) && Number.isSafeInteger(n) ? n : undefined;
    }, [projectId]);

    const loadSchema = React.useCallback(async () => {
      const targetEntity = entity.trim();
      const reqSeq = ++schemaReqSeqRef.current;
      if (!targetEntity || (projectId && !parsedProjectId)) {
        setPreview(null);
        setSchemaLoading(false);
        setFields([]);
        setError(!targetEntity ? "请填写实体类型" : "项目 ID 必须是正整数");
        return;
      }
      setSchemaLoading(true);
      setError("");
      setPreview(null);
      try {
        const res = await invokeOperation(OP_EXPLAIN, {
          target: targetEntity,
          projectId: parsedProjectId,
          editable: true,
          limit: 100,
        });
        if (reqSeq !== schemaReqSeqRef.current) return;
        if (res?.outcome !== "confirmed") {
          const code = res?.details?.code;
          if (
            code === "AUTH_REQUIRED" ||
            /not authenticated|auth_required/i.test(res?.errorMessage || "")
          ) {
            setAuthRequired(true);
            setError("");
          } else {
            setAuthRequired(false);
            setError(res?.errorMessage || "加载字段定义失败");
          }
          setFields([]);
          return;
        }
        setAuthRequired(false);
        const list = Array.isArray(res.data?.fields) ? res.data.fields : [];
        setFields(list);

        // Fetch validValues for list/status_list fields that are required or pre-filled.
        const currentDefaults = defaultsRef.current;
        const candidates = list.filter(
          (f) =>
            (f.type === "list" || f.type === "status_list") &&
            (f.required || currentDefaults[f.name] !== undefined),
        );
        const entries = await Promise.all(
          candidates.slice(0, 8).map(async (f) => {
            const detail = await invokeOperation(OP_EXPLAIN, {
              target: `${targetEntity}.${f.name}`,
              projectId: parsedProjectId,
            }).catch(() => null);
            const vals = detail?.data?.constraints?.validValues;
            return Array.isArray(vals) && vals.length > 0 ? [f.name, vals] : null;
          }),
        );
        if (reqSeq !== schemaReqSeqRef.current) return;
        const nextMap = {};
        for (const pair of entries) {
          if (pair) nextMap[pair[0]] = pair[1];
        }
        setValidValuesByField(nextMap);
      } catch (err) {
        if (reqSeq !== schemaReqSeqRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqSeq === schemaReqSeqRef.current) {
          setSchemaLoading(false);
        }
      }
    }, [entity, parsedProjectId, projectId]);

    React.useEffect(() => {
      setEntity(initialEntity);
    }, [initialEntity]);

    React.useEffect(() => {
      void loadSchema();
    }, [loadSchema]);

    const buildPayloadData = () => {
      const fieldByName = new Map(fields.map((f) => [f.name, f]));
      const payload = {};
      for (const [k, raw] of Object.entries(values)) {
        const coerced = serializeFieldValue(
          fieldByName.get(k) ?? (k === "project" ? { name: "project", type: "entity" } : undefined),
          raw,
        );
        if (coerced !== undefined) payload[k] = coerced;
      }
      if (projectId && !parsedProjectId) throw Error("项目 ID 必须是正整数");
      if (
        parsedProjectId &&
        payload.project !== undefined &&
        (payload.project.type !== "Project" || payload.project.id !== parsedProjectId)
      )
        throw Error("项目字段与项目 ID 不一致，请核对后重新预览");
      if (parsedProjectId && payload.project === undefined) {
        payload.project = { type: "Project", id: parsedProjectId };
      }
      return payload;
    };

    const handlePreview = async () => {
      setBusy(true);
      setError("");
      setCreated(null);
      setUnknownOutcome(null);
      try {
        const data = buildPayloadData();
        const res = await invokeOperation(OP_PREVIEW_CREATE, {
          entity: entity.trim(),
          data,
        });
        if (res?.outcome !== "confirmed") {
          setPreview(null);
          setError(res?.errorMessage || "预览失败");
          return;
        }
        setPreview(res.data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    const handleCreate = async () => {
      if (!preview || unknownOutcome) return;
      setBusy(true);
      setError("");
      try {
        const data = buildPayloadData();
        const res = await invokeOperation(OP_CREATE, {
          entity: entity.trim(),
          data,
          confirmed: true,
          previewToken: preview.previewToken,
        });
        if (res?.outcome === "confirmed") {
          setCreated(res.data);
          setPreview(null);
          props.onCreated?.(res.data);
        } else if (res?.outcome === "unknown") {
          setUnknownOutcome(res.recoveryHint || res.errorMessage || "结果待核实");
        } else {
          setPreview(null);
          setError(res?.errorMessage || "创建失败");
        }
      } catch {
        setUnknownOutcome("创建请求未收到确认，请先只读核实记录，切勿直接重试。");
      } finally {
        setBusy(false);
      }
    };

    const setField = (name, val) => {
      setPreview(null);
      setValues((prev) => ({ ...prev, [name]: val }));
    };

    // Show required + prefilled fields first; toggle optional fields cleanly.
    const prioritizedFields = React.useMemo(() => {
      const base =
        fields.length > 0
          ? fields
          : Object.keys(values).map((name) => ({
              name,
              label: name,
              type: "text",
              required: false,
            }));
      const primary = [];
      const optional = [];
      for (const f of base) {
        const isImportant =
          f.required ||
          values[f.name] !== undefined ||
          f.name === "code" ||
          f.name === "content" ||
          f.name === "title" ||
          f.name === "description" ||
          f.name === "sg_status_list" ||
          f.name === "project";
        if (isImportant) primary.push(f);
        else optional.push(f);
      }
      return { primary, optional };
    }, [fields, values]);

    const renderField = (field) => {
      const val = values[field.name] ?? "";
      const options = validValuesByField[field.name];
      const label =
        field.label && field.label !== field.name ? `${field.label} (${field.name})` : field.name;

      let control;
      if (field.type === "checkbox") {
        control = h(
          "label",
          {
            className:
              "inline-flex items-center gap-2 text-footnote text-foreground cursor-pointer",
          },
          h("input", {
            type: "checkbox",
            checked: Boolean(val),
            onChange: (e) => setField(field.name, e.target.checked),
          }),
          h("span", null, val ? "是" : "否"),
        );
      } else if (Array.isArray(options) && options.length > 0) {
        control = h(
          "select",
          {
            value: String(val),
            onChange: (e) => setField(field.name, e.target.value),
            className: "w-full bg-transparent text-subheadline text-foreground outline-none",
          },
          h("option", { value: "" }, "— 请选择 —"),
          ...options.map((opt) => h("option", { key: opt, value: opt }, opt)),
        );
      } else if (field.name === "description" || field.type === "text_long") {
        control = h("textarea", {
          rows: 2,
          value: String(val),
          onChange: (e) => setField(field.name, e.target.value),
          placeholder: field.type,
          className:
            "w-full resize-y bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground",
        });
      } else {
        control = h("input", {
          type:
            field.type === "number" || field.type === "float"
              ? "number"
              : field.type === "date"
                ? "date"
                : "text",
          value: String(val),
          onChange: (e) => setField(field.name, e.target.value),
          placeholder:
            field.type === "entity"
              ? "如 Project/91"
              : field.type === "multi_entity"
                ? "如 HumanUser/12, HumanUser/34"
                : field.type || "text",
          className:
            "w-full bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground",
        });
      }

      return h(
        "div",
        { key: field.name, className: "space-y-1" },
        h(
          "div",
          { className: "flex items-center gap-1.5 text-caption text-muted-foreground" },
          h("span", null, label),
          field.required ? h("span", { className: "text-amber-400" }, "*") : null,
        ),
        field.type === "checkbox"
          ? control
          : h("div", { className: "coco-field-well rounded-lg px-2.5 py-1.5" }, control),
      );
    };

    const visibleFields = showOptional
      ? [...prioritizedFields.primary, ...prioritizedFields.optional]
      : prioritizedFields.primary;

    return h(
      "div",
      { className: "coco-surface-card space-y-4 rounded-xl p-4" },
      h(
        "div",
        { className: "flex flex-wrap items-center justify-between gap-2" },
        h(
          "div",
          { className: "flex items-center gap-2" },
          h(
            "span",
            { className: "text-subheadline font-medium text-foreground" },
            `创建 ${entity || "记录"}`,
          ),
          parsedProjectId
            ? h(
                "span",
                {
                  className:
                    "rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-caption text-muted-foreground tabular-nums",
                },
                `Project/${parsedProjectId}`,
              )
            : null,
        ),
        schemaLoading
          ? h("span", { className: "text-caption text-muted-foreground" }, "正在读取字段...")
          : h(
              "button",
              {
                type: "button",
                onClick: () => void loadSchema(),
                className:
                  "text-caption text-muted-foreground hover:text-foreground cursor-pointer",
              },
              "刷新字段",
            ),
      ),
      !compact
        ? h(
            "div",
            { className: "grid grid-cols-1 gap-3 sm:grid-cols-2" },
            h(
              "div",
              { className: "space-y-1" },
              h("div", { className: "text-caption text-muted-foreground" }, "实体类型"),
              h(
                "div",
                { className: "coco-field-well rounded-lg px-2.5 py-1.5" },
                h("input", {
                  value: entity,
                  onChange: (e) => setEntity(e.target.value),
                  placeholder: "Shot / Asset / Task / Ticket / Note ...",
                  className: "w-full bg-transparent text-subheadline text-foreground outline-none",
                }),
              ),
            ),
            h(
              "div",
              { className: "space-y-1" },
              h("div", { className: "text-caption text-muted-foreground" }, "项目 ID（可选）"),
              h(
                "div",
                { className: "coco-field-well rounded-lg px-2.5 py-1.5" },
                h("input", {
                  type: "number",
                  value: projectId,
                  onChange: (e) => setProjectId(e.target.value),
                  placeholder: "如 91",
                  className:
                    "w-full bg-transparent text-subheadline text-foreground outline-none tabular-nums",
                }),
              ),
            ),
          )
        : null,
      schemaLoading && fields.length === 0
        ? h(
            "div",
            {
              className: "grid grid-cols-1 gap-3 sm:grid-cols-2",
              role: "status",
              "aria-label": "正在加载字段结构",
            },
            h("div", { className: "h-12 animate-pulse rounded-lg bg-muted/80" }),
            h("div", { className: "h-12 animate-pulse rounded-lg bg-muted/80" }),
          )
        : h(
            "div",
            { className: "grid grid-cols-1 gap-3 sm:grid-cols-2" },
            ...visibleFields.map(renderField),
          ),
      prioritizedFields.optional.length > 0
        ? h(
            "button",
            {
              type: "button",
              onClick: () => setShowOptional((v) => !v),
              className: "text-caption text-muted-foreground hover:text-foreground cursor-pointer",
            },
            showOptional
              ? "收起更多字段"
              : `展开更多可编辑字段 (${prioritizedFields.optional.length})`,
          )
        : null,
      error
        ? h(
            "div",
            {
              className:
                "rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-500 dark:text-red-300",
              "data-text-selectable": "true",
            },
            error,
          )
        : null,
      authRequired && !props.hideAuthCard
        ? h(ShotGridAuthCard, {
            compact: true,
            onStatusChange: (next) => {
              if (next?.authenticated) {
                setAuthRequired(false);
                void loadSchema();
              }
            },
          })
        : null,
      unknownOutcome
        ? h(
            "div",
            {
              className:
                "rounded-xl bg-amber-500/15 px-3 py-2.5 text-footnote text-amber-700 dark:text-amber-300",
              "data-text-selectable": "true",
            },
            `结果待核实：${unknownOutcome}`,
          )
        : null,
      created
        ? h(
            "div",
            {
              className:
                "rounded-xl bg-emerald-500/15 px-3 py-2.5 text-footnote text-emerald-700 dark:text-emerald-300",
              "data-text-selectable": "true",
            },
            `已创建：${created.type}/${created.id}`,
          )
        : null,
      preview
        ? h(
            "div",
            { className: "space-y-2 rounded-xl bg-[var(--well-bg)] p-3 text-footnote" },
            h(
              "div",
              { className: "font-medium text-foreground" },
              `预览创建 ${entity} · ${preview.site}${preview.profile ? `（${preview.profile}）` : ""}`,
            ),
            h(
              "div",
              { className: "space-y-1 font-mono text-caption" },
              ...(Array.isArray(preview.changes) ? preview.changes : []).map((chg) =>
                h(
                  "div",
                  { key: chg.field, className: "flex items-center justify-between gap-3" },
                  h("span", { className: "text-muted-foreground" }, chg.field),
                  h(
                    "span",
                    { className: "min-w-0 break-all whitespace-pre-wrap text-foreground" },
                    formatPreviewValue(chg.proposed),
                  ),
                ),
              ),
            ),
          )
        : null,
      h(
        "div",
        { className: "flex items-center justify-end gap-2 pt-1" },
        h(
          "button",
          {
            type: "button",
            disabled:
              busy ||
              schemaLoading ||
              !entity.trim() ||
              Boolean(unknownOutcome) ||
              Boolean(created),
            onClick: () => void handlePreview(),
            className:
              "rounded-lg bg-muted px-3 py-1.5 text-footnote font-medium text-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer",
          },
          "预览变更",
        ),
        h(
          "button",
          {
            type: "button",
            disabled: busy || !preview || Boolean(unknownOutcome) || Boolean(created),
            onClick: () => void handleCreate(),
            className:
              "rounded-lg bg-primary px-3 py-1.5 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer",
          },
          busy ? "处理中..." : "确认创建",
        ),
      ),
    );
  };
}
