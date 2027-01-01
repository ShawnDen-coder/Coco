import type {
  OperationCallContext,
  RuntimePluginDeclarationBuilder,
} from "@coco/plugin-sdk/runtime";
import type { AuthInfo, AuthState, CliStatus, Credentials, Profile } from "../contract.js";
import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  OP_CLI_STATUS,
  PLUGIN_NAME,
  PROFILE_NAME_RE,
} from "../contract.js";
import type { CliOptions, RunCli } from "./cli.js";
import { classifyError, isReadOnly, parseEnvelope, redactDeep, redactSecrets } from "./cli.js";
import { credentialSchema, fromSaved, savedParts, validateBaseUrl } from "./connection.js";
import { objectSchema } from "./input.js";

export interface Principal {
  kind: "user" | "scheduler";
  actorId: string;
  authMode?: string;
}
export type Context = OperationCallContext<Principal>;
export type Builder = RuntimePluginDeclarationBuilder<Principal>;
export type Client = ReturnType<typeof createShotGridClient>;
export type WriteTarget = Awaited<ReturnType<Client["writeTarget"]>>;
type Profiles = { current: string | null; profiles: Profile[] };
function mergeShotGridEnv(baseEnv = process.env, overrideEnv?: NodeJS.ProcessEnv) {
  const merged = { ...baseEnv };
  for (const key of Object.keys(merged)) {
    if (/^SHOTGRID_/i.test(key) && key !== key.toUpperCase()) {
      merged[key.toUpperCase()] = merged[key];
      delete merged[key];
    }
  }
  if (overrideEnv) {
    for (const key of Object.keys(merged)) {
      // Replace credentials, never the administrator's read-only or timeout policy.
      if (
        /^SHOTGRID_(BASE_URL|USERNAME|PASSWORD|SCRIPT_NAME|SCRIPT_KEY|AUTH_TOKEN|SESSION_TOKEN)$/i.test(
          key,
        )
      ) {
        delete merged[key];
      }
    }
    for (const [key, value] of Object.entries(overrideEnv)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  return merged;
}

function buildCredentialEnv(input: Credentials) {
  const env: NodeJS.ProcessEnv = { SHOTGRID_BASE_URL: input.baseUrl };
  if (input.method === "script") {
    env.SHOTGRID_SCRIPT_NAME = input.scriptName;
    env.SHOTGRID_SCRIPT_KEY = input.scriptKey;
    return env;
  }
  if (input.method === "password") {
    env.SHOTGRID_USERNAME = input.username;
    env.SHOTGRID_PASSWORD = input.password;
    if (input.authToken) env.SHOTGRID_AUTH_TOKEN = input.authToken;
    return env;
  }
  env.SHOTGRID_SESSION_TOKEN = input.sessionToken;
  return env;
}

const interactive = (ctx: Context) =>
  ctx?.scope === `plugin:${PLUGIN_NAME}` &&
  ctx.principal.kind === "user" &&
  (ctx.principal.actorId === "local-user" || ctx.principal.actorId === "local-token-user") &&
  ctx.principal.authMode === "local";

function declareLocalProfiles(builder: Builder, rawRunCli: RunCli, baseEnv: NodeJS.ProcessEnv) {
  const settingsOnly = async (): Promise<never> => {
    throw Error("请在设置中管理本机登录档案");
  };
  builder.operation({
    operationId: OP_AUTH_LIST,
    description: "列出本机保存的 shotgrid CLI 登录档案（不访问网络）",
    system: PLUGIN_NAME,
    declaredRiskLevel: "read",
    hasWrites: false,
    inputSchema: objectSchema(() => ({ ok: true, data: {} })),
    preview: async () => ({
      targetUris: ["coco:plugin:studio.shotgrid/auth"],
      preimageHash: "read",
      diffs: [],
      affectedRows: 0,
    }),
    execute: async (_input, ctx) => {
      if (!interactive(ctx))
        return { outcome: "rejected", errorMessage: "请在设置中管理本机登录档案" };
      const activeEnv = mergeShotGridEnv(baseEnv);
      const result = await rawRunCli(["auth", "list", "--json"], {
        env: activeEnv,
        signal: ctx.signal,
      });
      const env = parseEnvelope<Profiles>(result.stdout) ?? parseEnvelope<Profiles>(result.stderr);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: redactDeep(
            {
              current: env.data?.current ?? null,
              profiles: Array.isArray(env.data?.profiles) ? env.data.profiles : [],
            },
            activeEnv,
          ),
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });

  builder.operation({
    operationId: OP_AUTH_USE,
    description: "切换当前使用的本机 shotgrid CLI 登录档案",
    system: PLUGIN_NAME,
    declaredRiskLevel: "draft_write",
    hasWrites: false,
    inputSchema: objectSchema((raw) => {
      const name = typeof raw.name === "string" ? raw.name.trim() : "";
      if (!PROFILE_NAME_RE.test(name)) {
        return { ok: false, message: `非法档案名: "${name}"` };
      }
      return { ok: true, data: { name } };
    }),
    preview: settingsOnly,
    execute: async (input, ctx) => {
      if (!interactive(ctx))
        return { outcome: "rejected", errorMessage: "请在设置中管理本机登录档案" };
      const activeEnv = mergeShotGridEnv(baseEnv);
      const result = await rawRunCli(["auth", "use", input.name, "--json"], {
        env: activeEnv,
        signal: ctx.signal,
      });
      const env = parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: redactDeep(env.data ?? { name: input.name }, activeEnv),
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });

  builder.operation({
    operationId: OP_AUTH_LOGOUT,
    description: "退出并移除当前本机 shotgrid CLI 登录档案（不影响环境变量与服务端会话）",
    system: PLUGIN_NAME,
    declaredRiskLevel: "draft_write",
    hasWrites: false,
    inputSchema: objectSchema(() => ({ ok: true, data: {} })),
    preview: settingsOnly,
    execute: async (_input, ctx) => {
      if (!interactive(ctx))
        return { outcome: "rejected", errorMessage: "请在设置中管理本机登录档案" };
      const activeEnv = mergeShotGridEnv(baseEnv);
      const result = await rawRunCli(["auth", "logout", "--json"], {
        env: activeEnv,
        signal: ctx.signal,
      });
      const env = parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
      if (result.exitCode === 0 && env?.ok === true) {
        return {
          outcome: "confirmed",
          data: { removed: env.data?.removed ?? null },
        };
      }
      return classifyError(result, false, activeEnv);
    },
  });
}

export function createShotGridClient(
  rawRunCli: RunCli,
  baseEnv: NodeJS.ProcessEnv,
  store?: Builder["connection"],
) {
  const authEnvByActor = new Map<
    string,
    {
      credentials: NodeJS.ProcessEnv;
      settings: ReturnType<typeof savedParts>["settings"];
      revision: number;
      resourceLogin: { site: string | undefined };
    }
  >();
  const actorKeyFor = (actor?: Principal) =>
    actor?.authMode === "team" ? `team:${actor.actorId ?? ""}` : "local";
  const resolveActorKey = (ctx?: Context) => actorKeyFor(ctx?.principal);

  let connectionRevision = 0;
  const connectionByEnv = new WeakMap<NodeJS.ProcessEnv, number>();
  const attempts = new Map<string, AbortController>();

  function install(actorKey: string, input: Credentials) {
    const credentials = buildCredentialEnv(input);
    delete credentials.SHOTGRID_AUTH_TOKEN;
    authEnvByActor.set(actorKey, {
      credentials,
      settings: savedParts(input).settings,
      resourceLogin: { site: input.baseUrl },
      revision: ++connectionRevision,
    });
  }
  let restoring: Promise<void> | undefined;
  async function restore(ctx: Context) {
    if (!store || resolveActorKey(ctx) !== "local" || authEnvByActor.has("local") || !store.has())
      return;
    restoring ??= store
      .load()
      .then((saved) => {
        if (saved && !authEnvByActor.has("local")) install("local", fromSaved(saved));
      })
      .catch(() => {
        throw Error("无法恢复 ShotGrid 连接，请在设置中解锁系统密钥环或重新连接。");
      })
      .finally(() => {
        restoring = undefined;
      });
    await restoring;
  }
  const currentEnv = (ctx: Context) => {
    const connection = authEnvByActor.get(resolveActorKey(ctx));
    const env = mergeShotGridEnv(baseEnv, connection?.credentials);
    if (connection) connectionByEnv.set(env, connection.revision);
    return env;
  };

  const getActiveEnv = async (ctx: Context) => {
    await restore(ctx);
    return currentEnv(ctx);
  };
  const runCli = async (args: string[], runOpts: CliOptions, ctx: Context) => {
    const env = runOpts.env ?? (await getActiveEnv(ctx));
    return rawRunCli(args, { ...runOpts, env, signal: runOpts.signal ?? ctx?.signal });
  };

  // Resolve the effective target without refreshing credentials during a dry run.
  // Only return public identity fields; never persist tokens or profile contents.
  async function writeTarget(env: NodeJS.ProcessEnv, ctx: Context) {
    if (env.SHOTGRID_BASE_URL) {
      const url = validateBaseUrl(env.SHOTGRID_BASE_URL);
      if (!url.ok) throw Error(url.message);
      return { site: url.value, source: "environment", revision: connectionByEnv.get(env) };
    }
    const list = await runCli(["auth", "list", "--json"], { env }, ctx);
    const envelope = parseEnvelope<Profiles>(list.stdout);
    const profiles = envelope?.data;
    const profile = profiles?.profiles?.find((p) => p.name === profiles.current);
    const url = validateBaseUrl(profile?.site);
    if (list.exitCode !== 0 || envelope?.ok !== true || !url.ok || !profile?.name)
      throw Error("请先连接 ShotGrid 或选择本机登录档案");
    return { site: url.value, source: "profile", profile: profile.name };
  }

  function declareAuth(builder: Builder) {
    builder.onDispose?.(() => {
      for (const attempt of attempts.values()) attempt.abort();
      authEnvByActor.clear();
    });
    declareStatus(builder);
    declareConnection(builder);
    declareLocalProfiles(builder, rawRunCli, baseEnv);
  }

  function declareStatus(builder: Builder) {
    builder.operation<Record<string, never>, CliStatus>({
      operationId: OP_CLI_STATUS,
      description: "离线检测本机 ShotGrid CLI 版本、契约兼容性与只读模式，不访问站点。",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      parameterSchema: { type: "object", properties: {}, additionalProperties: false },
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid/cli"],
        preimageHash: "read",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        const activeEnv = mergeShotGridEnv(baseEnv);
        const persistence = interactive(ctx) && store ? { canSave: true, saved: store.has() } : {};
        const result = await runCli(
          ["--version", "--json"],
          { env: activeEnv, timeoutMs: 8000 },
          ctx,
        );
        const envelope = parseEnvelope<CliStatus & { name: string }>(result.stdout);
        const info = envelope?.ok === true ? envelope.data : null;
        const readOnly = isReadOnly(activeEnv);
        const ready =
          result.exitCode === 0 &&
          info?.name === "shotgrid-cli" &&
          info.contractVersion === 1 &&
          typeof info.version === "string";
        if (ready)
          return {
            outcome: "confirmed",
            data: {
              ready,
              readOnly,
              ...persistence,
              version: info.version,
              contractVersion: info.contractVersion,
            },
          };
        const unavailable = Boolean(result.spawnError || result.timedOut || result.aborted);
        return {
          outcome: "confirmed",
          data: {
            ready: false,
            ...persistence,
            code: unavailable ? "CLI_UNAVAILABLE" : "CLI_INCOMPATIBLE",
            message: unavailable
              ? "无法启动 ShotGrid CLI。请安装 shotgrid-cli 并检查 PATH 或 SHOTGRID_BIN。"
              : "ShotGrid CLI 版本不兼容。请使用支持 JSON 契约 v1 的版本。",
          },
        };
      },
    });
    builder.operation<Record<string, never>, AuthState>({
      operationId: OP_AUTH_STATUS,
      description: "检查当前 ShotGrid CLI 登录状态",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid/status"],
        preimageHash: "read",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        let activeEnv: NodeJS.ProcessEnv;
        try {
          activeEnv = await getActiveEnv(ctx);
        } catch {
          return {
            outcome: "confirmed",
            data: {
              authenticated: false,
              code: "RESTORE_FAILED",
              message: "无法恢复连接。请解锁系统密钥环后重试，或重新输入凭据。",
            },
          };
        }
        const connection = authEnvByActor.get(actorKey);
        const localSettings =
          connection && interactive(ctx) ? { settings: connection.settings } : {};
        const result = await runCli(["auth", "status", "--json"], { env: activeEnv }, ctx);
        const env =
          parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
        if (result.exitCode === 0 && env?.ok === true) {
          const info = connection
            ? {
                site: connection.settings.baseUrl,
                method: env.data?.method,
                verified: env.data?.verified,
                accessExpiresAt: env.data?.accessExpiresAt,
                source: store && actorKey === "local" ? "saved" : "memory",
              }
            : env.data
              ? redactDeep({ ...env.data }, activeEnv)
              : null;
          return {
            outcome: "confirmed",
            data: { authenticated: true, info, ...localSettings },
          };
        }
        const code =
          env?.error?.code ??
          (result.spawnError
            ? "CLI_UNAVAILABLE"
            : result.exitCode === 3
              ? "AUTH_REQUIRED"
              : "CLI_ERROR");
        const message = redactSecrets(
          env?.error?.message || result.spawnError || result.stderr || "未登录 ShotGrid",
          activeEnv,
        );
        return {
          outcome: "confirmed",
          data: { authenticated: false, code, message, ...localSettings },
        };
      },
    });
  }
  function declareConnection(builder: Builder) {
    builder.operation({
      operationId: OP_AUTH_CONNECT,
      description: "仅限用户在设置中连接 ShotGrid，禁止在对话中索取或传递凭据。",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: false,
      inputSchema: credentialSchema,
      // The agent writes prepared arguments to a change set. Credentials must
      // only enter via the settings card's direct invocation.
      preview: async () => {
        throw Error("请在设置 → 扩展 → ShotGrid 登录，不要在对话中输入凭据");
      },
      execute: async (input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const persist = actorKey === "local" && store;
        const reject = (errorMessage: string) => ({ outcome: "rejected" as const, errorMessage });
        if (persist && !interactive(ctx)) return reject("请在设置中连接 ShotGrid");
        attempts.get(actorKey)?.abort();
        const attempt = new AbortController();
        attempts.set(actorKey, attempt);
        const signal = ctx?.signal ? AbortSignal.any([ctx.signal, attempt.signal]) : attempt.signal;
        const candidateEnv = mergeShotGridEnv(baseEnv, buildCredentialEnv(input));
        try {
          const result = await rawRunCli(["auth", "status", "--json"], {
            env: candidateEnv,
            signal,
          });
          const env =
            parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
          if (signal.aborted) return reject("连接已取消");
          if (result.exitCode !== 0 || !env?.ok) return classifyError(result, false, candidateEnv);
          if (persist) {
            if (
              env.data?.verified !== true ||
              env.data.site !== input.baseUrl ||
              env.data.method !== input.method
            )
              return reject("无法验证当前站点和登录方式，请检查凭据。");
            const { settings, secret } = savedParts(input);
            try {
              await persist.save(settings, secret, signal);
            } catch {
              return reject("无法保存连接，请解锁系统密钥环后重试。");
            }
          }
          if (signal.aborted) return reject("连接已取消");
          install(actorKey, input);
          return {
            outcome: "confirmed",
            data: {
              authenticated: true,
              info: {
                site: input.baseUrl,
                method: input.method,
                verified: env.data?.verified,
                source: persist ? "saved" : "memory",
              },
            },
          };
        } catch {
          return reject("连接失败，请检查站点和凭据。");
        } finally {
          if (attempts.get(actorKey) === attempt) attempts.delete(actorKey);
        }
      },
    });

    builder.operation({
      operationId: OP_AUTH_DISCONNECT,
      description: "仅限设置中断开 ShotGrid 并删除本机保存的连接",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => {
        throw Error("请在设置中断开连接");
      },
      execute: async (_input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        if (store && actorKey === "local" && !interactive(ctx))
          return { outcome: "rejected", errorMessage: "请在设置中断开连接" };
        attempts.get(actorKey)?.abort();
        if (store && actorKey === "local") {
          try {
            store.clear();
          } catch {
            return { outcome: "rejected", errorMessage: "无法删除连接，请重试。" };
          }
        }
        authEnvByActor.delete(actorKey);
        return { outcome: "confirmed", data: { cleared: true } };
      },
    });
  }
  // Ambient CLI profiles can change outside Coco. Only an authenticated, pinned
  // connection can own a resource scope across several independent reads.
  function resourceLogin(principal: Principal) {
    if (principal.kind !== "user") return;
    return authEnvByActor.get(actorKeyFor(principal))?.resourceLogin;
  }
  function defaultProject(ctx: Context) {
    return interactive(ctx)
      ? authEnvByActor.get(resolveActorKey(ctx))?.settings.defaultProject
      : undefined;
  }
  return {
    currentEnv,
    getActiveEnv,
    runCli,
    resolveActorKey,
    declareAuth,
    writeTarget,
    resourceLogin,
    restore,
    defaultProject,
  };
}
