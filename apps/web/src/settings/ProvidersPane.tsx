import { AlertCircle, KeyRound, LogOut, ShieldCheck } from "lucide-react";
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
      setFieldError("请输入 API Key");
      return;
    }
    if (trimmed.length < 8) {
      setFieldError("长度过短");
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
    <div className="mx-auto w-full max-w-[min(100%,860px)] space-y-6">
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

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription data-text-selectable>{error}</AlertDescription>
        </Alert>
      )}

      {loading ? (
        <ProvidersPaneSkeleton />
      ) : (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-4 py-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-muted text-[12px] font-semibold text-foreground">
                D
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-medium text-foreground">
                    {provider?.name ?? "DeepSeek"}
                  </span>
                  <span
                    className={cn(
                      "inline-flex h-1.5 w-1.5 rounded-full",
                      configured ? "bg-emerald-500" : "bg-muted-foreground/40",
                    )}
                    title={configured ? "已连接" : "未配置"}
                  />
                  {configured && (
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {provider?.modelCount ?? 0}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {configured && !editingKey && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="更新密钥"
                  aria-label="更新密钥"
                  onClick={() => setEditingKey(true)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <KeyRound className="h-3.5 w-3.5" />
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
            <form onSubmit={(e) => void handleSaveApiKey(e)} noValidate className="pl-9">
              <Field data-invalid={Boolean(fieldError)}>
                <FieldLabel htmlFor="deepseek-api-key" className="sr-only">
                  API Key
                </FieldLabel>
                <div className="flex items-center gap-2">
                  <Input
                    id="deepseek-api-key"
                    type="password"
                    placeholder="sk-..."
                    autoComplete="off"
                    aria-invalid={Boolean(fieldError)}
                    aria-describedby={fieldError ? "deepseek-key-error" : undefined}
                    value={apiKeyValue}
                    onChange={(e) => {
                      setApiKeyValue(e.target.value);
                      if (fieldError) setFieldError(null);
                    }}
                    className="h-8 font-mono text-[12px]"
                  />
                  <Button type="submit" size="sm" disabled={savingKey} className="h-8 px-3">
                    {savingKey ? "..." : "保存"}
                  </Button>
                  {configured && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2.5"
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
