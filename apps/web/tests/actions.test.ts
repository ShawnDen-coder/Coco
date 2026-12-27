import { afterEach, describe, expect, it, vi } from "vitest";
import { createActionDispatcher } from "../src/lib/actions";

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

  it("routes rpc actions to registered handlers and ignores unknown handlers", async () => {
    const toggleTask = vi.fn().mockResolvedValue(undefined);
    const dispatch = createActionDispatcher({
      onPrefillInput: vi.fn(),
      onAgentAction: vi.fn(),
      rpcHandlers: { toggle_task: toggleTask },
    });

    await dispatch({ layer: "rpc", type: "toggle_task", params: { id: "t1" } });
    expect(toggleTask).toHaveBeenCalledWith({ id: "t1" });

    await expect(dispatch({ layer: "rpc", type: "missing_handler" })).resolves.toBeUndefined();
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
