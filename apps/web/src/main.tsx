import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { getDesktopBridge } from "./lib/desktop";
import { installFocusModality } from "./lib/focus-modality";
import { installScrollbarPresence } from "./lib/scrollbar-presence";
import { readThemePreference, resolveTheme } from "./lib/theme";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";

if (import.meta.env.DEV) {
  void import("react-grab");
}

installFocusModality();
installScrollbarPresence();

const desktop = getDesktopBridge();
if (desktop) {
  document.documentElement.dataset.desktop = desktop.platform;
  desktop.setThemeOverlay(resolveTheme(readThemePreference()));
}

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
