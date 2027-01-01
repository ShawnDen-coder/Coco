import { Check, Search, X, Zap } from "lucide-react";
import { useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import type { ActiveModel, ModelInfo, ThinkingLevel } from "@/lib/orpc";
export const billing = (m: ModelInfo) =>
  m.billing === "usage" ? "按量付费" : m.billing === "gateway" ? "外部网关" : "订阅";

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
  const index = values.indexOf(level);
  const ratio = index / (values.length - 1);
  return (
    <div className="mt-2 flex items-center gap-3 border-t border-border px-1 pt-3">
      <div className="relative h-7 flex-1 rounded-full border border-border bg-muted focus-within:ring-2 focus-within:ring-blue-400">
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
          aria-valuetext={level}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          disabled={disabled}
          onChange={(event) => {
            const next = values[event.currentTarget.valueAsNumber];
            if (next) onChange(next);
          }}
        />
      </div>
      <span className="w-14 text-right text-subheadline font-medium text-blue-600 dark:text-blue-400">
        {level}
      </span>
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
    new Map(
      models.map((m) => [
        m.provider,
        { name: m.providerName ?? m.provider, icon: m.presetId ?? m.provider },
      ]),
    ),
  );
  const id =
    providers.find(([provider]) => provider === selected)?.[0] ??
    current?.provider ??
    models[0]?.provider;
  const providerModels = models.filter((m) => m.provider === id);
  const showSearch = models.length >= 6 || providerModels.length >= 6;
  const term = query.trim().toLowerCase();
  const choices = term
    ? providerModels.filter((m) =>
        `${m.label} ${m.modelId} ${m.providerName ?? m.provider}`.toLowerCase().includes(term),
      )
    : providerModels;
  const visible = current?.provider === id ? current : null;
  const level = visible?.thinkingLevels.find((l) => l === value?.thinkingLevel);
  const groupModel = models.find((m) => m.provider === id);
  if (!groupModel)
    return (
      <p className="p-4 text-body text-muted-foreground">暂无可用模型，请先连接 AI Provider。</p>
    );
  return (
    <div className="grid grid-cols-[32%_minmax(0,1fr)] text-subheadline">
      <div className="max-h-80 space-y-1 overflow-y-auto border-r border-border bg-muted/40 p-2">
        {providers.map(([provider, info]) => (
          <button
            type="button"
            key={provider}
            title={info.name}
            aria-pressed={provider === id}
            onClick={() => {
              setProvider(provider);
              setQuery("");
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2.5 text-left hover:bg-accent aria-pressed:bg-foreground/10"
          >
            <ProviderIcon provider={info.icon} size={17} />
            <span className="truncate">{info.name}</span>
          </button>
        ))}
      </div>
      <div className="min-w-0 p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="truncate font-medium">
            {providers.find(([provider]) => provider === id)?.[1].name}
          </span>
          <span className="shrink-0 text-footnote text-muted-foreground">
            {visible ? "当前连接 · " : ""}
            {billing(groupModel)}
          </span>
        </div>
        {showSearch && (
          <div className="coco-field-well mb-2 flex h-8 items-center gap-1.5 rounded-lg px-2.5">
            <Search size={14} aria-hidden="true" className="shrink-0 text-muted-foreground" />
            <input
              aria-label="搜索模型"
              placeholder="搜索模型名称或 ID"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-subheadline text-foreground outline-none placeholder:text-muted-foreground/75"
            />
            {query && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => setQuery("")}
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <div key={id} className="mt-1 max-h-48 overflow-y-auto">
          {choices.length ? (
            choices.map((m) => (
              <button
                type="button"
                key={m.modelId}
                disabled={disabled || !!m.unavailableReason}
                aria-pressed={m === current}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-left hover:bg-accent aria-pressed:bg-foreground/10 disabled:opacity-45"
                title={m.unavailableReason ?? m.modelId}
                onClick={() =>
                  onChoose(m, level && m.thinkingLevels.includes(level) ? level : undefined)
                }
              >
                <ProviderIcon provider={m.presetId ?? m.provider} />
                <span className="min-w-0 flex-1 truncate">{m.label}</span>
                {m === current && <Check size={15} />}
              </button>
            ))
          ) : (
            <div className="flex flex-col items-center gap-2 py-6 text-center text-footnote text-muted-foreground">
              <span>当前连接下没有匹配「{query.trim()}」的模型</span>
              <button
                type="button"
                onClick={() => setQuery("")}
                className="cursor-pointer rounded-md px-2 py-1 text-foreground hover:bg-accent"
              >
                清除筛选
              </button>
            </div>
          )}
        </div>
        {visible?.unavailableReason && (
          <p className="p-2 text-footnote text-amber-700 dark:text-amber-400">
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
