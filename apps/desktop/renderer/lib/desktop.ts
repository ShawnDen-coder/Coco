import type { CocoDesktopBridge, DesktopResolvedTheme } from "../../shared/desktop-api";

export type { CocoDesktopBridge, DesktopResolvedTheme };

declare global {
  interface Window {
    cocoDesktop?: CocoDesktopBridge;
  }
}

export function getDesktopBridge(): CocoDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = window.cocoDesktop;
  return candidate?.isDesktop ? candidate : undefined;
}

export function notifyDesktopTheme(theme: DesktopResolvedTheme): void {
  getDesktopBridge()?.setThemeOverlay(theme);
}
