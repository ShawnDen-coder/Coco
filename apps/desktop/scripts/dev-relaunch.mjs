export const DEV_RELAUNCH_EXIT_CODE = 75;
export const DEFAULT_RESPAWN_DELAY_MS = 200;

/**
 * Supervises the Electron child process during `pnpm dev`.
 * Exits with code 75 respawn Electron after a brief pause so Windows releases
 * Chromium cache and single-instance locks while Vite stays alive.
 */
export function startElectronSupervisor({
  spawnElectron,
  onShutdown,
  delayMs = DEFAULT_RESPAWN_DELAY_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let stopped = false;
  let respawnTimer;
  let currentChild;

  const launch = () => {
    if (stopped) return;
    const child = spawnElectron();
    currentChild = child;
    child.once("exit", (code) => {
      if (stopped || currentChild !== child) return;
      currentChild = undefined;
      if (code === DEV_RELAUNCH_EXIT_CODE) {
        respawnTimer = setTimer(() => {
          respawnTimer = undefined;
          launch();
        }, delayMs);
        return;
      }
      stopped = true;
      void onShutdown(code ?? 1);
    });
  };

  launch();

  return {
    stop() {
      stopped = true;
      if (respawnTimer !== undefined) {
        clearTimer(respawnTimer);
        respawnTimer = undefined;
      }
    },
  };
}
