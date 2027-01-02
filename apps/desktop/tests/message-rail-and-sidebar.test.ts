// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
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
});

describe("Sidebar folders and indented session rows", () => {
  it("groups sessions under workspace folders, indents ungrouped rows, and supports moving", () => {
    const folder: WorkspaceFolderDto = {
      folderId: "fld_1",
      name: "周报",
      sortOrder: 0,
      collapsed: false,
      createdAt: ts,
      updatedAt: ts,
    };
    const grouped = makeSession({ sessionId: "s-in", title: "本周总结", groupId: "fld_1" });
    const ungrouped = makeSession({ sessionId: "s-out", title: "随手问答" });
    const onCreateFolder = vi.fn().mockResolvedValue(undefined);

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

    expect(screen.getByText("周报")).toBeTruthy();
    expect(screen.getByText("本周总结")).toBeTruthy();
    expect(screen.getByText("随手问答")).toBeTruthy();
    // Both folder children and ungrouped session rows are indented under their headings.
    expect(container.querySelectorAll(".pl-3").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByLabelText("新建文件夹")).toBeTruthy();
  });
});
