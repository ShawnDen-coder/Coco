import { describe, expect, it } from "vitest";
import { formatRelativeTime, formatTrigger, riskTone } from "../src/lib/presentation";

describe("web presentation helpers", () => {
  it("maps risk levels to expected badge tones", () => {
    expect(riskTone("read")).toBe("neutral");
    expect(riskTone("draft_write")).toBe("warning");
    expect(riskTone("prod_write")).toBe("danger");
    expect(riskTone("destructive")).toBe("danger");
  });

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
    expect(formatRelativeTime(new Date(Date.now() - 30_000).toISOString())).toBe("0m");
    expect(formatRelativeTime(new Date(Date.now() - 5 * 60_000).toISOString())).toBe("5m");
  });
});
