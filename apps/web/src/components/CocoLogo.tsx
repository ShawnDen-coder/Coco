import { BloubBot, type RenderStatus, type StateValue } from "@meowsora/bloub-react";
import { useCallback, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Default Coco mascot configuration sourced from meowsora/bloub (Octopus / Sticker / #15BAA6).
 */
export const COCO_LOGO_PRESET = {
  shape: "octopus",
  color: "#15BAA6",
  material: "sticker",
  expression: "natural",
  view: "up",
  theme: "dark",
  follow: false,
} as const;

export function CocoLogo({
  size = 32,
  state = "idle",
  animated = true,
  className,
  label = "Coco",
}: {
  size?: number;
  state?: StateValue;
  animated?: boolean;
  className?: string;
  label?: string;
}) {
  const [fallback, setFallback] = useState(false);

  const handleRenderStatus = useCallback((status: RenderStatus) => {
    setFallback(status !== "ready");
  }, []);

  return (
    <span
      role="img"
      aria-label={label}
      style={{ width: size, height: size }}
      className={cn("relative inline-flex shrink-0 items-center justify-center", className)}
    >
      {animated && !fallback ? (
        <BloubBot
          {...COCO_LOGO_PRESET}
          size={size}
          state={state}
          onRenderStatus={handleRenderStatus}
          className="block h-full w-full"
        />
      ) : (
        <img
          src="/coco-logo.svg"
          alt=""
          width={size}
          height={size}
          draggable={false}
          className="block h-full w-full select-none object-contain"
        />
      )}
    </span>
  );
}
