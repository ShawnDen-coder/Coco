// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { buildMessageRailItems, MessageRail } from "../renderer/components/chat/MessageRail";
import type { ChatMessage, SessionSummary, WorkspaceFolderDto } from "../renderer/lib/orpc";
import { createDefaultSidebarPreferences } from "../renderer/sidebar/registry";
import { RunningDotsIcon, SessionRow } from "../renderer/sidebar/SessionRow";
import { Sidebar } from "../renderer/sidebar/Sidebar";

const ts = "2027-01-02T06:30:00.000Z";

function makeMsg(id: string, role: ChatMessage["role"], text: string): ChatMessage {
  return { id, role, text, timestamp: ts };
}

function makeSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    sessionId: "s1",
    title: "测试会话",
    placement: "main",
    status: "idle",
    archived: false,
    pinned: false,
    unread: false,
    messageCount: 2,
    createdAt: ts,
    updatedAt: ts,
    model: null,
    pendingApprovalCount: 0,
    queuedCount: 0,
    ...overrides,
  };
}

describe("MessageRail", () => {
  it("hides rail for 0 or 1 message and downsamples long conversations", () => {
    expect(buildMessageRailItems([])).toEqual([]);
    expect(buildMessageRailItems([makeMsg("m1", "user", "hi")])).toEqual([]);

    const many = Array.from({ length: 80 }, (_, idx) =>
      makeMsg(`m${idx}`, idx % 2 === 0 ? "user" : "assistant", `message ${idx}`),
    );
    const items = buildMessageRailItems(many);
    expect(items.length).toBeLessThanOrEqual(48);
    expect(items[0]?.id).toBe("m0");
    expect(items[items.length - 1]?.id).toBe("m79");
  });

  it("renders locator ticks, previews on hover/focus, and calls onScrollToMessage on click", () => {
    const onScroll = vi.fn();
    const container = document.createElement("div");
    const containerRef = { current: container };
    const messages = [
      makeMsg("u1", "user", "第一条问题"),
      makeMsg("a1", "assistant", "这是助手的一段较长回复内容，用来测试预览提示。"),
    ];

    render(
      createElement(MessageRail, {
        messages,
        scrollContainerRef: containerRef,
        onScrollToMessage: onScroll,
      }),
    );

    const firstTick = screen.getByLabelText("跳转到我消息：第一条问题");
    fireEvent.focus(firstTick);
    expect(screen.getByRole("tooltip").textContent).toContain("第一条问题");

    fireEvent.click(firstTick);
    expect(onScroll).toHaveBeenCalledWith("u1");
  });
});

describe("SessionRow status icons and time toggle", () => {
  it("renders RunningDotsIcon for running sessions and unread dot for unread sessions", () => {
    const { rerender } = render(
      createElement(SessionRow, {
        session: makeSession({ status: "running" }),
        active: false,
        onSelect: vi.fn(),
        onRename: vi.fn(),
        onArchive: vi.fn(),
        onPin: vi.fn(),
        onDelete: vi.fn(),
      }),
    );
    expect(screen.getByRole("img", { name: "运行中" })).toBeTruthy();

    rerender(
      createElement(SessionRow, {
        session: makeSession({ status: "idle", unread: true }),
        active: false,
        showRelativeTime: false,
        onSelect: vi.fn(),
        onRename: vi.fn(),
        onArchive: vi.fn(),
        onPin: vi.fn(),
        onDelete: vi.fn(),
      }),
    );
    expect(screen.getByTitle("有新回复")).toBeTruthy();
    expect(screen.queryByText(/^\d+[mhdw]$/)).toBeNull();
  });

  it("renders 9 cells in RunningDotsIcon", () => {
    const { container } = render(createElement(RunningDotsIcon));
    expect(container.querySelectorAll(".coco-dot-pulse").length).toBe(9);
  });

  it("surfaces failure, interruption, blocked, and tool_error indicators even when active", () => {
    const noop = vi.fn();
    const { rerender } = render(
      createElement(SessionRow, {
        session: makeSession({
          status: "idle",
          lastTurnFailure: { reason: "prompt_failed", message: "请求超时", at: ts },
        }),
        active: true,
        onSelect: noop,
        onRename: noop,
        onArchive: noop,
        onPin: noop,
        onDelete: noop,
      }),
    );
    expect(screen.getByRole("img", { name: "任务失败" }).getAttribute("title")).toBe(
      "任务失败：请求超时",
    );

    rerender(
      createElement(SessionRow, {
        session: makeSession({
          status: "idle",
          lastTurnFailure: { reason: "interrupted_by_restart", message: "服务重启", at: ts },
        }),
        active: true,
        onSelect: noop,
        onRename: noop,
        onArchive: noop,
        onPin: noop,
        onDelete: noop,
      }),
    );
    expect(screen.getByRole("img", { name: "运行中断" }).getAttribute("title")).toBe(
      "运行中断：服务重启",
    );

    rerender(
      createElement(SessionRow, {
        session: makeSession({
          status: "idle",
          lastTurnAttention: { kind: "blocked", message: "缺少 GITHUB_TOKEN", at: ts },
        }),
        active: true,
        onSelect: noop,
        onRename: noop,
        onArchive: noop,
        onPin: noop,
        onDelete: noop,
      }),
    );
    expect(screen.getByRole("img", { name: "任务受阻" }).getAttribute("title")).toBe(
      "任务受阻：缺少 GITHUB_TOKEN",
    );

    rerender(
      createElement(SessionRow, {
        session: makeSession({
          status: "idle",
          lastTurnAttention: { kind: "tool_error", message: "工具执行失败：bash", at: ts },
        }),
        active: false,
        onSelect: noop,
        onRename: noop,
        onArchive: noop,
        onPin: noop,
        onDelete: noop,
      }),
    );
    expect(screen.getByRole("img", { name: "含工具失败" }).getAttribute("title")).toBe(
      "工具执行失败：bash",
    );
  });
});

