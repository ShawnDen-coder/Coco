import { Popover } from "@base-ui/react/popover";
import { ChevronDown, Settings2, Star, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/errors";
import {
  type ActiveModel,
  type ModelInfo,
  orpc,
  type SelectModelInput,
  type ThinkingLevel,
} from "@/lib/orpc";
import { billing, findCurrentModel, levels, ModelBrowser } from "./ModelBrowser";

const option =
  "flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-accent disabled:opacity-45 focus-visible:outline-ring";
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
  const [pending, setPending] = useState<ModelInfo>();
  const [saving, setSaving] = useState(false);
  const [defaultModel, setDefault] = useState<ActiveModel | null>();
  const [confirmDefault, setConfirmDefault] = useState(false);
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof orpc.model.usage>>>();
  const current = findCurrentModel(models, active);
  const level = current?.thinkingLevels.find((l) => l === active?.thinkingLevel);
  const isDefault =
    !!current &&
    findCurrentModel(models, defaultModel ?? null) === current &&
    defaultModel?.thinkingLevel === level;
  useEffect(() => {
    if (!open) return;
    let live = true;
    void orpc.model
      .getDefault()
      .then((value) => {
        if (live) setDefault(value);
      })
      .catch(() => {
        if (live) setError("无法读取默认模型。");
      });
    return () => {
      live = false;
    };
  }, [open]);
  useEffect(() => {
    setUsage(undefined);
    if (!current || !sessionId || disabled) return;
    let live = true;
    void orpc.model
      .usage({ sessionId })
      .then((value) => {
        if (live) setUsage(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sessionId, disabled, current]);
  function toggle(next: boolean) {
    setOpen(next);
    setConfirmDefault(false);
    setPending(undefined);
    setError("");
    setDefault(undefined);
  }
  function choose(m: ModelInfo, thinkingLevel?: ThinkingLevel) {
    if (disabled || m.unavailableReason || !models.includes(m)) return;
    const changed =
      !!active && (active.connectionId !== m.connectionId || active.provider !== m.provider);
    if (changed && pending !== m) {
      setPending(m);
      return;
    }
    toggle(false);
    void onSelect({
      sessionId,
      provider: m.provider,
      modelId: m.modelId,
      thinkingLevel,
      connectionId: m.connectionId,
      confirmConnectionChange: changed,
    });
  }
  async function saveDefault() {
    if (!isDefault && !confirmDefault) {
      setConfirmDefault(true);
      return;
    }
    setSaving(true);
    try {
      await orpc.model.setDefault(isDefault ? null : active);
      toggle(false);
    } catch (err) {
      setError(getErrorMessage(err, "保存默认模型失败"));
    } finally {
      setSaving(false);
    }
  }
  if (!models.length)
    return (
      <Button type="button" variant="ghost" size="sm" onClick={onManage}>
        <Settings2 />
        连接 AI 提供方
      </Button>
    );
  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        aria-label="选择模型"
        title={disabled ? "请先结束运行并处理队列" : (current?.unavailableReason ?? current?.label)}
        className="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-border px-2.5 text-xs hover:bg-accent disabled:opacity-45"
      >
        {current && <ProviderIcon provider={current.provider} size={14} />}
        <span className="max-w-44 truncate">
          {current?.label ?? (active ? "重新选择模型" : "选择模型")}
          {level && ` · ${levels[level]}`}
        </span>
        {current && (
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {current.unavailableReason ? "不可用" : billing(current)}
          </span>
        )}
        <ChevronDown size={13} className="shrink-0" />
        {usage?.contextPercent != null && (
          <span className="hidden text-[11px] text-muted-foreground tabular-nums lg:inline">
            上下文 {Math.round(usage.contextPercent)}%
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="z-50">
          <Popover.Popup className="coco-glass-popover max-h-[min(520px,var(--available-height))] w-[540px] max-w-[90vw] overflow-y-auto rounded-xl shadow-lg">
            <div className="flex items-center gap-2 border-b border-border px-3 py-2">
              <Popover.Title className="flex-1 text-sm font-semibold">选择模型</Popover.Title>
              <Popover.Close
                aria-label="关闭模型选择"
                className="cursor-pointer rounded-md p-1 text-muted-foreground hover:bg-accent"
              >
                <X size={16} />
              </Popover.Close>
            </div>
            {pending || confirmDefault ? (
              <div className="space-y-3 p-4 text-[13px]">
                <p className="font-medium">
                  {pending
                    ? `改用 ${pending.providerName ?? pending.provider} · ${pending.label}？`
                    : `设为新对话默认模型？`}
                </p>
                <p>
                  {pending
                    ? "下次发送时，必要的对话历史和工具结果会发送给新连接。"
                    : "仅影响之后创建的对话。"}
                  {(pending ?? current)?.billing === "usage"
                    ? "发送消息将按量付费。"
                    : "可能消耗套餐或点数。"}
                </p>
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => {
                      setPending(undefined);
                      setConfirmDefault(false);
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    size="sm"
                    disabled={disabled || saving}
                    onClick={() => (pending ? choose(pending) : void saveDefault())}
                  >
                    {pending ? "确认切换" : "设为默认"}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <ModelBrowser
                  models={models}
                  value={active}
                  onChoose={choose}
                  disabled={disabled}
                />
                <div className="flex items-center justify-between gap-2 border-t border-border p-1.5">
                  {current && !current.unavailableReason && (
                    <button
                      type="button"
                      disabled={defaultModel === undefined || saving}
                      className={option}
                      onClick={() => void saveDefault()}
                    >
                      <Star size={14} />
                      {isDefault ? "取消新对话默认模型" : "设为新对话默认"}
                    </button>
                  )}
                  <button
                    type="button"
                    className={option}
                    onClick={() => {
                      toggle(false);
                      onManage();
                    }}
                  >
                    <Settings2 size={14} />
                    管理 AI 提供方
                  </button>
                </div>
                {usage && usage.tokens.total > 0 && (
                  <p className="border-t border-border px-2 py-2 text-xs text-muted-foreground tabular-nums">
                    本对话已记录 {usage.tokens.total.toLocaleString()} Token
                  </p>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="p-2 text-xs text-destructive">
                {error}
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
