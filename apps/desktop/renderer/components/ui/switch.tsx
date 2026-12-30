import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "@/lib/utils";

/** Adapted from shadcn base-nova Switch (ReUI ecosystem) matching Coco's neutral chrome. */
function Switch({
  className,
  size = "default",
  ...props
}: SwitchPrimitive.Root.Props & {
  size?: "sm" | "default";
}) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-colors duration-150 outline-none cursor-pointer",
        "data-checked:bg-primary data-unchecked:bg-muted-foreground/28",
        "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "h-[18px] w-[32px] p-[2px]" : "h-[22px] w-[38px] p-[2px]",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-sm transition-transform duration-150",
          "dark:data-checked:bg-[#141416] dark:data-unchecked:bg-white/85",
          size === "sm"
            ? "h-[14px] w-[14px] data-checked:translate-x-[14px] data-unchecked:translate-x-0"
            : "h-[18px] w-[18px] data-checked:translate-x-[16px] data-unchecked:translate-x-0",
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
