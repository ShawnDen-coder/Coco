import type { Credentials } from "../contract.js";
import { objectSchema } from "./input.js";

export function validateBaseUrl(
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

export const credentialSchema = objectSchema<Credentials>((raw) => {
  const urlCheck = validateBaseUrl(raw.baseUrl);
  if (!urlCheck.ok) return urlCheck;
  const defaultProject = typeof raw.defaultProject === "string" ? raw.defaultProject.trim() : "";
  if (defaultProject.length > 120)
    return { ok: false, message: "项目名称或 ID 不能超过 120 个字符" };
  const common = { baseUrl: urlCheck.value, ...(defaultProject ? { defaultProject } : {}) };
  const method = raw.method;
  if (method === "script") {
    const scriptName = typeof raw.scriptName === "string" ? raw.scriptName.trim() : "";
    const scriptKey = typeof raw.scriptKey === "string" ? raw.scriptKey.trim() : "";
    if (!scriptName || !scriptKey) {
      return { ok: false, message: "请输入脚本名称和脚本密钥" };
    }
    return {
      ok: true,
      data: { method: "script", ...common, scriptName, scriptKey },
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
        ...common,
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
      data: { method: "session", ...common, sessionToken },
    };
  }
  return { ok: false, message: "不支持的认证方式" };
});

export function savedParts(input: Credentials) {
  const { baseUrl, method, defaultProject = "" } = input;
  const account =
    input.method === "script"
      ? input.scriptName
      : input.method === "password"
        ? input.username
        : "";
  const secret =
    input.method === "script"
      ? input.scriptKey
      : input.method === "password"
        ? input.password
        : input.sessionToken;
  // Never persist the second factor.
  return { settings: { baseUrl, method, account, defaultProject }, secret };
}

export function fromSaved({
  settings,
  secret,
}: {
  settings: Record<string, string>;
  secret: string;
}) {
  const { baseUrl, method, account, defaultProject } = settings;
  const parsed = credentialSchema.safeParse({
    baseUrl,
    method,
    defaultProject,
    username: account,
    scriptName: account,
    scriptKey: secret,
    password: secret,
    sessionToken: secret,
  });
  if (!parsed.success) throw Error("连接配置无效");
  return parsed.data;
}
