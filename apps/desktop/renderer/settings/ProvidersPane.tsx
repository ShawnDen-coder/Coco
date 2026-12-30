import { Menu } from "@base-ui/react/menu";
import { ArrowLeft, Ellipsis, Loader2, Plus, RefreshCw, Unplug } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { PanelListSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAsyncPanel } from "@/hooks/useAsyncPanel";
import { orpc, type ProviderInfo } from "@/lib/orpc";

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
    <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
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
    "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-[13px] outline-none data-highlighted:bg-accent";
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
            <Menu.Item className={item} onClick={refresh}>
              <RefreshCw size={14} />
              刷新模型与余额
            </Menu.Item>
            <Menu.Separator className="mx-1 my-1 border-t border-border" />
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

export function ProvidersSettingsPane({ onChanged }: { onChanged: () => Promise<void> }) {
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [selectedId, select] = useState<string>();
  const [disconnectId, confirmDisconnect] = useState<string>();
  const [key, setKey] = useState("");
  const { loading, error, setError, runLoad, runMutation, busyId } = useAsyncPanel();
  const backButton = useRef<HTMLButtonElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const pane = useRef<HTMLFieldSetElement>(null);
  const scroll = useRef(0);
  const load = useCallback(
    () => runLoad(async () => setProviders(await orpc.provider.list()), "无法读取连接。"),
    [runLoad],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const connected = providers.filter((p) => p.configured);
  const available = providers.filter((p) => !p.configured);
  const firstAvailable = available[0];
  const selected = providers.find((p) => p.providerId === selectedId);
  function back() {
    select(undefined);
    setKey("");
    confirmDisconnect(undefined);
    setError(null);
    requestAnimationFrame(() => {
      if (pane.current?.parentElement) pane.current.parentElement.scrollTop = scroll.current;
      const target = origin.current?.isConnected
        ? origin.current
        : pane.current?.querySelector("button");
      target?.focus({ preventScroll: true });
    });
  }
  function open(id: string, target: HTMLElement) {
    origin.current = target;
    scroll.current = pane.current?.parentElement?.scrollTop ?? 0;
    setError(null);
    setKey("");
    confirmDisconnect(undefined);
    select(id);
    requestAnimationFrame(() => backButton.current?.focus());
  }
  function mutate(id: string, fn: () => Promise<ProviderInfo[]>, returnToList = true) {
    void runMutation(
      id,
      async () => {
        const next = await fn();
        setProviders(next);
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
    <fieldset
      ref={pane}
      className="min-w-0"
      aria-label="AI 提供方"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || (!selected && !disconnectId))
          return;
        event.preventDefault();
        if (!busyId) back();
      }}
    >
      <div className="mb-5 flex min-h-8 items-center gap-2 pr-9">
        {selected && (
          <Button
            ref={backButton}
            variant="ghost"
            size="icon-sm"
            aria-label="返回 AI 提供方"
            disabled={!!busyId}
            onClick={back}
          >
            <ArrowLeft />
          </Button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-[18px] font-semibold leading-6 tracking-tight">
          {selected?.name ?? "AI 提供方"}
        </h2>
        {!selected && firstAvailable && (
          <Button
            variant="secondary"
            size="sm"
            disabled={!!busyId}
            onClick={(e) => open(firstAvailable.providerId, e.currentTarget)}
          >
            <Plus />
            添加提供方
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" className="mb-3 flex items-center gap-2 text-[13px] text-destructive">
          {error}
          {!providers.length && (
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              重试
            </Button>
          )}
        </div>
      )}
      {selected ? (
        <div className="flex flex-col gap-4 sm:flex-row">
          {!selected.configured && available.length > 1 && (
            <div className="flex gap-1 sm:w-36 sm:flex-col">
              {available.map((p) => (
                <Button
                  key={p.providerId}
                  disabled={!!busyId}
                  variant={selected === p ? "secondary" : "ghost"}
                  className="justify-start"
                  onClick={() => {
                    select(p.providerId);
                    setKey("");
                    setError(null);
                  }}
                >
                  <ProviderIcon provider={p.providerId} />
                  {p.name}
                </Button>
              ))}
            </div>
          )}
          <form
            className="coco-surface-card min-w-0 flex-1 rounded-xl p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!key.trim() || busyId) return;
              const apiKey = key.trim();
              setKey("");
              mutate(selected.providerId, () =>
                orpc.provider.setApiKey({ providerId: selected.providerId, apiKey, verify: true }),
              );
            }}
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <ProviderIcon provider={selected.providerId} />
              {selected.name} API · 按量付费
            </div>
            <Balance provider={selected} detail />
            <label className="mt-5 block text-[13px] font-medium" htmlFor="provider-key">
              API 密钥
            </label>
            <Input
              id="provider-key"
              type="password"
              value={key}
              disabled={!!busyId}
              onChange={(e) => setKey(e.target.value)}
              autoComplete="off"
              className="mt-2"
              placeholder={selected.configured ? "输入新密钥以替换现有连接" : "输入 API 密钥"}
            />
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              验证只查询模型和余额，不发送对话。密钥由本机系统加密保存。
              {selected.configured && "更换后，已有对话需要重新确认连接。"}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="ghost" disabled={!!busyId} onClick={back}>
                取消
              </Button>
              <Button type="submit" disabled={!!busyId || !key.trim()}>
                {busyId ? "正在验证…" : "验证并保存"}
              </Button>
            </div>
          </form>
        </div>
      ) : connected.length ? (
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
                      <ProviderIcon provider={id} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium leading-6">{p.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {p.billing === "subscription" ? "订阅" : "API 密钥 · 按量付费"} ·{" "}
                        {p.modelCount ? `${p.modelCount} 个模型` : "暂无可用模型"}
                      </div>
                      <Balance provider={p} />
                      {problem && (
                        <div className="mt-1 text-xs text-amber-700 dark:text-amber-400">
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
                  <div className="mx-4 border-t border-border py-3 text-[13px]">
                    断开 {p.name}？本机密钥将移除，已有对话会保留。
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
      ) : (
        !error && (
          <div className="flex flex-col items-center gap-4 py-12">
            <p className="text-[13px] text-muted-foreground">还没有连接 AI 提供方</p>
            <div className="flex flex-wrap justify-center gap-2">
              {available.map((p) => (
                <Button
                  variant="ghost"
                  className="rounded-full"
                  key={p.providerId}
                  onClick={(e) => open(p.providerId, e.currentTarget)}
                >
                  <ProviderIcon provider={p.providerId} />
                  {p.name}
                </Button>
              ))}
            </div>
          </div>
        )
      )}
    </fieldset>
  );
}
