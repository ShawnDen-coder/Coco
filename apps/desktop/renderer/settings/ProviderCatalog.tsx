import { ChevronRight } from "lucide-react";
import { ProviderIcon } from "@/components/ProviderIcon";
import { Input } from "@/components/ui/input";
import type { ProviderInfo } from "@/lib/orpc";

// Regional endpoints are distinct Pi connections, but share a single directory entry.
export function providerBrand(provider: ProviderInfo) {
  const id = provider.providerId;
  if (id.startsWith("qwen-token-plan")) return "Qwen";
  if (id.startsWith("xiaomi-token-plan")) return "MiMo";
  if (id === "zai" || id === "zai-coding-cn") return "Z.AI";
  return provider.name;
}

export function providerGroups(providers: ProviderInfo[]) {
  const groups = new Map<string, ProviderInfo[]>();
  for (const provider of providers) {
    const brand = providerBrand(provider);
    const existing = groups.get(brand);
    if (existing) existing.push(provider);
    else groups.set(brand, [provider]);
  }
  return groups;
}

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
  const brands = providerGroups(providers);
  const term = query.trim().toLowerCase();
  const rows = Array.from(brands).filter(([brand, variants]) =>
    variants.some((p) =>
      `${brand} ${p.name} ${p.providerId} ${p.subscriptionLogin ?? ""}`
        .toLowerCase()
        .includes(term),
    ),
  );
  return (
    <div className="space-y-3">
      {brands.size >= 6 && (
        <Input
          aria-label="搜索 Provider"
          placeholder="搜索 Provider"
          value={query}
          onChange={(event) => onQuery(event.target.value)}
        />
      )}
      {!!providers.length && providers.every((p) => p.configured) && (
        <p className="text-footnote text-muted-foreground">
          已连接全部 Provider，选择一个进行管理。
        </p>
      )}
      {rows.length ? (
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
                <span className="flex-1 font-medium">{brand}</span>
                {first.configured && (
                  <span className="text-footnote text-muted-foreground">已连接</span>
                )}
                <ChevronRight size={15} className="text-muted-foreground" />
              </button>
            );
          })}
        </div>
      ) : (
        <p className="py-6 text-center text-subheadline text-muted-foreground">
          没有匹配的 Provider
        </p>
      )}
    </div>
  );
}
