import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "@/lib/desktop";

/**
 * Custom frameless window controls rendered on Windows/Linux Electron builds so
 * hover states stay inside Coco's neutral graphite palette instead of OS overlay chrome.
 */
export function WindowControls({ withDivider = false }: { withDivider?: boolean }) {
  const desktop = getDesktopBridge();
  const isCustomCaption = Boolean(desktop && desktop.platform !== "darwin");
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!desktop || !isCustomCaption) return;
    let active = true;
    void desktop
      .isWindowMaximized()
      .then((value) => {
        if (active) setMaximized(value);
      })
      .catch(() => {});
    const unsubscribe = desktop.onWindowMaximizedChange((value) => {
      setMaximized(value);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop, isCustomCaption]);

  if (!desktop || !isCustomCaption) return null;

  return (
    <div className="coco-no-drag flex h-full shrink-0 items-center">
      {withDivider && <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />}
      <div className="flex items-center gap-0.5">
        <button
          type="button"
          onClick={() => desktop.minimizeWindow()}
          title="最小化"
          aria-label="最小化窗口"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          <Minus className="h-[14px] w-[14px]" />
        </button>
        <button
          type="button"
          onClick={() => desktop.toggleMaximizeWindow()}
          title={maximized ? "还原" : "最大化"}
          aria-label={maximized ? "还原窗口" : "最大化窗口"}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
        >
          {maximized ? (
            <Copy className="h-[11px] w-[11px] -scale-x-100" style={{ strokeWidth: 2 }} />
          ) : (
            <Square className="h-[11px] w-[11px]" style={{ strokeWidth: 2 }} />
          )}
        </button>
        <button
          type="button"
          onClick={() => desktop.closeWindow()}
          title="关闭"
          aria-label="关闭窗口"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive cursor-pointer"
        >
          <X className="h-[14px] w-[14px]" />
        </button>
      </div>
    </div>
  );
}
