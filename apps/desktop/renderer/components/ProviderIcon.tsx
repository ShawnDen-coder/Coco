import { Cpu, Network } from "lucide-react";
import type { SVGProps } from "react";
import { cn } from "@/lib/utils";
import {
  type PiProviderId,
  PROVIDER_ICON_MAP,
  PROVIDER_ICONS,
  type ProviderIconKey,
} from "./providerIconData";

export type { PiProviderId, ProviderIconKey };

export function resolveProviderIconKey(provider: string): ProviderIconKey | null {
  const normalized = provider.trim().toLowerCase();
  if (normalized in PROVIDER_ICON_MAP) {
    return PROVIDER_ICON_MAP[normalized as PiProviderId];
  }
  if (normalized in PROVIDER_ICONS) {
    return normalized as ProviderIconKey;
  }
  return null;
}

export function hasProviderIcon(provider: string): boolean {
  return resolveProviderIconKey(provider) !== null;
}

export interface ProviderIconProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  /** Pi provider ID (e.g. "openai-codex", "deepseek") or icon key (e.g. "openai", "qwen"). */
  provider: PiProviderId | ProviderIconKey | (string & {});
  /** Square icon size matching Lucide's `size` prop. Defaults to `16`. */
  size?: number | string;
}

const GATEWAY_ICON_KEYS = new Set(["gateway", "custom"]);

function isGenericGatewayIcon(provider: string): boolean {
  const normalized = provider.trim().toLowerCase();
  return GATEWAY_ICON_KEYS.has(normalized) || normalized.startsWith("gw-");
}

export function ProviderIcon({
  provider,
  size = 16,
  className,
  "aria-label": ariaLabel,
  ...rest
}: ProviderIconProps) {
  const key = resolveProviderIconKey(provider);

  if (!key) {
    if (isGenericGatewayIcon(provider)) {
      return (
        <Network
          size={size}
          aria-label={ariaLabel}
          aria-hidden={ariaLabel ? undefined : true}
          className={cn("shrink-0", className)}
          {...rest}
        />
      );
    }
    return (
      <Cpu
        size={size}
        aria-label={ariaLabel}
        aria-hidden={ariaLabel ? undefined : true}
        className={cn("shrink-0", className)}
        {...rest}
      />
    );
  }

  const icon = PROVIDER_ICONS[key];
  const isLabeled = Boolean(ariaLabel);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="currentColor"
      fillRule={"fillRule" in icon ? icon.fillRule : undefined}
      role={isLabeled ? "img" : undefined}
      aria-label={ariaLabel}
      aria-hidden={isLabeled ? undefined : true}
      className={cn("shrink-0", className)}
      {...rest}
    >
      {isLabeled ? <title>{ariaLabel ?? icon.title}</title> : null}
      {icon.paths.map((segment) => (
        <path
          key={segment.d}
          d={segment.d}
          transform={"transform" in segment ? segment.transform : undefined}
          fillOpacity={"fillOpacity" in segment ? segment.fillOpacity : undefined}
          clipRule={"clipRule" in segment ? segment.clipRule : undefined}
        />
      ))}
    </svg>
  );
}
