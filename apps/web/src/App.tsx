import { type FormEvent, useEffect, useState } from "react";
import { ChatView } from "@/components/ChatView";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
    if (!token.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onLogin(token.trim());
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
      <Card className="coco-glass-sheet w-full max-w-sm rounded-3xl p-6">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-sm font-semibold text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]">
            C
          </div>
          <div>
            <h1 className="text-base font-semibold leading-none tracking-[-0.015em]">Coco</h1>
            <p className="mt-1 text-xs text-muted-foreground">输入访问口令进入个人助理</p>
          </div>
        </div>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <Input
            type="password"
            placeholder="COCO_ACCESS_TOKEN"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoFocus
          />
          {error && <p className="text-xs text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={!token.trim() || submitting}>
            {submitting ? "验证中..." : "进入"}
          </Button>
        </form>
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
      <div className="coco-ambient-canvas flex min-h-dvh items-center justify-center text-sm text-muted-foreground">
        <div className="coco-drag-region fixed inset-x-0 top-0 flex h-11 items-center justify-end px-3">
          <WindowControls />
        </div>
        正在连接 Coco...
      </div>
    );
  }

  if (!coco.state.authenticated) {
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
