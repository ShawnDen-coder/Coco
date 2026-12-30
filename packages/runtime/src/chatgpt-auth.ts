import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { z } from "zod";
import { AppError } from "./errors.js";

// Sign in with ChatGPT for local apps. Pi 1.12's built-in first login discards the ID
// token, so it cannot verify the subject or resume an issued registration for us.
const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
export const planScope = "chatgpt.tokens.use.direct";
const random = () => randomBytes(32).toString("base64url");
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  id_token: z.string().min(1),
  expires_in: z.number().positive(),
  scope: z.string(),
});
export interface Registration {
  id: string;
  clientId: string;
  subject: string;
  label: string;
}

async function callback(open: (redirect: string) => void, state: string, signal: AbortSignal) {
  let resolve!: (params: URLSearchParams) => void;
  let reject!: (error: Error) => void;
  const result = new Promise<URLSearchParams>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  let finished = false;
  const server = createServer({ maxHeaderSize: 16384 }, (req, res) => {
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Connection", "close");
    const address = server.address();
    const url = URL.parse(req.url ?? "", "http://127.0.0.1");
    if (
      finished ||
      !address ||
      typeof address === "string" ||
      req.headers.host !== `127.0.0.1:${address.port}` ||
      req.method !== "GET" ||
      url?.pathname !== "/auth/callback" ||
      url.searchParams.get("state") !== state ||
      ["state", "client_id", "code", "error"].some((k) => url.searchParams.getAll(k).length > 1)
    ) {
      res.writeHead(400).end("Invalid callback");
      return;
    }
    finished = true;
    res.end("请返回 Coco 查看登录结果，可以关闭此页。");
    resolve(url.searchParams);
  });
  const cancel = () => reject(new Error("Cancelled"));
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  server.on("error", (err) => reject(err));
  try {
    server.listen({ host: "127.0.0.1", port: 0, signal }, () => {
      const address = server.address();
      if (!address || typeof address === "string" || signal.aborted) return cancel();
      try {
        open(`http://127.0.0.1:${address.port}/auth/callback`);
      } catch {
        cancel();
      }
    });
    return await result;
  } finally {
    signal.removeEventListener("abort", cancel);
    server.close();
    server.closeAllConnections();
  }
}

export async function authorizeChatGPT(
  hostId: string,
  account: Registration | undefined,
  open: (url: string) => void,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  const verifier = random(),
    state = random(),
    nonce = random();
  let redirect = "";
  const response = await callback(
    (uri) => {
      redirect = uri;
      const url = new URL("/api/accounts/authorize", issuer);
      url.search = new URLSearchParams({
        client_id: account?.clientId ?? "dynamic_agent_client",
        ...(account ? {} : { agent_name_hint: "Coco" }),
        ext_agent_host_id: hostId,
        response_type: "code",
        redirect_uri: uri,
        resource,
        scope: `openid profile email offline_access resource.invoke ${planScope}`,
        state,
        nonce,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      }).toString();
      open(url.href);
    },
    state,
    signal,
  );
  const clientId = response.get("client_id") ?? account?.clientId;
  const code = response.get("code");
  if (
    response.has("error") ||
    !code ||
    !clientId ||
    !/^[\w.-]{1,256}$/.test(clientId) ||
    clientId === "dynamic_agent_client" ||
    (account && account.clientId !== clientId)
  )
    throw new AppError("UNAUTHORIZED", "未完成 ChatGPT 授权，请重新登录。");
  const exchange = await fetcher(`${issuer}/api/accounts/oauth/token`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      resource,
    }),
  });
  if (!exchange.ok) throw new Error("Exchange failed");
  const token = tokenSchema.parse(await exchange.json());
  const keys = createRemoteJWKSet(new URL("/.well-known/jwks.json", issuer), {
    [customFetch]: (url, init) => fetcher(url, { ...init, redirect: "error" }),
  });
  const { payload } = await jwtVerify(token.id_token, keys, {
    algorithms: ["RS256"],
    issuer,
    audience: clientId,
    requiredClaims: ["sub", "exp", "nonce"],
  });
  if (!payload.sub || payload.nonce !== nonce || (account && payload.sub !== account.subject))
    throw new Error("Identity mismatch");
  const scopes = token.scope.split(/\s+/);
  if (!scopes.includes(planScope) || token.access_token.startsWith("sk-"))
    throw new AppError("UNAUTHORIZED", "账号或工作区未授予 ChatGPT 套餐使用权限。");
  return {
    subject: payload.sub,
    credential: {
      type: "oauth" as const,
      access: token.access_token,
      refresh: token.refresh_token,
      expires: Date.now() + token.expires_in * 1000,
      clientId,
      scopes,
    },
  };
}

const catalog = z.object({
  models: z.array(
    z.object({
      slug: z.string().min(1),
      display_name: z.string().optional(),
      visibility: z.string().optional(),
    }),
  ),
});
export async function chatGPTModels(access: string, fetcher: typeof fetch, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(12000);
  const response = await fetcher(`${resource}/models`, {
    headers: { Authorization: `Bearer ${access}` },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    redirect: "error",
  });
  if (response.status === 401 || response.status === 403)
    throw new AppError("UNAUTHORIZED", "ChatGPT 授权已失效或工作区无权限，请重新登录。");
  if (!response.ok) throw new AppError("INTERNAL", "无法读取 ChatGPT 模型，请稍后刷新。");
  const { models } = catalog.parse(await response.json());
  return models
    .filter((m) => m.visibility === "list")
    .map((m) => ({ id: m.slug, name: m.display_name || m.slug }));
}

// Revocation endpoint from the issuer's OpenID configuration. Never send tokens to a redirect.
export async function revokeChatGPT(clientId: string, refresh: string, fetcher: typeof fetch) {
  for (let i = 0; i < 2; i++) {
    if (i) await delay(400);
    try {
      const response = await fetcher(`${issuer}/api/accounts/oauth/revoke`, {
        method: "POST",
        body: new URLSearchParams({
          token: refresh,
          token_type_hint: "refresh_token",
          client_id: clientId,
        }),
        signal: AbortSignal.timeout(4000),
        redirect: "error",
      });
      if (response.status < 500) return response.status === 200;
    } catch {
      /* Retry once, then report unconfirmed remote revocation. */
    }
  }
  return false;
}
