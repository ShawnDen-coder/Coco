import { describe, expect, it } from "vitest";
import { formatRelativeTime, formatTrigger } from "../renderer/lib/presentation";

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

  it("handles invalid and recent timestamps in formatRelativeTime", () => {
    expect(formatRelativeTime("invalid")).toBe("");
    expect(formatRelativeTime(new Date(Date.now() - 30_000).toISOString())).toBe("刚刚");
    expect(formatRelativeTime(new Date(Date.now() - 5 * 60_000).toISOString())).toBe("5m");
  });
});
