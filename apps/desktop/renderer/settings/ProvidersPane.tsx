import { Menu } from "@base-ui/react/menu";
import { ArrowLeft, Ellipsis, Loader2, Plus, RefreshCw, Unplug } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { type GatewayPresetDto, orpc, type ProviderInfo } from "@/lib/orpc";
import { GatewayForm } from "./GatewayForm";
import { ModelDefaultsPane } from "./ModelDefaultsPane";
import { ProviderCatalog, providerBrand, providerGroups } from "./ProviderCatalog";

function Balance({ provider, detail = false }: { provider: ProviderInfo; detail?: boolean }) {
  const { balance, balanceError } = provider;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!balance) return;
    const timer = setTimeout(
      () => setNow(Date.now()),
      Math.max(0, balance.observedAt + 300000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [balance]);
  if (!balance?.amounts.length) return null;
  const stale = !!balanceError || now >= balance.observedAt + 300000;
  return (
    <div
      data-text-selectable
      className="mt-1 flex flex-wrap gap-x-3 text-footnote text-muted-foreground tabular-nums"
    >
      {balance.amounts.map((b) => (
        <span key={b.currency}>
          {stale ? "上次余额" : "账户余额"} {b.currency === "CNY" ? "¥" : "US$"}
          {b.total}
          {detail && `（赠金 ${b.granted} · 充值 ${b.toppedUp}）`}
        </span>
      ))}
      <span>
        {new Date(balance.observedAt).toLocaleString(undefined, {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })}{" "}
        更新{stale ? " · 已过期" : ""}
      </span>
    </div>
  );
}

