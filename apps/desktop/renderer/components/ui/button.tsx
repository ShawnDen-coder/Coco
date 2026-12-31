import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/** Adapted from shadcn base-nova Button (ReUI ecosystem) with Coco's neutral tokens. */
const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-1.5 font-medium whitespace-nowrap select-none",
    "transition-all duration-150 ease-out active:scale-[0.97]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
    "disabled:pointer-events-none disabled:opacity-45 cursor-pointer",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_2px_8px_rgba(0,0,0,0.14)] hover:opacity-90",
        primary:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_2px_8px_rgba(0,0,0,0.14)] hover:opacity-90",
        secondary: "bg-muted text-foreground hover:bg-accent",
        ghost: "bg-transparent text-foreground/85 hover:bg-accent hover:text-foreground",
        destructive:
          "bg-destructive text-destructive-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.22)] hover:brightness-105",
        outline: "coco-glass-card text-foreground hover:bg-accent",
      },
      size: {
        sm: "h-7 px-2.5 text-footnote rounded-lg",
        default: "h-8 px-3.5 text-subheadline rounded-lg",
        md: "h-8 px-3.5 text-subheadline rounded-lg",
        lg: "h-9 px-4 text-body rounded-lg",
        icon: "h-8 w-8 rounded-lg",
        "icon-sm": "h-7 w-7 rounded-md",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export type ButtonProps = ButtonPrimitive.Props & VariantProps<typeof buttonVariants>;

function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
