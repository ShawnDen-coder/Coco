import type { DashboardCardKind } from "../contract.js";
import { createDashboardIcons } from "./icons.js";
import type { ReactApi } from "./types.js";

function cls(...names: Array<string | false | null | undefined>) {
  return names.filter(Boolean).join(" ");
}

export function createFolderGlyphs(React: ReactApi) {
  const icons = createDashboardIcons(React);

  function kindIcon(kind: DashboardCardKind) {
    if (kind === "metric") return <icons.Activity size={11} />;
    if (kind === "prompt") return <icons.Terminal size={11} />;
    if (kind === "openui") return <icons.Sparkles size={11} />;
    return <icons.FileText size={11} />;
  }

  function CurvedFolderGraphic({
    active = false,
    kinds = [],
    sheetCount = 0,
  }: {
    active?: boolean;
    kinds?: readonly DashboardCardKind[];
    sheetCount?: number;
  }) {
    const uniqueKinds = [...new Set(kinds)].slice(0, 3);
    const visibleSheets = Math.min(3, Math.max(0, sheetCount));

    return (
      <div aria-hidden="true" className="relative mx-auto h-[108px] w-[136px] select-none">
        <svg
          viewBox="0 0 136 108"
          aria-hidden="true"
          className="absolute inset-0 h-full w-full overflow-visible"
          fill="none"
        >
          <path
            d="M12 10H124C129.523 10 134 14.477 134 20V88C134 94.627 128.627 100 122 100H14C7.373 100 2 94.627 2 88V20C2 14.477 6.477 10 12 10Z"
            fill="currentColor"
            className="text-muted/90 dark:text-[#1b1b1d]"
          />
          <path
            d="M12 10.5H124C129.247 10.5 133.5 14.753 133.5 20V88C133.5 94.351 128.351 99.5 122 99.5H14C7.649 99.5 2.5 94.351 2.5 88V20C2.5 14.753 6.753 10.5 12 10.5Z"
            stroke="currentColor"
            className="text-border dark:text-white/10"
          />
        </svg>

        {visibleSheets > 0 && (
          <div className="pointer-events-none absolute inset-x-3 top-2 bottom-6 overflow-visible">
            {visibleSheets >= 1 && (
              <div
                className={cls(
                  "absolute left-1 top-3 flex h-[62px] w-[52px] flex-col justify-between rounded-md border border-black/10 bg-white p-1.5 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none dark:border-white/15 dark:bg-neutral-100",
                  active
                    ? "-translate-y-3 -rotate-6"
                    : "translate-y-2 -rotate-3 group-hover/tile:-translate-y-3 group-hover/tile:-rotate-6 group-focus-visible/tile:-translate-y-3 group-focus-visible/tile:-rotate-6",
                )}
              >
                <svg viewBox="0 0 36 42" aria-hidden="true" className="h-full w-full" fill="none">
                  <rect x="0" y="2" width="16" height="3" rx="1.5" fill="#d4d4d8" />
                  <rect x="0" y="9" width="16" height="12" rx="2" fill="#e4e4e7" />
                  <rect x="19" y="9" width="16" height="12" rx="2" fill="#e4e4e7" />
                  <rect x="0" y="24" width="35" height="12" rx="2" fill="#f4f4f5" />
                </svg>
              </div>
            )}

            {visibleSheets >= 2 && (
              <div
                className={cls(
                  "absolute left-[34px] top-2.5 flex h-[64px] w-[56px] flex-col justify-between rounded-md border border-black/10 bg-white p-1.5 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none dark:border-white/15 dark:bg-white",
                  active
                    ? "-translate-y-3.5 rotate-3"
                    : "translate-y-2.5 rotate-2 group-hover/tile:-translate-y-3.5 group-hover/tile:rotate-3 group-focus-visible/tile:-translate-y-3.5 group-focus-visible/tile:rotate-3",
                )}
              >
                <svg viewBox="0 0 40 46" aria-hidden="true" className="h-full w-full" fill="none">
                  <path d="M28 0L40 12V12H30C28.895 12 28 11.105 28 10V0Z" fill="#e4e4e7" />
                  <rect x="0" y="3" width="20" height="3" rx="1.5" fill="#d4d4d8" />
                  <rect x="0" y="12" width="18" height="11" rx="2" fill="#f4f4f5" />
                  <rect x="21" y="12" width="18" height="11" rx="2" fill="#e4e4e7" />
                  <text
                    x="0"
                    y="37"
                    fill="#18181b"
                    fontSize="9"
                    fontWeight="700"
                    fontFamily="ui-monospace, SFMono-Regular, monospace"
                  >
                    BRD
                  </text>
                </svg>
              </div>
            )}

            {visibleSheets >= 3 && (
              <div
                className={cls(
                  "absolute right-1 top-4 flex h-[56px] w-[46px] flex-col justify-end rounded-md border border-black/10 bg-neutral-50 p-1.5 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none dark:border-white/15 dark:bg-neutral-200",
                  active
                    ? "-translate-y-2 rotate-8"
                    : "translate-y-3 rotate-5 group-hover/tile:-translate-y-2 group-hover/tile:rotate-8 group-focus-visible/tile:-translate-y-2 group-focus-visible/tile:rotate-8",
                )}
              >
                <svg viewBox="0 0 32 16" aria-hidden="true" className="w-full" fill="none">
                  <rect x="0" y="2" width="32" height="10" rx="2" fill="#d4d4d8" />
                </svg>
              </div>
            )}
          </div>
        )}

        <svg
          viewBox="0 0 136 108"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full drop-shadow-[0_1px_1px_rgba(0,0,0,0.12)]"
          fill="none"
        >
          <path
            d="M2 31C2 24.373 7.373 19 14 19H43C48.5 19 52.8 20.8 57.2 24.4L59.4 26.2C62.8 29 67.1 30.5 71.5 30.5H122C128.627 30.5 134 35.873 134 42.5V88C134 94.627 128.627 100 122 100H14C7.373 100 2 94.627 2 88V31Z"
            fill="currentColor"
            className="text-card dark:text-[#2a2a2c]"
          />
          <path
            d="M2.5 31C2.5 24.649 7.649 19.5 14 19.5H43C48.35 19.5 52.55 21.25 56.88 24.79L59.08 26.59C62.58 29.45 66.98 31 71.5 31H122C128.351 31 133.5 36.149 133.5 42.5V88C133.5 94.351 128.351 99.5 122 99.5H14C7.649 99.5 2.5 94.351 2.5 88V31Z"
            stroke="currentColor"
            className="text-border dark:text-white/10"
          />
          <path
            d="M14 20H43C48.1 20 52.1 21.6 56.2 25L58.4 26.8C62 29.8 66.6 31.4 71.5 31.4H122"
            stroke="currentColor"
            strokeWidth="0.75"
            className="text-white/70 dark:text-white/15"
          />
        </svg>

        {uniqueKinds.length > 0 && (
          <div className="pointer-events-none absolute bottom-3.5 left-3.5 flex items-center -space-x-1.5">
            {uniqueKinds.map((kind) => (
              <span
                key={kind}
                className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border border-border bg-background text-foreground shadow-sm dark:border-[#1e1e20] dark:bg-foreground/95 dark:text-background"
              >
                {kindIcon(kind)}
              </span>
            ))}
          </div>
        )}
      </div>
    );
  }

  function BoardFileGraphic({
    cardCount = 0,
    selected = false,
  }: {
    cardCount?: number;
    selected?: boolean;
  }) {
    return (
      <div
        aria-hidden="true"
        className={cls(
          "relative mx-auto flex h-[108px] w-[88px] flex-col justify-between overflow-hidden rounded-xl border bg-card p-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-transform duration-150 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none",
          selected
            ? "border-foreground/35 ring-2 ring-ring/40"
            : "border-border/80 group-hover/tile:-translate-y-0.5 dark:border-white/10 dark:bg-[#232325]",
        )}
      >
        <span
          className="pointer-events-none absolute right-0 top-0 h-4 w-4 rounded-bl-md border-b border-l border-border/70 bg-muted/80 dark:border-white/10 dark:bg-white/10"
          aria-hidden="true"
        />

        <div className="mt-2 grid grid-cols-2 gap-1.5">
          <div
            className={cls(
              "h-6 rounded-md transition-colors",
              cardCount >= 1 ? "bg-foreground/15 dark:bg-white/20" : "bg-muted dark:bg-white/8",
            )}
          />
          <div
            className={cls(
              "h-6 rounded-md transition-colors",
              cardCount >= 2 ? "bg-foreground/15 dark:bg-white/20" : "bg-muted dark:bg-white/8",
            )}
          />
          <div
            className={cls(
              "col-span-2 h-8 rounded-md transition-colors",
              cardCount >= 3 ? "bg-foreground/12 dark:bg-white/15" : "bg-muted/80 dark:bg-white/6",
            )}
          />
        </div>

        <div className="flex items-center justify-between">
          <svg
            viewBox="0 0 38 12"
            aria-hidden="true"
            className="h-3 w-auto text-muted-foreground"
            fill="none"
          >
            <text
              x="0"
              y="9"
              fill="currentColor"
              fontSize="8.5"
              fontWeight="600"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
            >
              .board
            </text>
          </svg>
          {cardCount > 0 && (
            <span className="font-mono text-caption leading-none text-muted-foreground/80 tabular-nums">
              {cardCount}
            </span>
          )}
        </div>
      </div>
    );
  }

  return { CurvedFolderGraphic, BoardFileGraphic };
}
