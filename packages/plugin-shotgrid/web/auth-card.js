import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_CLI_STATUS,
} from "../contract.js";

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

export function createAuthCardComponent(React, invokeOperation) {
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
    const [cli, setCli] = React.useState(null);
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
        const probe = await invokeOperation(OP_CLI_STATUS, {});
        if (!probe?.data?.ready) {
          const state = {
            authenticated: false,
            message: probe?.data?.message || "无法检测 ShotGrid CLI",
            code: probe?.data?.code,
          };
          setCli({ ready: false, message: state.message });
          setProfiles([]);
          setAuth(state);
          onStatusChangeRef.current?.(state);
          return;
        }
        setCli(probe.data);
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
            "w-full bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground/60",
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

    if (cli?.ready === false)
      return h(
        "div",
        { className: "space-y-2 text-footnote" },
        h("p", { role: "status" }, cli.message),
        h(
          "p",
          null,
          "使用 Node.js 22 或更高版本，在终端安装或升级：",
          h("code", { "data-text-selectable": "true" }, "npm install -g shotgrid-cli"),
        ),
        h(
          "p",
          { className: "text-caption text-muted-foreground" },
          "安装后重新检查。如果修改了 PATH 或 SHOTGRID_BIN，请重启 Coco。",
        ),
        h(
          "button",
          { type: "button", disabled: busy, onClick: () => void refresh(), className: "underline" },
          "重新检查",
        ),
      );
    const cliLabel = cli?.ready
      ? h(
          "span",
          { className: "text-caption text-muted-foreground" },
          `CLI ${cli.version}${cli.readOnly ? " · 只读" : ""}`,
        )
      : null;
    if (isAuthed && !editing) {
      if (compact) return null;
      return h(
        "div",
        {
          className: embedded
            ? "flex flex-wrap items-center justify-between gap-3 py-1 text-footnote"
            : "coco-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-footnote",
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
          cliLabel,
          info?.site
            ? h(
                "span",
                { className: "truncate font-mono text-caption text-muted-foreground" },
                info.site,
              )
            : null,
          methodLabel
            ? h(
                "span",
                {
                  className:
                    "rounded-md bg-muted/70 px-1.5 py-0.5 text-caption text-muted-foreground",
                },
                methodLabel,
              )
            : null,
          expiryText
            ? h(
                "span",
                { className: "text-caption text-muted-foreground tabular-nums" },
                `有效至 ${expiryText}`,
              )
            : null,
          info && info.verified === false
            ? h(
                "span",
                { className: "text-caption text-muted-foreground/80" },
                "本地会话，尚未远程验证",
              )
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
                    "coco-field-well rounded-lg px-2 py-1 text-caption text-foreground outline-none cursor-pointer",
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
                "rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer",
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
                "rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer",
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
                        "rounded-lg bg-destructive/14 px-2 py-1 text-caption font-medium text-destructive hover:bg-destructive/20 disabled:opacity-45 cursor-pointer",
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
                        "rounded-lg px-2 py-1 text-caption text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer",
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
                      "rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive disabled:opacity-45 cursor-pointer",
                  },
                  isMemorySource ? "断开" : "退出登录",
                )
            : null,
        ),
        actionError
          ? h(
              "div",
              { className: "w-full text-caption text-red-500 dark:text-red-300" },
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
          ? "space-y-3 py-1 text-footnote"
          : "coco-surface-card space-y-3 rounded-xl px-4 py-3.5 text-footnote",
      },
      cliLabel,
      !isAuthed && auth?.message
        ? h("p", { role: "status", className: "text-caption text-muted-foreground" }, auth.message)
        : null,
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
                className: `rounded-md px-2.5 py-1 text-caption transition-colors cursor-pointer ${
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
            className: "text-caption text-muted-foreground",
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
          placeholder: "https://studio.shotgrid.autodesk.com",
          "aria-label": "ShotGrid 站点 HTTPS 根地址",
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
                "rounded-lg bg-red-500/10 px-3 py-2 text-caption text-red-500 dark:text-red-300",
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
              h("span", { className: "text-caption text-muted-foreground" }, "本机档案："),
              ...profiles.map((p) =>
                h(
                  "button",
                  {
                    key: p.name,
                    type: "button",
                    disabled: busy,
                    onClick: () => void handleUseProfile(p.name),
                    className:
                      "rounded-md bg-muted/70 px-2 py-0.5 font-mono text-caption text-foreground transition-colors hover:bg-muted disabled:opacity-45 cursor-pointer",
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
                    "h-8 rounded-lg px-2.5 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer",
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
                "h-8 rounded-lg bg-primary px-3.5 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed",
            },
            busy ? "连接中..." : "连接",
          ),
        ),
      ),
    );
  };
}
