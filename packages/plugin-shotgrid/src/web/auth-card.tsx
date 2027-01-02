import type { CliStatus, Credentials, Profile } from "../contract.js";
import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_CLI_STATUS,
} from "../contract.js";
import type { AuthProps, Host, Invoke, ReactApi } from "./types.js";

function formatExpiry(raw: unknown) {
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

export function createAuthCardComponent(
  React: ReactApi,
  invokeOperation: Invoke,
  installCliDependency?: Host["installCliDependency"],
) {
  const METHOD_OPTIONS = [
    { id: "script", label: "脚本密钥" },
    { id: "password", label: "账号密码" },
    { id: "session", label: "会话令牌" },
  ];

  const SOURCE_LABEL: Record<string, string> = {
    memory: "仅本次连接",
    saved: "已保存到本机",
    environment: "环境变量连接",
  };

  function useConnectionStatus(props: AuthProps) {
    const [method, setMethod] = React.useState("script");
    const [defaultProject, setDefaultProject] = React.useState("");
    const [baseUrl, setBaseUrl] = React.useState("");
    const [scriptName, setScriptName] = React.useState("");
    const [username, setUsername] = React.useState("");
    const [cli, setCli] = React.useState<CliStatus | null>(null);
    const [auth, setAuth] = React.useState(props.auth ?? null);
    const [profiles, setProfiles] = React.useState<Profile[]>([]);
    const [currentProfile, setCurrentProfile] = React.useState<string | null>(null);
    const [initialLoading, setInitialLoading] = React.useState(!props.auth);
    const [busy, setBusy] = React.useState(false);
    const [installingCli, setInstallingCli] = React.useState(false);
    const [actionError, setActionError] = React.useState("");
    const onStatusChangeRef = React.useRef(props.onStatusChange);
    onStatusChangeRef.current = props.onStatusChange;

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
          setCli({ ...probe?.data, ready: false, message: state.message });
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
        const saved = nextAuth.settings;
        if (saved) {
          setMethod(saved.method);
          setBaseUrl(saved.baseUrl);
          setDefaultProject(saved.defaultProject);
          setScriptName(saved.method === "script" ? saved.account : "");
          setUsername(saved.method === "password" ? saved.account : "");
        }
        const site = nextAuth.info?.site;
        if (site) {
          setBaseUrl((prev) => prev || site);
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

    const handleInstallCli = React.useCallback(async () => {
      if (!installCliDependency || installingCli) return;
      setInstallingCli(true);
      setBusy(true);
      setActionError("");
      try {
        const res = await installCliDependency("shotgrid-cli");
        if (!res.ok) {
          setActionError(res.message || "安装 shotgrid-cli 失败，请重试或使用终端命令安装。");
          return;
        }
        await refresh();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setInstallingCli(false);
        setBusy(false);
      }
    }, [installingCli, refresh]);

    React.useEffect(() => {
      if (props.auth !== undefined) {
        setAuth(props.auth);
      }
    }, [props.auth]);

    React.useEffect(() => {
      void refresh();
    }, [refresh]);
    return {
      method,
      setMethod,
      defaultProject,
      setDefaultProject,
      baseUrl,
      setBaseUrl,
      scriptName,
      setScriptName,
      username,
      setUsername,
      cli,
      auth,
      profiles,
      currentProfile,
      initialLoading,
      busy,
      setBusy,
      installingCli,
      actionError,
      setActionError,
      refresh,
      handleInstallCli,
    };
  }
  function useConnectionForm(props: AuthProps) {
    const status = useConnectionStatus(props);
    const {
      method,
      baseUrl,
      defaultProject,
      scriptName,
      username,
      setMethod,
      setBaseUrl,
      setDefaultProject,
      setUsername,
      setScriptName,
      cli,
      auth,
      setBusy,
      setActionError,
      refresh,
    } = status;
    const [confirmingLogout, setConfirmingLogout] = React.useState(false);
    const [editing, setEditing] = React.useState(false);
    const [scriptKey, setScriptKey] = React.useState("");

    const [password, setPassword] = React.useState("");
    const [authToken, setAuthToken] = React.useState("");
    const [sessionToken, setSessionToken] = React.useState("");
    const clearSecrets = () => {
      setScriptKey("");
      setPassword("");
      setAuthToken("");
      setSessionToken("");
    };

    async function changeConnection(change: () => Promise<void>) {
      setBusy(true);
      setActionError("");
      try {
        await change();
        await refresh();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    }

    function finishEditing() {
      clearSecrets();
      setEditing(false);
      setConfirmingLogout(false);
    }

    const handleConnect = async (e: React.FormEvent) => {
      e.preventDefault();
      const payload: Credentials =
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

      return changeConnection(async () => {
        const res = await invokeOperation(OP_AUTH_CONNECT, {
          ...payload,
          defaultProject: defaultProject.trim(),
        });
        if (res?.outcome !== "confirmed")
          throw Error(res?.errorMessage || "连接失败，请检查站点地址与凭据");
        finishEditing();
      });
    };

    const handleUseProfile = (name: string) => {
      if (!name) return;
      return changeConnection(async () => {
        const res = await invokeOperation(OP_AUTH_USE, { name });
        if (res?.outcome !== "confirmed") throw Error(res?.errorMessage || "切换档案失败");
      });
    };

    const handleDisconnect = () =>
      changeConnection(async () => {
        if (cli?.saved || auth?.info?.source === "memory" || auth?.info?.source === "saved") {
          const result = await invokeOperation(OP_AUTH_DISCONNECT, {});
          if (result?.outcome !== "confirmed") throw Error("无法删除本机连接，请重试。");
          setBaseUrl("");
          setDefaultProject("");
          setScriptName("");
          setUsername("");
          setMethod("script");
        } else {
          const res = await invokeOperation(OP_AUTH_LOGOUT, {});
          if (res?.outcome !== "confirmed") throw Error(res?.errorMessage || "退出登录失败");
        }
        finishEditing();
      });

    return {
      ...status,
      confirmingLogout,
      setConfirmingLogout,
      editing,
      setEditing,
      scriptKey,
      setScriptKey,
      password,
      setPassword,
      authToken,
      setAuthToken,
      sessionToken,
      setSessionToken,
      clearSecrets,
      handleConnect,
      handleUseProfile,
      handleDisconnect,
    };
  }
  return function ShotGridAuthCard(props: AuthProps) {
    const compact = Boolean(props.compact);
    const embedded = Boolean(props.embedded);
    const {
      method,
      setMethod,
      defaultProject,
      setDefaultProject,
      baseUrl,
      setBaseUrl,
      scriptName,
      setScriptName,
      username,
      setUsername,
      cli,
      auth,
      profiles,
      currentProfile,
      initialLoading,
      busy,
      installingCli,
      actionError,
      setActionError,
      refresh,
      handleInstallCli,
      confirmingLogout,
      setConfirmingLogout,
      editing,
      setEditing,
      scriptKey,
      setScriptKey,
      password,
      setPassword,
      authToken,
      setAuthToken,
      sessionToken,
      setSessionToken,
      clearSecrets,
      handleConnect,
      handleUseProfile,
      handleDisconnect,
    } = useConnectionForm(props);

    const isAuthed = Boolean(auth?.authenticated);
    const info = auth?.info ?? null;
    const methodLabel = info?.method ? AUTH_METHOD_LABEL[info.method] || info.method : "";
    const expiryText = formatExpiry(info?.expiresAt || info?.accessExpiresAt);
    const isMemorySource = info?.source === "memory";
    const isSaved = Boolean(cli?.saved || info?.source === "saved");
    const removeSaved = isSaved && (
      <div className="flex flex-wrap items-center gap-2 text-caption">
        {confirmingLogout ? (
          <>
            <button
              type="button"
              disabled={busy}
              className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-destructive"
              onClick={() => void handleDisconnect()}
            >
              断开并删除本机连接
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-lg px-2.5 py-1.5 hover:bg-muted"
              onClick={() => setConfirmingLogout(false)}
            >
              取消
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busy}
            className="rounded-lg px-2.5 py-1.5 text-muted-foreground hover:bg-muted"
            onClick={() => setConfirmingLogout(true)}
          >
            断开
          </button>
        )}
      </div>
    );
    const isEnvSource = info?.source === "environment";
    const showDisconnect = isMemorySource || !isEnvSource;

    const inputWell = (inputProps: React.InputHTMLAttributes<HTMLInputElement>) => (
      <div className="coco-field-well flex h-9 min-w-0 items-center rounded-lg px-3 focus-within:ring-2 focus-within:ring-ring">
        <input
          aria-label={inputProps.placeholder}
          disabled={busy}
          {...inputProps}
          className="min-w-0 w-full bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground/60"
        />
      </div>
    );

    if (initialLoading && !compact) {
      return (
        <div
          className={
            embedded ? "space-y-2 py-1" : "coco-surface-card space-y-2 rounded-xl px-4 py-3"
          }
          role="status"
          aria-label="正在检查 ShotGrid 连接状态"
        >
          <div className="h-3.5 w-36 animate-pulse rounded bg-muted/85" />
          <div className="h-8 w-full animate-pulse rounded-lg bg-muted/70" />
        </div>
      );
    }

    if (cli?.ready === false)
      return (
        <div className="space-y-2 text-footnote">
          <p role="status">{cli.message}</p>
          <p>
            使用 Node.js 22 或更高版本，
            {installCliDependency
              ? "可直接一键安装到 Coco 隔离目录，或在终端执行："
              : "在终端安装或升级："}
            <code data-text-selectable="true">npm install -g shotgrid-cli</code>
          </p>
          <p className="text-caption text-muted-foreground">
            {installCliDependency
              ? "安装后将自动重新检查并立即生效，无需重启 Coco。"
              : "安装后重新检查。如果修改了 PATH 或 SHOTGRID_BIN，请重启 Coco。"}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {installCliDependency && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInstallCli()}
                className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-footnote font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60 cursor-pointer"
              >
                {installingCli
                  ? "正在安装 shotgrid-cli…"
                  : cli.code === "CLI_INCOMPATIBLE"
                    ? "升级 shotgrid-cli"
                    : "安装 shotgrid-cli"}
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh()}
              className="underline cursor-pointer disabled:opacity-60"
            >
              重新检查
            </button>
          </div>
          {removeSaved}
          {actionError && <p role="alert">{actionError}</p>}
        </div>
      );
    const cliLabel = cli?.ready ? (
      <span className="text-caption text-muted-foreground">{`CLI ${cli.version}${cli.readOnly ? " · 只读" : ""}`}</span>
    ) : null;
    if (isAuthed && !editing) {
      if (compact) return null;
      return (
        <div
          className={
            embedded
              ? "flex flex-wrap items-center justify-between gap-3 py-1 text-footnote"
              : "coco-surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-footnote"
          }
        >
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {SOURCE_LABEL[info?.source ?? ""] || info?.name || currentProfile || "已登录"}
            </span>
            {cliLabel}
            {info?.site ? (
              <span className="truncate font-mono text-caption text-muted-foreground">
                {info.site}
              </span>
            ) : null}
            {methodLabel ? (
              <span className="rounded-md bg-muted/70 px-1.5 py-0.5 text-caption text-muted-foreground">
                {methodLabel}
              </span>
            ) : null}
            {expiryText ? (
              <span className="text-caption text-muted-foreground tabular-nums">{`有效至 ${expiryText}`}</span>
            ) : null}
            {info && info.verified === false ? (
              <span className="text-caption text-muted-foreground/80">本地会话，尚未远程验证</span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {!isSaved && !isEnvSource && !isMemorySource && profiles.length > 1 ? (
              <select
                aria-label="切换登录档案"
                value={currentProfile || ""}
                disabled={busy}
                onChange={(e) => void handleUseProfile(e.target.value)}
                className="coco-field-well rounded-lg px-2 py-1 text-caption text-foreground outline-none cursor-pointer"
              >
                {profiles.map((p) => (
                  <option key={p.name} value={p.name}>{`${p.name} (${p.site})`}</option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh()}
              className="rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45 cursor-pointer"
            >
              重新检查
            </button>
            <button
              type="button"
              onClick={() => {
                setActionError("");
                setEditing(true);
              }}
              className="rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
            >
              更新凭据
            </button>
            {isSaved ? (
              removeSaved
            ) : showDisconnect ? (
              confirmingLogout && !isMemorySource ? (
                <span className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDisconnect()}
                    className="rounded-lg bg-destructive/14 px-2 py-1 text-caption font-medium text-destructive hover:bg-destructive/20 disabled:opacity-45 cursor-pointer"
                  >
                    确认删除档案
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmingLogout(false)}
                    className="rounded-lg px-2 py-1 text-caption text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    取消
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (isMemorySource) void handleDisconnect();
                    else setConfirmingLogout(true);
                  }}
                  className="rounded-lg px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:bg-destructive/12 hover:text-destructive disabled:opacity-45 cursor-pointer"
                >
                  {isMemorySource ? "断开" : "退出登录"}
                </button>
              )
            ) : null}
          </div>
          {actionError ? (
            <div role="alert" className="w-full text-caption text-red-500 dark:text-red-300">
              {actionError}
            </div>
          ) : null}
        </div>
      );
    }

    const canSubmit =
      baseUrl.trim() &&
      (method === "script"
        ? scriptName.trim() && scriptKey.trim()
        : method === "password"
          ? username.trim() && password
          : sessionToken.trim());

    return (
      <form
        onSubmit={(e) => void handleConnect(e)}
        className={
          embedded
            ? "space-y-3 py-1 text-footnote"
            : "coco-surface-card space-y-3 rounded-xl px-4 py-3.5 text-footnote"
        }
      >
        {cliLabel}
        {!isAuthed && isSaved && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="rounded-lg px-2.5 py-1.5 hover:bg-muted"
              disabled={busy}
              onClick={() => void refresh()}
            >
              重新检查
            </button>
            {removeSaved}
          </div>
        )}
        {!isAuthed && auth?.message ? (
          <p role="status" className="text-caption text-muted-foreground">
            {auth.message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 rounded-lg bg-muted/60 p-0.5">
            {METHOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                disabled={busy}
                aria-pressed={method === opt.id}
                type="button"
                onClick={() => {
                  setMethod(opt.id);
                  setActionError("");
                }}
                className={`rounded-md px-2.5 py-1 text-caption transition-colors cursor-pointer ${
                  method === opt.id
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="text-caption text-muted-foreground">
            {cli?.canSave ? "验证后在本机加密保存凭据" : "仅本次连接"}
          </span>
        </div>
        <div className="space-y-2">
          {inputWell({
            type: "url",
            placeholder: "https://studio.shotgrid.autodesk.com",
            "aria-label": "ShotGrid 站点 HTTPS 根地址",
            value: baseUrl,
            onChange: (e) => setBaseUrl(e.target.value),
          })}
          {method === "script" ? (
            <div
              className={
                embedded ? "grid grid-cols-1 gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-2"
              }
            >
              {inputWell({
                type: "text",
                placeholder: "Script Name",
                value: scriptName,
                onChange: (e) => setScriptName(e.target.value),
              })}
              {inputWell({
                type: "password",
                placeholder: "Script Key",
                value: scriptKey,
                onChange: (e) => setScriptKey(e.target.value),
              })}
            </div>
          ) : null}
          {method === "password" ? (
            <div className="space-y-2">
              <div
                className={
                  embedded ? "grid grid-cols-1 gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-2"
                }
              >
                {inputWell({
                  type: "text",
                  placeholder: "Username",
                  autoComplete: "username",
                  value: username,
                  onChange: (e) => setUsername(e.target.value),
                })}
                {inputWell({
                  type: "password",
                  placeholder: "Password",
                  autoComplete: "current-password",
                  value: password,
                  onChange: (e) => setPassword(e.target.value),
                })}
              </div>
              {inputWell({
                type: "password",
                autoComplete: "one-time-code",
                placeholder: "一次性验证码（可选，不保存）",
                value: authToken,
                onChange: (e) => setAuthToken(e.target.value),
              })}
            </div>
          ) : null}
          {method === "session"
            ? inputWell({
                type: "password",
                placeholder: "Session Token",
                value: sessionToken,
                onChange: (e) => setSessionToken(e.target.value),
              })
            : null}
          {cli?.canSave &&
            inputWell({
              type: "text",
              placeholder: "默认项目名称或 ID（可选）",
              maxLength: 120,
              value: defaultProject,
              onChange: (e) => setDefaultProject(e.target.value),
            })}
        </div>
        {actionError ? (
          <div
            role="alert"
            className="rounded-lg bg-red-500/10 px-3 py-2 text-caption text-red-500 dark:text-red-300"
            data-text-selectable="true"
          >
            {actionError}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          {!isSaved && profiles.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-caption text-muted-foreground">本机档案：</span>
              {profiles.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUseProfile(p.name)}
                  className="rounded-md bg-muted/70 px-2 py-0.5 font-mono text-caption text-foreground transition-colors hover:bg-muted disabled:opacity-45 cursor-pointer"
                >
                  {p.name}
                </button>
              ))}
            </div>
          ) : (
            <span />
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            {isAuthed ? (
              <button
                type="button"
                onClick={() => {
                  clearSecrets();
                  setEditing(false);
                  setActionError("");
                }}
                className="h-8 rounded-lg px-2.5 text-footnote text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
              >
                取消
              </button>
            ) : null}
            <button
              type="submit"
              disabled={busy || !canSubmit}
              className="h-8 rounded-lg bg-primary px-3.5 text-footnote font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
            >
              {busy ? "连接中..." : "连接"}
            </button>
          </div>
        </div>
      </form>
    );
  };
}
