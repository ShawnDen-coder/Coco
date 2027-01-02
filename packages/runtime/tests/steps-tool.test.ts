import { describe, expect, it } from "vitest";
import { UPDATE_STEPS, updateStepsTool } from "../src/bridge/steps-tool.js";
import { extractToolResultMetadata, normalizeMessages } from "../src/messages.js";

describe("updateStepsTool", () => {
  const tool = updateStepsTool();

  it("validates and returns full steps in details with a compact summary", async () => {
    const steps = [
      { title: "Inspect runtime and schedule UI files", status: "done" as const },
      { title: "Add scheduler delete and upsert RPCs", status: "in_progress" as const },
      { title: "Run checks and verify visually", status: "pending" as const },
    ];
    const result = await tool.execute("tc-1", { steps }, undefined, undefined, undefined as never);
    expect(result.details).toEqual({ outcome: "confirmed", steps });
    expect(result.content).toEqual([
      { type: "text", text: "Updated plan (1/3 done, 1 in progress)." },
    ]);
  });

  it("rejects empty or malformed step arrays", async () => {
    const empty = await tool.execute(
      "tc-2",
      { steps: [] },
      undefined,
      undefined,
      undefined as never,
    );
    expect(empty.details).toEqual({ outcome: "rejected" });

    const bad = await tool.execute(
      "tc-3",
      { steps: [{ title: "Oops", status: "bogus" }] },
      undefined,
      undefined,
      undefined as never,
    );
    expect(bad.details).toEqual({ outcome: "rejected" });
  });

  it("preserves full steps beyond the 400-char argsSummary truncation during normalization", () => {
    const longSteps = Array.from({ length: 8 }, (_, idx) => ({
      title: `Step ${idx + 1}: ${"verify runtime integration details ".repeat(3).trim()}`,
      status:
        idx === 0 ? ("done" as const) : idx === 1 ? ("in_progress" as const) : ("pending" as const),
    }));

    expect(JSON.stringify({ steps: longSteps }).length).toBeGreaterThan(400);
    expect(extractToolResultMetadata({ outcome: "confirmed", steps: longSteps }).steps).toEqual(
      longSteps,
    );

    const messages = normalizeMessages([
      {
        id: "a1",
        role: "assistant",
        timestamp: 1_700_000_000_000,
        content: [
          {
            type: "toolCall",
            id: "tc-plan",
            name: UPDATE_STEPS,
            arguments: { steps: longSteps },
          },
        ],
      },
      {
        id: "tr1",
        role: "toolResult",
        toolCallId: "tc-plan",
        isError: false,
        content: [{ type: "text", text: "Updated plan (1/8 done, 1 in progress)." }],
        details: { outcome: "confirmed", steps: longSteps },
      },
    ]);

    expect(messages).toHaveLength(1);
    const call = messages[0]?.toolCalls?.[0];
    expect(call?.argsSummary.length).toBe(400);
    expect(call?.steps).toEqual(longSteps);
  });
});
