import type * as React from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "coco-field-well flex min-h-20 w-full rounded-lg px-3 py-2 text-sm text-foreground outline-none",
        "placeholder:text-muted-foreground/75 focus-visible:ring-2 focus-visible:ring-ring/60",
        "aria-invalid:ring-2 aria-invalid:ring-destructive/45",
        "disabled:cursor-not-allowed disabled:opacity-45",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
