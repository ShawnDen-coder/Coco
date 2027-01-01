import type { CreatePreview, EntityRef, Field } from "../contract.js";
import { OP_CREATE, OP_EXPLAIN, OP_PREVIEW_CREATE } from "../contract.js";
import type { FormProps, Invoke, ReactApi } from "./types.js";

function parseEntityRef(raw: unknown) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  const match = /^([A-Za-z][A-Za-z0-9_]*)\/([1-9]\d*)$/.exec(text);
  if (match && Number.isSafeInteger(Number(match[2])))
    return { type: match[1], id: Number(match[2]) };
  return null;
}

function serializeFieldValue(field: Field | undefined, rawValue: unknown) {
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
  if (field && t === "entity") {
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
  if (field && t === "multi_entity") {
    const refs = String(rawValue)
      .split(",")
      .map((s) => parseEntityRef(s));
    if (refs.some((ref) => !ref)) throw Error(`${field.name} 存在无效的实体引用`);
    return refs.length > 0 ? refs : undefined;
  }
  return rawValue;
}

function fieldLabel(field: Field) {
  return field.label && field.label !== field.name ? `${field.label} (${field.name})` : field.name;
}

function formatPreviewValue(val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (Array.isArray(val)) return val.map(formatPreviewValue).join("、") || "—";
  if (typeof val === "boolean") return val ? "是" : "否";
  if (typeof val === "object") {
    if ("type" in val && typeof val.type === "string" && "id" in val && typeof val.id === "number")
      return `${val.type}/${val.id}`;
    return JSON.stringify(val);
  }
  return String(val);
}

export function createSchemaFormComponent(React: ReactApi, invokeOperation: Invoke) {
  function useSchemaForm(props: FormProps) {
    const initialEntity = props.entity || "Ticket";
    const initialProjectId =
      typeof props.projectId === "number" && props.projectId > 0 ? props.projectId : undefined;
    const defaults = props.defaults && typeof props.defaults === "object" ? props.defaults : {};
    const defaultsRef = React.useRef(defaults);
    defaultsRef.current = defaults;
    const schemaReqSeqRef = React.useRef(0);
    const draftRevision = React.useRef(0);
    const compact = Boolean(props.compact);

    const [entity, setEntity] = React.useState(initialEntity);
    const [projectId, setProjectId] = React.useState(
      initialProjectId ? String(initialProjectId) : "",
    );
    const [fields, setFields] = React.useState<Field[]>([]);
    const [validValuesByField, setValidValuesByField] = React.useState<Record<string, string[]>>(
      {},
    );
    const [values, setValues] = React.useState(() => {
      const next: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(defaults)) {
        if (
          v &&
          typeof v === "object" &&
          "type" in v &&
          "id" in v &&
          typeof v.type === "string" &&
          typeof v.id === "number"
        ) {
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
    const [preview, setPreview] = React.useState<CreatePreview | null>(null);
    const [created, setCreated] = React.useState<EntityRef | null>(null);
    const [unknownOutcome, setUnknownOutcome] = React.useState<string | null>(null);
    const [showOptional, setShowOptional] = React.useState(!compact);

    const parsedProjectId = React.useMemo(() => {
      const n = Number(projectId);
      return /^[1-9]\d*$/.test(projectId) && Number.isSafeInteger(n) ? n : undefined;
    }, [projectId]);

    const loadSchema = React.useCallback(async () => {
      const targetEntity = entity.trim();
      const reqSeq = ++schemaReqSeqRef.current;
      draftRevision.current++;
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
        if (props.submit && !list.length)
          setError("没有可编辑的字段，请核对项目和权限后刷新字段。");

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
            return Array.isArray(vals) && vals.length > 0 ? ([f.name, vals] as const) : null;
          }),
        );
        if (reqSeq !== schemaReqSeqRef.current) return;
        const nextMap: Record<string, string[]> = {};
        for (const pair of entries) {
          if (pair) nextMap[pair[0]] = pair[1];
        }
        setValidValuesByField(nextMap);
      } catch (err) {
        if (reqSeq !== schemaReqSeqRef.current) return;
        setFields([]);
        setValidValuesByField({});
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (reqSeq === schemaReqSeqRef.current) {
          setSchemaLoading(false);
        }
      }
    }, [entity, parsedProjectId, projectId, props.submit]);

    React.useEffect(() => {
      setEntity(initialEntity);
    }, [initialEntity]);

    React.useEffect(() => {
      void loadSchema();
    }, [loadSchema]);

    const buildPayloadData = () => {
      const fieldByName = new Map(fields.map((f) => [f.name, f]));
      const payload: Record<string, unknown> = {};
      if (
        props.submit &&
        (!fields.length || Object.keys(values).some((k) => k !== "project" && !fieldByName.has(k)))
      )
        throw Error("候选字段与当前字段定义不一致，请刷新字段或重新生成。");
      for (const [k, raw] of Object.entries(values)) {
        const choices = validValuesByField[k];
        if (
          props.submit &&
          choices?.length &&
          raw !== "" &&
          raw != null &&
          !choices.includes(String(raw))
        )
          throw Error(`请重新选择 ${k} 的有效值。`);
        if (
          props.submit &&
          fieldByName.get(k)?.type === "checkbox" &&
          typeof raw !== "boolean" &&
          raw != null
        )
          throw Error(`请重新勾选 ${k}。`);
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
        (!payload.project ||
          typeof payload.project !== "object" ||
          !("type" in payload.project) ||
          !("id" in payload.project) ||
          payload.project.type !== "Project" ||
          payload.project.id !== parsedProjectId)
      )
        throw Error("项目字段与项目 ID 不一致，请核对后重新预览");
      if (parsedProjectId && payload.project === undefined) {
        payload.project = { type: "Project", id: parsedProjectId };
      }
      return payload;
    };

    const handlePreview = async () => {
      const revision = draftRevision.current;
      setPreview(null);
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
        if (revision !== draftRevision.current) return;
        if (res?.outcome !== "confirmed") {
          setPreview(null);
          setError(res?.errorMessage || "预览失败");
          return;
        }
        setPreview(res.data ?? null);
      } catch (err) {
        if (revision === draftRevision.current)
          setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    const handleCreate = async () => {
      if (!preview || unknownOutcome || created || busy) return;
      setBusy(true);
      setError("");
      try {
        const data = buildPayloadData();
        const input = {
          entity: entity.trim(),
          data,
          confirmed: true as const,
          previewToken: preview.previewToken,
        };
        const res = props.submit
          ? await props.submit(OP_CREATE, input)
          : await invokeOperation(OP_CREATE, input);
        if (
          res?.outcome === "confirmed" &&
          res.data &&
          typeof res.data === "object" &&
          "type" in res.data &&
          typeof res.data.type === "string" &&
          "id" in res.data &&
          typeof res.data.id === "number"
        ) {
          const created = { type: res.data.type, id: res.data.id };
          setCreated(created);
          setPreview(null);
          props.onCreated?.(created);
        } else if (res?.outcome === "unknown" || res?.outcome === "confirmed") {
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

    const setField = (name: string, val: unknown) => {
      draftRevision.current++;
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
    return {
      compact,
      entity,
      setEntity,
      projectId,
      setProjectId,
      fields,
      validValuesByField,
      values,
      schemaLoading,
      authRequired,
      busy,
      error,
      preview,
      created,
      unknownOutcome,
      showOptional,
      setShowOptional,
      parsedProjectId,
      loadSchema,
      handlePreview,
      handleCreate,
      setField,
      prioritizedFields,
    };
  }
  return function ShotGridSchemaForm(props: FormProps) {
    const {
      compact,
      entity,
      setEntity,
      projectId,
      setProjectId,
      fields,
      validValuesByField,
      values,
      schemaLoading,
      authRequired,
      busy,
      error,
      preview,
      created,
      unknownOutcome,
      showOptional,
      setShowOptional,
      parsedProjectId,
      loadSchema,
      handlePreview,
      handleCreate,
      setField,
      prioritizedFields,
    } = useSchemaForm(props);

    const renderField = (field: Field) => {
      const val = values[field.name] ?? "";
      const options = validValuesByField[field.name];
      const label = fieldLabel(field);

      let control: React.ReactNode;
      const accessibility = { "aria-label": label, "aria-required": Boolean(field.required) };

      if (field.type === "checkbox") {
        control = (
          <label className="inline-flex items-center gap-2 text-footnote text-foreground cursor-pointer">
            <input
              {...accessibility}
              type="checkbox"
              checked={Boolean(val)}
              onChange={(e) => setField(field.name, e.target.checked)}
            />
            <span>{val ? "是" : "否"}</span>
          </label>
        );
      } else if (Array.isArray(options) && options.length > 0) {
        control = (
          <select
            {...accessibility}
            value={String(val)}
            onChange={(e) => setField(field.name, e.target.value)}
            className="w-full bg-transparent text-subheadline text-foreground outline-none"
          >
            <option value="">— 请选择 —</option>
            {options.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        );
      } else if (field.name === "description" || field.type === "text_long") {
        control = (
          <textarea
            {...accessibility}
            rows={2}
            value={String(val)}
            onChange={(e) => setField(field.name, e.target.value)}
            placeholder={field.type}
            className="w-full resize-y bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground"
          />
        );
      } else {
        control = (
          <input
            {...accessibility}
            type={
              field.type === "number" || field.type === "float"
                ? "number"
                : field.type === "date"
                  ? "date"
                  : "text"
            }
            value={String(val)}
            onChange={(e) => setField(field.name, e.target.value)}
            placeholder={
              field.type === "entity"
                ? "如 Project/101"
                : field.type === "multi_entity"
                  ? "如 HumanUser/12, HumanUser/34"
                  : field.type || "text"
            }
            className="w-full bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground"
          />
        );
      }

      return (
        <div key={field.name} className="min-w-0 space-y-1 break-words">
          <div className="flex items-center gap-1.5 text-caption text-muted-foreground">
            <span>{label}</span>
            {field.required ? <span className="text-amber-400">*</span> : null}
          </div>
          {field.type === "checkbox" ? (
            control
          ) : (
            <div className="coco-field-well rounded-lg px-2.5 py-1.5">{control}</div>
          )}
        </div>
      );
    };

    const visibleFields = showOptional
      ? [...prioritizedFields.primary, ...prioritizedFields.optional]
      : prioritizedFields.primary;

    return (
      <div
        className={
          props.submit
            ? "@container space-y-4 p-4 [&>div:first-child]:mr-9"
            : "@container coco-surface-card space-y-4 rounded-xl p-4"
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex max-w-full flex-wrap items-center gap-2 break-all">
            <span className="text-subheadline font-medium text-foreground">{`创建 ${entity || "记录"}`}</span>
            {parsedProjectId ? (
              <span className="rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-caption text-muted-foreground tabular-nums">{`Project/${parsedProjectId}`}</span>
            ) : null}
          </div>
          {schemaLoading ? (
            <span className="text-caption text-muted-foreground">正在读取字段…</span>
          ) : (
            <button
              type="button"
              onClick={() => void loadSchema()}
              className="min-h-8 px-1 text-footnote text-muted-foreground hover:text-foreground cursor-pointer"
            >
              刷新字段
            </button>
          )}
        </div>
        {!compact ? (
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            <div className="space-y-1">
              <div className="text-caption text-muted-foreground">实体类型</div>
              <div className="coco-field-well rounded-lg px-2.5 py-1.5">
                <input
                  value={entity}
                  onChange={(e) => setEntity(e.target.value)}
                  placeholder="Shot / Asset / Task / Ticket / Note ..."
                  className="w-full bg-transparent text-subheadline text-foreground outline-none"
                />
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-caption text-muted-foreground">项目 ID（可选）</div>
              <div className="coco-field-well rounded-lg px-2.5 py-1.5">
                <input
                  type="number"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="如 101"
                  className="w-full bg-transparent text-subheadline text-foreground outline-none tabular-nums"
                />
              </div>
            </div>
          </div>
        ) : null}
        {schemaLoading && fields.length === 0 ? (
          <div
            className="grid grid-cols-1 gap-3 @md:grid-cols-2"
            role="status"
            aria-label="正在加载字段结构"
          >
            <div className="h-12 animate-pulse rounded-lg bg-muted/80" />
            <div className="h-12 animate-pulse rounded-lg bg-muted/80" />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 @md:grid-cols-2">
            {visibleFields.map(renderField)}
          </div>
        )}
        {prioritizedFields.optional.length > 0 ? (
          <button
            type="button"
            onClick={() => setShowOptional((v) => !v)}
            className="min-h-8 px-1 text-footnote text-muted-foreground hover:text-foreground cursor-pointer"
          >
            {showOptional
              ? "收起更多字段"
              : `展开更多可编辑字段 (${prioritizedFields.optional.length})`}
          </button>
        ) : null}
        {error ? (
          <div
            role="alert"
            className="rounded-xl bg-red-500/10 px-3 py-2 text-footnote text-red-500 dark:text-red-300"
            data-text-selectable="true"
          >
            {error}
          </div>
        ) : null}
        {authRequired && (
          <p role="status" className="text-footnote text-muted-foreground">
            请在「设置 → 扩展 → ShotGrid」连接账号后
            <button
              type="button"
              className="text-primary underline"
              onClick={() => void loadSchema()}
            >
              重新读取字段
            </button>
            。
          </p>
        )}
        {unknownOutcome ? (
          <div
            className="rounded-xl bg-amber-500/15 px-3 py-2.5 text-footnote text-amber-700 dark:text-amber-300"
            data-text-selectable="true"
          >{`结果待核实：${unknownOutcome}`}</div>
        ) : null}
        {created ? (
          <div
            className="rounded-xl bg-emerald-500/15 px-3 py-2.5 text-footnote text-emerald-700 dark:text-emerald-300"
            data-text-selectable="true"
          >{`已创建：${created.type}/${created.id}`}</div>
        ) : null}
        {preview ? (
          <div className="space-y-2 rounded-xl bg-[var(--well-bg)] p-3 text-footnote">
            <div className="break-all font-medium text-foreground">{`预览创建 ${entity} · ${preview.site}${preview.profile ? `（${preview.profile}）` : ""}`}</div>
            <dl className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 gap-y-1.5 break-words">
              {(Array.isArray(preview.changes) ? preview.changes : []).map(
                ({ field, proposed }) => {
                  const definition = fields.find((f) => f.name === field);
                  return (
                    <React.Fragment key={field}>
                      <dt className="text-muted-foreground">
                        {definition ? fieldLabel(definition) : field}
                      </dt>
                      <dd className="whitespace-pre-wrap text-foreground">
                        {formatPreviewValue(proposed)}
                      </dd>
                    </React.Fragment>
                  );
                },
              )}
            </dl>
          </div>
        ) : null}
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={
              busy ||
              schemaLoading ||
              (Boolean(props.submit) && fields.length === 0) ||
              !entity.trim() ||
              Boolean(unknownOutcome) ||
              Boolean(created)
            }
            onClick={() => void handlePreview()}
            className="rounded-lg bg-muted px-3 py-1.5 text-footnote font-medium text-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            预览变更
          </button>
          <button
            type="button"
            disabled={busy || !preview || Boolean(unknownOutcome) || Boolean(created)}
            onClick={() => void handleCreate()}
            className="rounded-lg bg-primary px-3 py-1.5 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer"
          >
            {busy ? "处理中..." : "确认创建"}
          </button>
        </div>
      </div>
    );
  };
}
