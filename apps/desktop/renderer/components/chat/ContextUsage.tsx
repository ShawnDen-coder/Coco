import { Popover } from "@base-ui/react/popover";
import { useEffect, useState } from "react";
import { orpc } from "@/lib/orpc";

type Usage = Awaited<ReturnType<typeof orpc.model.usage>>;
const count = new Intl.NumberFormat("zh-CN");
function percent(value: number | null | undefined) {
  if (value == null) return "未知";
  if (value > 0 && value < 0.1) return "<0.1%";
  return `${Math.round(value * 10) / 10}%`;
}

export function ContextUsage({ sessionId, running }: { sessionId: string; running: boolean }) {
  const [usage, setUsage] = useState<Usage>();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (running && !open) return;
    let live = true;
    void orpc.model.usage({ sessionId }).then(
      (next) => {
        if (live) setUsage(next);
      },
      () => {
        if (live) setUsage(null);
      },
    );
    return () => {
      live = false;
    };
  }, [sessionId, running, open]);

  const used = usage?.contextPercent;
  const tokens = usage?.tokens;
  const label = percent(used);
  const cache = usage?.cacheHitPercent != null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        type="button"
        openOnHover
        delay={200}
        aria-label={`上下文占用 ${label}`}
        className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          aria-hidden="true"
        >
          <circle
            cx="10"
            cy="10"
            r="7.5"
            opacity="0.35"
            strokeDasharray={used == null ? "3 2" : undefined}
          />
          {used != null && (
            <circle
              cx="10"
              cy="10"
              r="7.5"
              pathLength="100"
              strokeDasharray={`${Math.min(100, Math.max(0, used))} 100`}
              transform="rotate(-90 10 10)"
              className={used >= 90 ? "text-destructive" : "text-foreground"}
            />
          )}
        </svg>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={8} className="z-50">
          <Popover.Popup className="coco-glass-popover w-60 rounded-xl p-3 text-footnote shadow-lg tabular-nums">
            <Popover.Title className="flex justify-between font-medium">
              上下文占用<span>{label}</span>
            </Popover.Title>
            {usage ? (
              <>
                <p className="mt-1 text-muted-foreground">
                  {usage.contextTokens == null ? "未知" : `约 ${count.format(usage.contextTokens)}`}{" "}
                  / {usage.contextWindow == null ? "未知" : count.format(usage.contextWindow)} Token
                </p>
                <p className="mt-3 border-t border-border pt-2 font-medium">会话累计 · Token</p>
                <dl className="mt-2 grid grid-cols-[1fr_auto] gap-y-1.5 text-muted-foreground [&_dd]:text-right [&_dd]:text-foreground">
                  <dt>缓存读取</dt>
                  <dd>{tokens?.cacheRead ? count.format(tokens.cacheRead) : "—"}</dd>
                  <dt>缓存写入</dt>
                  <dd>{tokens?.cacheWrite ? count.format(tokens.cacheWrite) : "—"}</dd>
                  <dt>缓存命中率</dt>
                  <dd>{cache ? percent(usage.cacheHitPercent) : "—"}</dd>
                  <dt>输入（不含缓存）</dt>
                  <dd>{count.format(usage.tokens.input)}</dd>
                  <dt>输出</dt>
                  <dd>{count.format(usage.tokens.output)}</dd>
                </dl>
                {!cache && <p className="mt-2 text-muted-foreground">暂无缓存记录</p>}
              </>
            ) : (
              <p className="mt-2 text-muted-foreground">
                {usage === undefined ? "正在读取…" : "暂时无法读取用量"}
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
