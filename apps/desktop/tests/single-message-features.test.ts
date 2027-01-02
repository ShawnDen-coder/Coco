// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  countTextLines,
  shouldCollapseUserText,
} from "../renderer/components/chat/CollapsibleUserText";
import { MessageActions } from "../renderer/components/chat/MessageActions";
import { PinnedMessageBanner } from "../renderer/components/chat/PinnedMessageBanner";
import { SelectionQuoteTooltip } from "../renderer/components/chat/SelectionQuoteTooltip";
import { renderShareCanvas } from "../renderer/components/chat/ShareImageDialog";
import { hasStartedSession, initialCocoState, reduceCocoEvent } from "../renderer/hooks/coco-state";
import {
  buildContextMarkdown,
  estimateTokens,
  formatSingleMessageText,
} from "../renderer/lib/message-export";
import {
  MAX_QUOTE_CHARS,
  readSessionQuotes,
  writeSessionQuotes,
} from "../renderer/lib/message-quotes";
import type { ChatMessage } from "../renderer/lib/orpc";

const ts = "2027-01-01T12:00:00.000Z";

describe("message-export helpers", () => {
  const sample: ChatMessage[] = [
    {
      id: "u1",
      role: "user",
      text: "请总结一下",
      quotes: [{ id: "q1", sourceMessageId: "u0", role: "assistant", text: "前文引用" }],
      timestamp: ts,
    },
    {
      id: "a1",
      leafEntryId: "a1-leaf",
      role: "assistant",
      thinking: "先梳理要点",
      toolCalls: [
        {
          toolCallId: "tc1",
          toolName: "read",
          argsSummary: "README.md",
          output: "content",
          status: "completed",
        },
      ],
      text: '结论如下\n```openui\nText("ok")\n```',
      timestamp: ts,
    },
    {
      id: "u2",
      role: "user",
      text: "不应包含的后续消息",
      timestamp: ts,
    },
  ];

  it("estimates tokens with CJK weighting", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("你好世界")).toBeGreaterThan(estimateTokens("hi"));
  });

  it("formats single message text preserving raw OpenUI blocks and quotes", () => {
    const first = sample[0];
    const second = sample[1];
    if (!first || !second) throw new Error("missing fixture");
    expect(formatSingleMessageText(first)).toBe("> 前文引用\n\n请总结一下");
    expect(formatSingleMessageText(second)).toContain("```openui");
  });

  it("builds context markdown up to target message or leafEntryId and trims over budget", () => {
    const res = buildContextMarkdown(sample, "a1-leaf", { includeThinking: true });
    expect(res.markdown).toContain("请总结一下");
    expect(res.markdown).toContain("结论如下");
    expect(res.markdown).toContain("先梳理要点");
    expect(res.markdown).toContain("`read`");
    expect(res.markdown).not.toContain("不应包含的后续消息");
    expect(res.trimmed).toEqual([]);

    const tight = buildContextMarkdown(sample, "a1", {
      includeThinking: true,
      includeToolCalls: true,
      maxTokens: 1,
    });
    expect(tight.trimmed).toEqual(["思考过程", "工具调用详情"]);
    expect(tight.overBudget).toBe(true);
  });
});

describe("message-quotes draft storage", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("round-trips valid quotes and filters invalid or oversized entries", () => {
    writeSessionQuotes("s1", [
      { id: "q1", sourceMessageId: "m1", role: "user", text: "valid quote" },
      { id: "q2", sourceMessageId: "m2", role: "assistant", text: "x".repeat(MAX_QUOTE_CHARS + 1) },
    ]);
    const loaded = readSessionQuotes("s1");
    expect(loaded).toHaveLength(1);
    expect(loaded[0]?.text).toBe("valid quote");

    writeSessionQuotes("s1", []);
    expect(readSessionQuotes("s1")).toEqual([]);
  });
});

describe("CollapsibleUserText helpers", () => {
  it("detects long multi-line and long single-line pasted messages", () => {
    expect(shouldCollapseUserText("short")).toBe(false);
    expect(countTextLines("a\nb\nc")).toBe(3);
    expect(
      shouldCollapseUserText(Array.from({ length: 13 }, (_, i) => `line ${i}`).join("\n")),
    ).toBe(true);
    expect(shouldCollapseUserText("a".repeat(1201))).toBe(true);
  });
});

describe("coco-state single-message transitions", () => {
  it("updates pinnedHistoryId on pinned_message_changed and clears it on session_reset", () => {
    let state = { ...initialCocoState, sessionId: "s-1" };
    state = reduceCocoEvent(state, {
      seq: 1,
      ts,
      type: "pinned_message_changed",
      sessionId: "s-1",
      historyId: "m-9",
    });
    expect(state.pinnedHistoryId).toBe("m-9");

    state = reduceCocoEvent(state, { seq: 2, ts, type: "session_reset", sessionId: "s-2" });
    expect(state.pinnedHistoryId).toBeNull();
    expect(state.forkedFrom).toBeNull();
  });

  it("hides side-panel sessions from sidebar lists via hasStartedSession", () => {
    expect(
      hasStartedSession({
        sessionId: "side-1",
        title: "侧边对话",
        placement: "side-panel",
        status: "idle",
        archived: false,
        pinned: false,
        unread: false,
        messageCount: 5,
        createdAt: ts,
        updatedAt: ts,
        model: null,
        pendingApprovalCount: 0,
        queuedCount: 0,
      }),
    ).toBe(false);
  });
});

