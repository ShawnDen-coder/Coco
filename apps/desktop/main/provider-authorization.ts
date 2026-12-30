// Only the utility's Pi login flow can request this. Never expose the URL to the page.
export function isOpenRouterAuthorization(value: string) {
  try {
    const url = new URL(value);
    const params = url.searchParams;
    const callback = new URL(params.get("callback_url") ?? "");
    return (
      url.origin === "https://openrouter.ai" &&
      url.pathname === "/auth" &&
      !url.username &&
      !url.password &&
      !url.hash &&
      params.size === 3 &&
      params.get("code_challenge_method") === "S256" &&
      /^[\w-]{43}$/.test(params.get("code_challenge") ?? "") &&
      callback.protocol === "http:" &&
      callback.hostname === "127.0.0.1" &&
      !!callback.port &&
      !callback.username &&
      !callback.password &&
      !callback.search &&
      !callback.hash &&
      /^\/oauth\/callback\/[0-9a-f-]{36}$/.test(callback.pathname)
    );
  } catch {
    return false;
  }
}
export function isChatGPTAuthorization(value: string) {
  const url = URL.parse(value);
  if (
    url?.origin !== "https://auth.openai.com" ||
    url.pathname !== "/api/accounts/authorize" ||
    url.username ||
    url.password ||
    url.hash
  )
    return false;
  const p = url.searchParams;
  const client = p.get("client_id") ?? "";
  const first = client === "dynamic_agent_client";
  const callback = URL.parse(p.get("redirect_uri") ?? "");
  return (
    p.size === (first ? 11 : 10) &&
    (first ? p.get("agent_name_hint") === "Coco" : /^[\w.-]{1,256}$/.test(client)) &&
    /^urn:uuid:[0-9a-f-]{36}$/.test(p.get("ext_agent_host_id") ?? "") &&
    p.get("response_type") === "code" &&
    p.get("code_challenge_method") === "S256" &&
    p.get("resource") === "https://api.openai.com/v1" &&
    p.get("scope") ===
      "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" &&
    ["code_challenge", "state", "nonce"].every((name) => /^[\w-]{43}$/.test(p.get(name) ?? "")) &&
    !!callback?.port &&
    callback.href === `http://127.0.0.1:${callback.port}/auth/callback`
  );
}
