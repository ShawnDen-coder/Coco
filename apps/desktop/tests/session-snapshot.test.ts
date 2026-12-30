// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useCoco } from "../renderer/hooks/useCoco";
import type { CocoEvent } from "../renderer/lib/orpc";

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
vi.mock("../renderer/hooks/useCocoStream", () => ({
  useCocoStream: ({ applyEvent }) => {
    harness.event = applyEvent;
  },
}));
vi.mock("../renderer/lib/orpc", () => ({
  orpc: {
    chat: { getSnapshot: harness.snapshot },
    model: { list: async () => [] },
    session: { list: async () => [], select: harness.snapshot },
    action: { listUiStates: harness.list },
  },
}));
vi.mock("../renderer/plugins/runtime", () => ({ resetWebPluginRuntime: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("keeps the latest selection when the previous snapshot finishes last", async () => {
  const { result } = renderHook(useCoco);
  await waitFor(() => expect(result.current.state.startup).toBe("ready"));
  const delayed = Promise.withResolvers<never[]>();
  const snapshot = await harness.snapshot();
  harness.snapshot
    .mockResolvedValueOnce({ ...snapshot, sessionId: "earlier" })
    .mockResolvedValueOnce({ ...snapshot, sessionId: "later" });
  harness.list.mockReturnValueOnce(delayed.promise);
  const earlier = result.current.selectSession("earlier");
  await waitFor(() => expect(harness.list).toHaveBeenCalledTimes(2));
  await act(async () => {
    await result.current.selectSession("later");
  });
  expect(result.current.state.sessionId).toBe("later");
  await act(async () => {
    delayed.resolve([]);
    await earlier;
  });
  expect(result.current.state.sessionId).toBe("later");
});
it("retains a delta received while the rest of the snapshot loads, exactly once", async () => {
  const { result } = renderHook(useCoco);
  await waitFor(() => expect(result.current.state.startup).toBe("ready"));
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
it("does not restore an old session after a reset", async () => {
  const { result } = renderHook(useCoco);
  await waitFor(() => expect(result.current.state.startup).toBe("ready"));
  const delayed = Promise.withResolvers<never[]>();
  harness.list.mockReturnValueOnce(delayed.promise);
  const refresh = result.current.refresh();
  await act(async () => {
    harness.event({ type: "session_reset", sessionId: "next", seq: 6, ts: "now" });
    delayed.resolve([]);
    await refresh;
  });
  expect(result.current.state.sessionId).toBe("next");
});
