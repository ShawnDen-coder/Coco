import { afterEach, describe, expect, it, vi } from "vitest";
import { createActionDispatcher } from "../renderer/lib/actions";

describe("createActionDispatcher", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("handles local copy and prefill_input actions", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const onPrefillInput = vi.fn();
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("window", { location: { origin: "http://localhost:5173" }, open: vi.fn() });

    const dispatch = createActionDispatcher({
      onPrefillInput,
      onAgentAction: vi.fn(),
    });

    await dispatch({ layer: "local", type: "copy", text: "hello" });
    expect(writeText).toHaveBeenCalledWith("hello");

    await dispatch({ layer: "local", type: "prefill_input", text: "follow up" });
    expect(onPrefillInput).toHaveBeenCalledWith("follow up");
  });

  it("allows only http/https URLs in local open_url and blocks dangerous schemes", async () => {
    const open = vi.fn();
    vi.stubGlobal("window", { location: { origin: "http://localhost:5173" }, open });

    const dispatch = createActionDispatcher({
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
    });

    await dispatch({ layer: "local", type: "open_url", url: "https://example.com/docs" });
    expect(open).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer");

    await dispatch({ layer: "local", type: "open_url", url: "javascript:alert(1)" });
    await dispatch({ layer: "local", type: "open_url", url: "file:///etc/passwd" });
    await dispatch({ layer: "local", type: "open_url", url: "data:text/html,hi" });
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(["http://127.0.0.1:5173", "coco://app"])(
    "rejects relative open_url targets at %s",
    async (origin) => {
      const open = vi.fn();
      vi.stubGlobal("window", { location: { origin }, open });
      const dispatch = createActionDispatcher({ onPrefillInput: vi.fn(), onAgentAction: vi.fn() });
      for (const url of ["/relative", "//example.com/path", "http:relative", "#section"]) {
        await dispatch({ layer: "local", type: "open_url", url });
      }
      expect(open).not.toHaveBeenCalled();
    },
  );

  it("routes rpc actions to registered handlers and ignores unknown handlers", async () => {
    const toggleTask = vi.fn().mockResolvedValue(undefined);
    const dispatch = createActionDispatcher({
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
      rpcHandlers: { toggle_task: toggleTask },
    });

    await dispatch({ layer: "rpc", type: "toggle_task", params: { id: "t1" } });
    expect(toggleTask).toHaveBeenCalledWith(
      { id: "t1" },
      expect.objectContaining({ type: "toggle_task" }),
    );

    await expect(dispatch({ layer: "rpc", type: "missing_handler" })).resolves.toBeUndefined();
  });

  it("blocks write rpc actions while streaming, stale, expired, or non-reentrant", async () => {
    const handler = vi.fn().mockResolvedValue(undefined);
    const onBlockedAction = vi.fn();
    const dispatch = createActionDispatcher({
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
      onBlockedAction,
      getActionState: (id) =>
        id === "act-unknown"
          ? {
              sessionId: "s1",
              actionId: "act-unknown",
              actionType: "mutate",
              status: "unknown",
              result: null,
              updatedAt: "2026-12-29T00:00:00.000Z",
            }
          : undefined,
      rpcHandlers: { mutate: handler },
    });

    await dispatch({ layer: "rpc", type: "mutate", cardClosed: false });
    await dispatch({ layer: "rpc", type: "mutate", cardStale: true });
    await dispatch({ layer: "rpc", type: "mutate", cardExpired: true });
    const unknownState = await dispatch({ layer: "rpc", type: "mutate", actionId: "act-unknown" });
    expect(handler).not.toHaveBeenCalled();
    expect(onBlockedAction).toHaveBeenCalledTimes(4);
    expect(unknownState?.status).toBe("unknown");

    // Read-only rpc actions remain allowed on stale/expired cards.
    await dispatch({
      layer: "rpc",
      type: "mutate",
      isWrite: false,
      cardStale: true,
      cardExpired: true,
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("forwards agent actions to onAgentAction", async () => {
    const onAgentAction = vi.fn().mockResolvedValue(undefined);
    const dispatch = createActionDispatcher({
      onPrefillInput: vi.fn(),
      onAgentAction,
    });

    const action = {
      layer: "agent" as const,
      id: "act-1",
      actionType: "submit_form",
      label: "Submit",
      formState: { name: "Coco" },
    };
    await dispatch(action);
    expect(onAgentAction).toHaveBeenCalledWith(action);
  });
});
