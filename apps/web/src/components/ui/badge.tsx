import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type BadgeTone = "neutral" | "info" | "warning" | "danger" | "success";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-muted/80 text-muted-foreground border-border",
  info: "bg-muted text-foreground/85 border-border",
  warning: "bg-amber-500/14 text-amber-700 dark:text-amber-300 border-amber-500/30",
  danger: "bg-red-500/14 text-red-700 dark:text-red-300 border-red-500/30",
  success: "bg-emerald-500/14 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
};

export function Badge({ className, tone = "neutral", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium backdrop-blur-md",
        toneClasses[tone],
        className,
      )}
      {...props}
    />
  );
}
