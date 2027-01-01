import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Plug } from "lucide-react";
import { useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Button } from "@/components/ui/button";
import type { ActiveModel, ModelInfo, SelectModelInput, ThinkingLevel } from "@/lib/orpc";
import { findCurrentModel, ModelBrowser } from "./ModelBrowser";

export function ModelPicker({
  sessionId,
  models,
  active,
  onSelect,
  onManage,
  disabled,
}: {
  sessionId: string;
  models: ModelInfo[];
  active: ActiveModel | null;
  onSelect: (selection: SelectModelInput) => Promise<void>;
  onManage: () => void;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<{ model: ModelInfo; level?: ThinkingLevel }>();
  const current = findCurrentModel(models, active);
  const level = current?.thinkingLevels.find((l) => l === active?.thinkingLevel);
  function toggle(next: boolean) {
    setOpen(next);
    setPending(undefined);
  }
  function choose(m: ModelInfo, thinkingLevel?: ThinkingLevel, confirmed = false) {
    if (disabled || m.unavailableReason || !models.includes(m)) return;
    const changed =
      !!active && (active.connectionId !== m.connectionId || active.provider !== m.provider);
    if (changed && !confirmed) {
      setPending({ model: m, level: thinkingLevel });
      return;
    }
    setPending(undefined);
    void onSelect({
      sessionId,
      provider: m.provider,
      modelId: m.modelId,
      thinkingLevel,
      connectionId: m.connectionId,
      confirmConnectionChange: changed,
    });
  }
  if (!models.length)
    return (
      <button
        type="button"
        title="连接 AI 提供方"
        aria-label="连接 AI 提供方"
        onClick={onManage}
        className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground md:h-7 md:w-7"
      >
        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    );
  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        aria-label="选择模型"
        title={disabled ? "请先结束运行并处理队列" : (current?.unavailableReason ?? current?.label)}
        className="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-footnote hover:bg-accent disabled:opacity-45"
      >
        {current && <ProviderIcon provider={current.presetId ?? current.provider} size={14} />}
        <span className="max-w-44 truncate">
          {current?.label ?? (active ? "重新选择模型" : "选择模型")}
          {level && ` · ${level}`}
        </span>
        {current?.unavailableReason && (
          <span className="text-footnote text-destructive">不可用</span>
        )}
        <ChevronDown size={13} className="shrink-0" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="z-50">
          <Popover.Popup className="coco-glass-popover max-h-[min(520px,var(--available-height))] w-[540px] max-w-[90vw] overflow-y-auto rounded-xl shadow-lg">
            <Popover.Title className="sr-only">选择模型</Popover.Title>
            {pending ? (
              <div className="space-y-3 p-4 text-subheadline">
                <p className="font-medium">
                  改用 {pending.model.providerName ?? pending.model.provider} ·{" "}
                  {pending.model.label}？
                </p>
                <p>
                  下次发送时，必要的对话历史、工具结果和附件可能发送给新连接。
                  {pending.model.billing === "usage"
                    ? "发送消息将按量付费。"
                    : pending.model.billing === "gateway"
                      ? "实际计费与路由由该网关的上游配置决定。"
                      : "可能消耗套餐或点数。"}
                </p>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setPending(undefined)}>
                    取消
                  </Button>
                  <Button
                    size="sm"
                    disabled={disabled}
                    onClick={() => choose(pending.model, pending.level, true)}
                  >
                    确认切换
                  </Button>
                </div>
              </div>
            ) : (
              <ModelBrowser models={models} value={active} onChoose={choose} disabled={disabled} />
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
