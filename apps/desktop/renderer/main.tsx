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
