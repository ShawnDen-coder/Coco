import { AlertCircle, CheckCircle2, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ProvidersPaneSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { DEFAULT_PROVIDER_ID } from "@/lib/constants";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type ProviderInfo } from "@/lib/orpc";
import { cn } from "@/lib/utils";

/** Minimal inline DeepSeek brand mark (whale silhouette) — zero external icon dependencies. */
function DeepSeekLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M21.2 7.2c-.7.5-1.5.7-2.2.6.4-.8.5-1.6.3-2.3-.1-.3-.5-.4-.7-.2-.8.7-1.7 1.1-2.6 1.2-1.5-1.1-3.8-1.4-6-.4-2.5 1.1-4.3 3.4-4.9 6.2-.5 2.4.1 4.9 1.7 6.5 1.4 1.4 3.4 2.1 5.6 1.9 3.6-.3 6.6-3 7.5-6.6.3-1.2.3-2.4.1-3.6.9-.6 1.5-1.6 1.7-2.7.1-.4-.2-.8-.5-.6Z"
        fill="currentColor"
        fillOpacity="0.9"
      />
      <circle cx="14.3" cy="11.2" r="1.15" fill="var(--card)" />
      <path
        d="M8.5 15.8c1.5 1 3.6 1.1 5.2.3"
        stroke="var(--card)"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <path
        d="M3.2 8.2c.8.1 1.4.6 1.7 1.4M2.5 11.4c.7-.1 1.4.1 2 .5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
    </svg>
  );
}

export function ProvidersSettingsPane({ onChanged }: { onChanged: () => Promise<void> }) {
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [apiKeyValue, setApiKeyValue] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [editingKey, setEditingKey] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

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
      const list = await run(() => orpc.provider.list(), "加载失败");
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
    if (!trimmed) {
      setFieldError("请输入 DeepSeek API 密钥");
      return;
    }
    if (trimmed.length < 8) {
      setFieldError("密钥长度过短，请检查是否完整复制");
      return;
    }
    setFieldError(null);
    setSavingKey(true);
    try {
      const next = await run(
        () => orpc.provider.setApiKey({ providerId: DEFAULT_PROVIDER_ID, apiKey: trimmed }),
        "保存失败",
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

  const handleConfirmDisconnect = async () => {
    setDisconnecting(true);
    try {
      const next = await run(
        () => orpc.provider.logout({ providerId: DEFAULT_PROVIDER_ID }),
        "断开失败",
      );
      if (next) {
        setProvider(next[0] ?? null);
        setEditingKey(true);
        setDisconnectOpen(false);
        await onChanged();
      }
    } finally {
      setDisconnecting(false);
    }
  };

  const configured = Boolean(provider?.configured);

  return (
    <div className="w-full max-w-[720px] space-y-5 pr-8">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h2 className="text-[18px] font-semibold leading-tight tracking-[-0.02em]">AI 提供方</h2>
          <span
            role="img"
            className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-muted/70 text-muted-foreground"
            title="密钥仅驻留内存，不写入磁盘"
            aria-label="密钥仅驻留内存"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
          </span>
        </div>
        <p className="text-[12px] text-muted-foreground">
          密钥仅注册于当前服务进程内存，不写入磁盘，子进程不会继承。
        </p>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription data-text-selectable>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <ProvidersPaneSkeleton />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-border/70 bg-muted/20">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border/60 bg-background text-[#4D6BFE] dark:text-[#7C93FF]">
                <DeepSeekLogo className="h-5 w-5" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                    {provider?.name ?? "DeepSeek"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium",
                      configured
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {configured && <CheckCircle2 className="h-3 w-3" />}
                    {configured ? "已就绪" : "未配置"}
                  </span>
                  {configured && (
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {provider?.modelCount ?? 0} 个模型
                    </span>
                  )}
                </div>
                <p className="truncate text-[12px] text-muted-foreground">
                  通过 DeepSeek 官方 API 接入对话与推理模型
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {configured && !editingKey && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingKey(true)}
                  className="h-7 gap-1.5 px-2.5 text-[11.5px]"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  更换密钥
                </Button>
              )}
              {configured && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="断开"
                  aria-label="断开 DeepSeek"
                  onClick={() => setDisconnectOpen(true)}
                  className="text-muted-foreground hover:bg-destructive/12 hover:text-destructive"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          </div>

          {editingKey && (
            <form
              onSubmit={(e) => void handleSaveApiKey(e)}
              noValidate
              className="border-t border-border/60 bg-background/40 px-4 py-3.5"
            >
              <Field data-invalid={Boolean(fieldError)}>
                <div className="mb-1.5 flex items-center gap-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                  <FieldLabel
                    htmlFor="deepseek-api-key"
                    className="text-[12px] font-medium text-foreground/90"
                  >
                    DeepSeek API 密钥
                  </FieldLabel>
                </div>
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <Input
                    id="deepseek-api-key"
                    type="password"
                    placeholder="sk-XXXXXXXXXXXX"
                    autoComplete="off"
                    aria-invalid={Boolean(fieldError)}
                    aria-describedby={fieldError ? "deepseek-key-error" : undefined}
                    value={apiKeyValue}
                    onChange={(e) => {
                      setApiKeyValue(e.target.value);
                      if (fieldError) setFieldError(null);
                    }}
                    className="h-9 flex-1 font-mono text-[12px]"
                  />
                  <Button type="submit" size="sm" disabled={savingKey} className="h-9 px-4">
                    {savingKey ? "保存中..." : "保存"}
                  </Button>
                  {configured && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 px-3"
                      onClick={() => {
                        setEditingKey(false);
                        setApiKeyValue("");
                        setFieldError(null);
                      }}
                    >
                      取消
                    </Button>
                  )}
                </div>
                {fieldError && <FieldError id="deepseek-key-error">{fieldError}</FieldError>}
              </Field>
            </form>
          )}
        </section>
      )}

      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title="断开 DeepSeek"
        description="断开后需重新配置 API Key。"
        confirmLabel="断开"
        destructive
        busy={disconnecting}
        onConfirm={handleConfirmDisconnect}
      />
    </div>
  );
}
