import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { billing, findCurrentModel, ModelBrowser } from "@/components/chat/ModelBrowser";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { type ActiveModel, type ModelInfo, orpc } from "@/lib/orpc";

const labels = { chat: "新对话默认模型", title: "对话标题" };
type Purpose = keyof typeof labels;
const choices: Purpose[] = ["chat", "title"];
const empty = { chat: "每次手动选择", title: "截取首条消息 · 本地免费" };
const reset = { chat: "清除默认模型", title: "使用本地标题" };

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
  const [editing, setEditing] = useState<Purpose>();
  const [draft, setDraft] = useState<ActiveModel | null>(null);
  const { loading, busyId, error, setError, runLoad, runMutation } = useAsyncPanel();
  useEffect(() => {
    void refreshKey;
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
  const selected = findCurrentModel(models, draft);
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
        setEditing(undefined);
      },
      "无法保存模型设置。",
    );
  }
  if (loading) return <PanelListSkeleton rows={2} />;
  return (
    <section
      className={embedded ? "w-full space-y-2" : "w-full"}
      aria-label="模型用途"
      onKeyDown={(e) => {
        if (e.key === "Escape" && editing) {
          e.preventDefault();
          if (!busyId) setEditing(undefined);
        }
      }}
    >
      {embedded ? (
        <h3 className="px-1 text-[11px] font-medium text-muted-foreground">模型用途</h3>
      ) : (
        <h2 className="mb-5 flex min-h-8 items-center text-[18px] font-semibold tracking-tight">
          模型用途
        </h2>
      )}
      {error && (
        <p role="alert" className="mb-3 text-[13px] text-destructive">
          {error}
        </p>
      )}
      <div className="coco-surface-card divide-y divide-border rounded-xl">
        {choices.map((purpose) => {
          const active = defaults[purpose];
          const m = findCurrentModel(models, active);
          const l = m?.thinkingLevels.find((l) => l === active?.thinkingLevel);
          return (
            <div key={purpose}>
              <div className="flex items-center gap-2 px-4 py-2">
                <button
                  type="button"
                  aria-label={labels[purpose]}
                  aria-expanded={editing === purpose}
                  className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 py-1 text-left"
                  disabled={!!busyId}
                  onClick={() => {
                    setDraft(active);
                    setError(null);
                    setEditing(editing === purpose ? undefined : purpose);
                  }}
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{labels[purpose]}</span>
                    <span className="mt-1 block truncate text-xs text-muted-foreground">
                      {m
                        ? `${m.providerName ?? m.provider} · ${m.label}${l ? ` · ${l}` : ""} · ${m.unavailableReason ? "不可用" : billing(m)}`
                        : active
                          ? `${active.modelId} · 连接不可用`
                          : empty[purpose]}
                    </span>
                  </span>
                  <ChevronRight size={16} className={editing === purpose ? "rotate-90" : ""} />
                </button>
                {active && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!!busyId}
                    onClick={() => save(purpose, null)}
                  >
                    {reset[purpose]}
                  </Button>
                )}
              </div>
              {editing === purpose && (
                <div className="border-t border-border">
                  <ModelBrowser
                    models={
                      purpose === "title" ? models.filter((m) => m.billing === "usage") : models
                    }
                    value={draft}
                    disabled={!!busyId}
                    onChoose={(m, level) =>
                      setDraft({
                        provider: m.provider,
                        modelId: m.modelId,
                        connectionId: m.connectionId,
                        thinkingLevel: level ?? m.thinkingLevels[0],
                      })
                    }
                  />
                  <div className="space-y-3 border-t border-border p-4">
                    <p className="text-xs leading-5 text-muted-foreground">
                      {purpose === "title"
                        ? "首次回复成功后，将首条消息的前 500 个字符发送给所选服务生成标题，可能与对话服务不同。每个新对话额外按量计费一次，不发送附件或工具结果。交互式订阅不用于此任务。"
                        : "只用于新对话，不改变当前对话。发送消息会消耗所选连接的套餐或余额。"}
                    </p>
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={!!busyId}
                        onClick={() => setEditing(undefined)}
                      >
                        取消
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        disabled={!!busyId || !selected || !!selected.unavailableReason}
                        onClick={() => save(purpose, draft)}
                      >
                        确认使用
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
