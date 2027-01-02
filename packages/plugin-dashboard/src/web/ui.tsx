import type { ReactApi } from "./types.js";

export function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

export const MENU_ITEM_CLS =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-footnote text-foreground transition-colors hover:bg-muted cursor-pointer";

export function clampMenu(x: number, y: number, width = 196, height = 280) {
  if (typeof window === "undefined") return { left: x, top: y };
  return {
    left: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
    top: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
  };
}

export function createDashboardUi(React: ReactApi) {
  function FloatingMenu({
    x,
    y,
    width,
    height,
    className,
    onClose,
    children,
  }: {
    x: number;
    y: number;
    width?: number;
    height?: number;
    className?: string;
    onClose: () => void;
    children: React.ReactNode;
  }) {
    const ref = React.useRef<HTMLDivElement | null>(null);
    React.useEffect(() => {
      const onDown = (e: PointerEvent) => {
        if (ref.current && !ref.current.contains(e.target as Node)) onClose();
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") onClose();
      };
      window.addEventListener("pointerdown", onDown);
      window.addEventListener("keydown", onKey);
      window.addEventListener("scroll", onClose, true);
      return () => {
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("keydown", onKey);
        window.removeEventListener("scroll", onClose, true);
      };
    }, [onClose]);

    const pos = clampMenu(x, y, width, height);
    return (
      <div
        ref={ref}
        role="menu"
        style={pos}
        className={cls(
          "coco-glass-popover fixed z-50 rounded-xl p-1 shadow-lg",
          className ?? "w-48",
        )}
      >
        {children}
      </div>
    );
  }

  function Segmented<T extends string>({
    label,
    value,
    options,
    onChange,
    surface = "host",
  }: {
    label: string;
    value: T;
    options: ReadonlyArray<{
      value: T;
      content: React.ReactNode;
      title?: string;
      ariaLabel?: string;
    }>;
    onChange: (next: T) => void;
    surface?: "host" | "hig";
  }) {
    const hig = surface === "hig";
    return (
      <fieldset
        aria-label={label}
        style={hig ? { background: "var(--hig-surface-2)" } : undefined}
        className={cls(
          "m-0 inline-flex items-center gap-0.5 rounded-[10px] border-0 p-0.5",
          !hig && "bg-muted/60",
        )}
      >
        {options.map((opt) => {
          const active = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              aria-pressed={active}
              aria-label={opt.ariaLabel}
              title={opt.title}
              onClick={() => onChange(opt.value)}
              style={
                hig
                  ? active
                    ? {
                        background: "var(--hig-surface)",
                        color: "var(--hig-label)",
                        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.08)",
                      }
                    : { color: "var(--hig-label-2)" }
                  : undefined
              }
              className={cls(
                "inline-flex h-6 items-center justify-center rounded-[8px] px-2 text-caption transition-colors cursor-pointer",
                hig
                  ? "font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--hig-accent)]"
                  : active
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.content}
            </button>
          );
        })}
      </fieldset>
    );
  }

  return { FloatingMenu, Segmented };
}
