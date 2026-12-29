import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  ENTITY_NAME_RE,
  FIELD_NAME_RE,
  FIELD_PATH_RE,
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
  OP_GET,
  OP_PREVIEW_CREATE,
  OP_RECENT_CREATES,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PROFILE_NAME_RE,
  TARGET_RE,
} from "./contract.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_RECENT_CREATES = 50;
const PREVIEW_TTL_MS = 10 * 60_000;
const MAX_ISSUED_PREVIEWS = 100;

const SAFE_ENV_KEYS = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "TMP",
  "TMPDIR",
  "TEMP",
  "LANG",
  "LC_ALL",
  "NO_COLOR",
];

function buildIsolatedEnv(baseEnv = process.env) {
  const env = {};
  for (const key of SAFE_ENV_KEYS) {
    if (baseEnv[key] !== undefined) env[key] = baseEnv[key];
  }
  for (const [key, value] of Object.entries(baseEnv)) {
    if (key.startsWith("SHOTGRID_") && value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

function redactSecrets(text, env = process.env) {
  let out = String(text ?? "");
  for (const [key, value] of Object.entries(env)) {
    if (value && value.length >= 6 && /SHOTGRID.*(KEY|TOKEN|SECRET|PASS)/i.test(key)) {
      out = out.replaceAll(value, "[REDACTED]");
    }
  }
  return out;
}

function redactDeep(value, env = process.env, seen = new WeakSet()) {
  if (typeof value === "string") return redactSecrets(value, env);
  if (!value || typeof value !== "object") return value;
  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, env, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = redactDeep(v, env, seen);
  }
  return out;
}

function parseFieldPathList(raw, label) {
  if (raw === undefined || raw === null) return { ok: true, data: [] };
  if (!Array.isArray(raw)) return { ok: false, message: `${label} 必须是字符串数组` };
  const result = [];
  for (const item of raw) {
    if (typeof item !== "string" || !FIELD_PATH_RE.test(item)) {
      return { ok: false, message: `非法 ${label} 字段路径: "${String(item)}"` };
    }
    result.push(item);
  }
  return { ok: true, data: result };
}

function canonicalizeCreatePayload(entity, data) {
  const sorted = {};
  for (const key of Object.keys(data).sort()) {
    sorted[key] = data[key];
  }
  return createHash("sha256")
    .update(JSON.stringify({ entity, data: sorted }), "utf8")
    .digest("hex");
}

function resolveShotGridCommand(env = process.env) {
  const override = env.SHOTGRID_BIN?.trim();
  if (override) {
    return { command: override, prefixArgs: [] };
  }
  if (process.platform === "win32") {
    const appData = env.APPDATA || "";
    const shimScript = join(appData, "npm", "node_modules", "shotgrid-cli", "dist", "main.js");
    if (appData && existsSync(shimScript)) {
      return { command: process.execPath, prefixArgs: [shimScript] };
    }
  }
  return { command: "shotgrid", prefixArgs: [] };
}

export function defaultRunCli(args, options = {}) {
  const env = options.env ?? process.env;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const signal = options.signal;
  const { command, prefixArgs } = resolveShotGridCommand(env);

  if (signal?.aborted) {
    return Promise.resolve({
      exitCode: null,
      stdout: "",
      stderr: "CLI aborted before start",
      aborted: true,
    });
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const killChild = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    };

    const onAbort = () => {
      killChild();
      finish({
        exitCode: 7,
        stdout,
        stderr: `${stderr}\nCLI aborted by caller signal`.trim(),
        aborted: true,
      });
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      resolve(result);
    };

    const child = spawn(command, [...prefixArgs, ...args], {
      env: buildIsolatedEnv(env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      killChild();
      finish({
        exitCode: 7,
        stdout,
        stderr: `${stderr}\nCLI timed out after ${timeoutMs}ms`.trim(),
        timedOut: true,
      });
    }, timeoutMs);
    timer.unref?.();
    signal?.addEventListener?.("abort", onAbort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdoutBytes += Buffer.byteLength(chunk, "utf8");
      if (stdoutBytes <= MAX_OUTPUT_BYTES) stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderrBytes += Buffer.byteLength(chunk, "utf8");
      if (stderrBytes <= MAX_OUTPUT_BYTES) stderr += chunk;
    });

    child.once("error", (err) => {
      finish({
        exitCode: null,
        stdout,
        stderr: err.message,
        spawnError: err.message,
      });
    });

    child.once("close", (code) => {
      finish({ exitCode: code, stdout, stderr });
    });

    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin, "utf8");
    }
    child.stdin.end();
  });
}

