// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatView } from "../renderer/components/ChatView";
import { ResourceBrowser } from "../renderer/components/ResourceBrowser";
import { initialCocoState } from "../renderer/hooks/coco-state";
import { DEFAULT_APP_PREFERENCES } from "../renderer/lib/preferences";
import { useDataSnapshot } from "../renderer/renderers/data-views";

const api = vi.hoisted(() => ({
  getPage: vi.fn(),
  discover: vi.fn(),
  describe: vi.fn(),
  query: vi.fn(),
  readPage: vi.fn(),
  open: vi.fn(),
  discard: vi.fn(),
  detail: vi.fn(),
  handoff: vi.fn(),
  takeContext: vi.fn(),
}));
vi.mock("../renderer/lib/orpc", () => ({
  orpc: { dataRef: api, resources: api, mcp: { status: async () => ({ servers: [] }) } },
}));
vi.mock("../renderer/components/WindowControls", () => ({ WindowControls: () => null }));
const originalScroll = HTMLElement.prototype.scrollIntoView;
afterEach(() => {
  HTMLElement.prototype.scrollIntoView = originalScroll;
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
it("resets snapshot paging on source changes and ignores late and mismatched responses", async () => {
  const stale = deferred<unknown>();
  api.getPage
    .mockResolvedValueOnce({ dataRef: "a", offset: 0 })
    .mockResolvedValueOnce({ dataRef: "a", offset: 20 })
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce({ dataRef: "a", offset: 0 })
    .mockResolvedValueOnce({ dataRef: "other", offset: 0 });
  const hook = renderHook((ref: string | undefined) => useDataSnapshot(ref), {
    initialProps: "a" as string | undefined,
  });
  await waitFor(() => expect(hook.result.current.page?.dataRef).toBe("a"));
  act(() => hook.result.current.setOffset(20));
  await waitFor(() => expect(hook.result.current.page?.offset).toBe(20));
  hook.rerender("b");
  expect(hook.result.current).toMatchObject({ offset: 0, page: null, loading: true });
  expect(api.getPage).toHaveBeenLastCalledWith({ dataRef: "b", offset: 0, limit: 20 });
  hook.rerender("a");
  await waitFor(() => expect(hook.result.current.page?.offset).toBe(0));
  await act(async () => stale.resolve({ dataRef: "b", offset: 0 }));
  expect(hook.result.current.page?.dataRef).toBe("a");
  hook.rerender("b");
  await waitFor(() => expect(hook.result.current.error).toBeTruthy());
  expect(hook.result.current.page).toBeNull();
  hook.rerender(undefined);
  expect(hook.result.current).toMatchObject({
    page: null,
    error: null,
    loading: false,
    expired: false,
    offset: 0,
  });
});
const source = { sessionId: "one", owner: "example.items", provider: "records" };
it("does not bind a discarded scope, and lets users correct an invalid value", async () => {
  const bindScope = vi
    .fn()
    .mockResolvedValueOnce({ error: "请选择有效范围" })
    .mockResolvedValue({ label: "Area" });
  const view = h(ResourceBrowser, { ...source, options: { scopeLabel: "区域", bindScope } });
  const first = render(
    h(ResourceBrowser, {
      ...source,
      options: { scopeLabel: "区域", initialScope: "old", bindScope },
    }),
  );
  first.unmount();
  render(view);
  const submit = screen.getByText("查看记录") as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  const input = screen.getByLabelText("区域");
  fireEvent.change(input, { target: { value: "A" } });
  fireEvent.click(submit);
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(bindScope).toHaveBeenCalledTimes(1);
  expect(api.discover).not.toHaveBeenCalled();
  api.discover.mockResolvedValue({ matches: [], nextOffset: null });
  fireEvent.change(input, { target: { value: "B" } });
  fireEvent.click(submit);
  await screen.findByText("没有可浏览的记录类型");
  fireEvent.click(screen.getByTitle("切换范围"));
  expect(screen.getByLabelText("区域")).toBeTruthy();
});
it("ignores a late directory after switching sessions", async () => {
  const stale = deferred<unknown>();
  api.discover
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValue({ matches: [], nextOffset: null });
  const view = render(h(ResourceBrowser, source));
  expect(screen.getByRole("status")).toBeTruthy();
  view.rerender(h(ResourceBrowser, { ...source, sessionId: "two" }));
  await screen.findByText("没有可浏览的记录类型");
  await act(async () =>
    stale.resolve({ matches: [{ key: "old", typeRef: "old" }], nextOffset: null }),
  );
  expect(api.describe).not.toHaveBeenCalled();
});
it("loads declared units, pages by remote offset and discards the workspace on detail failure", async () => {
  api.discover.mockResolvedValue({
    matches: [{ key: "Item", typeRef: "t", label: "Things" }],
    nextOffset: null,
  });
  api.describe.mockResolvedValue({
    matches: [{ key: "effort", field: { label: "时长" } }],
    schemaRef: "s",
    nextOffset: null,
  });
  api.query.mockResolvedValue({ dataRef: "d", sourceHasMore: true });
  api.readPage.mockResolvedValue({
    dataRef: "d",
    pageRef: "p",
    resource: { fields: { effort: { type: "duration", minutesPerWorkday: 300, label: "时长" } } },
    rows: [{ rowRef: "r", values: { effort: 600 } }],
  });
  api.open.mockResolvedValue({ workspaceRef: "w" });
  api.detail.mockRejectedValue(Error("offline"));
  api.discard.mockResolvedValue({});
  render(h(ResourceBrowser, source));
  await screen.findByText("2 人天");
  fireEvent.click(screen.getByText("下一页"));
  await waitFor(() =>
    expect(api.query).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20 })),
  );
  await screen.findByText(/第 2 页/);
  fireEvent.click(screen.getByRole("button", { name: /查看详情/ }));
  await screen.findByRole("alert");
  expect(api.discard).toHaveBeenCalledWith({ sessionId: "one", workspaceRef: "w" });
});
it.each(["ok", "wrong owner", "unmount", "stale", "release failed"] as const)(
  "hands only explicit selections to a live view: %s",
  async (mode) => {
    api.discover.mockResolvedValue({
      matches: [{ key: "Item", typeRef: "t", label: "事项" }],
      nextOffset: null,
    });
    api.describe.mockResolvedValue({
      matches: [{ key: "title", field: { label: "标题" } }],
      schemaRef: "s",
      nextOffset: null,
    });
    api.query.mockResolvedValue({ dataRef: "d", sourceHasMore: false });
    api.readPage.mockResolvedValue({
      dataRef: "d",
      pageRef: "p",
      resource: { fields: { title: { label: "标题", type: "text" } } },
      rows: [
        { rowRef: "r1", values: { title: "First" } },
        { rowRef: "r2", values: { title: "Second" } },
      ],
    });
    api.open.mockResolvedValue({ workspaceRef: "w" });
    api.handoff.mockResolvedValue({
      owner: mode === "wrong owner" ? "other" : source.owner,
      viewId: "review",
      contextRef: "once",
    });
    const wait = deferred<unknown>();
    api.takeContext.mockReturnValue(wait.promise);
    if (mode === "release failed" || mode === "stale")
      api.discard.mockRejectedValueOnce(Error("release failed"));
    else api.discard.mockResolvedValueOnce({});
    const open = vi.fn();
    const view = render(
      h(ResourceBrowser, {
        ...source,
        options: {
          scopeLabel: "范围",
          initialScope: "A",
          bindScope: async () => ({ label: "A" }),
          selectionView: "review",
        },
        prepareSelection: () => ({ title: "核对", open }),
      }),
    );
    fireEvent.click(await screen.findByLabelText("选择记录：Second"));
    expect(api.open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /核对/ }));
    await waitFor(() =>
      expect(api.handoff).toHaveBeenCalledWith({
        workspaceRef: "w",
        sessionId: "one",
        viewId: "review",
        rowRefs: ["r2"],
      }),
    );
    if (mode === "unmount") view.unmount();
    const result = { key: "Item", records: [{ title: "Second" }] };
    if (mode === "stale") wait.reject(Error("stale"));
    else wait.resolve(result);
    await waitFor(() => expect(api.discard).toHaveBeenCalledOnce());
    if (mode === "ok")
      await waitFor(() =>
        expect(open).toHaveBeenCalledWith(result, [
          { id: "r2", items: [{ label: "标题", value: "Second" }] },
        ]),
      );
    else expect(open).not.toHaveBeenCalled();
    if (mode === "wrong owner") expect(api.takeContext).not.toHaveBeenCalled();
    if (mode === "release failed" || mode === "stale") await screen.findByText(/无法核对所选记录/);
  },
);
function chatFixture() {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  const sent = deferred<boolean>();
  const onSend = vi.fn(() => sent.promise);
  const upload = deferred<{
    attachmentId: string;
    name: string;
    path: string;
    mimeType: string;
    size: number;
  }>();
  const onUploadFile = vi.fn(() => upload.promise);
  const renderSession = (sessionId: string) =>
    h(ChatView, {
      state: { ...initialCocoState, sessionId, startup: "ready", connected: true },
      appPrefs: DEFAULT_APP_PREFERENCES,
      onSend,
      onChangeAppPrefs: vi.fn(),
      onWithdrawQueued: vi.fn(),
      onDispatchQueued: vi.fn(),
      onStop: vi.fn(),
      onSelectModel: vi.fn(),
      onResolveApproval: vi.fn(),
      onSubmitUiAction: vi.fn(),
      onUploadFile,
      onRefresh: vi.fn(),
      onCreateSession: vi.fn(),
      onSelectSession: vi.fn(),
      onRenameSession: vi.fn(),
      onArchiveSession: vi.fn(),
      onPinSession: vi.fn(),
      onDeleteSession: vi.fn(),
    });
  const view = render(renderSession("one"));
  const composer = () => screen.getByPlaceholderText(/给 Coco 发消息/) as HTMLTextAreaElement;
  return { view, composer, renderSession, onSend, sent, upload, onUploadFile };
}
it("keeps a late upload attached to the requesting session", async () => {
  const { view, renderSession, upload, onUploadFile } = chatFixture();
  const input = view.container.querySelector('input[type="file"]');
  if (!input) throw Error("Missing attachment picker");
  fireEvent.change(input, { target: { files: [new File(["test"], "note.txt")] } });
  expect(onUploadFile).toHaveBeenCalledOnce();
  view.rerender(renderSession("two"));
  await act(async () =>
    upload.resolve({
      attachmentId: "a",
      name: "note.txt",
      path: "note.txt",
      mimeType: "text/plain",
      size: 4,
    }),
  );
  expect(screen.queryByText("note.txt")).toBeNull();
  view.rerender(renderSession("one"));
  fireEvent.click(screen.getByRole("button", { name: "移除附件 note.txt" }));
  expect(screen.queryByText("note.txt")).toBeNull();
});
it("does not clear a different session's draft on late completion", async () => {
  const { view, composer, renderSession, onSend, sent } = chatFixture();
  fireEvent.change(composer(), { target: { value: "first" } });
  const form = composer().form;
  if (!form) throw Error("Missing form");
  fireEvent.submit(form);
  expect(onSend).toHaveBeenCalledOnce();
  view.rerender(renderSession("two"));
  fireEvent.change(composer(), { target: { value: "second" } });
  await act(async () => sent.resolve(true));
  expect(composer().value).toBe("second");
  view.rerender(renderSession("one"));
  expect(composer().value).toBe("");
});
