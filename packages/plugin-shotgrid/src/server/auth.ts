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

function validateBaseUrl(
  raw: unknown,
): { ok: false; message: string } | { ok: true; value: string } {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: false, message: "请输入 ShotGrid 站点地址" };
  try {
    const parsed = new URL(text);
    if (!/^https:\/\/[^\s\\/@?#]+\/?$/i.test(text)) {
      return { ok: false, message: "请输入 HTTPS 站点根地址，不含账号、路径或查询参数" };
    }
    return { ok: true, value: parsed.origin };
  } catch {
    return { ok: false, message: "站点地址格式不正确" };
  }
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

export function createShotGridClient(rawRunCli: RunCli, baseEnv: NodeJS.ProcessEnv) {
  // In-memory only: keyed per actor in team mode so credentials never leak across users.
  const authEnvByActor = new Map<
    string,
    {
      credentials: NodeJS.ProcessEnv;
      revision: number;
      resourceLogin: { site: string | undefined };
    }
  >();
  const actorKeyFor = (actor?: Principal) =>
    actor?.authMode === "team" ? `team:${actor.actorId ?? ""}` : "local";
  const resolveActorKey = (ctx?: Context) => actorKeyFor(ctx?.principal);

  let connectionRevision = 0;
  const connectionByEnv = new WeakMap<NodeJS.ProcessEnv, number>();
  const getActiveEnv = (ctx?: Context) => {
    const connection = authEnvByActor.get(resolveActorKey(ctx));
    const env = mergeShotGridEnv(baseEnv, connection?.credentials);
    if (connection) connectionByEnv.set(env, connection.revision);
    return env;
  };

  const runCli = (args: string[], runOpts: CliOptions = {}, ctx?: Context) => {
    const env = runOpts.env ?? getActiveEnv(ctx);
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
        const activeEnv = getActiveEnv(ctx);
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
            data: { ready, readOnly, version: info.version, contractVersion: info.contractVersion },
          };
        const unavailable = Boolean(result.spawnError || result.timedOut || result.aborted);
        return {
          outcome: "confirmed",
          data: {
            ready: false,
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
        const hasMemoryAuth = authEnvByActor.has(actorKey);
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "status", "--json"], { env: activeEnv }, ctx);
        const env =
          parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
        if (result.exitCode === 0 && env?.ok === true) {
          const info = env.data ? redactDeep({ ...env.data }, activeEnv) : null;
          if (info && hasMemoryAuth) {
            info.source = "memory";
          }
          return {
            outcome: "confirmed",
            data: { authenticated: true, info },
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
          data: { authenticated: false, code, message },
        };
      },
    });

    builder.operation({
      operationId: OP_AUTH_CONNECT,
      description: "仅限用户在设置中连接 ShotGrid，禁止在对话中索取或传递凭据。",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: false,
      inputSchema: objectSchema<Credentials>((raw) => {
        const urlCheck = validateBaseUrl(raw.baseUrl);
        if (!urlCheck.ok) return urlCheck;
        const method = raw.method;
        if (method === "script") {
          const scriptName = typeof raw.scriptName === "string" ? raw.scriptName.trim() : "";
          const scriptKey = typeof raw.scriptKey === "string" ? raw.scriptKey.trim() : "";
          if (!scriptName || !scriptKey) {
            return { ok: false, message: "请输入脚本名称和脚本密钥" };
          }
          return {
            ok: true,
            data: { method: "script", baseUrl: urlCheck.value, scriptName, scriptKey },
          };
        }
        if (method === "password") {
          const username = typeof raw.username === "string" ? raw.username.trim() : "";
          const password = typeof raw.password === "string" ? raw.password : "";
          const authToken = typeof raw.authToken === "string" ? raw.authToken.trim() : "";
          if (!username || !password) {
            return { ok: false, message: "请输入用户名和密码" };
          }
          return {
            ok: true,
            data: {
              method: "password",
              baseUrl: urlCheck.value,
              username,
              password,
              authToken: authToken || undefined,
            },
          };
        }
        if (method === "session") {
          const sessionToken = typeof raw.sessionToken === "string" ? raw.sessionToken.trim() : "";
          if (!sessionToken) {
            return { ok: false, message: "请输入会话令牌" };
          }
          return {
            ok: true,
            data: { method: "session", baseUrl: urlCheck.value, sessionToken },
          };
        }
        return { ok: false, message: "不支持的认证方式" };
      }),
      // The agent writes prepared arguments to a change set. Credentials must
      // only enter via the settings card's direct in-memory invocation.
      preview: async () => {
        throw Error("请在设置 → 扩展 → ShotGrid 登录，不要在对话中输入凭据");
      },
      execute: async (input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const candidateCreds = buildCredentialEnv(input);
        const candidateEnv = mergeShotGridEnv(baseEnv, candidateCreds);
        const result = await rawRunCli(["auth", "status", "--json"], {
          env: candidateEnv,
          signal: ctx?.signal,
        });
        const env =
          parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
        if (result.exitCode === 0 && env?.ok === true) {
          authEnvByActor.set(actorKey, {
            credentials: candidateCreds,
            resourceLogin: { site: candidateCreds.SHOTGRID_BASE_URL },
            revision: ++connectionRevision,
          });
          const info = env.data
            ? { ...redactDeep(env.data, candidateEnv), source: "memory" }
            : { source: "memory" };
          return {
            outcome: "confirmed",
            data: { authenticated: true, info },
          };
        }
        return classifyError(result, false, candidateEnv);
      },
    });

    builder.operation({
      operationId: OP_AUTH_DISCONNECT,
      description: "清除当前进程内存中的 ShotGrid 凭据",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid/auth"],
        preimageHash: "memory",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        authEnvByActor.delete(resolveActorKey(ctx));
        return { outcome: "confirmed", data: { cleared: true } };
      },
    });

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
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "list", "--json"], { env: activeEnv }, ctx);
        const env =
          parseEnvelope<Profiles>(result.stdout) ?? parseEnvelope<Profiles>(result.stderr);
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
      preview: async (input) => ({
        targetUris: [`coco:plugin:studio.shotgrid/auth/${input.name}`],
        preimageHash: "local",
        diffs: [
          {
            targetUri: "coco:plugin:studio.shotgrid/auth",
            field: "currentProfile",
            before: null,
            after: input.name,
          },
        ],
        affectedRows: 1,
      }),
      execute: async (input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "use", input.name, "--json"], { env: activeEnv }, ctx);
        const env =
          parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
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
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid/auth"],
        preimageHash: "local",
        diffs: [],
        affectedRows: 1,
      }),
      execute: async (_input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "logout", "--json"], { env: activeEnv }, ctx);
        const env =
          parseEnvelope<AuthInfo>(result.stdout) ?? parseEnvelope<AuthInfo>(result.stderr);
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
  // Ambient CLI profiles can change outside Coco. Only an authenticated, pinned
  // connection can own a resource scope across several independent reads.
  function resourceLogin(principal: Principal) {
    if (principal.kind !== "user") return;
    return authEnvByActor.get(actorKeyFor(principal))?.resourceLogin;
  }
  return { getActiveEnv, runCli, resolveActorKey, declareAuth, writeTarget, resourceLogin };
}
