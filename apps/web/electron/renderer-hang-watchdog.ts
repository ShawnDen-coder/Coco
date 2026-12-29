export interface HangIncident {
  id: string;
  startedAt: number;
}

export interface HangWatchdogOptions {
  now?: () => number;
  delayMs?: number;
  schedule?: (callback: () => void, delayMs: number) => () => void;
  showDialog: () => Promise<number>;
  reload: () => void;
  quit: () => void;
}

const DEFAULT_DELAY_MS = 10_000;

/**
 * Incident-isolated renderer hang watchdog (adapted from LodyAI/Lody).
 * A dialog may outlive the stall that opened it; its result only applies to that stall.
 */
export function createRendererHangWatchdog(options: HangWatchdogOptions) {
  const now = options.now ?? (() => Date.now());
  const delayMs = options.delayMs ?? DEFAULT_DELAY_MS;
  const schedule =
    options.schedule ??
    ((cb, ms) => {
      const timer = setTimeout(cb, ms);
      return () => clearTimeout(timer);
    });

  let active: HangIncident | null = null;
  let cancelTimer: (() => void) | undefined;
  let dialogOpen = false;
  let disposed = false;
  let sequence = 0;

  function arm() {
    cancelTimer?.();
    if (!active || dialogOpen || disposed) return;
    const incident = active;
    cancelTimer = schedule(() => {
      cancelTimer = undefined;
      if (active !== incident || dialogOpen || disposed) return;
      dialogOpen = true;
      void (async () => {
        try {
          const response = await options.showDialog();
          if (disposed) return;
          // Response 1 = reload, 2 = quit, 0 = keep waiting.
          if (response === 1) {
            reset();
            options.reload();
          } else if (response === 2) {
            reset();
            options.quit();
          }
        } catch {
          // Ignore dialog errors and allow re-arming if still hung.
        } finally {
          dialogOpen = false;
          arm();
        }
      })();
    }, delayMs);
  }

  function reset() {
    active = null;
    cancelTimer?.();
    cancelTimer = undefined;
  }

  return {
    unresponsive() {
      if (disposed || active) return;
      active = { id: `${now()}-${++sequence}`, startedAt: now() };
      arm();
    },
    responsive() {
      reset();
    },
    navigation() {
      reset();
    },
    dispose() {
      disposed = true;
      reset();
    },
  };
}
