import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEV_RELAUNCH_EXIT_CODE, startElectronSupervisor } from "../scripts/dev-relaunch.mjs";

function makeFakeChild() {
  return new EventEmitter();
}

afterEach(() => {
  vi.useRealTimers();
});

describe("startElectronSupervisor", () => {
  it("respawns Electron after exit code 75 without shutting down Vite, then shuts down on exit 0", () => {
    vi.useFakeTimers();
    const children: EventEmitter[] = [];
    const onShutdown = vi.fn();

    startElectronSupervisor({
      spawnElectron: () => {
        const child = makeFakeChild();
        children.push(child);
        return child;
      },
      onShutdown,
      delayMs: 200,
    });

    expect(children).toHaveLength(1);
    children[0]?.emit("exit", DEV_RELAUNCH_EXIT_CODE);
    expect(onShutdown).not.toHaveBeenCalled();
    expect(children).toHaveLength(1);

    vi.advanceTimersByTime(199);
    expect(children).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(children).toHaveLength(2);

    children[1]?.emit("exit", 0);
    expect(onShutdown).toHaveBeenCalledTimes(1);
    expect(onShutdown).toHaveBeenCalledWith(0);
    vi.advanceTimersByTime(1000);
    expect(children).toHaveLength(2);
  });

  it("shuts down with fallback exit code 1 when child terminates by signal or error code", () => {
    const first = makeFakeChild();
    const onShutdownNull = vi.fn();
    startElectronSupervisor({ spawnElectron: () => first, onShutdown: onShutdownNull });
    first.emit("exit", null);
    expect(onShutdownNull).toHaveBeenCalledWith(1);

    const second = makeFakeChild();
    const onShutdownErr = vi.fn();
    startElectronSupervisor({ spawnElectron: () => second, onShutdown: onShutdownErr });
    second.emit("exit", 2);
    expect(onShutdownErr).toHaveBeenCalledWith(2);
  });

  it("cancels a pending respawn if stopped during the delay window", () => {
    vi.useFakeTimers();
    const children: EventEmitter[] = [];
    const onShutdown = vi.fn();

    const supervisor = startElectronSupervisor({
      spawnElectron: () => {
        const child = makeFakeChild();
        children.push(child);
        return child;
      },
      onShutdown,
      delayMs: 200,
    });

    children[0]?.emit("exit", DEV_RELAUNCH_EXIT_CODE);
    supervisor.stop();
    vi.advanceTimersByTime(500);
    expect(children).toHaveLength(1);
    expect(onShutdown).not.toHaveBeenCalled();
  });
});
