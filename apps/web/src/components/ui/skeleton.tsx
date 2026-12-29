import type * as React from "react";
import { cn } from "@/lib/utils";

/** Adapted from shadcn/ReUI Skeleton primitive using Coco's neutral muted ramp. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted/85", className)}
      {...props}
    />
  );
}

export { Skeleton };
