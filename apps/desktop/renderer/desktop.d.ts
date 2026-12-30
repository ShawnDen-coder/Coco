import type { CocoDesktopBridge } from "../shared/desktop-api";

declare global {
  interface Window {
    readonly cocoDesktop: CocoDesktopBridge;
  }
}
