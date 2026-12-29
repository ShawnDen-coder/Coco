import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_CREATE,
  OP_ENTITIES,
  OP_EXPLAIN,
  OP_FIND,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  SHOTGRID_FORM_BLOCK_LANG,
} from "./contract.js";

function parseEntityRef(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (text.includes("/")) {
    const [type, idStr] = text.split("/");
    const id = Number.parseInt(idStr, 10);
    if (type && Number.isInteger(id) && id > 0) return { type: type.trim(), id };
  }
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
    const idOnly = Number.parseInt(String(rawValue), 10);
    if (Number.isInteger(idOnly) && idOnly > 0 && field.name === "project") {
      return { type: "Project", id: idOnly };
    }
    return rawValue;
  }
  if (t === "multi_entity") {
    const refs = String(rawValue)
      .split(",")
      .map((s) => parseEntityRef(s))
      .filter(Boolean);
    return refs.length > 0 ? refs : undefined;
  }
  return rawValue;
}

function formatPreviewValue(val) {
  if (val === null || val === undefined) return "—";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

function statusMeta(status) {
  if (status === "confirmed") return { label: "已创建", dot: "bg-emerald-500" };
  if (status === "unknown") return { label: "待核实", dot: "bg-amber-400" };
  if (status === "rejected") return { label: "失败", dot: "bg-red-500" };
  return { label: status, dot: "bg-zinc-400" };
}

function formatExpiry(raw) {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return "";
  const ms = raw > 1e12 ? raw : raw * 1000;
  try {
    return new Date(ms).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

const AUTH_METHOD_LABEL = {
  script: "脚本密钥",
  password: "账号密码",
  session: "会话令牌",
};

function createAuthCardComponent(React, invokeOperation) {
  const h = React.createElement;

  const METHOD_OPTIONS = [
    { id: "script", label: "脚本密钥" },
    { id: "password", label: "账号密码" },
    { id: "session", label: "会话令牌" },
  ];

  const SOURCE_LABEL = {
    memory: "内存连接",
    environment: "环境变量连接",
  };

  return function ShotGridAuthCard(props) {
    const compact = Boolean(props.compact);
    const embedded = Boolean(props.embedded);
    const [auth, setAuth] = React.useState(props.auth ?? null);
    const [profiles, setProfiles] = React.useState([]);
    const [currentProfile, setCurrentProfile] = React.useState(null);
    const [initialLoading, setInitialLoading] = React.useState(!props.auth);
    const [busy, setBusy] = React.useState(false);
    const [confirmingLogout, setConfirmingLogout] = React.useState(false);
    const [editing, setEditing] = React.useState(false);
    const [method, setMethod] = React.useState("script");
    const [baseUrl, setBaseUrl] = React.useState("");
    const [scriptName, setScriptName] = React.useState("");
    const [scriptKey, setScriptKey] = React.useState("");
    const [username, setUsername] = React.useState("");
    const [password, setPassword] = React.useState("");
    const [authToken, setAuthToken] = React.useState("");
    const [sessionToken, setSessionToken] = React.useState("");
    const [actionError, setActionError] = React.useState("");
    const onStatusChangeRef = React.useRef(props.onStatusChange);
    onStatusChangeRef.current = props.onStatusChange;

    const clearSecrets = () => {
      setScriptKey("");
      setPassword("");
      setAuthToken("");
      setSessionToken("");
    };

    const refresh = React.useCallback(async () => {
      setBusy(true);
      setActionError("");
      try {
        const [statusRes, listRes] = await Promise.all([
          invokeOperation(OP_AUTH_STATUS, {}),
          invokeOperation(OP_AUTH_LIST, {}).catch(() => null),
        ]);
        const nextAuth = statusRes?.data ?? {
          authenticated: false,
          code: "AUTH_REQUIRED",
          message: "无法获取登录状态",
        };
        setAuth(nextAuth);
        if (nextAuth?.info?.site) {
          setBaseUrl((prev) => prev || nextAuth.info.site);
        }
        if (listRes?.outcome === "confirmed") {
          setCurrentProfile(listRes.data?.current ?? null);
          setProfiles(Array.isArray(listRes.data?.profiles) ? listRes.data.profiles : []);
        }
        onStatusChangeRef.current?.(nextAuth);
      } catch (err) {
        const fallback = {
          authenticated: false,
          code: "AUTH_REQUIRED",
          message: err instanceof Error ? err.message : String(err),
        };
        setAuth(fallback);
        onStatusChangeRef.current?.(fallback);
      } finally {
        setBusy(false);
        setInitialLoading(false);
      }
    }, []);

    React.useEffect(() => {
      if (props.auth !== undefined) {
        setAuth(props.auth);
      }
    }, [props.auth]);

    React.useEffect(() => {
      void refresh();
    }, [refresh]);

    const handleConnect = async (e) => {
      e.preventDefault();
      setBusy(true);
      setActionError("");
      const payload =
        method === "script"
          ? { method: "script", baseUrl: baseUrl.trim(), scriptName: scriptName.trim(), scriptKey }
          : method === "password"
            ? {
                method: "password",
                baseUrl: baseUrl.trim(),
                username: username.trim(),
                password,
                authToken: authToken.trim() || undefined,
              }
            : { method: "session", baseUrl: baseUrl.trim(), sessionToken: sessionToken.trim() };

      try {
        const res = await invokeOperation(OP_AUTH_CONNECT, payload);
        if (res?.outcome !== "confirmed") {
          setActionError(res?.errorMessage || "连接失败，请检查站点地址与凭据");
          return;
        }
        clearSecrets();
        setEditing(false);
        setConfirmingLogout(false);
        await refresh();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    const handleUseProfile = async (name) => {
      if (!name) return;
      setBusy(true);
      setActionError("");
      try {
        const res = await invokeOperation(OP_AUTH_USE, { name });
        if (res?.outcome !== "confirmed") {
          setActionError(res?.errorMessage || "切换档案失败");
          return;
        }
        await refresh();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    const handleDisconnect = async () => {
      setBusy(true);
      setActionError("");
      try {
        if (auth?.info?.source === "memory") {
          await invokeOperation(OP_AUTH_DISCONNECT, {});
        } else {
          const res = await invokeOperation(OP_AUTH_LOGOUT, {});
          if (res?.outcome !== "confirmed") {
            setActionError(res?.errorMessage || "退出登录失败");
            return;
          }
        }
        clearSecrets();
        setEditing(false);
        setConfirmingLogout(false);
        await refresh();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    const isAuthed = Boolean(auth?.authenticated);
    const info = auth?.info ?? null;
    const methodLabel = info?.method ? AUTH_METHOD_LABEL[info.method] || info.method : "";
    const expiryText = formatExpiry(info?.expiresAt || info?.accessExpiresAt);
    const isMemorySource = info?.source === "memory";
    const isEnvSource = info?.source === "environment";
    const showDisconnect = isMemorySource || !isEnvSource;

    const inputWell = (inputProps) =>
      h(
        "div",
        { className: "coco-field-well flex h-9 items-center rounded-lg px-3" },
        h("input", {
          ...inputProps,
          className:
            "w-full bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60",
        }),
      );

    if (initialLoading && !compact) {
      return h(
        "div",
        {
          className: embedded
            ? "space-y-2 py-1"
            : "coco-surface-card space-y-2 rounded-xl px-4 py-3",
          role: "status",
          "aria-label": "正在检查 ShotGrid 连接状态",
        },
        h("div", { className: "h-3.5 w-36 animate-pulse rounded bg-muted/85" }),
        h("div", { className: "h-8 w-full animate-pulse rounded-lg bg-muted/70" }),
      );
    }

    if (isAuthed && !editing) {
      if (compact) return null;
      return h(
        "div",
        {
          className: embedded
            ? "flex flex-wrap items-center justify-between gap-3 py-1 text-[12px]"
            : "coco-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-[12px]",
        },
        h(
          "div",
          { className: "flex min-w-0 flex-wrap items-center gap-2" },
          h(
            "span",
            { className: "inline-flex items-center gap-1.5 font-medium text-foreground" },
            h("span", { className: "h-1.5 w-1.5 rounded-full bg-emerald-500" }),
            SOURCE_LABEL[info?.source] || info?.name || currentProfile || "已登录",
          ),
          info?.site
            ? h(
                "span",
                { className: "truncate font-mono text-[11px] text-muted-foreground" },
                info.site,
              )
            : null,
          methodLabel
            ? h(
                "span",
                {
                  className:
                    "rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground",
                },
                methodLabel,
              )
            : null,
          expiryText
            ? h(
                "span",
                { className: "text-[11px] text-muted-foreground tabular-nums" },
                `有效至 ${expiryText}`,
              )
            : null,
          info && info.verified === false
            ? h("span", { className: "text-[11px] text-muted-foreground/80" }, "本地缓存令牌")
            : null,
        ),
        h(
          "div",
          { className: "flex shrink-0 items-center gap-1" },
          !isEnvSource && !isMemorySource && profiles.length > 1
            ? h(
                "select",
                {
                  "aria-label": "切换登录档案",
                  value: currentProfile || "",
                  disabled: busy,
                  onChange: (e) => void handleUseProfile(e.target.value),
                  className:
                    "coco-field-well rounded-lg px-2 py-1 text-[11px] text-foreground outline-none cursor-pointer",
                },
                ...profiles.map((p) =>
                  h("option", { key: p.name, value: p.name }, `${p.name} (${p.site})`),
                ),
              )
            : null,
          h(
            "button",
            {
              type: "button",
              disabled: busy,
              onClick: () => void refresh(),
              className:
                "rounded-lg px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer",
            },
            "重新检查",
          ),
          h(
            "button",
            {
              type: "button",
              onClick: () => {
                setActionError("");
                setEditing(true);
              },
              className:
                "rounded-lg px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer",
            },
            "更新凭据",
          ),
          showDisconnect
            ? confirmingLogout && !isMemorySource
              ? h(
                  "span",
                  { className: "inline-flex items-center gap-1" },
                  h(
                    "button",
                    {
                      type: "button",
                      disabled: busy,
                      onClick: () => void handleDisconnect(),
                      className:
                        "rounded-lg bg-destructive/14 px-2 py-1 text-[11px] font-medium text-destructive hover:bg-destructive/20 disabled:opacity-45 cursor-pointer",
                    },
                    "确认删除档案",
                  ),
                  h(
                    "button",
                    {
                      type: "button",
                      disabled: busy,
                      onClick: () => setConfirmingLogout(false),
                      className:
                        "rounded-lg px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
                    },
                    "取消",
                  ),
                )
              : h(
                  "button",
                  {
                    type: "button",
                    disabled: busy,
                    onClick: () => {
                      if (isMemorySource) void handleDisconnect();
                      else setConfirmingLogout(true);
                    },
                    className:
                      "rounded-lg px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive disabled:opacity-45 cursor-pointer",
                  },
                  isMemorySource ? "断开" : "退出登录",
                )
            : null,
        ),
        actionError
          ? h(
              "div",
              { className: "w-full text-[11px] text-red-500 dark:text-red-300" },
              actionError,
            )
          : null,
      );
    }

    const canSubmit =
      baseUrl.trim() &&
      (method === "script"
        ? scriptName.trim() && scriptKey.trim()
        : method === "password"
          ? username.trim() && password
          : sessionToken.trim());

    return h(
      "form",
      {
        onSubmit: (e) => void handleConnect(e),
        className: embedded
          ? "space-y-3 py-1 text-[12px]"
          : "coco-surface-card space-y-3 rounded-xl px-4 py-3.5 text-[12px]",
      },
      h(
        "div",
        { className: "flex flex-wrap items-center justify-between gap-2" },
        h(
          "div",
          { className: "inline-flex items-center gap-1 rounded-lg bg-muted/60 p-0.5" },
          ...METHOD_OPTIONS.map((opt) =>
            h(
              "button",
              {
                key: opt.id,
                type: "button",
                onClick: () => {
                  setMethod(opt.id);
                  setActionError("");
                },
                className: `rounded-md px-2.5 py-1 text-[11px] transition-colors cursor-pointer ${
                  method === opt.id
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`,
              },
              opt.label,
            ),
          ),
        ),
        h(
          "span",
          {
            className: "text-[11px] text-muted-foreground",
            title: "凭据仅驻留内存，不写入磁盘",
          },
          "内存",
        ),
      ),
      h(
        "div",
        { className: "space-y-2" },
        inputWell({
          type: "url",
          placeholder: "站点 URL",
          value: baseUrl,
          onChange: (e) => setBaseUrl(e.target.value),
        }),
        method === "script"
          ? h(
              "div",
              {
                className: embedded
                  ? "grid grid-cols-1 gap-2"
                  : "grid grid-cols-1 gap-2 sm:grid-cols-2",
              },
              inputWell({
                type: "text",
                placeholder: "Script Name",
                value: scriptName,
                onChange: (e) => setScriptName(e.target.value),
              }),
              inputWell({
                type: "password",
                placeholder: "Script Key",
                value: scriptKey,
                onChange: (e) => setScriptKey(e.target.value),
              }),
            )
          : null,
        method === "password"
          ? h(
              "div",
              { className: "space-y-2" },
              h(
                "div",
                {
                  className: embedded
                    ? "grid grid-cols-1 gap-2"
                    : "grid grid-cols-1 gap-2 sm:grid-cols-2",
                },
                inputWell({
                  type: "text",
                  placeholder: "Username",
                  value: username,
                  onChange: (e) => setUsername(e.target.value),
                }),
                inputWell({
                  type: "password",
                  placeholder: "Password",
                  value: password,
                  onChange: (e) => setPassword(e.target.value),
                }),
              ),
              inputWell({
                type: "text",
                placeholder: "2FA（可选）",
                value: authToken,
                onChange: (e) => setAuthToken(e.target.value),
              }),
            )
          : null,
        method === "session"
          ? inputWell({
              type: "password",
              placeholder: "Session Token",
              value: sessionToken,
              onChange: (e) => setSessionToken(e.target.value),
            })
          : null,
      ),
      actionError
        ? h(
            "div",
            {
              className:
                "rounded-lg bg-red-500/10 px-3 py-2 text-[11px] text-red-500 dark:text-red-300",
              "data-text-selectable": "true",
            },
            actionError,
          )
        : null,
      h(
        "div",
        { className: "flex flex-wrap items-center justify-between gap-2 pt-0.5" },
        profiles.length > 0
          ? h(
              "div",
              { className: "flex flex-wrap items-center gap-1.5" },
              h("span", { className: "text-[11px] text-muted-foreground" }, "本机档案："),
              ...profiles.map((p) =>
                h(
                  "button",
                  {
                    key: p.name,
                    type: "button",
                    disabled: busy,
                    onClick: () => void handleUseProfile(p.name),
                    className:
                      "rounded-md bg-muted/70 px-2 py-0.5 font-mono text-[11px] text-foreground transition-colors hover:bg-muted disabled:opacity-45 cursor-pointer",
                  },
                  p.name,
                ),
              ),
            )
          : h("span"),
        h(
          "div",
          { className: "flex shrink-0 items-center gap-1.5" },
          isAuthed
            ? h(
                "button",
                {
                  type: "button",
                  onClick: () => {
                    clearSecrets();
                    setEditing(false);
                    setActionError("");
                  },
                  className:
                    "h-8 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer",
                },
                "取消",
              )
            : null,
          h(
            "button",
            {
              type: "submit",
              disabled: busy || !canSubmit,
              className:
                "h-8 rounded-lg bg-primary px-3.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed",
            },
            busy ? "连接中..." : "连接",
          ),
        ),
      ),
    );
  };
}

function createSchemaFormComponent(React, invokeOperation, ShotGridAuthCard) {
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
      const n = Number.parseInt(projectId, 10);
      return Number.isInteger(n) && n > 0 ? n : undefined;
    }, [projectId]);

    const loadSchema = React.useCallback(async () => {
      const targetEntity = entity.trim();
      if (!targetEntity) return;
      const reqSeq = ++schemaReqSeqRef.current;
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
    }, [entity, parsedProjectId]);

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
        const coerced = serializeFieldValue(fieldByName.get(k), raw);
        if (coerced !== undefined) payload[k] = coerced;
      }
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
          setError(res?.errorMessage || "创建失败");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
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
            className: "inline-flex items-center gap-2 text-[12px] text-foreground cursor-pointer",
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
            className: "w-full bg-transparent text-[13px] text-foreground outline-none",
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
            "w-full resize-y bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground",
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
            "w-full bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground",
        });
      }

      return h(
        "div",
        { key: field.name, className: "space-y-1" },
        h(
          "div",
          { className: "flex items-center gap-1.5 text-[11px] text-muted-foreground" },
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
            { className: "text-[13px] font-medium text-foreground" },
            `创建 ${entity || "记录"}`,
          ),
          parsedProjectId
            ? h(
                "span",
                {
                  className:
                    "rounded-md bg-muted/70 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums",
                },
                `Project/${parsedProjectId}`,
              )
            : null,
        ),
        schemaLoading
          ? h("span", { className: "text-[11px] text-muted-foreground" }, "正在读取字段...")
          : h(
              "button",
              {
                type: "button",
                onClick: () => void loadSchema(),
                className: "text-[11px] text-muted-foreground hover:text-foreground cursor-pointer",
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
              h("div", { className: "text-[11px] text-muted-foreground" }, "实体类型"),
              h(
                "div",
                { className: "coco-field-well rounded-lg px-2.5 py-1.5" },
                h("input", {
                  value: entity,
                  onChange: (e) => setEntity(e.target.value),
                  placeholder: "Shot / Asset / Task / Ticket / Note ...",
                  className: "w-full bg-transparent text-[13px] text-foreground outline-none",
                }),
              ),
            ),
            h(
              "div",
              { className: "space-y-1" },
              h("div", { className: "text-[11px] text-muted-foreground" }, "项目 ID（可选）"),
              h(
                "div",
                { className: "coco-field-well rounded-lg px-2.5 py-1.5" },
                h("input", {
                  type: "number",
                  value: projectId,
                  onChange: (e) => setProjectId(e.target.value),
                  placeholder: "如 91",
                  className:
                    "w-full bg-transparent text-[13px] text-foreground outline-none tabular-nums",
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
              className: "text-[11px] text-muted-foreground hover:text-foreground cursor-pointer",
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
                "rounded-xl bg-red-500/10 px-3 py-2 text-[12px] text-red-500 dark:text-red-300",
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
                "rounded-xl bg-amber-500/15 px-3 py-2.5 text-[12px] text-amber-700 dark:text-amber-300",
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
                "rounded-xl bg-emerald-500/15 px-3 py-2.5 text-[12px] text-emerald-700 dark:text-emerald-300",
              "data-text-selectable": "true",
            },
            `已创建：${created.type}/${created.id}`,
          )
        : null,
      preview
        ? h(
            "div",
            { className: "space-y-2 rounded-xl bg-[var(--well-bg)] p-3 text-[12px]" },
            h("div", { className: "font-medium text-foreground" }, "预览将写入以下字段："),
            h(
              "div",
              { className: "space-y-1 font-mono text-[11px]" },
              ...(Array.isArray(preview.changes) ? preview.changes : []).map((chg) =>
                h(
                  "div",
                  { key: chg.field, className: "flex items-center justify-between gap-3" },
                  h("span", { className: "text-muted-foreground" }, chg.field),
                  h(
                    "span",
                    { className: "truncate text-foreground" },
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
            disabled: busy || Boolean(unknownOutcome) || Boolean(created),
            onClick: () => void handlePreview(),
            className:
              "rounded-lg bg-muted px-3 py-1.5 text-[12px] font-medium text-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer",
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
              "rounded-lg bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer",
          },
          busy ? "处理中..." : "确认创建",
        ),
      ),
    );
  };
}

function createWorkbenchView(React, invokeOperation, ShotGridSchemaForm, ShotGridAuthCard) {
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
            h(
              "h1",
              { className: "text-[18px] font-semibold tracking-[-0.02em] text-foreground" },
              "ShotGrid",
            ),
            auth
              ? h(
                  "span",
                  {
                    className: "inline-flex items-center gap-1.5 text-[12px] text-muted-foreground",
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
                    className: `relative px-3 pb-2 pt-1 text-[12px] transition-colors cursor-pointer ${
                      tab === item.id
                        ? "font-medium text-foreground"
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
                        { className: "text-[11px] text-muted-foreground" },
                        `站点共可用 ${entities.length} 种实体，可直接输入任意实体 API 名。`,
                      )
                    : null,
                  auth && !auth.authenticated
                    ? h(
                        "div",
                        {
                          className:
                            "rounded-xl bg-[var(--well-bg)] px-6 py-10 text-center text-xs text-muted-foreground",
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
                        className: "w-full bg-transparent text-[13px] text-foreground outline-none",
                      }),
                    ),
                    h(
                      "button",
                      {
                        type: "button",
                        onClick: () => void runFind(),
                        className:
                          "rounded-lg bg-secondary px-3 py-1.5 text-[12px] font-medium text-foreground cursor-pointer",
                      },
                      "查询",
                    ),
                  ),
                  error
                    ? h(
                        "div",
                        { className: "rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-400" },
                        error,
                      )
                    : null,
                  records.length === 0
                    ? h(
                        "div",
                        {
                          className:
                            "rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-xs text-muted-foreground",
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
                                  "flex items-center justify-between gap-3 px-4 py-2.5 text-[12px]",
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
                        "rounded-2xl bg-[var(--well-bg)] px-6 py-10 text-center text-xs text-muted-foreground",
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
                              "flex items-center justify-between gap-3 px-4 py-3 text-[12px]",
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
                                  { className: "text-[11px] text-muted-foreground" },
                                  item.errorMessage,
                                )
                              : null,
                          ),
                          h(
                            "span",
                            {
                              className:
                                "inline-flex shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground",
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

export const webFacet = {
  name: PLUGIN_NAME,
  version: PLUGIN_VERSION,
  declare(builder, host) {
    const ShotGridAuthCard = createAuthCardComponent(host.React, host.invokeOperation);
    const ShotGridSchemaForm = createSchemaFormComponent(
      host.React,
      host.invokeOperation,
      ShotGridAuthCard,
    );
    const Workbench = createWorkbenchView(
      host.React,
      host.invokeOperation,
      ShotGridSchemaForm,
      ShotGridAuthCard,
    );

    // Mounted inside Settings → 扩展 → ShotGrid instead of cluttering the primary sidebar.
    builder.settingsCard?.(() => host.React.createElement(Workbench, { embedded: true }));

    // Generative UI chat block renderer: ```shotgrid-form { "entity": "...", "projectId": 91, "defaults": {...} } ```
    builder.blockRenderer(SHOTGRID_FORM_BLOCK_LANG, (props) => {
      const h = host.React.createElement;
      if (!props.closed) {
        return h(
          "div",
          { className: "coco-surface-card rounded-2xl px-4 py-3 text-xs text-muted-foreground" },
          "正在生成 ShotGrid 建单表单...",
        );
      }
      let spec;
      try {
        spec = JSON.parse(props.code);
      } catch {
        return h(
          "div",
          { className: "rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-400" },
          "ShotGrid 表单参数不是合法 JSON。",
        );
      }
      return h(ShotGridSchemaForm, {
        entity: spec.entity || "Ticket",
        projectId: spec.projectId,
        defaults: spec.defaults,
        compact: true,
      });
    });
  },
};

export default webFacet;
