import { ChevronRight } from "lucide-react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Input } from "@/components/ui/input";
import type { GatewayPresetDto, ProviderInfo } from "@/lib/orpc";

// Regional endpoints are distinct Pi connections, but share a single directory entry.
export function providerBrand(provider: ProviderInfo) {
  if (provider.kind === "gateway") return provider.name;
  const id = provider.providerId;
  if (id.startsWith("qwen-token-plan")) return "Qwen";
  if (id.startsWith("xiaomi-token-plan")) return "MiMo";
  if (id === "zai" || id === "zai-coding-cn") return "Z.AI";
  return provider.name;
}

export function providerGroups(providers: ProviderInfo[]) {
  const groups = new Map<string, ProviderInfo[]>();
  for (const provider of providers) {
    if (provider.kind === "gateway") continue;
    const brand = providerBrand(provider);
    const existing = groups.get(brand);
    if (existing) existing.push(provider);
    else groups.set(brand, [provider]);
  }
  return groups;
}

export function ProviderCatalog({
  providers,
  presets = [],
  query,
  onQuery,
  onSelect,
  onSelectPreset,
}: {
  providers: ProviderInfo[];
  presets?: GatewayPresetDto[];
  query: string;
  onQuery: (query: string) => void;
  onSelect: (id: string) => void;
  onSelectPreset?: (presetId: GatewayPresetDto["presetId"]) => void;
}) {
  const builtin = providers.filter((p) => p.kind !== "gateway");
  const brands = providerGroups(builtin);
  const term = query.trim().toLowerCase();
  const rows = Array.from(brands).filter(([brand, variants]) =>
    variants.some((p) =>
      `${brand} ${p.name} ${p.providerId} ${p.subscriptionLogin ?? ""}`
        .toLowerCase()
        .includes(term),
    ),
  );
  const matchingPresets = onSelectPreset
    ? presets.filter((preset) =>
        `${preset.name} ${preset.presetId} ${preset.description}`.toLowerCase().includes(term),
      )
    : [];
  const totalCount = brands.size + (onSelectPreset ? presets.length : 0);
  return (
    <div className="space-y-4">
      {totalCount >= 6 && (
        <Input
          aria-label="搜索 Provider"
          placeholder="搜索 Provider"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
      {!!builtin.length && builtin.every((p) => p.configured) && (
        <p className="text-footnote text-muted-foreground">
          已连接全部官方 Provider，可管理或添加网关。
        </p>
      )}
      {rows.length > 0 && (
        <div className="coco-surface-card divide-y divide-border overflow-hidden rounded-xl">
          {rows.map(([brand, variants]) => {
            const first = variants.find((p) => !p.configured) ?? variants[0];
            if (!first) return null;
            return (
              <button
                key={brand}
                type="button"
                aria-label={brand}
                data-provider={first.providerId}
                className="flex w-full items-center gap-3 px-4 py-3 text-left text-subheadline hover:bg-accent focus-visible:outline-offset-[-3px]"
                onClick={() => onSelect(first.providerId)}
              >
                <ProviderIcon provider={first.providerId} />
                <span className="flex-1">{brand}</span>
                {first.configured && (
                  <span className="text-footnote text-muted-foreground">已连接</span>
                )}
                <ChevronRight size={15} className="text-muted-foreground" />
              </button>
            );
          })}
        </div>
      )}
      {matchingPresets.length > 0 && onSelectPreset && (
        <section className="space-y-1.5 pt-2">
          <h3 className="px-1 text-caption font-medium text-muted-foreground">网关与本地代理</h3>
          <div className="coco-surface-card divide-y divide-border overflow-hidden rounded-xl">
            {matchingPresets.map((preset) => (
              <button
                key={preset.presetId}
                type="button"
                aria-label={preset.name}
                title={preset.description}
                data-gateway-preset={preset.presetId}
                className="flex w-full cursor-pointer items-center gap-3 px-4 py-3 text-left text-subheadline hover:bg-accent focus-visible:outline-offset-[-3px]"
                onClick={() => onSelectPreset(preset.presetId)}
              >
                <ProviderIcon provider={preset.presetId} />
                <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                <ChevronRight size={15} className="shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        </section>
      )}
      {!rows.length && !matchingPresets.length && (
        <p className="py-6 text-center text-subheadline text-muted-foreground">
          没有匹配的 Provider
        </p>
      )}
    </div>
  );
}
