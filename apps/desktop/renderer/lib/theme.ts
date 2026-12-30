import { DEFAULT_THEME_COLORS, STORAGE_KEYS } from "@/lib/constants";
import { readStorageString, writeStorageString } from "@/lib/storage";
import type { DesktopResolvedTheme as ResolvedTheme } from "../../shared/desktop-api";

export type ThemePreference = "light" | "dark" | "system";

export function readThemePreference(): ThemePreference {
  const raw = readStorageString(STORAGE_KEYS.theme);
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "dark";
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

function suppressTransitionsDuringSwap(update: () => void): void {
  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    update();
    return;
  }
  const style = document.createElement("style");
  style.appendChild(document.createTextNode("*,*::before,*::after{transition:none !important}"));
  document.head.appendChild(style);
  update();
  // Force reflow so the new theme paints before transitions resume.
  void window.getComputedStyle(document.body).opacity;
  requestAnimationFrame(() => {
    style.remove();
  });
}

export function applyThemePreference(pref: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(pref);
  const root = document.documentElement;
  suppressTransitionsDuringSwap(() => {
    root.dataset.theme = resolved;
    root.classList.toggle("dark", resolved === "dark");
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", DEFAULT_THEME_COLORS[resolved]);
    }
  });
  window.cocoDesktop.setThemeOverlay(resolved);
  writeStorageString(STORAGE_KEYS.theme, pref);
  return resolved;
}
