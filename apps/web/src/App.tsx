import { AlertCircle } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { ChatView } from "@/components/ChatView";
import { CocoLogo } from "@/components/CocoLogo";
import { AppBootSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { WindowControls } from "@/components/WindowControls";
import { useCoco } from "@/hooks/useCoco";
import { getErrorMessage } from "@/lib/errors";
import { loadInstalledWebPlugins } from "@/plugins/runtime";

function LoginScreen({
  onLogin,
  initialError,
}: {
  onLogin: (token: string) => Promise<void>;
  initialError: string | null;
}) {
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = token.trim();
    if (!trimmed) {
      setError("请输入访问口令");
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onLogin(trimmed);
    } catch (err) {
      setError(getErrorMessage(err, "口令错误或连接失败"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="coco-ambient-canvas flex min-h-dvh items-center justify-center p-4">
      <div className="coco-drag-region fixed inset-x-0 top-0 flex h-11 items-center justify-end px-3">
        <WindowControls />
      </div>
      <Card className="coco-glass-sheet w-full max-w-sm rounded-2xl p-6">
        <div className="mb-5 flex items-center gap-3">
          <CocoLogo size={44} />
          <div>
            <h1 className="text-base font-semibold leading-none tracking-[-0.015em]">Coco</h1>
            <p className="mt-1 text-xs text-muted-foreground">输入访问口令进入个人助理</p>
          </div>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
          <Field data-invalid={Boolean(error)}>
            <FieldLabel htmlFor="coco-token-input">访问口令</FieldLabel>
            <Input
              id="coco-token-input"
              type="password"
              placeholder="COCO_ACCESS_TOKEN"
              autoComplete="current-password"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "coco-token-error" : "coco-token-hint"}
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                if (error) setError(null);
              }}
              autoFocus
            />
            {error ? (
              <FieldError id="coco-token-error" data-text-selectable>
                {error}
              </FieldError>
            ) : (
              <FieldDescription id="coco-token-hint">
                口令仅用于签发本地 HttpOnly 会话 Cookie。
              </FieldDescription>
            )}
          </Field>
          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "验证中..." : "进入"}
          </Button>
        </form>
      </Card>
    </div>
  );
}

function StatusScreen({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="coco-ambient-canvas flex min-h-dvh items-center justify-center p-4">
      <div className="coco-drag-region fixed inset-x-0 top-0 flex h-11 items-center justify-end px-3">
        <WindowControls />
      </div>
      <Card className="coco-glass-sheet w-full max-w-sm space-y-4 rounded-2xl p-6">
        <div className="space-y-1.5 text-center">
          <h1 className="text-base font-semibold tracking-[-0.015em]">{title}</h1>
        </div>
        <Alert variant="info">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription data-text-selectable>{message}</AlertDescription>
        </Alert>
        {onRetry && (
          <Button type="button" className="w-full" onClick={onRetry}>
            重试连接
          </Button>
        )}
      </Card>
    </div>
  );
}

export function App() {
  const coco = useCoco();

  useEffect(() => {
    if (!coco.state.authenticated) return;
    void loadInstalledWebPlugins();
  }, [coco.state.authenticated]);

  if (!coco.state.authChecked) {
    return (
      <>
        <div className="coco-drag-region fixed inset-x-0 top-0 z-10 flex h-11 items-center justify-end px-3">
          <WindowControls />
        </div>
        <AppBootSkeleton />
      </>
    );
  }

  if (coco.state.serverUnreachable) {
    return (
      <StatusScreen
        title="无法连接到 Coco 服务"
        message={coco.state.error ?? "请确认后端服务已启动且网络可达。"}
        onRetry={() => void coco.retryConnect()}
      />
    );
  }

  if (!coco.state.authenticated) {
    if (coco.state.authMode === "team") {
      return (
        <StatusScreen
          title="需要企业 SSO 登录"
          message="当前服务运行在团队可信代理模式，请通过公司 SSO 入口访问。"
          onRetry={() => void coco.retryConnect()}
        />
      );
    }
    return <LoginScreen onLogin={coco.login} initialError={coco.state.error} />;
  }

  return (
    <ChatView
      state={coco.state}
      onSend={coco.send}
      onWithdrawQueued={coco.withdrawQueued}
      onDispatchQueued={coco.dispatchQueued}
      onStop={coco.stop}
      onSelectModel={coco.selectModel}
      onResolveApproval={coco.resolveApproval}
      onSubmitUiAction={coco.submitUiAction}
      onUploadFile={coco.uploadFile}
      onRefresh={coco.refresh}
      onClearError={coco.clearError}
      onLogout={coco.logout}
      onCreateSession={coco.createSession}
      onSelectSession={coco.selectSession}
      onRenameSession={coco.renameSession}
      onArchiveSession={coco.archiveSession}
      onPinSession={coco.pinSession}
      onDeleteSession={coco.deleteSession}
    />
  );
}
