import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** Adapted from ReUI (@reui/badge, base-nova) with Coco's `tone` prop compatibility. */
const badgeVariants = cva(
  [
    "relative inline-flex shrink-0 items-center justify-center w-fit border border-transparent font-medium whitespace-nowrap outline-none transition-shadow",
    "focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*=size-])]:size-3",
  ],
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        outline: "border-border bg-transparent text-foreground",
        secondary: "bg-muted/85 text-muted-foreground border-border",
        info: "bg-muted text-foreground/85 border-border",
        success: "bg-success/14 text-success-foreground border-success/25",
        warning: "bg-warning/14 text-warning-foreground border-warning/30",
        destructive: "bg-destructive/14 text-destructive border-destructive/30",
        "success-light": "border-success/25 bg-success/12 text-success-foreground",
        "warning-light": "border-warning/30 bg-warning/12 text-warning-foreground",
        "destructive-light": "border-destructive/30 bg-destructive/12 text-destructive",
        "info-light": "border-border bg-muted text-foreground/85",
      },
      size: {
        xs: "min-h-4 min-w-4 gap-1 px-1.5 text-caption leading-tight",
        sm: "min-h-4.5 min-w-4.5 gap-1 px-1.5 text-caption leading-tight",
        default: "min-h-5 min-w-5 gap-1 px-2 text-caption",
        lg: "min-h-5.5 min-w-5.5 gap-1.5 px-2.5 text-footnote",
      },
      radius: {
        default: "rounded-md",
        full: "rounded-full",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "default",
      radius: "full",
    },
  },
);

type BadgeTone = "neutral" | "info" | "warning" | "danger" | "success";

const TONE_TO_VARIANT: Record<
  BadgeTone,
  NonNullable<VariantProps<typeof badgeVariants>["variant"]>
> = {
  neutral: "secondary",
  info: "info",
  warning: "warning",
  danger: "destructive",
  success: "success",
};

export interface BadgeProps extends useRender.ComponentProps<"span"> {
  variant?: VariantProps<typeof badgeVariants>["variant"];
  size?: VariantProps<typeof badgeVariants>["size"];
  radius?: VariantProps<typeof badgeVariants>["radius"];
  tone?: BadgeTone;
}

function Badge({ className, variant, size, radius, tone, render, ...props }: BadgeProps) {
  const resolvedVariant = variant ?? (tone ? TONE_TO_VARIANT[tone] : "secondary");
  const defaultProps = {
    "data-slot": "badge",
    className: cn(badgeVariants({ variant: resolvedVariant, size, radius, className })),
  };

  return useRender({
    defaultTagName: "span",
    render,
    props: mergeProps<"span">(defaultProps, props),
  });
}

export { Badge, badgeVariants };
