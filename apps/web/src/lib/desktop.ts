export type DesktopResolvedTheme = "light" | "dark";

export interface CocoDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  setThemeOverlay: (theme: DesktopResolvedTheme) => void;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  pickDirectory: () => Promise<string | null>;
  relaunchApp: () => void;
}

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
