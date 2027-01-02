import type { DashboardLayoutPreset, DashboardThemeMode } from "../contract.js";
import type { ReactApi } from "./types.js";

export const LAYOUT_SHORT_LABELS: Record<DashboardLayoutPreset, string> = {
  balanced: "均衡",
  hero: "焦点",
  sidebar_split: "左主",
  magazine: "杂志",
  compact: "紧凑",
};

/**
 * Apple Human Interface Guidelines (HIG) semantic surface and label variables
 * for both Light and Dark appearances. Scoped per-board so a user can preview
 * or lock Light/Dark independently of the surrounding desktop host.
 */
export function getHigThemeVars(resolved: "light" | "dark"): React.CSSProperties {
  if (resolved === "dark") {
    return {
      "--hig-bg": "#000000",
      "--hig-surface": "#1c1c1e",
      "--hig-surface-2": "rgba(118, 118, 128, 0.24)",
      "--hig-hairline": "rgba(255, 255, 255, 0.09)",
      "--hig-label": "#f5f5f7",
      "--hig-label-2": "#a1a1a6",
      "--hig-label-3": "#8e8e93",
      "--hig-accent": "#0a84ff",
      "--hig-success-bg": "rgba(48, 209, 88, 0.18)",
      "--hig-success-fg": "#4ade80",
      "--hig-warn-bg": "rgba(255, 214, 10, 0.18)",
      "--hig-warn-fg": "#facc15",
      "--hig-danger-bg": "rgba(255, 69, 58, 0.18)",
      "--hig-danger-fg": "#ff6b63",
      "--hig-info-bg": "rgba(10, 132, 255, 0.20)",
      "--hig-info-fg": "#66b2ff",
      "--hig-shadow": "inset 0 1px 0 rgba(255, 255, 255, 0.04)",
      colorScheme: "dark",
    } as React.CSSProperties;
  }

  return {
    "--hig-bg": "#f5f5f7",
    "--hig-surface": "#ffffff",
    "--hig-surface-2": "rgba(118, 118, 128, 0.08)",
    "--hig-hairline": "rgba(0, 0, 0, 0.06)",
    "--hig-label": "#1d1d1f",
    "--hig-label-2": "#6e6e73",
    "--hig-label-3": "#86868b",
    "--hig-accent": "#0071e3",
    "--hig-success-bg": "rgba(52, 199, 89, 0.14)",
    "--hig-success-fg": "#1f7a38",
    "--hig-warn-bg": "rgba(255, 159, 10, 0.16)",
    "--hig-warn-fg": "#9a5b00",
    "--hig-danger-bg": "rgba(255, 59, 48, 0.14)",
    "--hig-danger-fg": "#b42318",
    "--hig-info-bg": "rgba(0, 113, 227, 0.12)",
    "--hig-info-fg": "#0058b0",
    "--hig-shadow": "0 1px 2px rgba(0, 0, 0, 0.03), 0 8px 24px -12px rgba(0, 0, 0, 0.08)",
    colorScheme: "light",
  } as React.CSSProperties;
}

function readSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function useResolvedBoardTheme(React: ReactApi, mode: DashboardThemeMode): "light" | "dark" {
  const [sysDark, setSysDark] = React.useState<boolean>(readSystemPrefersDark);

  React.useEffect(() => {
    if (
      mode !== "system" ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSysDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [mode]);

  if (mode === "light") return "light";
  if (mode === "dark") return "dark";
  return sysDark ? "dark" : "light";
}
