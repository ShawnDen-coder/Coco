import { LogOut } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type ProviderInfo } from "@/lib/orpc";
import { cn } from "@/lib/utils";

export function ProvidersSettingsPane({ onChanged }: { onChanged: () => Promise<void> }) {
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [editingKey, setEditingKey] = useState(false);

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

  const loadProvider = useCallback(async () => {
    setLoading(true);
    try {
      const list = await run(() => orpc.provider.list(), "加载 DeepSeek 状态失败");
      const first = list?.[0] ?? null;
      setProvider(first);
      setEditingKey(!first?.configured);
    } finally {
      setLoading(false);
    }
  }, [run]);

  useEffect(() => {
    void loadProvider();
  }, [loadProvider]);

  const handleSaveApiKey = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyValue.trim();
    if (!trimmed) return;
    setSavingKey(true);
    try {
      const next = await run(
        () => orpc.provider.setApiKey({ providerId: DEFAULT_PROVIDER_ID, apiKey: trimmed }),
        "保存 DeepSeek API Key 失败",
      );
      if (next) {
        setProvider(next[0] ?? null);
        setApiKeyValue("");
        setEditingKey(false);
        await onChanged();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const handleDisconnect = async () => {
    const next = await run(
      () => orpc.provider.logout({ providerId: DEFAULT_PROVIDER_ID }),
      "断开 DeepSeek 连接失败",
    );
    if (next) {
      setProvider(next[0] ?? null);
      setEditingKey(true);
      await onChanged();
    }
  };

  const configured = Boolean(provider?.configured);

  return (
    <div className="max-w-[540px] space-y-7">
      <div className="space-y-1">
        <h2 className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">AI 提供方</h2>
        <p className="text-[12px] text-muted-foreground">API Key 仅驻留内存，不写入磁盘。</p>
      </div>

      {error && (
        <div className="rounded-lg bg-red-500/10 px-3 py-2 text-[12px] text-red-600 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-6 text-[13px] text-muted-foreground">正在加载...</div>
      ) : (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-4 py-1">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-[13px] font-semibold text-foreground">
                D
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-medium text-foreground">
                    {provider?.name ?? "DeepSeek"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-1.5 w-1.5 rounded-full",
                      configured ? "bg-emerald-500" : "bg-muted-foreground/40",
                    )}
                    title={configured ? "已连接" : "未配置"}
                  />
                </div>
                <div className="text-[12px] text-muted-foreground">
                  {configured ? (
                    <span className="tabular-nums">{provider?.modelCount ?? 0} 个模型</span>
                  ) : (
                    "未配置密钥"
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {configured && !editingKey && (
                <button
                  type="button"
                  onClick={() => setEditingKey(true)}
                  className="h-8 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  更新密钥
                </button>
              )}
              {configured && (
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-500 cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  断开
                </button>
              )}
            </div>
          </div>

          {editingKey && (
            <form
              onSubmit={(e) => void handleSaveApiKey(e)}
              className="flex items-center gap-2 pl-11"
            >
              <div className="coco-field-well flex h-9 flex-1 items-center rounded-lg px-3">
                <input
                  type="password"
                  placeholder="sk-..."
                  value={apiKeyValue}
                  onChange={(e) => setApiKeyValue(e.target.value)}
                  className="w-full bg-transparent font-mono text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60"
                />
              </div>
              <button
                type="submit"
                disabled={!apiKeyValue.trim() || savingKey}
                className="h-9 shrink-0 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
              >
                {savingKey ? "保存中..." : "保存"}
              </button>
              {configured && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingKey(false);
                    setApiKeyValue("");
                  }}
                  className="h-9 shrink-0 rounded-lg px-2.5 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
                >
                  取消
                </button>
              )}
            </form>
          )}
        </section>
      )}
    </div>
  );
}
