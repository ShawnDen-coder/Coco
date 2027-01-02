import { AlertTriangle, Download, Folder, FolderOpen, FolderPlus, HardDrive } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";
import type { VaultInfo } from "../../shared/desktop-api";
import { SettingRow, SettingSection } from "./controls";

interface VaultStatusState {
  dataDir: string;
  hasSecrets: boolean;
  missingFolders: Array<{ folderId: string; name: string; path: string }>;
  missingCliDeps: Array<{
    pluginName: string;
    pluginTitle: string;
    dependencyId: string;
    packageName: string;
    installed: boolean;
  }>;
}

export function VaultSection() {
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [status, setStatus] = useState<VaultStatusState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [vaultInfo, vaultStatus] = await Promise.all([
        window.cocoDesktop.getVaultInfo?.() ?? Promise.resolve(null),
        orpc.vault.status().catch(() => null),
      ]);
      if (vaultInfo) setInfo(vaultInfo);
      if (vaultStatus) setStatus(vaultStatus);
    } catch {
      // Keep section calm if unavailable in restricted contexts.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const currentPath = info?.currentPath || status?.dataDir || "";
  const recentOthers = (info?.recentPaths ?? []).filter((p) => p !== currentPath);

  const handleOpenInExplorer = async () => {
    if (!window.cocoDesktop.openVaultInExplorer) return;
    setFeedback(null);
    const res = await window.cocoDesktop.openVaultInExplorer();
    if (!res.ok) {
      setFeedback({ kind: "error", text: res.message || "无法打开数据目录。" });
    }
  };

  const handleSwitchVault = async (mode: "open" | "create") => {
    if (!window.cocoDesktop.switchVault) return;
    setBusy(mode);
    setFeedback(null);
    try {
      const res = await window.cocoDesktop.switchVault(mode);
      if (!res.ok && !res.cancelled) {
        setFeedback({ kind: "error", text: res.message || "切换数据目录失败。" });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSelectRecent = async (targetPath: string) => {
    if (!window.cocoDesktop.selectRecentVault) return;
    setBusy("recent");
    setFeedback(null);
    try {
      const res = await window.cocoDesktop.selectRecentVault(targetPath);
      if (!res.ok) {
        setFeedback({ kind: "error", text: res.message || "切换数据目录失败。" });
      }
    } finally {
      setBusy(null);
    }
  };

  const handleExportSnapshot = async () => {
    if (!window.cocoDesktop.pickExportDirectory) return;
    setBusy("export");
    setFeedback(null);
    try {
      const destDir = await window.cocoDesktop.pickExportDirectory();
      if (!destDir) return;
      const res = await orpc.vault.exportSnapshot({ destDir });
      setFeedback({
        kind: "ok",
        text: `已导出快照到 ${res.snapshotDir}`,
      });
    } catch (err) {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "导出快照失败，请重试。",
      });
    } finally {
      setBusy(null);
    }
  };

  const hasIssues = Boolean(
    status && (status.missingFolders.length > 0 || status.missingCliDeps.length > 0),
  );

  return (
    <SettingSection title="数据目录">
      <SettingRow
        icon={HardDrive}
        label="当前目录"
        control={
          <div className="flex min-w-0 max-w-full items-center gap-1.5">
            {info?.isEnvOverride && (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-caption text-muted-foreground">
                DATA_DIR
              </span>
            )}
            <code
              data-text-selectable
              title={currentPath}
              className="max-w-[220px] truncate rounded-md bg-muted/60 px-2 py-1 font-mono text-caption text-foreground/85 sm:max-w-[280px]"
            >
              {currentPath || "—"}
            </code>
            {window.cocoDesktop.openVaultInExplorer && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!currentPath || busy !== null}
                onClick={() => void handleOpenInExplorer()}
                className="h-7 gap-1 px-2 text-caption"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                打开
              </Button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-1.5 py-2.5">
        {window.cocoDesktop.switchVault && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null || info?.isEnvOverride}
              onClick={() => void handleSwitchVault("open")}
              className="h-7 gap-1.5 px-2.5 text-caption"
            >
              <Folder className="h-3.5 w-3.5" aria-hidden="true" />
              切换目录…
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null || info?.isEnvOverride}
              onClick={() => void handleSwitchVault("create")}
              className="h-7 gap-1.5 px-2.5 text-caption"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              新建目录…
            </Button>
          </>
        )}
        {window.cocoDesktop.pickExportDirectory && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => void handleExportSnapshot()}
            className="h-7 gap-1.5 px-2.5 text-caption"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            {busy === "export" ? "正在导出…" : "导出快照…"}
          </Button>
        )}
      </div>

      {recentOthers.length > 0 && !info?.isEnvOverride && (
        <div className="space-y-1 py-2">
          <div className="text-caption text-muted-foreground">最近使用</div>
          <div className="flex flex-wrap gap-1.5">
            {recentOthers.slice(0, 4).map((p) => (
              <button
                key={p}
                type="button"
                disabled={busy !== null}
                title={p}
                onClick={() => void handleSelectRecent(p)}
                className="max-w-full truncate rounded-md border border-border/60 bg-background/60 px-2 py-1 font-mono text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer disabled:opacity-55"
              >
                {p}
              </button>
            ))}
          </div>
        </div>
      )}

      {hasIssues && status && (
        <div className="my-2 space-y-1.5 rounded-lg bg-warning/10 px-3 py-2 text-caption text-warning-foreground">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
            <span>本机环境待核对</span>
          </div>
          {status.missingFolders.length > 0 && (
            <p className="truncate">
              失效工作目录 {status.missingFolders.length} 个：
              {status.missingFolders.map((f) => f.name).join("、")}
            </p>
          )}
          {status.missingCliDeps.length > 0 && (
            <p className="truncate">
              待安装插件 CLI {status.missingCliDeps.length} 个：
              {status.missingCliDeps.map((d) => d.packageName).join("、")}
              （可在「扩展」中一键安装）
            </p>
          )}
        </div>
      )}

      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          data-text-selectable
          className={
            feedback.kind === "error"
              ? "my-1.5 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-caption text-destructive [overflow-wrap:anywhere]"
              : "my-1.5 rounded-lg bg-muted/60 px-2.5 py-1.5 text-caption text-foreground/85 [overflow-wrap:anywhere]"
          }
        >
          {feedback.text}
        </p>
      )}

      <p className="py-1.5 text-caption text-muted-foreground">
        凭据（secrets/）与插件 CLI 工具默认不随快照导出；请避免多台设备通过云盘同时打开同一目录。
      </p>
    </SettingSection>
  );
}