describe("PinnedMessageBanner and MessageActions components", () => {
  const messages: ChatMessage[] = [
    { id: "m1", role: "user", text: "第一条用户消息", timestamp: ts },
    { id: "m2", role: "assistant", text: "助手总结内容", timestamp: ts },
  ];

  it("renders PinnedMessageBanner and triggers scroll and unpin callbacks", () => {
    const onScroll = vi.fn();
    const onUnpin = vi.fn();
    render(
      createElement(PinnedMessageBanner, {
        pinnedHistoryId: "m2",
        messages,
        fullWidth: false,
        onScrollToMessage: onScroll,
        onUnpin,
      }),
    );

    const jumpBtn = screen.getByTitle(/助手总结内容/);
    jumpBtn.click();
    expect(onScroll).toHaveBeenCalledWith("m2");

    screen.getByLabelText("取消置顶消息").click();
    expect(onUnpin).toHaveBeenCalledTimes(1);
  });

  it("hides PinnedMessageBanner when pinned message is missing", () => {
    const { container } = render(
      createElement(PinnedMessageBanner, {
        pinnedHistoryId: "deleted-id",
        messages,
        fullWidth: false,
        onScrollToMessage: vi.fn(),
        onUnpin: vi.fn(),
      }),
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders MessageActions with pin, quote, and share callbacks", () => {
    const first = messages[0];
    if (!first) throw new Error("missing fixture");
    const onTogglePin = vi.fn();
    const onQuote = vi.fn();
    const onShare = vi.fn();
    render(
      createElement(MessageActions, {
        msg: first,
        messages,
        isPinned: false,
        isRunning: false,
        onTogglePin,
        onQuoteMessage: onQuote,
        onFork: vi.fn(),
        onOpenShareImage: onShare,
      }),
    );

    screen.getByLabelText("置顶此消息").click();
    expect(onTogglePin).toHaveBeenCalledWith("m1", true);

    screen.getByLabelText("引用此消息").click();
    expect(onQuote).toHaveBeenCalledWith(messages[0]);

    screen.getByLabelText("分享为图片").click();
    expect(onShare).toHaveBeenCalledWith("m1");
  });
});

describe("renderShareCanvas", () => {
  it("renders both chat and post layouts onto a 2D canvas", () => {
    const fillText = vi.fn();
    const ctx = {
      font: "",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      measureText: (s: string) => ({ width: s.length * 8 }),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arcTo: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      scale: vi.fn(),
      fillText,
    } as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    const msgs: ChatMessage[] = [
      { id: "u1", role: "user", text: "你好", timestamp: ts },
      { id: "a1", role: "assistant", text: "这里是 Coco 的回复", timestamp: ts },
    ];

    renderShareCanvas({
      canvas,
      title: "测试导出",
      messages: msgs,
      theme: "dark",
      layout: "chat",
      backdrop: "aurora",
      width: 640,
      padding: 32,
    });
    expect(canvas.width).toBe(1280);
    expect(canvas.height).toBeGreaterThan(200);
    expect(fillText).toHaveBeenCalledWith(
      "测试导出",
      expect.any(Number),
      expect.any(Number),
      expect.any(Number),
    );

    fillText.mockClear();
    renderShareCanvas({
      canvas,
      title: "帖子排版",
      messages: msgs,
      theme: "light",
      layout: "post",
      backdrop: "none",
      width: 520,
      padding: 24,
    });
    expect(canvas.width).toBe(1040);
    expect(fillText).toHaveBeenCalledWith("由 Coco 导出", expect.any(Number), expect.any(Number));
  });
});

describe("SelectionQuoteTooltip guards", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mockSelection(node: Node, text: string) {
    const range = {
      commonAncestorContainer: node,
      startContainer: node,
      endContainer: node,
      getBoundingClientRect: () => ({ top: 120, left: 200, width: 40, height: 16 }),
    };
    vi.spyOn(window, "getSelection").mockReturnValue({
      isCollapsed: false,
      rangeCount: 1,
      getRangeAt: () => range as unknown as Range,
      toString: () => text,
      removeAllRanges: vi.fn(),
    } as unknown as Selection);
  }

  it("ignores selections inside interactive buttons and dismisses on outside pointerdown", async () => {
    const container = document.createElement("div");
    container.innerHTML =
      '<div data-ui-message-id="m1" data-ui-role="assistant"><p>normal text</p><button type="button">panel</button></div>';
    document.body.appendChild(container);
    const containerRef = { current: container };
    const origRaf = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    };

    try {
      const { unmount } = render(
        createElement(SelectionQuoteTooltip, {
          containerRef,
          onAddQuote: vi.fn(),
          onSendWithQuote: vi.fn(),
        }),
      );

      // Selection inside a button must never show the quote tooltip.
      const btnText = container.querySelector("button")?.firstChild;
      if (!btnText) throw new Error("missing button text");
      mockSelection(btnText, "panel");
      fireEvent.mouseUp(document);
      expect(screen.queryByText("加入输入框")).toBeNull();

      // Selection inside regular prose shows the tooltip and dismisses on outside pointerdown.
      const proseText = container.querySelector("p")?.firstChild;
      if (!proseText) throw new Error("missing prose text");
      mockSelection(proseText, "normal text");
      fireEvent.mouseUp(document);
      expect(screen.getByText("加入输入框")).toBeTruthy();

      fireEvent.pointerDown(document.body);
      expect(screen.queryByText("加入输入框")).toBeNull();
      unmount();
    } finally {
      window.requestAnimationFrame = origRaf;
      container.remove();
    }
  });
});
