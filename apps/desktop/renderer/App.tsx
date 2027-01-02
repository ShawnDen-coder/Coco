import { AlertCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { ChatView } from "@/components/ChatView";
import { AppBootSkeleton } from "@/components/skeletons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { WindowControls } from "@/components/WindowControls";
import { useCoco } from "@/hooks/useCoco";
import { type AppPreferences, loadAppPreferences, saveAppPreferences } from "@/lib/preferences";
import { loadInstalledWebPlugins } from "@/plugins/runtime";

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
          <h1 className="text-headline font-semibold">{title}</h1>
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
  const [appPrefs, setAppPrefs] = useState(loadAppPreferences);

  useLayoutEffect(() => {
    document.documentElement.dataset.fontSize = appPrefs.fontSize;
  }, [appPrefs.fontSize]);

  function handleChangeAppPrefs(next: AppPreferences) {
    setAppPrefs(next);
    saveAppPreferences(next);
  }

  useEffect(() => {
    if (coco.state.startup !== "ready") return;
    void loadInstalledWebPlugins();
    if (import.meta.env.DEV) {
      return window.cocoDesktop.onPluginsChanged(() => {
        void loadInstalledWebPlugins({ force: true });
      });
    }
  }, [coco.state.startup]);

  if (coco.state.startup === "loading") {
    return (
      <>
        <div className="coco-drag-region fixed inset-x-0 top-0 z-10 flex h-11 items-center justify-end px-3">
          <WindowControls />
        </div>
        <AppBootSkeleton />
      </>
    );
  }

  if (coco.state.startup === "failed") {
    return (
      <StatusScreen
        title="无法打开本地会话"
        message={coco.state.error ?? "请重试或重新启动 Coco。"}
        onRetry={() => void coco.retryConnect()}
      />
    );
  }

  return (
    <ChatView
      appPrefs={appPrefs}
      onChangeAppPrefs={handleChangeAppPrefs}
      state={coco.state}
      folders={coco.folders}
      onSend={coco.send}
      onWithdrawQueued={coco.withdrawQueued}
      onReorderQueued={coco.reorderQueued}
      onUpdateQueued={coco.updateQueued}
      onRemoveQueued={coco.removeQueued}
      onDispatchQueued={coco.dispatchQueued}
      onStop={coco.stop}
      onSelectModel={coco.selectModel}
      onResolveApproval={coco.resolveApproval}
      onSubmitUiAction={coco.submitUiAction}
      onUploadFile={coco.uploadFile}
      onRefresh={coco.refresh}
      onClearError={coco.clearError}
      onCreateSession={coco.createSession}
      onSelectSession={coco.selectSession}
      onRenameSession={coco.renameSession}
      onArchiveSession={coco.archiveSession}
      onPinSession={coco.pinSession}
      onMarkAllRead={coco.markAllRead}
      onCreateFolder={coco.createFolder}
      onRenameFolder={coco.renameFolder}
      onToggleFolderCollapsed={coco.toggleFolderCollapsed}
      onDeleteFolder={coco.deleteFolder}
      onMoveSessionToFolder={coco.moveSessionToFolder}
      onPinMessage={coco.pinMessage}
      onForkSession={coco.forkSession}
      onDeleteSession={coco.deleteSession}
    />
  );
}
