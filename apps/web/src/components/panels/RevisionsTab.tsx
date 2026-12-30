import { Blocks, RotateCcw } from "lucide-react";
import { PanelEmptyState } from "@/components/PanelLayout";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { type ExtensionRevisionDto, orpc } from "@/lib/orpc";
import { InsetDivider, StatusDot, type TabData } from "./extension-tab";

const REVISION_STATUS_META: Record<string, { label: string; dot: string }> = {
  draft: { label: "草稿", dot: "bg-zinc-400 dark:bg-zinc-500" },
  active: { label: "已启用", dot: "bg-emerald-500" },
  validated: { label: "已校验", dot: "bg-zinc-400 dark:bg-zinc-500" },
  disabled: { label: "已停用", dot: "bg-zinc-300 dark:bg-zinc-600" },
  invalid: { label: "校验失败", dot: "bg-red-500" },
};

export function RevisionsTab({ panel }: { panel: TabData<ExtensionRevisionDto[]> }) {
  const { data: revisions, loading, busyId, load, runMutation } = panel;
  const handleValidate = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.validate({ extensionId: rev.extensionId, version: rev.version });
        await load();
      },
      "校验扩展失败",
    );

  const handleActivate = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.activate({ extensionId: rev.extensionId, version: rev.version });
        await load();
      },
      "启用扩展失败",
    );

  const handleRollback = (rev: ExtensionRevisionDto) =>
    runMutation(
      `${rev.extensionId}@${rev.version}`,
      async () => {
        await orpc.extension.rollback({ extensionId: rev.extensionId, targetVersion: rev.version });
        await load();
      },
      "回滚扩展失败",
    );

  const handleDisable = (extensionId: string) =>
    runMutation(
      extensionId,
      async () => {
        await orpc.extension.disable({ extensionId });
        await load();
      },
      "停用扩展失败",
    );

  const isInitialRevisionsLoading = loading && revisions.length === 0;

  return isInitialRevisionsLoading ? (
    <PanelListSkeleton rows={3} />
  ) : revisions.length === 0 ? (
    <PanelEmptyState
      icon={Blocks}
      title="暂无声明式扩展版本"
      description="安装或校验扩展包后，可在此启用、停用或回滚至历史版本。"
    />
  ) : (
    <div className="coco-surface-card rounded-2xl py-1">
      {revisions.map((rev, index) => {
        const key = `${rev.extensionId}@${rev.version}`;
        const statusMeta = REVISION_STATUS_META[rev.status] ?? {
          label: rev.status,
          dot: "bg-zinc-400",
        };
        return (
          <div key={key}>
            {index > 0 && <InsetDivider />}
            <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-muted/35">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[13px] font-medium text-foreground">{rev.extensionId}</span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    v{rev.version}
                  </span>
                  <StatusDot dot={statusMeta.dot} label={statusMeta.label} />
                  <span className="rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                    {rev.scope}
                  </span>
                </div>
                {rev.validationErrors.length > 0 && (
                  <div className="text-[12px] text-destructive" data-text-selectable>
                    {rev.validationErrors.join("; ")}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {rev.status === "draft" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === key}
                    onClick={() => void handleValidate(rev)}
                  >
                    校验
                  </Button>
                )}
                {rev.status === "validated" && (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={busyId === key}
                    onClick={() => void handleActivate(rev)}
                  >
                    启用
                  </Button>
                )}
                {rev.status === "disabled" && rev.validationErrors.length === 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === key}
                    onClick={() => void handleRollback(rev)}
                  >
                    <RotateCcw className="h-3 w-3" />
                    回滚
                  </Button>
                )}
                {rev.status === "active" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === rev.extensionId}
                    onClick={() => void handleDisable(rev.extensionId)}
                  >
                    停用
                  </Button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