function parseEnvelope(raw) {
  if (!raw?.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isPositiveInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) {
        return { success: false, error: { message: result.message } };
      }
      return { success: true, data: result.data };
    },
  };
}

function normalizeFieldData(rawData) {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return { ok: false, message: "data 必须是字段键值对对象" };
  }
  const clean = {};
  for (const [key, value] of Object.entries(rawData)) {
    if (!FIELD_NAME_RE.test(key)) {
      return { ok: false, message: `非法字段名: "${key}"` };
    }
    clean[key] = value;
  }
  return { ok: true, data: clean };
}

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

function classifyError(result, isWrite, secretEnv = process.env) {
  const envelope = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
  const code = envelope?.error?.code;
  const rawMessage =
    envelope?.error?.message ||
    result.spawnError ||
    result.stderr?.trim() ||
    `shotgrid CLI 退出异常 (code=${result.exitCode ?? "null"})`;
  const message = redactSecrets(rawMessage, secretEnv);

  if (
    isWrite &&
    (result.exitCode === 7 || result.timedOut || result.aborted || code === "WRITE_OUTCOME_UNKNOWN")
  ) {
    const rawRecovery = envelope?.error?.recovery;
    const recoveryCommand = Array.isArray(rawRecovery?.command)
      ? rawRecovery.command.filter((part) => typeof part === "string")
      : undefined;
    return {
      outcome: "unknown",
      errorMessage: message,
      recoveryHint:
        "写入结果不确定（exit 7）。请先使用 find/get 只读核实记录是否已创建，切勿盲目重试。",
      details: {
        code: code ?? "WRITE_OUTCOME_UNKNOWN",
        exitCode: result.exitCode,
        ...(recoveryCommand?.length ? { recovery: { command: recoveryCommand } } : {}),
        uiHint: {
          view: "recovery",
          pinned: true,
          system: PLUGIN_NAME,
          ...(recoveryCommand?.length ? { recoveryCommand } : {}),
        },
      },
    };
  }

  return {
    outcome: "rejected",
    errorMessage: message,
    details: {
      code: code ?? "CLI_ERROR",
      exitCode: result.exitCode,
      ...(code === "AUTH_REQUIRED"
        ? {
            uiHint: {
              view: "auth",
              pinned: true,
              title: "ShotGrid 需要登录",
              system: PLUGIN_NAME,
            },
          }
        : {}),
    },
  };
}

