import { type ClassValue, clsx } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Without the custom text scale, cn() treats role names as colors.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { text: ["caption", "footnote", "subheadline", "body", "headline", "title"] },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
