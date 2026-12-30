import { useEffect, useState } from "react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Input } from "@/components/ui/input";
import { orpc, type ProviderInfo } from "@/lib/orpc";

export function ProviderCatalog({
  providers,
  query,
  onQuery,
  onSelect,
}: {
  providers: ProviderInfo[];
  query: string;
  onQuery: (query: string) => void;
  onSelect: (id: string) => void;
}) {
  const [pi, setPi] = useState<Awaited<ReturnType<typeof orpc.provider.catalog>>>([]);
  useEffect(() => {
    let live = true;
    void orpc.provider
      .catalog()
      .then((value) => {
        if (live) setPi(value);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const available = providers.filter((p) => !p.configured);
  const matches = (name: string, id: string) =>
    `${name} ${id}`.toLowerCase().includes(query.toLowerCase().trim());
  const rows = (available.length ? available : providers).filter((p) =>
    matches(`${p.name} ${p.subscriptionLogin ?? ""}`, p.providerId),
  );
  const other = pi.filter(
    (p) =>
      !providers.some((row) => row.providerId === p.id) &&
      matches(`${p.name} ${p.oauth ?? ""}`, p.id),
  );
  return (
    <div className="space-y-3">
      {providers.length >= 6 && (
        <Input
          aria-label="搜索 Provider"
          placeholder="搜索 Provider"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
      {!available.length && providers.length > 0 && (
        <p className="text-[13px] text-muted-foreground">
          已连接全部 Provider，可选择一项更换密钥。
        </p>
      )}
      {(["subscription", "usage"] as const).map((billing) => {
        const group = rows.filter((p) => p.billing === billing);
        return (
          group.length > 0 && (
            <div key={billing}>
              <h3 className="mb-2 text-xs font-medium text-muted-foreground">
                {billing === "subscription" ? "订阅套餐" : "按量付费"}
              </h3>
              <div className="coco-surface-card divide-y divide-border rounded-xl px-4">
                {group.map((p) => (
                  <button
                    key={p.providerId}
                    type="button"
                    data-provider={p.providerId}
                    className="flex w-full cursor-pointer items-center gap-2.5 py-2.5 text-left text-sm font-medium hover:bg-muted/50"
                    onClick={() => onSelect(p.providerId)}
                  >
                    <span className="grid size-6 shrink-0 place-items-center">
                      <ProviderIcon provider={p.providerId} />
                    </span>
                    {p.name}
                    <span
                      aria-hidden="true"
                      className="ml-auto text-right text-xs font-normal text-muted-foreground"
                    >
                      {p.configured
                        ? "已连接"
                        : p.browserLogin
                          ? "浏览器登录 / API 密钥"
                          : billing === "subscription"
                            ? "套餐密钥"
                            : "API 密钥"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )
        );
      })}
      {!rows.length && !other.length && (
        <p className="text-sm text-muted-foreground">没有匹配的 Provider</p>
      )}
      {other.length > 0 && (
        <details open={!!query.trim() || undefined}>
          <summary className="cursor-pointer py-2 text-xs text-muted-foreground">
            Pi 支持，Coco 暂未开放（{other.length}）
          </summary>
          {other.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-2 p-2 text-[13px] text-muted-foreground"
            >
              <ProviderIcon provider={p.id} />
              {p.name}
              <span className="ml-auto text-xs">
                {p.subscription
                  ? "订阅登录"
                  : p.oauth
                    ? "OAuth"
                    : p.apiKey
                      ? "API 密钥"
                      : "平台凭证"}
              </span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
