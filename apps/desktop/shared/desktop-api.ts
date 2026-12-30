export type DesktopResolvedTheme = "light" | "dark";

export interface CocoDesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  connectRuntime(): void;
  setThemeOverlay: (theme: DesktopResolvedTheme) => void;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  pickDirectory: () => Promise<string | null>;
  relaunchApp: () => void;
}
