import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installFocusModality } from "./lib/focus-modality";
import { installScrollbarPresence } from "./lib/scrollbar-presence";
import { readThemePreference, resolveTheme } from "./lib/theme";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";

if (import.meta.env.DEV) {
  void import("react-grab");
  // Mount the local @openuidev/devtools bundle so dev mode does not depend on blocked CDN scripts.
  void Promise.all([
    import("@openuidev/devtools-browser"),
    import("react"),
    import("react-dom"),
    import("react-dom/client"),
  ]).then(([devtools, React, ReactDOM, ReactDOMClient]) => {
    // @openuidev/devtools@0.3.2 renders its Help modal inside the hidden tray and
    // attaches a capture-phase Escape listener until helpSeen is true, swallowing
    // the app's first Escape press. Seed helpSeen before mounting.
    const configKey = "openui.devtools.config";
    try {
      const saved = localStorage.getItem(configKey);
      const parsed = saved ? JSON.parse(saved) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || !parsed.helpSeen) {
        const next =
          parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? { ...parsed, helpSeen: true }
            : { helpSeen: true };
        localStorage.setItem(configKey, JSON.stringify(next));
      }
    } catch {
      try {
        localStorage.setItem(configKey, JSON.stringify({ helpSeen: true }));
      } catch {
        // Ignore restricted storage environments.
      }
    }
    devtools.mountOpenUIDevtools({
      React,
      ReactDOM,
      ReactDOMClient,
      loadReactLang: () => import("@openuidev/react-lang"),
      props: {
        position: "bottom-right",
        theme: resolveTheme(readThemePreference()),
      },
    });
  });
}

installFocusModality();
installScrollbarPresence();

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root element");
}

const desktop = window.cocoDesktop;
if (!desktop) {
  rootEl.textContent = "无法加载桌面组件，请重新启动 Coco。";
  throw new Error("Missing Electron preload bridge");
}
document.documentElement.dataset.desktop = desktop.platform;
desktop.setThemeOverlay(resolveTheme(readThemePreference()));

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
