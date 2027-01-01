import { ChevronDown, Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { getErrorMessage } from "@/lib/errors";
import {
  type GatewayPresetDto,
  type GatewayProbeResult,
  orpc,
  type ProviderInfo,
  type SaveGatewayInput,
} from "@/lib/orpc";
import { cn } from "@/lib/utils";

const PROTOCOL_LABELS: Record<SaveGatewayInput["protocol"], string> = {
  "openai-completions": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages",
};

export function GatewayForm({
  preset,
  existing,
  busy,
  onSave,
  onCancel,
}: {
  preset: GatewayPresetDto;
  existing?: ProviderInfo;
  busy: boolean;
  onSave: (input: SaveGatewayInput) => void;
  onCancel: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(existing?.name ?? preset.name);
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? preset.defaultBaseUrl);
  const [protocol, setProtocol] = useState<SaveGatewayInput["protocol"]>(
    existing?.protocol ?? preset.defaultProtocol,
  );
  const [apiKey, setApiKey] = useState("");
  const [keepApiKey, setKeepApiKey] = useState(Boolean(existing?.hasApiKey));
  const [modelsUrl, setModelsUrl] = useState(existing?.modelsUrl ?? "");
  const [allowInsecureHttp, setAllowInsecureHttp] = useState(Boolean(existing?.allowInsecureHttp));
  const [manualModels, setManualModels] = useState(existing?.manualModels ?? "");
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(existing?.modelsUrl || existing?.allowInsecureHttp || existing?.manualModels),
  );
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState<GatewayProbeResult | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ name?: string; baseUrl?: string }>({});
  const [localError, setLocalError] = useState<string | null>(null);

  const pending = busy || probing;

  function buildPayload(verify: boolean): SaveGatewayInput | null {
    const trimmedName = name.trim();
    const trimmedUrl = baseUrl.trim();
    const errors: { name?: string; baseUrl?: string } = {};
    if (!trimmedName) errors.name = "请输入连接名称。";
    if (!trimmedUrl) errors.baseUrl = "请输入网关地址。";
    if (errors.name || errors.baseUrl) {
      setFieldErrors(errors);
      if (errors.name) nameRef.current?.focus();
      else urlRef.current?.focus();
      return null;
    }
    setFieldErrors({});
    setLocalError(null);
    return {
      providerId: existing?.providerId,
      presetId: preset.presetId,
      name: trimmedName,
      baseUrl: trimmedUrl,
      protocol,
      modelsUrl: modelsUrl.trim() || undefined,
      allowInsecureHttp: allowInsecureHttp || undefined,
      apiKey: apiKey.trim() || undefined,
      keepApiKey: apiKey.trim() ? false : keepApiKey,
      manualModels: manualModels.trim() || undefined,
      verify,
    };
  }

  async function handleProbe() {
    if (pending) return;
    const payload = buildPayload(false);
    if (!payload) return;
    setProbing(true);
    setProbeResult(null);
    try {
      const result = await orpc.provider.probeGateway({
        providerId: payload.providerId,
        presetId: payload.presetId,
        baseUrl: payload.baseUrl,
        protocol: payload.protocol,
        modelsUrl: payload.modelsUrl,
        allowInsecureHttp: payload.allowInsecureHttp,
        apiKey: payload.apiKey,
        keepApiKey: payload.keepApiKey,
      });
      setProbeResult(result);
    } catch (err) {
      setLocalError(getErrorMessage(err, "无法连接网关服务，请检查地址或服务状态。"));
    } finally {
      setProbing(false);
    }
  }

  function handleSubmit(verify: boolean) {
    if (pending) return;
    const payload = buildPayload(verify);
    if (!payload) return;
    onSave(payload);
  }

  const canSkipVerify = Boolean(manualModels.trim() || existing);

  return (
    <form
      noValidate
      className="coco-surface-card min-w-0 flex-1 space-y-4 rounded-xl p-4 sm:p-5"
      onSubmit={(e) => {
        e.preventDefault();
        handleSubmit(true);
      }}
    >
      <div className="space-y-4">
        <div>
          <label htmlFor="gw-name" className="block text-subheadline text-foreground/90">
            连接名称
          </label>
          <Input
            ref={nameRef}
            id="gw-name"
            value={name}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? "gw-name-error" : undefined}
            aria-disabled={pending || undefined}
            disabled={pending}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }));
              if (localError) setLocalError(null);
            }}
            placeholder={preset.name}
            className="mt-1.5"
          />
          {fieldErrors.name && (
            <p id="gw-name-error" className="mt-1 text-footnote text-destructive">
              {fieldErrors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="gw-base-url" className="block text-subheadline text-foreground/90">
            网关地址
          </label>
          <Input
            ref={urlRef}
            id="gw-base-url"
            type="url"
            value={baseUrl}
            aria-invalid={Boolean(fieldErrors.baseUrl)}
            aria-describedby={
              fieldErrors.baseUrl || protocol === "anthropic-messages"
                ? "gw-base-url-hint"
                : undefined
            }
            disabled={pending}
            onChange={(e) => {
              setBaseUrl(e.target.value);
              setProbeResult(null);
              if (fieldErrors.baseUrl) setFieldErrors((prev) => ({ ...prev, baseUrl: undefined }));
              if (localError) setLocalError(null);
            }}
            placeholder={preset.defaultBaseUrl || "http://127.0.0.1:8000/v1"}
            autoComplete="off"
            spellCheck={false}
            className="mt-1.5 font-mono"
          />
          {(fieldErrors.baseUrl || protocol === "anthropic-messages") && (
            <p
              id="gw-base-url-hint"
              className={cn(
                "mt-1 text-pretty text-footnote",
                fieldErrors.baseUrl ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {fieldErrors.baseUrl ?? "兼容末尾 /v1"}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="gw-protocol" className="block text-subheadline text-foreground/90">
            接口协议
          </label>
          <div className="mt-1.5">
            <Select
              value={protocol}
              disabled={pending}
              onValueChange={(value) => {
                if (value) {
                  setProtocol(value as SaveGatewayInput["protocol"]);
                  setProbeResult(null);
                }
              }}
            >
              <SelectTrigger id="gw-protocol" aria-label="接口协议" className="w-full">
                <SelectValue>{PROTOCOL_LABELS[protocol]}</SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {preset.protocols.map((item) => (
                  <SelectItem key={item} value={item}>
                    {PROTOCOL_LABELS[item]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="gw-api-key" className="block text-subheadline text-foreground/90">
              API 密钥
            </label>
            {existing?.hasApiKey && keepApiKey && !apiKey && (
              <button
                type="button"
                disabled={pending}
                onClick={() => setKeepApiKey(false)}
                className="cursor-pointer rounded px-1 py-0.5 text-footnote text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                移除已保存密钥
              </button>
            )}
          </div>
          <Input
            id="gw-api-key"
            type="password"
            value={apiKey}
            disabled={pending}
            onChange={(e) => setApiKey(e.target.value)}
            autoComplete="new-password"
            aria-describedby="gw-api-key-hint"
            placeholder={
              existing?.hasApiKey && keepApiKey ? "已保存，留空保持不变" : preset.apiKeyPlaceholder
            }
            className="mt-1.5"
          />
          <p id="gw-api-key-hint" className="mt-1 text-footnote text-muted-foreground">
            本机加密保存。
          </p>
        </div>
      </div>

      <div>
        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-md px-1 text-subheadline text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronDown
            size={15}
            aria-hidden="true"
            className={cn("transition-transform", advancedOpen && "rotate-180")}
          />
          高级设置
        </button>

        {advancedOpen && (
          <div className="mt-3 space-y-4">
            <div>
              <label htmlFor="gw-models-url" className="block text-subheadline text-foreground/90">
                模型列表 URL
              </label>
              <Input
                id="gw-models-url"
                type="url"
                value={modelsUrl}
                disabled={pending}
                onChange={(e) => setModelsUrl(e.target.value)}
                placeholder="留空自动探测 /models"
                autoComplete="off"
                spellCheck={false}
                className="mt-1.5 font-mono"
              />
            </div>

            <div>
              <label
                htmlFor="gw-manual-models"
                className="block text-subheadline text-foreground/90"
              >
                手动模型列表
              </label>
              <textarea
                id="gw-manual-models"
                value={manualModels}
                disabled={pending}
                onChange={(e) => setManualModels(e.target.value)}
                rows={3}
                spellCheck={false}
                placeholder={
                  preset.modelIdHint ? `每行一个，如 ${preset.modelIdHint}` : "每行一个或用逗号分隔"
                }
                className="coco-field-well mt-1.5 block min-h-[76px] w-full resize-none rounded-lg px-3 py-2 font-mono text-subheadline text-foreground placeholder:text-muted-foreground/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-45"
              />
            </div>

            <div className="flex items-start justify-between gap-4 py-1">
              <div className="min-w-0">
                <label
                  htmlFor="gw-insecure-http"
                  className="block text-subheadline text-foreground/90"
                >
                  允许非本机 HTTP
                </label>
                <p className="mt-0.5 text-footnote text-muted-foreground">
                  仅限可信局域网（明文传输）。
                </p>
              </div>
              <Switch
                id="gw-insecure-http"
                size="sm"
                checked={allowInsecureHttp}
                disabled={pending}
                onCheckedChange={setAllowInsecureHttp}
                className="mt-0.5 shrink-0"
              />
            </div>
          </div>
        )}
      </div>

      {(probeResult || localError) && (
        <div role={localError ? "alert" : "status"} data-text-selectable className="text-footnote">
          {localError ? (
            <p className="text-destructive">{localError}</p>
          ) : (
            probeResult && (
              <div className="space-y-0.5 text-foreground">
                <p className="font-medium tabular-nums">
                  已连接，发现 {probeResult.modelCount} 个模型
                </p>
                {probeResult.sampleModels.length > 0 && (
                  <p className="truncate font-mono text-muted-foreground">
                    {probeResult.sampleModels.join("、")}
                  </p>
                )}
              </div>
            )
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={() => void handleProbe()}
          className="mr-auto"
        >
          {probing ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              正在测试…
            </>
          ) : (
            "测试连接"
          )}
        </Button>
        {canSkipVerify && (
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => handleSubmit(false)}
          >
            仅保存
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" disabled={pending}>
          {busy ? "正在保存…" : "验证并保存"}
        </Button>
      </div>
    </form>
  );
}