export function createShotGridServerFacet(options = {}) {
  const rawRunCli = options.runCli ?? defaultRunCli;
  const baseEnv = options.env ?? process.env;
  const recentCreates = [];
  let recentSeq = 0;
  // In-memory only: keyed per actor in team mode so credentials never leak across users.
  const authEnvByActor = new Map();
  const issuedPreviews = new Map();

  const resolveActorKey = (ctx) =>
    ctx?.principal?.authMode === "team" ? ctx.principal.actorId || "team-anonymous" : "local";

  const getActiveEnv = (ctx) =>
    mergeShotGridEnv(baseEnv, authEnvByActor.get(resolveActorKey(ctx)) ?? null);

  const runCli = (args, runOpts = {}, ctx = undefined) => {
    const env = runOpts.env ?? getActiveEnv(ctx);
    return rawRunCli(args, { ...runOpts, env, signal: runOpts.signal ?? ctx?.signal });
  };

  const pushRecent = (entry) => {
    recentCreates.unshift({ seq: ++recentSeq, ...entry });
    if (recentCreates.length > MAX_RECENT_CREATES) {
      recentCreates.length = MAX_RECENT_CREATES;
    }
  };

  const recordPreviewToken = (actorKey, entity, data) => {
    const now = Date.now();
    for (const [token, entry] of issuedPreviews.entries()) {
      if (entry.expiresAt <= now) issuedPreviews.delete(token);
    }
    if (issuedPreviews.size >= MAX_ISSUED_PREVIEWS) {
      const oldestKey = issuedPreviews.keys().next().value;
      if (oldestKey) issuedPreviews.delete(oldestKey);
    }
    const previewToken = randomUUID();
    issuedPreviews.set(previewToken, {
      actorKey,
      hash: canonicalizeCreatePayload(entity, data),
      expiresAt: now + PREVIEW_TTL_MS,
    });
    return previewToken;
  };

  const consumePreviewToken = (actorKey, previewToken, entity, data) => {
    if (typeof previewToken !== "string" || !previewToken.trim()) {
      return { ok: false, message: "请先执行预览变更再确认创建" };
    }
    const record = issuedPreviews.get(previewToken);
    if (!record || record.expiresAt <= Date.now()) {
      issuedPreviews.delete(previewToken);
      return { ok: false, message: "预览令牌已过期或无效，请重新预览变更" };
    }
    if (record.actorKey !== actorKey) {
      return { ok: false, message: "预览令牌与当前用户不匹配，请重新预览变更" };
    }
    const expectedHash = canonicalizeCreatePayload(entity, data);
    if (record.hash !== expectedHash) {
      return { ok: false, message: "字段内容已变更，请重新执行预览变更" };
    }
    issuedPreviews.delete(previewToken);
    return { ok: true };
  };

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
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
            const sessionToken =
              typeof raw.sessionToken === "string" ? raw.sessionToken.trim() : "";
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
          const result = await runCli(
            ["auth", "use", input.name, "--json"],
            { env: activeEnv },
            ctx,
          );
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

      builder.operation({
        operationId: OP_ENTITIES,
        description: "列出当前 ShotGrid 站点所有可用实体类型",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: { type: "object", properties: {}, additionalProperties: false },
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:entities"],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (_input, ctx) => {
          const activeEnv = getActiveEnv(ctx);
          const result = await runCli(["entities", "--json"], { env: activeEnv }, ctx);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return {
              outcome: "confirmed",
              data: { entities: redactDeep(env.data ?? [], activeEnv) },
            };
          }
          return classifyError(result, false, activeEnv);
        },
      });

      builder.operation({
        operationId: OP_EXPLAIN,
        description: "查看任意 ShotGrid 实体字段或 Entity.field 候选值与约束。",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["target"],
          properties: {
            target: { type: "string", description: "Entity 或 Entity.field" },
            projectId: { type: "integer", description: "可选项目 ID" },
            editable: { type: "boolean", description: "是否仅返回可编辑字段（默认 true）" },
            required: { type: "boolean", description: "是否仅返回必填字段" },
            search: { type: "string", description: "字段名搜索关键字" },
            limit: { type: "integer", minimum: 1, maximum: 200 },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const target = typeof raw.target === "string" ? raw.target.trim() : "";
          if (!TARGET_RE.test(target)) {
            return {
              ok: false,
              message: `非法 target: "${target}"（应为 Entity 或 Entity.field）`,
            };
          }
          const projectId = raw.projectId;
          if (projectId !== undefined && projectId !== null && !isPositiveInt(projectId)) {
            return { ok: false, message: "projectId 必须是正整数" };
          }
          const limit = raw.limit === undefined ? 100 : raw.limit;
          if (!isPositiveInt(limit) || limit > 200) {
            return { ok: false, message: "limit 必须是 1..200 的整数" };
          }
          const search = typeof raw.search === "string" ? raw.search.trim() : undefined;
          return {
            ok: true,
            data: {
              target,
              projectId: isPositiveInt(projectId) ? projectId : undefined,
              editable: raw.editable !== false,
              required: raw.required === true,
              search: search || undefined,
              limit,
            },
          };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:schema:${input.target}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          const activeEnv = getActiveEnv(ctx);
          const args = ["explain", input.target];
          if (input.projectId) args.push("-p", String(input.projectId));
          const isSingleField = input.target.includes(".");
          if (!isSingleField) {
            if (input.editable) args.push("--editable");
            if (input.required) args.push("--required");
            if (input.search) args.push("--search", input.search);
            args.push("--limit", String(input.limit));
          }
          args.push("--json");

          const result = await runCli(args, { env: activeEnv }, ctx);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return {
              outcome: "confirmed",
              data: redactDeep(env.data, activeEnv),
              details: {
                uiHint: {
                  view: "record",
                  pinned: true,
                  title: `${input.entity}/${input.id}`,
                  system: PLUGIN_NAME,
                  operationId: OP_GET,
                },
              },
            };
          }
          return classifyError(result, false, activeEnv);
        },
      });

      builder.operation({
        operationId: OP_FIND,
        description: "通用查询任意 ShotGrid 实体记录。",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["entity"],
          properties: {
            entity: { type: "string" },
            projectId: { type: "integer" },
            fields: { type: "array", items: { type: "string" } },
            filters: { type: "array", items: {} },
            limit: { type: "integer", minimum: 1, maximum: 100 },
            page: { type: "integer", minimum: 1 },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          const fieldsCheck = parseFieldPathList(raw.fields, "fields");
          if (!fieldsCheck.ok) return fieldsCheck;
          const filters = Array.isArray(raw.filters) ? [...raw.filters] : [];
          if (isPositiveInt(raw.projectId)) {
            filters.push(["project", "is", { type: "Project", id: raw.projectId }]);
          }
          const limit = isPositiveInt(raw.limit) ? Math.min(raw.limit, 100) : 25;
          const page = isPositiveInt(raw.page) ? raw.page : 1;
          return {
            ok: true,
            data: { entity, fields: fieldsCheck.data, filters, limit, page },
          };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:find:${input.entity}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          const activeEnv = getActiveEnv(ctx);
          const payload = JSON.stringify({
            entity: input.entity,
            fields: input.fields,
            filters: input.filters,
            limit: input.limit,
            page: input.page,
          });
          const result = await runCli(
            ["find", "-f", "-", "--json"],
            { stdin: payload, env: activeEnv },
            ctx,
          );
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            const records = redactDeep(env.data ?? [], activeEnv);
            return {
              outcome: "confirmed",
              data: { records },
              details: {
                uiHint: {
                  view: "table",
                  pinned: true,
                  title: `${input.entity} 查询`,
                  system: PLUGIN_NAME,
                  operationId: OP_FIND,
                  statusField: "sg_status_list",
                },
              },
            };
          }
          return classifyError(result, false, activeEnv);
        },
      });

      builder.operation({
        operationId: OP_GET,
        description: "按 Entity 与 ID 读取单条 ShotGrid 记录。",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["entity", "id"],
          properties: {
            entity: { type: "string" },
            id: { type: "integer", minimum: 1 },
            fields: { type: "array", items: { type: "string" } },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          if (!isPositiveInt(raw.id)) {
            return { ok: false, message: "id 必须是正整数" };
          }
          const fieldsCheck = parseFieldPathList(raw.fields, "fields");
          if (!fieldsCheck.ok) return fieldsCheck;
          return { ok: true, data: { entity, id: raw.id, fields: fieldsCheck.data } };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:${input.entity}:${input.id}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input, ctx) => {
          const activeEnv = getActiveEnv(ctx);
          const args = ["get", `${input.entity}/${input.id}`];
          if (input.fields.length > 0) args.push("--fields", input.fields.join(","));
          args.push("--json");
          const result = await runCli(args, { env: activeEnv }, ctx);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return {
              outcome: "confirmed",
              data: redactDeep(env.data, activeEnv),
              details: {
                uiHint: {
                  view: "record",
                  pinned: true,
                  title: `${input.entity}/${input.id}`,
                  system: PLUGIN_NAME,
                  operationId: OP_GET,
                },
              },
            };
          }
          return classifyError(result, false, activeEnv);
        },
      });

      builder.operation({
        operationId: OP_PREVIEW_CREATE,
        description: "离线预览建单变更（shotgrid create -n --json），不写入远端。",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        parameterSchema: {
          type: "object",
          required: ["entity", "data"],
          properties: {
            entity: { type: "string" },
            data: { type: "object", additionalProperties: true },
            returnFields: { type: "array", items: { type: "string" } },
          },
          additionalProperties: false,
        },
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          const dataCheck = normalizeFieldData(raw.data);
          if (!dataCheck.ok) return dataCheck;
          const fieldsCheck = parseFieldPathList(raw.returnFields, "returnFields");
          if (!fieldsCheck.ok) return fieldsCheck;
          return {
            ok: true,
            data: { entity, data: dataCheck.data, returnFields: fieldsCheck.data },
          };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:create:${input.entity}`],
          preimageHash: "dry-run",
          diffs: Object.entries(input.data).map(([field, after]) => ({
            targetUri: `shotgrid:create:${input.entity}`,
            field,
            before: null,
            after,
          })),
          affectedRows: 1,
        }),
        execute: async (input, ctx) => {
          const activeEnv = getActiveEnv(ctx);
          const payload = JSON.stringify({
            entity: input.entity,
            data: input.data,
            returnFields: input.returnFields,
          });
          const result = await runCli(
            ["create", "-f", "-", "-n", "--no-input", "--json"],
            { stdin: payload, env: activeEnv },
            ctx,
          );
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            const previewToken = recordPreviewToken(resolveActorKey(ctx), input.entity, input.data);
            return {
              outcome: "confirmed",
              data: { ...redactDeep(env.data, activeEnv), previewToken },
              details: {
                diffs: Object.entries(input.data).map(([field, after]) => ({
                  field,
                  before: null,
                  after,
                })),
                uiHint: {
                  view: "diff",
                  pinned: true,
                  title: `预演创建 ${input.entity}`,
                  system: PLUGIN_NAME,
                  operationId: OP_PREVIEW_CREATE,
                },
              },
            };
          }
          return classifyError(result, false, activeEnv);
        },
      });

      builder.operation({
        operationId: OP_CREATE,
        description: "确认后创建一条任意 ShotGrid 实体记录（遇退出码 7 绝不重试）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "prod_write",
        hasWrites: true,
        inputSchema: objectSchema((raw) => {
          if (raw.confirmed !== true) {
            return { ok: false, message: "创建记录前必须显式确认 (confirmed: true)" };
          }
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          const dataCheck = normalizeFieldData(raw.data);
          if (!dataCheck.ok) return dataCheck;
          const fieldsCheck = parseFieldPathList(raw.returnFields, "returnFields");
          if (!fieldsCheck.ok) return fieldsCheck;
          const previewToken = typeof raw.previewToken === "string" ? raw.previewToken.trim() : "";
          if (!previewToken) {
            return { ok: false, message: "请先执行预览变更再确认创建" };
          }
          return {
            ok: true,
            data: { entity, data: dataCheck.data, returnFields: fieldsCheck.data, previewToken },
          };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:create:${input.entity}`],
          preimageHash: "create",
          diffs: Object.entries(input.data).map(([field, after]) => ({
            targetUri: `shotgrid:create:${input.entity}`,
            field,
            before: null,
            after,
          })),
          affectedRows: 1,
        }),
        execute: async (input, ctx) => {
          const actorKey = resolveActorKey(ctx);
          const tokenCheck = consumePreviewToken(
            actorKey,
            input.previewToken,
            input.entity,
            input.data,
          );
          if (!tokenCheck.ok) {
            return {
              outcome: "rejected",
              errorMessage: tokenCheck.message,
              details: { code: "PREVIEW_REQUIRED" },
            };
          }
          const activeEnv = getActiveEnv(ctx);
          const payload = JSON.stringify({
            entity: input.entity,
            data: input.data,
            returnFields: input.returnFields,
          });
          const result = await runCli(
            ["create", "-f", "-", "-y", "--no-input", "--json"],
            { stdin: payload, env: activeEnv },
            ctx,
          );
          const env = parseEnvelope(result.stdout);
          const at = new Date().toISOString();
          if (result.exitCode === 0 && env?.ok === true) {
            const created = redactDeep(env.data, activeEnv);
            pushRecent({
              entity: created?.type ?? input.entity,
              id: created?.id ?? null,
              status: "confirmed",
              summary: input.data.code || input.data.content || input.data.title || "",
              at,
            });
            return { outcome: "confirmed", data: created };
          }
          const errResult = classifyError(result, true, activeEnv);
          pushRecent({
            entity: input.entity,
            id: null,
            status: errResult.outcome === "unknown" ? "unknown" : "rejected",
            summary: input.data.code || input.data.content || input.data.title || "",
            errorMessage: errResult.errorMessage,
            at,
          });
          return errResult;
        },
      });

      builder.operation({
        operationId: OP_RECENT_CREATES,
        description: "获取当前服务进程内的最近建单记录",
        system: PLUGIN_NAME,
        declaredRiskLevel: "read",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:recent"],
          preimageHash: "mem",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => ({
          outcome: "confirmed",
          data: { items: [...recentCreates] },
        }),
      });
    },
  };
}

export const serverFacet = createShotGridServerFacet();
export default serverFacet;
