import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { OAuthLoginState } from "@/lib/orpc";
import { isSafeHttpUrl } from "@/lib/utils";

export function OAuthLoginPanel({
  loginState,
  onSubmitInput,
  onSelectOption,
  onCancel,
  onDismiss,
}: {
  loginState: OAuthLoginState;
  onSubmitInput: (value: string) => Promise<void>;
  onSelectOption: (optionId: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [promptInput, setPromptInput] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);

  const safeAuthUrl =
    loginState.authUrl && isSafeHttpUrl(loginState.authUrl) ? loginState.authUrl : null;
  const safeDeviceUri =
    loginState.deviceCode?.verificationUriComplete &&
    isSafeHttpUrl(loginState.deviceCode.verificationUriComplete)
      ? loginState.deviceCode.verificationUriComplete
      : loginState.deviceCode?.verificationUri &&
          isSafeHttpUrl(loginState.deviceCode.verificationUri)
        ? loginState.deviceCode.verificationUri
        : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim()) return;
    await onSubmitInput(promptInput.trim());
    setPromptInput("");
  };

  const handleCopyCode = async (code: string) => {
    await navigator.clipboard?.writeText(code);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1500);
  };

  return (
    <Card className="space-y-2.5 border-sky-500/40 bg-sky-500/5 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-medium">
          {loginState.status === "pending" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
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
          <Button size="sm" variant="outline" onClick={() => void onCancel()}>
            取消
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            关闭
          </Button>
        )}
      </div>

      {loginState.error && <div className="text-red-600 dark:text-red-400">{loginState.error}</div>}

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
                  onClick={() => void onSelectOption(opt.id)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex gap-2">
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
  );
}
