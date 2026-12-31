import { Input as InputPrimitive } from "@base-ui/react/input";
import type * as React from "react";
import { cn } from "@/lib/utils";

/** Adapted from shadcn base-nova Input keeping Coco's recessed field well. */
function Input({ className, type, ...props }: React.ComponentProps<typeof InputPrimitive>) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "coco-field-well flex h-9 w-full min-w-0 rounded-lg px-3 py-1.5 text-subheadline text-foreground",
        "placeholder:text-muted-foreground/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
        "aria-invalid:ring-2 aria-invalid:ring-destructive/45",
        "disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
