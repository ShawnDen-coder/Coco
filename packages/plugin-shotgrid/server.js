import { spawn } from "node:child_process";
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
  const { command, prefixArgs } = resolveShotGridCommand(env);

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const child = spawn(command, [...prefixArgs, ...args], {
      env: buildIsolatedEnv(env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const timer = setTimeout(() => {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
      finish({
        exitCode: 7,
        stdout,
        stderr: `${stderr}\nCLI timed out after ${timeoutMs}ms`.trim(),
        timedOut: true,
      });
    }, timeoutMs);
    timer.unref?.();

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

  if (isWrite && (result.exitCode === 7 || result.timedOut || code === "WRITE_OUTCOME_UNKNOWN")) {
    return {
      outcome: "unknown",
      errorMessage: message,
      recoveryHint:
        "写入结果不确定（exit 7）。请先使用 find/get 只读核实记录是否已创建，切勿盲目重试。",
      details: { code: code ?? "WRITE_OUTCOME_UNKNOWN", exitCode: result.exitCode },
    };
  }

  return {
    outcome: "failed",
    errorMessage: message,
    details: { code: code ?? "CLI_ERROR", exitCode: result.exitCode },
  };
}

export function createShotGridServerFacet(options = {}) {
  const rawRunCli = options.runCli ?? defaultRunCli;
  const baseEnv = options.env ?? process.env;
  const recentCreates = [];
  // In-memory only: never persisted to disk and never echoed back to clients.
  let runtimeAuthEnv = null;

  const getActiveEnv = () => mergeShotGridEnv(baseEnv, runtimeAuthEnv);

  const runCli = (args, runOpts = {}) => {
    const env = runOpts.env ?? getActiveEnv();
    return rawRunCli(args, { ...runOpts, env });
  };

  const pushRecent = (entry) => {
    recentCreates.unshift(entry);
    if (recentCreates.length > MAX_RECENT_CREATES) {
      recentCreates.length = MAX_RECENT_CREATES;
    }
  };

  return {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    declare(builder) {
      builder.operation({
        operationId: OP_AUTH_STATUS,
        description: "检查当前 ShotGrid CLI 登录状态",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid"],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => {
          const activeEnv = getActiveEnv();
          const result = await runCli(["auth", "status", "--json"], { env: activeEnv });
          const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
          if (result.exitCode === 0 && env?.ok === true) {
            const info = env.data ? { ...env.data } : null;
            if (info && runtimeAuthEnv) {
              info.source = "memory";
            }
            return {
              outcome: "applied",
              data: { authenticated: true, info },
            };
          }
          const code = env?.error?.code ?? "AUTH_REQUIRED";
          const message = redactSecrets(
            env?.error?.message || result.spawnError || result.stderr || "未登录 ShotGrid",
            activeEnv,
          );
          return {
            outcome: "applied",
            data: { authenticated: false, code, message },
          };
        },
      });

      builder.operation({
        operationId: OP_AUTH_CONNECT,
        description: "使用环境变量凭据校验并连接到 ShotGrid（凭据仅驻留当前进程内存，不落盘）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R1",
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
        execute: async (input) => {
          const candidateCreds = buildCredentialEnv(input);
          const candidateEnv = mergeShotGridEnv(baseEnv, candidateCreds);
          const result = await rawRunCli(["auth", "status", "--json"], { env: candidateEnv });
          const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
          if (result.exitCode === 0 && env?.ok === true) {
            runtimeAuthEnv = candidateCreds;
            const info = env.data ? { ...env.data, source: "memory" } : { source: "memory" };
            return {
              outcome: "applied",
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
        declaredRiskLevel: "R1",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:auth"],
          preimageHash: "memory",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => {
          runtimeAuthEnv = null;
          return { outcome: "applied", data: { cleared: true } };
        },
      });

      builder.operation({
        operationId: OP_AUTH_LIST,
        description: "列出本机保存的 shotgrid CLI 登录档案（不访问网络）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:auth"],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => {
          const result = await runCli(["auth", "list", "--json"]);
          const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
          if (result.exitCode === 0 && env?.ok === true) {
            return {
              outcome: "applied",
              data: {
                current: env.data?.current ?? null,
                profiles: Array.isArray(env.data?.profiles) ? env.data.profiles : [],
              },
            };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_AUTH_USE,
        description: "切换当前使用的本机 shotgrid CLI 登录档案",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R1",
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
        execute: async (input) => {
          const result = await runCli(["auth", "use", input.name, "--json"]);
          const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: env.data ?? { name: input.name } };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_AUTH_LOGOUT,
        description: "退出并移除当前本机 shotgrid CLI 登录档案（不影响环境变量与服务端会话）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R1",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:auth"],
          preimageHash: "local",
          diffs: [],
          affectedRows: 1,
        }),
        execute: async () => {
          const result = await runCli(["auth", "logout", "--json"]);
          const env = parseEnvelope(result.stdout) ?? parseEnvelope(result.stderr);
          if (result.exitCode === 0 && env?.ok === true) {
            return {
              outcome: "applied",
              data: { removed: env.data?.removed ?? null },
            };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_ENTITIES,
        description: "列出当前 ShotGrid 站点所有可用实体类型",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:entities"],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => {
          const result = await runCli(["entities", "--json"]);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: { entities: env.data ?? [] } };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_EXPLAIN,
        description:
          "查看任意 ShotGrid 实体字段或 Entity.field 候选值与约束。参数：{ target: 'Entity' | 'Entity.field', projectId?: number, editable?: boolean, required?: boolean, search?: string, limit?: number }",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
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
        execute: async (input) => {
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

          const result = await runCli(args);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: env.data };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_FIND,
        description:
          "通用查询任意 ShotGrid 实体记录。参数：{ entity: string, projectId?: number, fields?: string[], filters?: Array, limit?: number, page?: number }",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          const fields = Array.isArray(raw.fields)
            ? raw.fields.filter((f) => typeof f === "string" && FIELD_PATH_RE.test(f))
            : [];
          const filters = Array.isArray(raw.filters) ? raw.filters : [];
          if (isPositiveInt(raw.projectId)) {
            filters.push(["project", "is", { type: "Project", id: raw.projectId }]);
          }
          const limit = isPositiveInt(raw.limit) ? Math.min(raw.limit, 100) : 25;
          const page = isPositiveInt(raw.page) ? raw.page : 1;
          return {
            ok: true,
            data: { entity, fields, filters, limit, page },
          };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:find:${input.entity}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input) => {
          const payload = JSON.stringify({
            entity: input.entity,
            fields: input.fields,
            filters: input.filters,
            limit: input.limit,
            page: input.page,
          });
          const result = await runCli(["find", "-f", "-", "--json"], { stdin: payload });
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: { records: env.data ?? [] } };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_GET,
        description:
          "按 Entity 与 ID 读取单条 ShotGrid 记录。参数：{ entity: string, id: number, fields?: string[] }",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          if (!isPositiveInt(raw.id)) {
            return { ok: false, message: "id 必须是正整数" };
          }
          const fields = Array.isArray(raw.fields)
            ? raw.fields.filter((f) => typeof f === "string" && FIELD_PATH_RE.test(f))
            : [];
          return { ok: true, data: { entity, id: raw.id, fields } };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:${input.entity}:${input.id}`],
          preimageHash: "read",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async (input) => {
          const args = ["get", `${input.entity}/${input.id}`];
          if (input.fields.length > 0) args.push("--fields", input.fields.join(","));
          args.push("--json");
          const result = await runCli(args);
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: env.data };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_PREVIEW_CREATE,
        description:
          "离线预览建单变更（shotgrid create -n --json），不写入远端。参数：{ entity: string, data: object, returnFields?: string[] }",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema((raw) => {
          const entity = typeof raw.entity === "string" ? raw.entity.trim() : "";
          if (!ENTITY_NAME_RE.test(entity)) {
            return { ok: false, message: `非法实体名: "${entity}"` };
          }
          const dataCheck = normalizeFieldData(raw.data);
          if (!dataCheck.ok) return dataCheck;
          const returnFields = Array.isArray(raw.returnFields)
            ? raw.returnFields.filter((f) => typeof f === "string" && FIELD_PATH_RE.test(f))
            : [];
          return { ok: true, data: { entity, data: dataCheck.data, returnFields } };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:create:${input.entity}`],
          preimageHash: "dry-run",
          diffs: Object.entries(input.data).map(([field, after]) => ({
            path: field,
            before: null,
            after,
          })),
          affectedRows: 1,
        }),
        execute: async (input) => {
          const payload = JSON.stringify({
            entity: input.entity,
            data: input.data,
            returnFields: input.returnFields,
          });
          const result = await runCli(["create", "-f", "-", "-n", "--no-input", "--json"], {
            stdin: payload,
          });
          const env = parseEnvelope(result.stdout);
          if (result.exitCode === 0 && env?.ok === true) {
            return { outcome: "applied", data: env.data };
          }
          return classifyError(result, false);
        },
      });

      builder.operation({
        operationId: OP_CREATE,
        description: "确认后创建一条任意 ShotGrid 实体记录（遇退出码 7 绝不重试）",
        system: PLUGIN_NAME,
        declaredRiskLevel: "R2",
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
          const returnFields = Array.isArray(raw.returnFields)
            ? raw.returnFields.filter((f) => typeof f === "string" && FIELD_PATH_RE.test(f))
            : [];
          return { ok: true, data: { entity, data: dataCheck.data, returnFields } };
        }),
        preview: async (input) => ({
          targetUris: [`shotgrid:create:${input.entity}`],
          preimageHash: "create",
          diffs: Object.entries(input.data).map(([field, after]) => ({
            path: field,
            before: null,
            after,
          })),
          affectedRows: 1,
        }),
        execute: async (input) => {
          const payload = JSON.stringify({
            entity: input.entity,
            data: input.data,
            returnFields: input.returnFields,
          });
          const result = await runCli(["create", "-f", "-", "-y", "--no-input", "--json"], {
            stdin: payload,
          });
          const env = parseEnvelope(result.stdout);
          const at = new Date().toISOString();
          if (result.exitCode === 0 && env?.ok === true) {
            const created = env.data;
            pushRecent({
              entity: created?.type ?? input.entity,
              id: created?.id ?? null,
              status: "applied",
              summary: input.data.code || input.data.content || input.data.title || "",
              at,
            });
            return { outcome: "applied", data: created };
          }
          const errResult = classifyError(result, true);
          pushRecent({
            entity: input.entity,
            id: null,
            status: errResult.outcome === "unknown" ? "unknown" : "failed",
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
        declaredRiskLevel: "R0",
        hasWrites: false,
        inputSchema: objectSchema(() => ({ ok: true, data: {} })),
        preview: async () => ({
          targetUris: ["coco:plugin:studio.shotgrid:recent"],
          preimageHash: "mem",
          diffs: [],
          affectedRows: 0,
        }),
        execute: async () => ({
          outcome: "applied",
          data: { items: [...recentCreates] },
        }),
      });
    },
  };
}

export const serverFacet = createShotGridServerFacet();
export default serverFacet;
