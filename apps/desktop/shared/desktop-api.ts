export type DesktopResolvedTheme = "light" | "dark";

export interface VaultInfo {
  currentPath: string;
  isEnvOverride: boolean;
  recentPaths: string[];
}

export type VaultSwitchResult =
  { ok: true; path: string } | { ok: false; cancelled?: boolean; message?: string };

export interface CocoDesktopBridge {
  readonly platform: string;
  connectRuntime(): void;
  onPluginsChanged: (listener: () => void) => () => void;
  setThemeOverlay: (theme: DesktopResolvedTheme) => void;
  minimizeWindow: () => void;
  toggleMaximizeWindow: () => void;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<boolean>;
  onWindowMaximizedChange: (listener: (maximized: boolean) => void) => () => void;
  pickDirectory: () => Promise<string | null>;
  pickExportDirectory?: () => Promise<string | null>;
  getVaultInfo?: () => Promise<VaultInfo>;
  openVaultInExplorer?: () => Promise<{ ok: boolean; message?: string }>;
  switchVault?: (mode: "open" | "create") => Promise<VaultSwitchResult>;
  selectRecentVault?: (path: string) => Promise<VaultSwitchResult>;
  relaunchApp: () => void;
}
