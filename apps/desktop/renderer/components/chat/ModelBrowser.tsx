import { Check, Search, Zap } from "lucide-react";
import { useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Input } from "@/components/ui/input";
import type { ActiveModel, ModelInfo, ThinkingLevel } from "@/lib/orpc";
export const levels: Record<ThinkingLevel, string> = {
  off: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
};
export const billing = (m: ModelInfo) => (m.billing === "usage" ? "按量付费" : "订阅");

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

function Reasoning({
  values,
  level,
  onChange,
  disabled,
}: {
  values: ThinkingLevel[];
  level: ThinkingLevel;
  onChange: (value: ThinkingLevel) => void;
  disabled: boolean;
}) {
  const [preview, setPreview] = useState<number>();
  const index = preview ?? values.indexOf(level);
  const displayLevel = values[index] ?? level;
  const ratio = index / (values.length - 1);
  function commit(input: HTMLInputElement) {
    const next = values[input.valueAsNumber];
    setPreview(undefined);
    if (next && next !== level) onChange(next);
  }
  return (
    <div className="mt-2 border-t border-border px-1 pt-3">
      <div className="mb-2 flex items-center gap-2 text-[13px]">
        <Zap size={15} className="text-blue-500" />
        推理强度
        <span className="ml-auto font-medium text-blue-600 dark:text-blue-400">
          {levels[displayLevel]}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {index + 1}/{values.length}
        </span>
      </div>
      <div className="relative h-7 rounded-full border border-border bg-muted focus-within:ring-2 focus-within:ring-blue-400">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-blue-500/25"
          style={{ width: `calc(14px + (100% - 28px) * ${ratio})` }}
        />
        <div className="absolute inset-x-[13px] inset-y-0 flex items-center justify-between">
          {values.map((l) => (
            <span key={l} className="size-1 rounded-full bg-muted-foreground/55" />
          ))}
          <span
            className="absolute grid size-6 -translate-x-1/2 place-items-center rounded-full bg-white text-blue-500 shadow"
            style={{ left: `${ratio * 100}%` }}
          >
            <Zap size={14} fill="currentColor" />
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={values.length - 1}
          step={1}
          value={index}
          aria-label="推理强度"
          aria-valuetext={levels[displayLevel]}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          disabled={disabled}
          onChange={(e) => setPreview(e.target.valueAsNumber)}
          onPointerUp={(e) => commit(e.currentTarget)}
          onPointerCancel={() => setPreview(undefined)}
          onKeyUp={(e) => commit(e.currentTarget)}
        />
      </div>
    </div>
  );
}

export function ModelBrowser({
  models,
  value,
  onChoose,
  disabled = false,
}: {
  models: ModelInfo[];
  value: ActiveModel | null;
  onChoose: (m: ModelInfo, level?: ThinkingLevel) => void;
  disabled?: boolean;
}) {
  const current = findCurrentModel(models, value);
  const [selected, setProvider] = useState<string>();
  const [query, setQuery] = useState("");
  const providers = Array.from(
    new Map(models.map((m) => [m.provider, m.providerName ?? m.provider])),
  );
  const id =
    providers.find(([id]) => id === selected)?.[0] ?? current?.provider ?? models[0]?.provider;
  const choices = models.filter(
    (m) =>
      m.provider === id &&
      `${m.label} ${m.modelId}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const visible = current?.provider === id ? current : null;
  const level = visible?.thinkingLevels.find((l) => l === value?.thinkingLevel);
  const groupModel = models.find((m) => m.provider === id);
  if (!groupModel)
    return (
      <p className="p-4 text-sm text-muted-foreground">暂无可用模型，请先连接 AI Provider。</p>
    );
  return (
    <div className="grid min-h-72 grid-cols-[32%_minmax(0,1fr)] text-[13px]">
      <div className="max-h-80 space-y-1 overflow-y-auto border-r border-border bg-muted/40 p-2">
        {providers.map(([provider, name]) => (
          <button
            type="button"
            key={provider}
            title={name}
            aria-pressed={provider === id}
            onClick={() => {
              setProvider(provider);
              setQuery("");
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-accent aria-pressed:bg-foreground/10 aria-pressed:font-semibold"
          >
            <ProviderIcon provider={provider} size={17} />
            <span className="truncate">{name}</span>
          </button>
        ))}
      </div>
      <div className="min-w-0 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="truncate font-semibold">
            {providers.find(([provider]) => provider === id)?.[1]}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {visible ? "当前连接 · " : ""}
            {billing(groupModel)}
          </span>
        </div>
        <div className="relative">
          <Search
            size={15}
            className="absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            className="h-8 pl-8 text-[13px]"
            aria-label="搜索模型"
            placeholder="搜索模型"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div key={id} className="mt-2 max-h-36 overflow-y-auto">
          {!choices.length && <p className="p-3 text-muted-foreground">没有匹配的模型</p>}
          {choices.map((m) => (
            <button
              type="button"
              key={m.modelId}
              disabled={disabled || !!m.unavailableReason}
              aria-pressed={m === current}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-accent aria-pressed:bg-foreground/10 aria-pressed:font-medium disabled:opacity-45"
              title={m.unavailableReason ?? m.modelId}
              onClick={() => onChoose(m, m === visible ? level : undefined)}
            >
              <ProviderIcon provider={m.provider} />
              <span className="min-w-0 flex-1 truncate">{m.label}</span>
              {m === current && <Check size={15} />}
            </button>
          ))}
        </div>
        {visible?.unavailableReason && (
          <p className="p-2 text-xs text-amber-700 dark:text-amber-400">
            {visible.unavailableReason}
          </p>
        )}
        {visible && level && visible.thinkingLevels.length > 1 && (
          <Reasoning
            key={visible.modelId}
            disabled={disabled || !!visible.unavailableReason}
            values={visible.thinkingLevels}
            level={level}
            onChange={(l) => onChoose(visible, l)}
          />
        )}
      </div>
    </div>
  );
}
