import { cva, type VariantProps } from "class-variance-authority";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Adapted from ReUI (@reui/frame, base-nova) keeping Coco's neutral luminance ladder. */
const frameVariants = cva(
  [
    "relative flex flex-col bg-muted/45 gap-(--frame-gap) px-(--frame-px) py-(--frame-py) rounded-(--frame-radius)",
    "[--frame-radius:var(--radius-2xl)]",
    "[--frame-gap:--spacing(0.75)] [--frame-px:--spacing(0.75)] [--frame-py:--spacing(0.75)]",
    "[--frame-panel-header-gap:0rem] [--frame-panel-footer-gap:--spacing(1)]",
    "[--frame-panel-bg:var(--color-card)] [--frame-panel-border-color:var(--color-border)] [--frame-border-color:var(--color-border)]",
    "[--frame-panel-radius:calc(var(--frame-radius)-var(--frame-px)-1px)]",
  ],
  {
    variants: {
      variant: {
        default: "border border-[var(--frame-border-color)] bg-clip-padding",
        inverse:
          "[--frame-panel-bg:color-mix(in_srgb,var(--color-muted)_40%,transparent)] border border-[var(--frame-border-color)] bg-background bg-clip-padding",
        ghost: "[--frame-panel-radius:calc(var(--frame-radius)-var(--frame-px))]",
      },
      spacing: {
        xs: "[--frame-panel-px:--spacing(2.5)] [--frame-panel-py:--spacing(2)] [--frame-panel-header-px:--spacing(2.5)] [--frame-panel-header-py:--spacing(1)] [--frame-panel-footer-px:--spacing(2.5)] [--frame-panel-footer-py:--spacing(1)]",
        sm: "[--frame-panel-px:--spacing(3.5)] [--frame-panel-py:--spacing(3)] [--frame-panel-header-px:--spacing(3.5)] [--frame-panel-header-py:--spacing(1.5)] [--frame-panel-footer-px:--spacing(3.5)] [--frame-panel-footer-py:--spacing(1.5)]",
        default:
          "[--frame-panel-px:--spacing(4)] [--frame-panel-py:--spacing(3.5)] [--frame-panel-header-px:--spacing(4)] [--frame-panel-header-py:--spacing(2)] [--frame-panel-footer-px:--spacing(4)] [--frame-panel-footer-py:--spacing(2)]",
        lg: "[--frame-panel-px:--spacing(5)] [--frame-panel-py:--spacing(4.5)] [--frame-panel-header-px:--spacing(5)] [--frame-panel-header-py:--spacing(2.5)] [--frame-panel-footer-px:--spacing(5)] [--frame-panel-footer-py:--spacing(2.5)]",
      },
      stacked: {
        true: [
          "gap-0 *:has-[+[data-slot=frame-panel]]:rounded-b-none",
          "*:[[data-slot=frame-panel]+[data-slot=frame-panel]]:rounded-t-none",
          "*:[[data-slot=frame-panel]+[data-slot=frame-panel]]:border-t-0",
        ],
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      spacing: "default",
      stacked: false,
    },
  },
);

function Frame({
  className,
  variant,
  spacing,
  stacked,
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof frameVariants>) {
  return (
    <div
      className={cn(frameVariants({ variant, spacing, stacked, className }))}
      data-slot="frame"
      data-spacing={spacing}
      {...props}
    />
  );
}

function FramePanel({ className, fit, ...props }: React.ComponentProps<"div"> & { fit?: boolean }) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-(--frame-panel-radius) border border-(--frame-panel-border-color) bg-(--frame-panel-bg) bg-clip-padding shadow-[var(--shadow-card)]",
        !fit && "grow",
        "px-(--frame-panel-px) py-(--frame-panel-py)",
        className,
      )}
      data-slot="frame-panel"
      {...props}
    />
  );
}

function FrameHeader({ className, ...props }: React.ComponentProps<"header">) {
  return (
    <header
      className={cn(
        "flex flex-col gap-(--frame-panel-header-gap) px-(--frame-panel-header-px) py-(--frame-panel-header-py)",
        className,
      )}
      data-slot="frame-panel-header"
      {...props}
    />
  );
}

function FrameTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("text-[13px] font-semibold text-foreground", className)}
      data-slot="frame-panel-title"
      {...props}
    />
  );
}

function FrameDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn("text-[12px] text-muted-foreground", className)}
      data-slot="frame-panel-description"
      {...props}
    />
  );
}

function FrameFooter({ className, ...props }: React.ComponentProps<"footer">) {
  return (
    <footer
      className={cn(
        "flex flex-col gap-(--frame-panel-footer-gap) px-(--frame-panel-footer-px) py-(--frame-panel-footer-py)",
        className,
      )}
      data-slot="frame-panel-footer"
      {...props}
    />
  );
}

export { Frame, FrameDescription, FrameFooter, FrameHeader, FramePanel, FrameTitle, frameVariants };