describe("Sidebar folders and indented session rows", () => {
  it("groups sessions under workspace directory folders, indents ungrouped rows, and picks directory on add", async () => {
    const folder: WorkspaceFolderDto = {
      folderId: "fld_1",
      name: "周报",
      path: "C:/work/weekly-report",
      sortOrder: 0,
      collapsed: false,
      createdAt: ts,
      updatedAt: ts,
    };
    const grouped = makeSession({ sessionId: "s-in", title: "本周总结", groupId: "fld_1" });
    const ungrouped = makeSession({ sessionId: "s-out", title: "随手问答" });
    const onCreateFolder = vi.fn().mockResolvedValue(undefined);
    const pickDirectory = vi.fn().mockResolvedValue("C:/work/demo");
    Object.defineProperty(window, "cocoDesktop", {
      value: { pickDirectory },
      configurable: true,
    });

    const { container } = render(
      createElement(Sidebar, {
        prefs: createDefaultSidebarPreferences(),
        onChangePrefs: vi.fn(),
        mobileOpen: false,
        onCloseMobile: vi.fn(),
        sessions: [grouped, ungrouped],
        folders: [folder],
        activeSessionId: "s-out",
        searchOpen: false,
        onSetSearchOpen: vi.fn(),
        hasConfiguredModel: true,
        onOpenSettings: vi.fn(),
        onCreateSession: vi.fn().mockResolvedValue(undefined),
        onSelectSession: vi.fn().mockResolvedValue(undefined),
        onRenameSession: vi.fn().mockResolvedValue(undefined),
        onArchiveSession: vi.fn().mockResolvedValue(undefined),
        onPinSession: vi.fn().mockResolvedValue(undefined),
        onDeleteSession: vi.fn().mockResolvedValue(undefined),
        onCreateFolder,
      }),
    );

    const folderBtn = screen.getByRole("button", { name: "周报" });
    expect(folderBtn.getAttribute("title")).toBe("C:/work/weekly-report");
    expect(screen.getByText("本周总结")).toBeTruthy();
    expect(screen.getByRole("button", { name: "未分组" }).getAttribute("aria-expanded")).toBe(
      "true",
    );
    expect(screen.getByText("随手问答")).toBeTruthy();
    // Both folder children and ungrouped session rows are indented under their headings.
    expect(container.querySelectorAll(".pl-3").length).toBeGreaterThanOrEqual(2);

    fireEvent.click(screen.getByLabelText("添加工作目录"));
    await vi.waitFor(() => {
      expect(pickDirectory).toHaveBeenCalledTimes(1);
      expect(onCreateFolder).toHaveBeenCalledWith("C:/work/demo");
    });
  });

  it("hides the ungrouped heading when there are no folders and supports collapsing it", () => {
    const ungrouped = makeSession({ sessionId: "s-out", title: "随手问答" });
    const baseProps = {
      prefs: createDefaultSidebarPreferences(),
      onChangePrefs: vi.fn(),
      mobileOpen: false,
      onCloseMobile: vi.fn(),
      sessions: [ungrouped],
      activeSessionId: "s-out",
      searchOpen: false,
      onSetSearchOpen: vi.fn(),
      hasConfiguredModel: true,
      onOpenSettings: vi.fn(),
      onCreateSession: vi.fn().mockResolvedValue(undefined),
      onSelectSession: vi.fn().mockResolvedValue(undefined),
      onRenameSession: vi.fn().mockResolvedValue(undefined),
      onArchiveSession: vi.fn().mockResolvedValue(undefined),
      onPinSession: vi.fn().mockResolvedValue(undefined),
      onDeleteSession: vi.fn().mockResolvedValue(undefined),
    };

    const { container, rerender } = render(createElement(Sidebar, { ...baseProps, folders: [] }));
    const scoped = within(container);
    expect(scoped.queryByRole("button", { name: "未分组" })).toBeNull();
    expect(scoped.getByText("随手问答")).toBeTruthy();

    const folder: WorkspaceFolderDto = {
      folderId: "fld_1",
      name: "周报",
      path: "C:/work/weekly-report",
      sortOrder: 0,
      collapsed: false,
      createdAt: ts,
      updatedAt: ts,
    };
    const onChangePrefs = vi.fn();
    rerender(createElement(Sidebar, { ...baseProps, folders: [folder], onChangePrefs }));
    const toggle = scoped.getByRole("button", { name: "未分组" });
    fireEvent.click(toggle);
    expect(onChangePrefs).toHaveBeenCalledWith(
      expect.objectContaining({
        collapsedSectionIds: expect.arrayContaining(["ungrouped_sessions"]),
      }),
    );
  });
});
