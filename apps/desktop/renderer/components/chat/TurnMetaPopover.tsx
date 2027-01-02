import { Popover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { formatDurationZh } from "@/components/chat/TurnActivity";
import type { TurnMeta } from "@/lib/orpc";

const num = new Intl.NumberFormat("zh-CN");

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatStopReason(reason?: string): string {
  switch (reason) {
    case "stop":
      return "已完成";
    case "length":
      return "达到长度上限";
    case "toolUse":
      return "调用工具";
    case "aborted":
      return "已中断";
    case "error":
      return "出错";
    default:
      return reason ?? "—";
  }
}

export function TurnMetaPopover({ turnMeta }: { turnMeta: TurnMeta }) {
  const usage = turnMeta.usage;
  const hasTiming = Boolean(
    turnMeta.startedAt || turnMeta.endedAt || turnMeta.durationMs !== undefined,
  );
  const cost = usage?.costTotal;

  return (
    <Popover.Root>
      <Popover.Trigger
        type="button"
        aria-label="查看本轮运行配置与统计"
        title="运行配置与统计"
        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={6} className="z-50">
          <Popover.Popup className="coco-glass-popover w-64 rounded-xl p-3 text-footnote shadow-lg tabular-nums">
            <Popover.Title className="font-medium text-foreground">运行配置与统计</Popover.Title>

            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-muted-foreground [&_dd]:truncate [&_dd]:text-right [&_dd]:text-foreground">
              {turnMeta.model && (
                <>
                  <dt>模型</dt>
                  <dd title={`${turnMeta.model.provider}/${turnMeta.model.modelId}`}>
                    {turnMeta.model.modelId}
                  </dd>
                </>
              )}
              {turnMeta.model?.thinkingLevel && (
                <>
                  <dt>推理强度</dt>
                  <dd>{turnMeta.model.thinkingLevel}</dd>
                </>
              )}
              {turnMeta.stopReason && (
                <>
                  <dt>状态</dt>
                  <dd>{formatStopReason(turnMeta.stopReason)}</dd>
                </>
              )}
            </dl>

            {usage && (
              <>
                <p className="mt-3 border-t border-border pt-2 font-medium text-foreground">
                  Token 用量
                </p>
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground [&_dd]:text-right [&_dd]:text-foreground">
                  <dt>输入</dt>
                  <dd>{num.format(usage.input)}</dd>
                  <dt>输出</dt>
                  <dd>
                    {num.format(usage.output)}
                    {usage.reasoning !== undefined && usage.reasoning > 0
                      ? `（推理 ${num.format(usage.reasoning)}）`
                      : ""}
                  </dd>
                  {((usage.cacheRead ?? 0) > 0 || (usage.cacheWrite ?? 0) > 0) && (
                    <>
                      <dt>缓存</dt>
                      <dd>
                        读 {num.format(usage.cacheRead ?? 0)} · 写{" "}
                        {num.format(usage.cacheWrite ?? 0)}
                      </dd>
                    </>
                  )}
                  {turnMeta.outputTokensPerSec !== undefined && (
                    <>
                      <dt>输出速率</dt>
                      <dd>{turnMeta.outputTokensPerSec} tok/s</dd>
                    </>
                  )}
                  {cost !== undefined && cost > 0 && (
                    <>
                      <dt>{usage.costFromProvider ? "费用" : "预估费用"}</dt>
                      <dd>${cost < 0.0001 ? cost.toExponential(1) : cost.toFixed(4)}</dd>
                    </>
                  )}
                </dl>
              </>
            )}

            {hasTiming && (
              <>
                <p className="mt-3 border-t border-border pt-2 font-medium text-foreground">时间</p>
                <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground [&_dd]:text-right [&_dd]:text-foreground">
                  {turnMeta.startedAt && (
                    <>
                      <dt>开始</dt>
                      <dd>{formatClock(turnMeta.startedAt)}</dd>
                    </>
                  )}
                  {turnMeta.endedAt && (
                    <>
                      <dt>结束</dt>
                      <dd>{formatClock(turnMeta.endedAt)}</dd>
                    </>
                  )}
                  {turnMeta.durationMs !== undefined && (
                    <>
                      <dt>用时</dt>
                      <dd>{formatDurationZh(turnMeta.durationMs)}</dd>
                    </>
                  )}
                </dl>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
