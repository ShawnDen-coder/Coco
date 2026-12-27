import { KeyRound, LogOut, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { OAuthLoginPanel } from "@/components/OAuthLoginPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";
import { type OAuthLoginState, orpc, type ProviderInfo } from "@/lib/orpc";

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

  const run = useCallback(
    async <T,>(fn: () => Promise<T>, fallback: string): Promise<T | undefined> => {
      setError(null);
      try {
        return await fn();
      } catch (err) {
        setError(getErrorMessage(err, fallback));
        return undefined;
      }
    },
    [],
  );

  const loadProviders = useCallback(async () => {
    setLoading(true);
    try {
      const list = await run(() => orpc.provider.list(), "加载 Provider 列表失败");
      if (list) setProviders(list);
    } finally {
      setLoading(false);
    }
  }, [run]);

  useEffect(() => {
    if (open) void loadProviders();
  }, [open, loadProviders]);

  useEffect(() => {
    if (!open || !loginState || loginState.status !== "pending") return;
    let cancelled = false;

    const timer = setInterval(async () => {
      const next = await run(
        () => orpc.provider.getOAuthStatus({ loginId: loginState.loginId }),
        "查询登录状态失败",
      );
      if (cancelled || !next) return;
      setLoginState(next);
      if (next.status === "completed") {
        await loadProviders();
        await onChanged();
      }
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, loginState, loadProviders, onChanged, run]);

  if (!open) return null;

  const visibleProviders = showAll
    ? providers
    : providers.filter((p) => p.configured || p.featured);

  const handleSaveApiKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!apiKeyProvider || !apiKeyValue.trim()) return;
    setSavingKey(true);
    try {
      const next = await run(
        () => orpc.provider.setApiKey({ providerId: apiKeyProvider, apiKey: apiKeyValue.trim() }),
        "保存 API Key 失败",
      );
      if (next) {
        setProviders(next);
        setApiKeyValue("");
        setApiKeyProvider(null);
        await onChanged();
      }
    } finally {
      setSavingKey(false);
    }
  };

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
            <OAuthLoginPanel
              loginState={loginState}
              onSubmitInput={async (value) => {
                await run(
                  () => orpc.provider.submitOAuthInput({ loginId: loginState.loginId, value }),
                  "提交授权信息失败",
                );
              }}
              onSelectOption={async (optionId) => {
                await run(
                  () =>
                    orpc.provider.submitOAuthInput({
                      loginId: loginState.loginId,
                      value: optionId,
                    }),
                  "提交选项失败",
                );
              }}
              onCancel={async () => {
                await orpc.provider.cancelOAuth({ loginId: loginState.loginId }).catch(() => {});
                setLoginState(null);
              }}
              onDismiss={() => setLoginState(null)}
            />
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
                          onClick={async () => {
                            setApiKeyProvider(null);
                            const started = await run(
                              () => orpc.provider.startOAuth({ providerId: p.providerId }),
                              "启动 OAuth 登录失败",
                            );
                            if (started) setLoginState(started);
                          }}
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
                          onClick={async () => {
                            const next = await run(
                              () => orpc.provider.logout({ providerId: p.providerId }),
                              "断开连接失败",
                            );
                            if (next) {
                              setProviders(next);
                              await onChanged();
                            }
                          }}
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
