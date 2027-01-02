import {
  AlertTriangle,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";
import type { VaultInfo } from "../../shared/desktop-api";
import { SettingSection } from "./controls";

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

function formatVaultShortName(fullPath: string): string {
  const parts = fullPath.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts.at(-1) || fullPath;
}

export function VaultSection({ onOpenExtensions }: { onOpenExtensions?: () => void }) {
  const [info, setInfo] = useState<VaultInfo | null>(null);
  const [status, setStatus] = useState<VaultStatusState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [vaultInfo, vaultStatus] = await Promise.all([
        window.cocoDesktop.getVaultInfo?.() ?? Promise.resolve(null),
        orpc.vault?.status?.().catch(() => null) ?? Promise.resolve(null),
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
    <div className="space-y-2.5">
      <SettingSection title="数据目录">
        {/* Row 1: Current Vault identity + open/switch actions (wraps cleanly on narrow screens) */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <HardDrive className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="truncate text-subheadline text-foreground/90">当前仓库</span>
                {info?.isEnvOverride && (
                  <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-caption text-muted-foreground">
                    DATA_DIR
                  </span>
                )}
              </div>
              <code
                data-text-selectable
                title={currentPath}
                className="block max-w-full truncate font-mono text-caption text-muted-foreground"
              >
                {currentPath || "—"}
              </code>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {window.cocoDesktop.openVaultInExplorer && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={!currentPath || busy !== null}
                onClick={() => void handleOpenInExplorer()}
                className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
              >
                <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                打开
              </Button>
            )}
            {window.cocoDesktop.switchVault && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null || info?.isEnvOverride}
                title={info?.isEnvOverride ? "由 DATA_DIR 环境变量固定" : "选择后将重启 Coco"}
                onClick={() => void handleSwitchVault("open")}
                className="h-7 gap-1 px-2.5 text-caption"
              >
                <Folder className="h-3.5 w-3.5" aria-hidden="true" />
                切换…
              </Button>
            )}
          </div>
        </div>

        {/* Row 2: Create blank vault / hot snapshot export */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 space-y-0.5">
              <span className="block truncate text-subheadline text-foreground/90">迁移与备份</span>
              <span className="block text-caption text-muted-foreground">
                不含凭据与插件工具 · 切换仓库后会重启
              </span>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {window.cocoDesktop.switchVault && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy !== null || info?.isEnvOverride}
                title={info?.isEnvOverride ? "由 DATA_DIR 环境变量固定" : "新建空目录并重启"}
                onClick={() => void handleSwitchVault("create")}
                className="h-7 gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                新建
              </Button>
            )}
            {window.cocoDesktop.pickExportDirectory && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy !== null}
                onClick={() => void handleExportSnapshot()}
                className="h-7 min-w-[84px] gap-1 px-2.5 text-caption"
              >
                {busy === "export" ? (
                  <>
                    <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                    导出中…
                  </>
                ) : (
                  "导出快照…"
                )}
              </Button>
            )}
          </div>
        </div>
      </SettingSection>

      {/* Secondary details live outside the divide-y container using proximity, not rules */}
      {recentOthers.length > 0 && !info?.isEnvOverride && (
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          <span className="text-caption text-muted-foreground">最近：</span>
          {recentOthers.slice(0, 4).map((p) => (
            <button
              key={p}
              type="button"
              disabled={busy !== null}
              title={`切换并重启到 ${p}`}
              onClick={() => void handleSelectRecent(p)}
              className="inline-flex max-w-[200px] items-center gap-1 rounded-md bg-muted/45 px-2 py-0.5 text-caption text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer disabled:opacity-55"
            >
              <Folder className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate font-mono">{formatVaultShortName(p)}</span>
            </button>
          ))}
        </div>
      )}

      {hasIssues && status && (
        <div className="space-y-1.5 rounded-xl border border-warning/25 bg-warning/10 px-3.5 py-2.5 text-caption text-warning-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
              <span>本机环境待核对</span>
            </div>
            {status.missingCliDeps.length > 0 && onOpenExtensions && (
              <button
                type="button"
                onClick={onOpenExtensions}
                className="rounded-md px-2 py-0.5 text-caption font-medium text-warning-foreground underline-offset-2 hover:bg-warning/20 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
              >
                前往扩展安装
              </button>
            )}
          </div>
          {status.missingFolders.length > 0 && (
            <p className="truncate tabular-nums">
              失效工作目录 {status.missingFolders.length} 个：
              {status.missingFolders.map((f) => f.name).join("、")}
            </p>
          )}
          {status.missingCliDeps.length > 0 && (
            <p className="truncate tabular-nums">
              缺少插件 CLI {status.missingCliDeps.length} 个：
              {status.missingCliDeps.map((d) => d.packageName).join("、")}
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
              ? "rounded-lg bg-destructive/10 px-3 py-2 text-caption text-destructive [overflow-wrap:anywhere]"
              : "rounded-lg bg-muted/50 px-3 py-2 text-caption text-foreground/85 [overflow-wrap:anywhere]"
          }
        >
          {feedback.text}
        </p>
      )}
    </div>
  );
}