function ProviderActions({
  provider,
  busy,
  refresh,
  disconnect,
}: {
  provider: ProviderInfo;
  busy: boolean;
  refresh: () => void;
  disconnect: () => void;
}) {
  const item =
    "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-subheadline outline-none data-highlighted:bg-accent";
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        disabled={busy}
        aria-label={`管理 ${provider.name}`}
        className="mr-3 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent disabled:opacity-45"
      >
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Ellipsis className="size-4" />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="z-[70]" align="end" sideOffset={4}>
          <Menu.Popup className="coco-glass-popover min-w-40 rounded-xl p-1 shadow-lg">
            {(provider.billing !== "subscription" || provider.accountId) && (
              <>
                <Menu.Item className={item} onClick={refresh}>
                  <RefreshCw size={14} />
                  {provider.kind === "gateway"
                    ? "刷新模型列表"
                    : provider.providerId === "deepseek"
                      ? "刷新模型与余额"
                      : provider.providerId === "openrouter"
                        ? "检查密钥"
                        : "刷新模型"}
                </Menu.Item>
                <Menu.Separator className="mx-1 my-1 border-t border-border" />
              </>
            )}
            <Menu.Item className={`${item} text-destructive`} onClick={disconnect}>
              <Unplug size={14} />
              断开连接
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function useProviderFocus(
  adding: boolean,
  selectedId: string | undefined,
  busyId: string | null | undefined,
) {
  const backButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const pane = useRef<HTMLElement>(null);
  const scroll = useRef(0);
  const returnProvider = useRef<string | undefined>(undefined);
  const returnPreset = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (selectedId) {
      pane.current
        ?.querySelector<HTMLElement>("select, [data-login], input, [data-account]")
        ?.focus();
    } else if (adding) {
      const id = returnProvider.current;
      const preset = returnPreset.current;
      const row = preset
        ? pane.current?.querySelector<HTMLButtonElement>(`[data-gateway-preset="${preset}"]`)
        : id
          ? pane.current?.querySelector<HTMLButtonElement>(`[data-provider="${id}"]`)
          : null;
      (row ?? backButton.current)?.focus();
      returnProvider.current = undefined;
      returnPreset.current = undefined;
    } else if (origin.current && !busyId) {
      if (pane.current?.parentElement) pane.current.parentElement.scrollTop = scroll.current;
      const target = origin.current.isConnected
        ? origin.current
        : pane.current?.querySelector("button");
      target?.focus({ preventScroll: true });
      origin.current = null;
    }
  }, [adding, selectedId, busyId]);
  return { pane, backButton, origin, scroll, returnProvider, returnPreset };
}
export function ProvidersSettingsPane({ onChanged }: { onChanged: () => Promise<void> }) {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [presets, setPresets] = useState<GatewayPresetDto[]>([]);
  const [selectedId, select] = useState<string>();
  const [selectedPresetId, selectPreset] = useState<GatewayPresetDto["presetId"]>();
  const [adding, setAdding] = useState(false);
  const [disconnectId, confirmDisconnect] = useState<string>();
  const [key, setKey] = useState("");
  const [modelsVersion, setModelsVersion] = useState(0);
  const [query, setQuery] = useState("");
  const attempt = useRef<string | null>(null);
  const cancelLogin = useCallback(() => {
    if (attempt.current)
      void orpc.provider.cancelLogin({ attemptId: attempt.current }).catch(() => {});
  }, []);
  useEffect(() => cancelLogin, [cancelLogin]);
  const { loading, error, setError, runLoad, runMutation, busyId } = useAsyncPanel();
  const { pane, backButton, origin, scroll, returnProvider, returnPreset } = useProviderFocus(
    adding,
    selectedId ?? selectedPresetId,
    busyId,
  );
  const load = useCallback(
    () =>
      runLoad(async () => {
        const [list, gatewayPresets] = await Promise.all([
          orpc.provider.list(),
          orpc.provider.presets?.().catch(() => []) ?? Promise.resolve([]),
        ]);
        setProviders(list);
        setPresets(gatewayPresets);
      }, "无法读取连接。"),
    [runLoad],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const connected = providers.filter((p) => p.configured);
  const groups = providerGroups(providers);
  const [accountId, setAccountId] = useState<string>();
  const inCatalog = adding && !selectedId && !selectedPresetId;
  const selected = providers.find((p) => p.providerId === selectedId);
  const selectedPreset = selectedPresetId
    ? presets.find((p) => p.presetId === selectedPresetId)
    : selected?.kind === "gateway"
      ? presets.find((p) => p.presetId === selected.presetId)
      : undefined;
  const variants =
    selected && selected.kind !== "gateway" ? (groups.get(providerBrand(selected)) ?? []) : [];
  const account = selected?.accounts?.find((a) => a.id === selected.accountId);
  const notice = providers.find((p) => p.notice)?.notice;

  function back() {
    setAccountId(undefined);
    setAdding(false);
    select(undefined);
    selectPreset(undefined);
    setKey("");
    confirmDisconnect(undefined);
    setError(null);
  }
  function open(id: string | undefined, target: HTMLElement) {
    setAdding(!id);
    setQuery("");
    origin.current = target;
    scroll.current = pane.current?.parentElement?.scrollTop ?? 0;
    setError(null);
    setKey("");
    confirmDisconnect(undefined);
    selectPreset(undefined);
    select(id);
  }
  function goBack() {
    if (!adding || (!selected && !selectedPresetId)) return back();
    if (selectedPresetId) returnPreset.current = selectedPresetId;
    setKey("");
    setError(null);
    select(undefined);
    selectPreset(undefined);
    setAccountId(undefined);
    returnProvider.current =
      variants.find((p) => !p.configured)?.providerId ?? variants[0]?.providerId;
  }
  function mutate(id: string, fn: () => Promise<ProviderInfo[]>, returnToList = true) {
    void runMutation(
      id,
      async () => {
        const next = await fn();
        setProviders(next);
        setModelsVersion((v) => v + 1);
        if (returnToList) back();
        await onChanged();
      },
      "操作未完成，请重新检查连接。",
    );
  }
  const refresh = (id: string) =>
    mutate(id, () => orpc.provider.refresh({ providerId: id }), false);
  if (loading) return <PanelListSkeleton rows={2} />;
  return (
    <section
      ref={pane}
      className="w-full min-w-0"
      aria-label="AI Provider"
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          (!adding && !selected && !selectedPresetId && !disconnectId)
        )
          return;
        event.preventDefault();
        if (attempt.current) cancelLogin();
        else if (!busyId) goBack();
      }}
    >
      <div className="mb-5 flex min-h-8 items-center gap-2 pr-9">
        {(adding || selected || selectedPresetId) && (
          <Button
            ref={backButton}
            variant="ghost"
            size="icon-sm"
            aria-label={
              adding && (selected || selectedPresetId) ? "返回添加 Provider" : "返回 AI Provider"
            }
            disabled={!!busyId}
            onClick={goBack}
          >
            <ArrowLeft />
          </Button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-title font-semibold">
          {selected
            ? providerBrand(selected)
            : selectedPreset
              ? selectedPreset.name
              : adding
                ? "添加 Provider"
                : "AI Provider"}
        </h2>
        {!selected && !selectedPresetId && !adding && (
          <Button
            variant="secondary"
            size="sm"
            disabled={!!busyId || !providers.length}
            onClick={(e) => open(undefined, e.currentTarget)}
          >
            <Plus />
            添加 Provider
          </Button>
        )}
      </div>
      {notice && (
        <p role="status" className="mb-3 text-subheadline text-amber-700 dark:text-amber-400">
          {notice}
        </p>
      )}
      {error && (
        <div
          role="alert"
          data-text-selectable
          className="mb-3 flex items-center gap-2 text-subheadline text-destructive"
        >
          {error}
          {!providers.length && (
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              重试
            </Button>
          )}
        </div>
      )}
      {inCatalog ? (
        <ProviderCatalog
          providers={providers}
          presets={presets}
          query={query}
          onQuery={setQuery}
          onSelect={(id) => {
            select(id);
            selectPreset(undefined);
            setError(null);
          }}
          onSelectPreset={(presetId) => {
            select(undefined);
            selectPreset(presetId);
            setError(null);
          }}
        />
      ) : selectedPreset && (selectedPresetId || selected?.kind === "gateway") ? (
        <GatewayForm
          key={selected?.providerId ?? selectedPreset.presetId}
          preset={selectedPreset}
          existing={selected?.kind === "gateway" ? selected : undefined}
          busy={Boolean(busyId)}
          onCancel={goBack}
          onSave={(input) =>
            mutate(input.providerId ?? input.presetId, () => orpc.provider.saveGateway(input))
          }
        />
      ) : selected ? (
        <form
          className="coco-surface-card min-w-0 flex-1 rounded-xl p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!key.trim() || busyId) return;
            const apiKey = key.trim();
            mutate(selected.providerId, () =>
              orpc.provider.setApiKey({ providerId: selected.providerId, apiKey, verify: true }),
            );
          }}
        >
          <div className="flex items-center gap-2 text-subheadline text-foreground/90">
            <ProviderIcon provider={selected.providerId} />
            {variants.length > 1 ? (
              <select
                aria-label="套餐与地区"
                disabled={!!busyId}
                value={selected.providerId}
                onChange={(e) => {
                  setKey("");
                  setError(null);
                  select(e.target.value);
                }}
                className="min-w-0 flex-1 rounded-lg border border-border bg-background p-2"
              >
                {variants.map((p) => (
                  <option key={p.providerId} value={p.providerId}>
                    {p.name}
                    {p.configured ? " · 已连接" : ""}
                  </option>
                ))}
              </select>
            ) : selected.accountId ? (
              "ChatGPT 订阅"
            ) : (
              selected.name
            )}
          </div>
          <Balance provider={selected} detail />
          {selected.browserLogin && !selected.configured && (
            <div className="mt-4 space-y-2 border-b border-border pb-4">
              {!!selected.accounts?.length && (
                <select
                  aria-label="ChatGPT 账号"
                  disabled={!!busyId}
                  className="mb-2 block w-full rounded-lg border border-border bg-background p-2 text-subheadline"
                  value={accountId ?? selected.accounts[0]?.id}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  {selected.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                    </option>
                  ))}
                  <option value="">使用其他账号或工作区</option>
                </select>
              )}
              <Button
                data-login
                type="button"
                variant="secondary"
                disabled={!!busyId && !attempt.current}
                onClick={() => {
                  if (attempt.current) {
                    cancelLogin();
                    return;
                  }
                  const attemptId = crypto.randomUUID();
                  attempt.current = attemptId;
                  setKey("");
                  mutate(selected.providerId, () =>
                    (selected.providerId === "openai"
                      ? orpc.provider.loginChatGPT({
                          attemptId,
                          accountId: (accountId ?? selected.accounts?.[0]?.id) || undefined,
                        })
                      : orpc.provider.loginOpenRouter({ attemptId })
                    ).finally(() => {
                      attempt.current = null;
                    }),
                  );
                }}
              >
                {attempt.current
                  ? "取消授权"
                  : selected.providerId === "openai"
                    ? "使用 ChatGPT 登录"
                    : "使用 OpenRouter 登录"}
              </Button>
              <p className="text-footnote text-muted-foreground">
                {selected.providerId === "openai"
                  ? "在浏览器授权 Coco 使用 ChatGPT 套餐。可用模型和额度由账号及工作区决定，不会切换到 API 余额。"
                  : "在浏览器授权生成 API 密钥，使用 OpenRouter 账户余额，不是订阅。也可直接填写已有密钥。"}
              </p>
            </div>
          )}
          {selected.accountId ? (
            <div className="mt-4 space-y-3 text-subheadline">
              <p>{account?.label} 已连接。切换账号或改用 API 密钥前，请先断开连接。</p>
              <Button
                data-account
                type="button"
                disabled={!!busyId}
                variant="secondary"
                onClick={() => refresh(selected.providerId)}
              >
                刷新模型
              </Button>
              <Button type="button" variant="ghost" onClick={back}>
                返回连接列表
              </Button>
              {selected.modelError && <p role="alert">{selected.modelError}</p>}
            </div>
          ) : (
            <>
              {selected.configured && selected.providerId === "openai" && (
                <p className="mt-3 text-footnote text-muted-foreground">
                  要使用 ChatGPT 订阅，请先断开当前 API 密钥连接。
                </p>
              )}
              <label
                className="mt-5 block text-subheadline text-foreground/90"
                htmlFor="provider-key"
              >
                {selected.billing === "subscription" ? "套餐密钥" : "API 密钥"}
              </label>
              <Input
                id="provider-key"
                type="password"
                value={key}
                disabled={!!busyId}
                onChange={(e) => setKey(e.target.value)}
                autoComplete="off"
                className="mt-2"
                placeholder={
                  selected.configured
                    ? "输入新密钥以替换现有连接"
                    : selected.billing === "subscription"
                      ? "输入套餐专用密钥"
                      : "输入 API 密钥"
                }
              />
              <p className="mt-2 text-footnote leading-relaxed text-muted-foreground">
                {selected.providerId === "openai" && "OpenAI API 单独计费，不使用 ChatGPT 套餐。"}
                {selected.providerId === "anthropic" &&
                  "Anthropic API 单独计费，不使用 Claude 订阅。"}
                {selected.billing === "subscription"
                  ? "仅限个人交互使用。保存时不联网验证，模型来自 Pi，实际权限与超额计费由套餐决定。"
                  : selected.browserLogin
                    ? "仅验证密钥，不发送对话。"
                    : `验证只查询模型${selected.providerId === "deepseek" ? "和余额" : ""}，不发送对话。`}
                密钥由本机系统加密保存。
                {selected.configured && "更换后，已有对话需要重新确认连接。"}
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <Button type="button" variant="ghost" disabled={!!busyId} onClick={back}>
                  取消
                </Button>
                <Button type="submit" disabled={!!busyId || !key.trim()}>
                  {selected.billing === "subscription"
                    ? busyId
                      ? "正在保存…"
                      : "保存套餐密钥"
                    : busyId
                      ? "正在验证…"
                      : "验证并保存"}
                </Button>
              </div>
            </>
          )}
        </form>
      ) : connected.length ? (
        <div className="space-y-5">
          <div className="coco-surface-card rounded-xl">
            {connected.map((p, i) => {
              const id = p.providerId;
              const problem = p.unavailableReason ?? p.modelError ?? p.balanceError;
              return (
                <div key={id}>
                  {i > 0 && <div className="mx-4 border-t border-border" />}
                  <div className="flex items-center gap-1 py-1">
                    <button
                      type="button"
                      disabled={!!busyId}
                      className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg px-4 py-2 text-left hover:bg-muted/60"
                      onClick={(e) => open(id, e.currentTarget)}
                    >
                      <span className="grid size-6 shrink-0 place-items-center">
                        <ProviderIcon provider={p.presetId ?? id} />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-subheadline">{p.name}</div>
                        <div className="text-footnote text-muted-foreground tabular-nums">
                          {p.kind === "gateway"
                            ? "外部网关"
                            : p.accountId
                              ? "ChatGPT 订阅"
                              : p.billing === "subscription"
                                ? "套餐密钥"
                                : "API 密钥 · 按量付费"}{" "}
                          · {p.modelCount ? `${p.modelCount} 个模型` : "暂无可用模型"}
                        </div>
                        {p.kind === "gateway" && p.baseUrl && (
                          <div
                            data-text-selectable
                            title={p.baseUrl}
                            className="truncate font-mono text-footnote text-muted-foreground/85"
                          >
                            {p.baseUrl}
                          </div>
                        )}
                        <Balance provider={p} />
                        {problem && (
                          <div
                            data-text-selectable
                            className="mt-1 text-footnote text-warning-foreground"
                          >
                            {problem}
                          </div>
                        )}
                      </div>
                    </button>
                    <ProviderActions
                      provider={p}
                      busy={busyId === id}
                      refresh={() => refresh(id)}
                      disconnect={() => confirmDisconnect(id)}
                    />
                  </div>
                  {disconnectId === id && (
                    <div className="mx-4 border-t border-border py-3 text-subheadline">
                      断开 {p.name}？
                      {p.kind === "gateway"
                        ? "将移除本机保存的网关配置与密钥。"
                        : p.accountId
                          ? "将撤销 ChatGPT 登录并移除本机令牌，保留账号注册信息。"
                          : "本机密钥将移除。"}
                      已有对话会保留。
                      <div className="mt-2 flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!!busyId}
                          onClick={() => confirmDisconnect(undefined)}
                        >
                          取消
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={!!busyId}
                          onClick={() => mutate(id, () => orpc.provider.logout({ providerId: id }))}
                        >
                          确认断开
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <ModelDefaultsPane embedded refreshKey={modelsVersion} />
        </div>
      ) : (
        !error && (
          <div className="flex flex-col items-center gap-5 py-12">
            <p className="text-subheadline text-muted-foreground">还没有连接 AI Provider</p>
            <div className="flex flex-col items-center gap-2.5">
              <div className="flex flex-wrap justify-center gap-2">
                {Array.from(groups)
                  .slice(0, 5)
                  .map(([brand, variants]) => {
                    const first = variants[0];
                    return (
                      first && (
                        <Button
                          variant="ghost"
                          className="rounded-full"
                          key={brand}
                          onClick={(e) => open(first.providerId, e.currentTarget)}
                        >
                          <ProviderIcon provider={first.providerId} />
                          {brand}
                        </Button>
                      )
                    );
                  })}
              </div>
              {presets.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {presets.map((preset) => (
                    <Button
                      variant="ghost"
                      className="rounded-full"
                      key={preset.presetId}
                      onClick={(e) => {
                        origin.current = e.currentTarget;
                        scroll.current = pane.current?.parentElement?.scrollTop ?? 0;
                        setAdding(true);
                        setError(null);
                        select(undefined);
                        selectPreset(preset.presetId);
                      }}
                    >
                      <ProviderIcon provider={preset.presetId} />
                      {preset.name}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )
      )}
    </section>
  );
}
