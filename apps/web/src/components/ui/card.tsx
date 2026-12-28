import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("coco-surface-card rounded-2xl text-card-foreground", className)}
      {...props}
    />
  );
}
