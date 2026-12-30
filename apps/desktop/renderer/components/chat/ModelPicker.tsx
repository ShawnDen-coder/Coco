import { Popover } from "@base-ui/react/popover";
import { Check, ChevronDown, Settings2, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getErrorMessage } from "@/lib/errors";
import {
  type ActiveModel,
  type ModelInfo,
  orpc,
  type SelectModelInput,
  type ThinkingLevel,
} from "@/lib/orpc";

const levels: Record<ThinkingLevel, string> = {
  off: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
};
const billing = (m: ModelInfo) => (m.billing === "usage" ? "按量付费" : "订阅");
const option =
  "flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-accent disabled:opacity-45 focus-visible:outline-ring";
export function findCurrentModel(models: ModelInfo[], active: ActiveModel | null) {
  return (
    active &&
    models.find(
      (m) =>
        m.provider === active.provider &&
        m.connectionId === active.connectionId &&
        m.modelId === active.modelId,
    )
  );
}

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
  const [query, setQuery] = useState("");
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
    setQuery("");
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
  const choices = models.filter((m) =>
    `${m.provider} ${m.label} ${m.modelId}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Popover.Root open={open} onOpenChange={toggle}>
      <Popover.Trigger
        type="button"
        disabled={disabled}
        aria-label="选择模型"
        title={disabled ? "请先结束运行并处理队列" : (current?.unavailableReason ?? current?.label)}
        className="flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-2 text-xs hover:bg-accent disabled:opacity-45"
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
          <Popover.Popup className="coco-glass-popover max-h-[min(460px,var(--available-height))] w-80 max-w-[90vw] overflow-y-auto rounded-xl p-1.5 shadow-lg">
            <Popover.Title className="sr-only">当前对话模型</Popover.Title>
            {pending || confirmDefault ? (
              <div className="space-y-3 p-2 text-[13px]">
                <p className="font-medium">
                  {pending ? `改用 ${pending.label}？` : `设为新对话默认模型？`}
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
                {models.length >= 6 && (
                  <Input
                    aria-label="搜索模型"
                    placeholder="搜索模型"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                )}
                <div className="max-h-48 overflow-y-auto">
                  {!choices.length && (
                    <p className="p-3 text-xs text-muted-foreground">没有匹配的模型</p>
                  )}
                  {choices.map((m) => (
                    <button
                      key={`${m.provider}:${m.modelId}`}
                      type="button"
                      className={option}
                      disabled={disabled || !!m.unavailableReason}
                      aria-pressed={m === current}
                      onClick={() => choose(m, m === current ? level : undefined)}
                    >
                      <ProviderIcon provider={m.provider} />
                      <span className="min-w-0 flex-1 truncate">{m.label}</span>
                      <span className="text-xs text-muted-foreground">{billing(m)}</span>
                      {m === current && <Check size={14} />}
                    </button>
                  ))}
                </div>
                {current?.unavailableReason && (
                  <p className="px-2 py-1 text-xs text-amber-700 dark:text-amber-400">
                    {current.unavailableReason}
                  </p>
                )}
                {current && current.thinkingLevels.length > 1 && (
                  <div className="mx-1 border-t border-border py-2">
                    <p className="mb-1 px-1 text-xs text-muted-foreground">推理强度</p>
                    <div className="flex flex-wrap gap-1">
                      {current.thinkingLevels.map((l) => (
                        <Button
                          key={l}
                          type="button"
                          size="sm"
                          variant={level === l ? "secondary" : "ghost"}
                          aria-pressed={level === l}
                          disabled={disabled || !!current.unavailableReason}
                          onClick={() => choose(current, l)}
                        >
                          {levels[l]}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="mx-1 border-t border-border" />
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
