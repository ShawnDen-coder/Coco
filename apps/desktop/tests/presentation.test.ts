import { describe, expect, it } from "vitest";
import {
  formatDurationMs,
  formatMessageTimestamp,
  formatNextRunDisplay,
  formatRelativeTime,
  formatRelativeTimeZh,
  formatTrigger,
  formatTriggerCompact,
  parseScheduledFor,
} from "../renderer/lib/presentation";

describe("web presentation helpers", () => {
  it("formats schedule triggers cleanly", () => {
    expect(formatTrigger({ type: "manual" })).toBe("仅手动");
    expect(formatTrigger({ type: "once", runAt: "2026-12-30T00:00:00Z" })).toBe(
      "单次 · 2026-12-30T00:00:00Z",
    );
    expect(formatTrigger({ type: "interval", everyMs: 60_000 })).toBe("间隔 · 60s");
    expect(formatTrigger({ type: "cron", expr: "0 9 * * *", timezone: "Asia/Shanghai" })).toBe(
      "Cron · 0 9 * * * (Asia/Shanghai)",
    );
  });

  it("formats compact interval and cron triggers", () => {
    expect(formatTriggerCompact({ type: "manual" })).toBe("仅手动");
    expect(formatTriggerCompact({ type: "interval", everyMs: 30_000 })).toBe("每 30 秒");
    expect(formatTriggerCompact({ type: "interval", everyMs: 5 * 60_000 })).toBe("每 5 分钟");
    expect(formatTriggerCompact({ type: "interval", everyMs: 2 * 3_600_000 })).toBe("每 2 小时");
    expect(formatTriggerCompact({ type: "interval", everyMs: 86_400_000 })).toBe("每 1 天");
    expect(
      formatTriggerCompact({ type: "cron", expr: "0 9 * * *", timezone: "Asia/Shanghai" }),
    ).toBe("Cron · 0 9 * * *");
  });

  it("parses manual and scheduled window keys", () => {
    expect(parseScheduledFor("manual:2026-12-29T01:00:00.000Z:abcd")).toEqual({
      kind: "manual",
      iso: "2026-12-29T01:00:00.000Z",
      raw: "manual:2026-12-29T01:00:00.000Z:abcd",
    });
    expect(parseScheduledFor("2026-12-29T02:00:00.000Z")).toEqual({
      kind: "schedule",
      iso: "2026-12-29T02:00:00.000Z",
      raw: "2026-12-29T02:00:00.000Z",
    });
    expect(parseScheduledFor("manual:bad")).toEqual({
      kind: "manual",
      iso: null,
      raw: "manual:bad",
    });
  });

  it("formats durations cleanly", () => {
    expect(formatDurationMs(null, null)).toBe("—");
    expect(formatDurationMs("2026-12-29T00:00:00.000Z", "2026-12-29T00:00:00.450Z")).toBe("450ms");
    expect(formatDurationMs("2026-12-29T00:00:00.000Z", "2026-12-29T00:00:03.200Z")).toBe("3.2s");
    expect(formatDurationMs("2026-12-29T00:00:00.000Z", "2026-12-29T00:02:15.000Z")).toBe("2m 15s");
    expect(formatDurationMs("2026-12-29T00:00:00.000Z", "2026-12-29T01:30:00.000Z")).toBe("1h 30m");
  });

  it("handles invalid, past, and future timestamps in formatRelativeTime", () => {
    const now = Date.parse("2026-12-29T02:00:00.000Z");
    expect(formatRelativeTime("invalid", now)).toBe("");
    expect(formatRelativeTime("2026-12-29T01:59:30.000Z", now)).toBe("刚刚");
    expect(formatRelativeTime("2026-12-29T01:55:00.000Z", now)).toBe("5m");
    expect(formatRelativeTime("2026-12-29T02:05:00.000Z", now)).toBe("5 分钟后");
    expect(formatRelativeTime("2026-12-29T05:00:00.000Z", now)).toBe("3 小时后");
  });

  it("formats symmetric Chinese relative times", () => {
    const now = Date.parse("2026-12-29T02:00:00.000Z");
    expect(formatRelativeTimeZh("invalid", now)).toBe("");
    expect(formatRelativeTimeZh("2026-12-29T01:59:30.000Z", now)).toBe("刚刚");
    expect(formatRelativeTimeZh("2026-12-29T01:55:00.000Z", now)).toBe("5 分钟前");
    expect(formatRelativeTimeZh("2026-12-29T02:05:00.000Z", now)).toBe("5 分钟后");
    expect(formatRelativeTimeZh("2026-12-29T00:00:00.000Z", now)).toBe("2 小时前");
    expect(formatRelativeTimeZh("2026-12-29T05:00:00.000Z", now)).toBe("3 小时后");
  });

  it("shows exact time when next run is at least an hour away", () => {
    const now = new Date(2027, 0, 2, 10, 0, 0).getTime();
    expect(formatNextRunDisplay(new Date(2027, 0, 2, 10, 0, 30).toISOString(), now)).toBe(
      "30 秒后",
    );
    expect(formatNextRunDisplay(new Date(2027, 0, 2, 10, 25, 0).toISOString(), now)).toBe(
      "25 分钟后",
    );
    expect(formatNextRunDisplay(new Date(2027, 0, 2, 15, 30, 0).toISOString(), now)).toBe(
      "今天 15:30",
    );
    expect(formatNextRunDisplay(new Date(2027, 0, 3, 9, 0, 0).toISOString(), now)).toBe(
      "明天 09:00",
    );
    expect(formatNextRunDisplay(new Date(2027, 0, 4, 9, 0, 0).toISOString(), now)).toBe(
      "01/04 09:00",
    );
  });

  it("formats compact chat message timestamps across day and year boundaries", () => {
    const now = new Date(2027, 0, 2, 15, 0, 0).getTime();
    expect(formatMessageTimestamp("", now)).toBe("");
    expect(formatMessageTimestamp("invalid", now)).toBe("");
    expect(formatMessageTimestamp(new Date(2027, 0, 2, 14, 46, 0).toISOString(), now)).toBe(
      "14:46",
    );
    expect(formatMessageTimestamp(new Date(2027, 0, 1, 9, 5, 0).toISOString(), now)).toBe(
      "01/01 09:05",
    );
    expect(formatMessageTimestamp(new Date(2026, 11, 31, 23, 59, 0).toISOString(), now)).toBe(
      "2026/12/31 23:59",
    );
  });
});
