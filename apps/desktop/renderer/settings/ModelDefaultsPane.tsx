import { useEffect, useState } from "react";
import { billing, findCurrentModel } from "@/components/chat/ModelBrowser";
import { ProviderIcon } from "@/components/ProviderIcon";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { type ActiveModel, type ModelInfo, orpc } from "@/lib/orpc";

const labels = { chat: "新对话默认模型", title: "对话标题" };
type Purpose = keyof typeof labels;
const choices: Purpose[] = ["chat", "title"];
const localOptions = { chat: "每次手动选择", title: "本地截取首条消息" };

function modelKey(model: ActiveModel | ModelInfo | null) {
  return model ? JSON.stringify([model.provider, model.connectionId, model.modelId]) : "local";
}

function confirmationText(purpose: Purpose, model: ModelInfo | null | undefined) {
  if (purpose === "chat") {
    return model
      ? `只用于新对话。发送消息将使用 ${model.providerName ?? model.provider}（${billing(model)}）。`
      : "新对话需手动选择模型，已有对话不变。";
  }
  return model
    ? `首次回复成功后，将首条消息的前 500 个字符发送给 ${model.providerName ?? model.provider} 生成标题，不含附件或工具结果。该服务可能与对话服务不同，每个新对话额外按量计费一次。`
    : "仅在本地截取首条消息，不再额外调用模型。";
}

