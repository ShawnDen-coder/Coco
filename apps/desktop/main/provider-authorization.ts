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
