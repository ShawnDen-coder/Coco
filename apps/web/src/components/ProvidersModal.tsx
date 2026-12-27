import { Check, Copy, ExternalLink, KeyRound, Loader2, LogOut, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type OAuthLoginState, orpc, type ProviderInfo } from "@/lib/orpc";

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function ProvidersModal({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const [apiKeyProvider, setApiKeyProvider] = useState<string | null>(null);
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);

  const [loginState, setLoginState] = useState<OAuthLoginState | null>(null);
  const [promptInput, setPromptInput] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);

  const loadProviders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setProviders(await orpc.provider.list());
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 Provider 列表失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadProviders();
    }
  }, [open, loadProviders]);

  // Poll active OAuth login session until settled
  useEffect(() => {
    if (!open || !loginState || loginState.status !== "pending") return;
    let cancelled = false;

    const timer = setInterval(async () => {
      try {
        const next = await orpc.provider.getOAuthStatus({ loginId: loginState.loginId });
        if (cancelled) return;
        setLoginState(next);
        if (next.status === "completed") {
          setPromptInput("");
          await loadProviders();
          await onChanged();
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "查询登录状态失败");
        }
      }
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, loginState, loadProviders, onChanged]);

  if (!open) return null;

  const visibleProviders = showAll
    ? providers
    : providers.filter((p) => p.configured || p.featured);

  const handleStartOAuth = async (providerId: string) => {
    setError(null);
    setPromptInput("");
    setApiKeyProvider(null);
    try {
      const started = await orpc.provider.startOAuth({ providerId });
      setLoginState(started);
    } catch (err) {
      setError(err instanceof Error ? err.message : "启动 OAuth 登录失败");
    }
  };

  const handleSubmitPrompt = async (e: FormEvent) => {
    e.preventDefault();
    if (!loginState || !promptInput.trim()) return;
    setError(null);
    try {
      await orpc.provider.submitOAuthInput({
        loginId: loginState.loginId,
        value: promptInput.trim(),
      });
      setPromptInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交授权信息失败");
    }
  };

  const handleSelectOption = async (optionId: string) => {
    if (!loginState) return;
    setError(null);
    try {
      await orpc.provider.submitOAuthInput({
        loginId: loginState.loginId,
        value: optionId,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "提交选项失败");
    }
  };

  const handleCancelOAuth = async () => {
    if (!loginState) return;
    await orpc.provider.cancelOAuth({ loginId: loginState.loginId }).catch(() => {});
    setLoginState(null);
    setPromptInput("");
  };

  const handleSaveApiKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!apiKeyProvider || !apiKeyValue.trim()) return;
    setSavingKey(true);
    setError(null);
    try {
      const next = await orpc.provider.setApiKey({
        providerId: apiKeyProvider,
        apiKey: apiKeyValue.trim(),
      });
      setProviders(next);
      setApiKeyValue("");
      setApiKeyProvider(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 API Key 失败");
    } finally {
      setSavingKey(false);
    }
  };

  const handleLogout = async (providerId: string) => {
    setError(null);
    try {
      const next = await orpc.provider.logout({ providerId });
      setProviders(next);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "断开连接失败");
    }
  };

  const handleCopyCode = async (code: string) => {
    await navigator.clipboard?.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  const safeAuthUrl =
    loginState?.authUrl && isSafeHttpUrl(loginState.authUrl) ? loginState.authUrl : null;
  const safeDeviceUri =
    loginState?.deviceCode?.verificationUriComplete &&
    isSafeHttpUrl(loginState.deviceCode.verificationUriComplete)
      ? loginState.deviceCode.verificationUriComplete
      : loginState?.deviceCode?.verificationUri &&
          isSafeHttpUrl(loginState.deviceCode.verificationUri)
        ? loginState.deviceCode.verificationUri
        : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <Card className="flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden bg-background shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">模型账号与 API Key</h2>
            <p className="text-xs text-muted-foreground">
              OAuth 订阅凭证保存在 secrets/auth.json；临时填写的 API Key 仅驻留内存
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {loginState && (
            <Card className="space-y-2.5 border-sky-500/40 bg-sky-500/5 p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-medium">
                  {loginState.status === "pending" && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {loginState.providerId} 登录：
                    {loginState.status === "pending"
                      ? "等待完成..."
                      : loginState.status === "completed"
                        ? "已连接"
                        : loginState.status === "cancelled"
                          ? "已取消"
                          : "失败"}
                  </span>
                </div>
                {loginState.status === "pending" ? (
                  <Button size="sm" variant="outline" onClick={() => void handleCancelOAuth()}>
                    取消
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => setLoginState(null)}>
                    关闭
                  </Button>
                )}
              </div>

              {loginState.error && (
                <div className="text-red-600 dark:text-red-400">{loginState.error}</div>
              )}

              {safeAuthUrl && loginState.status === "pending" && (
                <div className="space-y-1.5">
                  {loginState.instructions && (
                    <p className="text-muted-foreground">{loginState.instructions}</p>
                  )}
                  <a
                    href={safeAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    打开授权页面
                  </a>
                </div>
              )}

              {loginState.deviceCode && loginState.status === "pending" && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-muted-foreground">设备码：</span>
                    <code className="rounded bg-background px-2 py-0.5 text-sm font-semibold tracking-wider">
                      {loginState.deviceCode.userCode}
                    </code>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleCopyCode(loginState.deviceCode?.userCode ?? "")}
                    >
                      {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    </Button>
                  </div>
                  {safeDeviceUri && (
                    <a
                      href={safeDeviceUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 font-medium hover:bg-accent"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      打开验证页
                    </a>
                  )}
                </div>
              )}

              {loginState.messages.length > 0 && (
                <div className="space-y-0.5 text-muted-foreground">
                  {loginState.messages.map((m) => (
                    <div key={`${loginState.loginId}-msg-${m}`}>{m}</div>
                  ))}
                </div>
              )}

              {loginState.prompt && loginState.status === "pending" && (
                <div className="space-y-2 border-t border-border/60 pt-2">
                  <p className="font-medium">{loginState.prompt.message}</p>
                  {loginState.prompt.type === "select" && loginState.prompt.options ? (
                    <div className="flex flex-wrap gap-1.5">
                      {loginState.prompt.options.map((opt) => (
                        <Button
                          key={opt.id}
                          size="sm"
                          variant="outline"
                          onClick={() => void handleSelectOption(opt.id)}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    <form onSubmit={(e) => void handleSubmitPrompt(e)} className="flex gap-2">
                      <Input
                        type={loginState.prompt.type === "secret" ? "password" : "text"}
                        placeholder={loginState.prompt.placeholder ?? "粘贴跳转 URL 或授权码"}
                        value={promptInput}
                        onChange={(e) => setPromptInput(e.target.value)}
                      />
                      <Button type="submit" size="sm" disabled={!promptInput.trim()}>
                        提交
                      </Button>
                    </form>
                  )}
                </div>
              )}
            </Card>
          )}

          {loading ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              正在加载 Provider...
            </div>
          ) : (
            <div className="space-y-2">
              {visibleProviders.map((p) => (
                <div
                  key={p.providerId}
                  className="rounded-lg border border-border bg-card p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">{p.name}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {p.providerId}
                        </span>
                        {p.configured && (
                          <Badge tone="success">
                            {p.authType === "oauth" ? "OAuth 已连接" : "API Key 已连接"}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {p.modelCount} 个模型
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {p.supportsOAuth && (
                        <Button
                          size="sm"
                          variant={p.configured ? "outline" : "primary"}
                          onClick={() => void handleStartOAuth(p.providerId)}
                        >
                          {p.configured ? "重新登录" : "订阅登录"}
                        </Button>
                      )}
                      {p.supportsApiKey && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setApiKeyProvider(
                              apiKeyProvider === p.providerId ? null : p.providerId,
                            );
                            setApiKeyValue("");
                          }}
                        >
                          <KeyRound className="h-3 w-3" />
                          API Key
                        </Button>
                      )}
                      {p.configured && (
                        <Button
                          size="sm"
                          variant="ghost"
                          title="断开连接"
                          onClick={() => void handleLogout(p.providerId)}
                        >
                          <LogOut className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {apiKeyProvider === p.providerId && (
                    <form
                      onSubmit={(e) => void handleSaveApiKey(e)}
                      className="mt-2.5 flex gap-2 border-t border-border/60 pt-2.5"
                    >
                      <Input
                        type="password"
                        placeholder={`输入 ${p.providerId} API Key（仅存内存）`}
                        value={apiKeyValue}
                        onChange={(e) => setApiKeyValue(e.target.value)}
                        autoFocus
                      />
                      <Button type="submit" size="sm" disabled={!apiKeyValue.trim() || savingKey}>
                        {savingKey ? "保存中..." : "保存"}
                      </Button>
                    </form>
                  )}
                </div>
              ))}

              {providers.length > visibleProviders.length && (
                <button
                  type="button"
                  onClick={() => setShowAll(true)}
                  className="w-full rounded-lg border border-dashed border-border py-2 text-xs text-muted-foreground hover:bg-muted/40 hover:text-foreground cursor-pointer"
                >
                  显示全部 {providers.length} 个 Provider
                </button>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