function PurposeRow({
  purpose,
  models,
  value,
  disabled,
  onChange,
}: {
  purpose: Purpose;
  models: ModelInfo[];
  value: ActiveModel | null;
  disabled: boolean;
  onChange: (value: ActiveModel | null) => void;
}) {
  const available = purpose === "title" ? models.filter((m) => m.billing === "usage") : models;
  const current = findCurrentModel(available, value);
  const byProvider = new Map<string, [ModelInfo, ...ModelInfo[]]>();
  for (const model of available) {
    const group = byProvider.get(model.provider);
    if (group) group.push(model);
    else byProvider.set(model.provider, [model]);
  }
  const label = labels[purpose];
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
      <span className="text-subheadline">{label}</span>
      <div className="ml-auto flex min-w-0 max-w-full items-center gap-2">
        <Select
          value={modelKey(value)}
          disabled={disabled}
          onValueChange={(key) => {
            if (key === "local") return onChange(null);
            const model = available.find((m) => modelKey(m) === key);
            if (!model || model.unavailableReason) return;
            const level =
              current?.provider === model.provider &&
              model.thinkingLevels.find((l) => l === value?.thinkingLevel);
            onChange({
              provider: model.provider,
              modelId: model.modelId,
              connectionId: model.connectionId,
              thinkingLevel: level || model.thinkingLevels[0],
            });
          }}
        >
          <SelectTrigger size="sm" aria-label={label} className="min-w-0 max-w-60 gap-2">
            {current && <ProviderIcon provider={current.presetId ?? current.provider} />}
            <SelectValue>
              {value ? (current?.label ?? value.modelId) : localOptions[purpose]}
            </SelectValue>
            {value && (!current || current.unavailableReason) && (
              <span className="text-footnote text-destructive">不可用</span>
            )}
          </SelectTrigger>
          <SelectContent align="end" className="max-h-72 max-w-sm">
            <SelectItem value="local">{localOptions[purpose]}</SelectItem>
            {Array.from(byProvider, ([provider, group]) => (
              <SelectGroup key={provider}>
                <SelectLabel className="flex items-center gap-2">
                  <ProviderIcon provider={group[0].presetId ?? provider} />
                  {group[0].providerName ?? provider} · {billing(group[0])}
                </SelectLabel>
                {group.map((model) => (
                  <SelectItem
                    key={modelKey(model)}
                    value={modelKey(model)}
                    disabled={!!model.unavailableReason}
                    title={model.unavailableReason ?? model.modelId}
                  >
                    <span className="max-w-72 truncate">{model.label}</span>
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        {value && current && !current.unavailableReason && current.thinkingLevels.length > 1 && (
          <Select
            disabled={disabled}
            value={value.thinkingLevel}
            onValueChange={(next) => {
              const thinkingLevel = current.thinkingLevels.find((level) => level === next);
              if (thinkingLevel) onChange({ ...value, thinkingLevel });
            }}
          >
            <SelectTrigger size="sm" aria-label={`${label}推理强度`} className="shrink-0 gap-2">
              <SelectValue>{value.thinkingLevel}</SelectValue>
            </SelectTrigger>
            <SelectContent align="end">
              {current.thinkingLevels.map((level) => (
                <SelectItem key={level} value={level}>
                  {level}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  );
}

export function ModelDefaultsPane({
  embedded = false,
  refreshKey = 0,
}: {
  embedded?: boolean;
  refreshKey?: number;
} = {}) {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [defaults, setDefaults] = useState<Record<Purpose, ActiveModel | null>>({
    chat: null,
    title: null,
  });
  const [draft, setDraft] = useState<{ purpose: Purpose; value: ActiveModel | null }>();
  const { loading, busyId, error, setError, runLoad, runMutation } = useAsyncPanel();
  useEffect(() => {
    void refreshKey;
    setDraft(undefined);
    void runLoad(async () => {
      const [catalog, chat, title] = await Promise.all([
        orpc.model.list(),
        orpc.model.getDefault(),
        orpc.model.getTitleModel(),
      ]);
      setModels(catalog.filter((m) => m.configured));
      setDefaults({ chat, title });
    }, "无法读取模型设置。");
  }, [runLoad, refreshKey]);

  function change(purpose: Purpose, value: ActiveModel | null) {
    setError(null);
    const saved = defaults[purpose];
    const unchanged =
      modelKey(saved) === modelKey(value) && saved?.thinkingLevel === value?.thinkingLevel;
    setDraft(unchanged ? undefined : { purpose, value });
  }

  function save(purpose: Purpose, value: ActiveModel | null) {
    void runMutation(
      purpose,
      async () => {
        const saved =
          purpose === "chat"
            ? await orpc.model.setDefault(value)
            : await orpc.model.setTitleModel(
                value ? { model: value, confirmSendingFirstMessage: true } : null,
              );
        setDefaults((prev) => ({ ...prev, [purpose]: saved }));
        setDraft(undefined);
      },
      "无法保存模型设置。",
    );
  }

  if (loading) return <PanelListSkeleton rows={2} />;
  const draftModel = draft && findCurrentModel(models, draft.value);
  return (
    <section
      className={embedded ? "w-full space-y-2" : "w-full"}
      aria-label="模型用途"
      onKeyDown={(event) => {
        if (event.key === "Escape" && draft && !event.defaultPrevented) {
          event.preventDefault();
          if (!busyId) change(draft.purpose, defaults[draft.purpose]);
        }
      }}
    >
      {embedded ? (
        <h3 className="px-1 text-caption font-medium text-muted-foreground">模型用途</h3>
      ) : (
        <h2 className="mb-5 flex min-h-8 items-center text-title font-semibold">模型用途</h2>
      )}
      {error && (
        <p role="alert" className="mb-3 text-subheadline text-destructive">
          {error}
        </p>
      )}
      <div className="coco-surface-card divide-y divide-border rounded-xl">
        {choices.map((purpose) => (
          <div key={purpose}>
            <PurposeRow
              purpose={purpose}
              models={models}
              value={draft?.purpose === purpose ? draft.value : defaults[purpose]}
              disabled={!!busyId || (!!draft && purpose !== draft.purpose)}
              onChange={(value) => change(purpose, value)}
            />
            {draft?.purpose === purpose && (
              <div className="flex flex-wrap items-center justify-end gap-3 px-4 pb-3">
                <p className="min-w-48 flex-1 text-footnote leading-relaxed text-muted-foreground">
                  {confirmationText(purpose, draftModel)}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!!busyId}
                  onClick={() => change(purpose, defaults[purpose])}
                >
                  取消
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    !!busyId || (!!draft.value && (!draftModel || !!draftModel.unavailableReason))
                  }
                  onClick={() => save(purpose, draft.value)}
                >
                  确认使用
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
