// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCoco } from "../src/hooks/useCoco";
import type { CocoEvent } from "../src/lib/orpc";

const harness = vi.hoisted(() => ({
  event: (_event: CocoEvent) => {},
  list: vi.fn(async () => []),
  snapshot: vi.fn(async () => ({
    sessionId: "s",
    serverEpoch: 1,
    lastSeq: 5,
    status: "running",
    activeTurnText: "A",
    messages: [],
    activeTools: [],
    pendingApprovals: [],
  })),
}));
vi.mock("../src/hooks/useCocoStream", () => ({
  useCocoStream: ({ applyEvent }) => {
    harness.event = applyEvent;
  },
}));
vi.mock("../src/lib/orpc", () => ({
  orpc: {
    auth: {
      status: async () => ({ authenticated: true }),
      logout: async () => ({ authenticated: false }),
    },
    chat: { getSnapshot: harness.snapshot },
    model: { list: async () => [] },
    session: { list: async () => [], select: harness.snapshot },
    action: { listUiStates: harness.list },
  },
}));
vi.mock("../src/plugins/runtime", () => ({ resetWebPluginRuntime: vi.fn() }));
afterEach(() => cleanup());
it("retains a delta received while the rest of the snapshot loads, exactly once", async () => {
  const { result } = renderHook(useCoco);
  await waitFor(() => expect(result.current.state.authenticated).toBe(true));
  const delayed = Promise.withResolvers<never[]>();
  harness.list.mockReturnValueOnce(delayed.promise);
  const refresh = result.current.refresh();
  await waitFor(() => expect(harness.list).toHaveBeenCalledTimes(2));
  const event = { type: "text_delta" as const, sessionId: "s", seq: 6, ts: "now", delta: "B" };
  act(() => harness.event(event));
  expect(result.current.state.activeTurnText).toBe("AB");
  await act(async () => {
    delayed.resolve([]);
    await refresh;
  });
  expect(result.current.state.activeTurnText).toBe("AB");
  act(() => harness.event(event));
  expect(result.current.state.activeTurnText).toBe("AB");
});
it("does not restore an old session after logout", async () => {
  const { result } = renderHook(useCoco);
  await waitFor(() => expect(result.current.state.authenticated).toBe(true));
  const delayed = Promise.withResolvers<never[]>();
  harness.list.mockReturnValueOnce(delayed.promise);
  const refresh = result.current.refresh();
  await act(async () => {
    await result.current.logout();
    delayed.resolve([]);
    await refresh;
  });
  expect(result.current.state.authenticated).toBe(false);
  expect(result.current.state.sessionId).toBe("");
});
