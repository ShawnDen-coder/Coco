import {
  OP_AUTH_CONNECT,
  OP_AUTH_DISCONNECT,
  OP_AUTH_LIST,
  OP_AUTH_LOGOUT,
  OP_AUTH_STATUS,
  OP_AUTH_USE,
  PLUGIN_NAME,
  PROFILE_NAME_RE,
} from "../contract.js";
import { classifyError, parseEnvelope, redactDeep, redactSecrets } from "./cli.js";
import { objectSchema } from "./input.js";

function mergeShotGridEnv(baseEnv = process.env, overrideEnv = null) {
  const merged = { ...baseEnv };
  if (overrideEnv) {
    for (const key of Object.keys(merged)) {
      if (key.startsWith("SHOTGRID_") && key !== "SHOTGRID_BIN") {
        delete merged[key];
      }
    }
    for (const [key, value] of Object.entries(overrideEnv)) {
      if (value !== undefined) merged[key] = value;
    }
  }
  return merged;
}

function validateBaseUrl(raw) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return { ok: false, message: "请输入 ShotGrid 站点地址" };
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ok: false, message: "站点地址必须以 https:// 或 http:// 开头" };
    }
    return { ok: true, value: text };
  } catch {
    return { ok: false, message: "站点地址格式不正确" };
  }
}

function buildCredentialEnv(input) {
  const env = { SHOTGRID_BASE_URL: input.baseUrl };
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

export function createShotGridClient(rawRunCli, baseEnv) {
  // In-memory only: keyed per actor in team mode so credentials never leak across users.
  const authEnvByActor = new Map();
  const resolveActorKey = (ctx) =>
    ctx?.principal?.authMode === "team" ? `team:${ctx.principal.actorId ?? ""}` : "local";

  const getActiveEnv = (ctx) =>
    mergeShotGridEnv(baseEnv, authEnvByActor.get(resolveActorKey(ctx)) ?? null);

  const runCli = (args, runOpts = {}, ctx = undefined) => {
    const env = runOpts.env ?? getActiveEnv(ctx);
    return rawRunCli(args, { ...runOpts, env, signal: runOpts.signal ?? ctx?.signal });
  };

  function declareAuth(builder) {
    builder.operation({
      operationId: OP_AUTH_STATUS,
      description: "检查当前 ShotGrid CLI 登录状态",
      system: PLUGIN_NAME,
      declaredRiskLevel: "read",
      hasWrites: false,
      inputSchema: objectSchema(() => ({ ok: true, data: {} })),
      preview: async () => ({
        targetUris: ["coco:plugin:studio.shotgrid"],
        preimageHash: "read",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const hasMemoryAuth = authEnvByActor.has(actorKey);
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "status", "--json"], { env: activeEnv }, ctx);
        const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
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
        const code = env?.error?.code ?? "AUTH_REQUIRED";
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
      description: "使用环境变量凭据校验并连接到 ShotGrid（凭据仅驻留当前进程内存，不落盘）",
      system: PLUGIN_NAME,
      declaredRiskLevel: "draft_write",
      hasWrites: false,
      inputSchema: objectSchema((raw) => {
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
      preview: async (input) => ({
        targetUris: [`coco:plugin:studio.shotgrid:auth:${input.method}`],
        preimageHash: "memory",
        diffs: [
          { path: "baseUrl", before: null, after: input.baseUrl },
          { path: "method", before: null, after: input.method },
        ],
        affectedRows: 0,
      }),
      execute: async (input, ctx) => {
        const actorKey = resolveActorKey(ctx);
        const candidateCreds = buildCredentialEnv(input);
        const candidateEnv = mergeShotGridEnv(baseEnv, candidateCreds);
        const result = await rawRunCli(["auth", "status", "--json"], {
          env: candidateEnv,
          signal: ctx?.signal,
        });
        const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
        if (result.exitCode === 0 && env?.ok === true) {
          authEnvByActor.set(actorKey, candidateCreds);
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
        targetUris: ["coco:plugin:studio.shotgrid:auth"],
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
        targetUris: ["coco:plugin:studio.shotgrid:auth"],
        preimageHash: "read",
        diffs: [],
        affectedRows: 0,
      }),
      execute: async (_input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "list", "--json"], { env: activeEnv }, ctx);
        const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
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
        targetUris: [`coco:plugin:studio.shotgrid:auth:${input.name}`],
        preimageHash: "local",
        diffs: [{ path: "currentProfile", before: null, after: input.name }],
        affectedRows: 1,
      }),
      execute: async (input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "use", input.name, "--json"], { env: activeEnv }, ctx);
        const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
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
        targetUris: ["coco:plugin:studio.shotgrid:auth"],
        preimageHash: "local",
        diffs: [],
        affectedRows: 1,
      }),
      execute: async (_input, ctx) => {
        const activeEnv = getActiveEnv(ctx);
        const result = await runCli(["auth", "logout", "--json"], { env: activeEnv }, ctx);
        const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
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
  return { getActiveEnv, runCli, resolveActorKey, declareAuth };
}
