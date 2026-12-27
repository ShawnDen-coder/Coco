import { KeyRound, LogOut, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type ProviderInfo } from "@/lib/orpc";

export function ProvidersModal({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);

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
      if (list) setProvider(list[0] ?? null);
    } finally {
      setLoading(false);
    }
  }, [run]);

  useEffect(() => {
    if (open) void loadProvider();
  }, [open, loadProvider]);

  if (!open) return null;

  const handleSaveApiKey = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = apiKeyValue.trim();
    if (!trimmed) return;
    setSavingKey(true);
    try {
      const next = await run(
        () => orpc.provider.setApiKey({ providerId: "deepseek", apiKey: trimmed }),
        "保存 DeepSeek API Key 失败",
      );
      if (next) {
        setProvider(next[0] ?? null);
        setApiKeyValue("");
        await onChanged();
      }
    } finally {
      setSavingKey(false);
    }
  };

  const handleDisconnect = async () => {
    const next = await run(
      () => orpc.provider.logout({ providerId: "deepseek" }),
      "断开 DeepSeek 连接失败",
    );
    if (next) {
      setProvider(next[0] ?? null);
      await onChanged();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <Card className="flex w-full max-w-md flex-col overflow-hidden bg-background shadow-xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">DeepSeek API Key</h2>
            <p className="text-xs text-muted-foreground">
              当前仅支持 DeepSeek API Key，仅驻留内存，不写入磁盘
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭">
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-3 p-4">
          {error && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-6 text-center text-xs text-muted-foreground">正在加载...</div>
          ) : (
            <div className="space-y-3 rounded-lg border border-border bg-card p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-foreground">
                      {provider?.name ?? "DeepSeek"}
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">deepseek</span>
                    {provider?.configured ? (
                      <Badge tone="success">已连接</Badge>
                    ) : (
                      <Badge tone="warning">未配置</Badge>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {provider?.modelCount ?? 0} 个模型
                  </div>
                </div>

                {provider?.configured && (
                  <Button
                    size="sm"
                    variant="ghost"
                    title="断开连接"
                    onClick={() => void handleDisconnect()}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    断开
                  </Button>
                )}
              </div>

              <form onSubmit={(e) => void handleSaveApiKey(e)} className="flex gap-2">
                <Input
                  type="password"
                  placeholder="输入 DEEPSEEK_API_KEY（sk-...）"
                  value={apiKeyValue}
                  onChange={(e) => setApiKeyValue(e.target.value)}
                  autoFocus
                />
                <Button type="submit" size="sm" disabled={!apiKeyValue.trim() || savingKey}>
                  <KeyRound className="h-3 w-3" />
                  {savingKey ? "保存中..." : "保存"}
                </Button>
              </form>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
