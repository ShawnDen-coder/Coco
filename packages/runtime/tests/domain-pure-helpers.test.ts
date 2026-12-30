import { describe, expect, it } from "vitest";
import {
  collectDueSlots,
  computeInitialNextRunAt,
  computeNextCronTime,
  parseCronExpression,
  validateTrigger,
} from "../src/domain/cron.js";
import { evaluateQualityGate } from "../src/domain/dataset-quality.js";
import {
  hasWorkflowCycle,
  validateExtensionManifestRefs,
} from "../src/domain/extension-manifest.js";

describe("cron utilities", () => {
  it("parses valid cron expressions and rejects invalid timezone/field counts", () => {
    const parsed = parseCronExpression("0 9 * * 1-5", "UTC");
    expect(parsed.expr).toBe("0 9 * * 1-5");
    expect(parsed.timezone).toBe("UTC");
    expect(parsed.job.nextRun(new Date("2026-12-28T00:00:00.000Z"))?.toISOString()).toBe(
      "2026-12-28T09:00:00.000Z",
    );

    expect(() => parseCronExpression("0 9 * *", "UTC")).toThrow(/5 fields/i);
    expect(() => parseCronExpression("0 9 * * *", "Invalid/Zone")).toThrow(/timezone/i);
    expect(() => parseCronExpression("99 9 * * *", "UTC")).toThrow(/invalid cron/i);
    expect(() => validateTrigger({ type: "interval", everyMs: 500 })).toThrow(/>= 1000/);
  });

  it("handles IANA timezones and DST transitions via croner", () => {
    // Asia/Shanghai (UTC+8): 09:00 local == 01:00 UTC
    const shanghaiNext = computeNextCronTime(
      "0 9 * * *",
      "Asia/Shanghai",
      Date.parse("2026-12-29T00:00:00.000Z"),
    );
    expect(new Date(shanghaiNext).toISOString()).toBe("2026-12-29T01:00:00.000Z");

    // America/New_York spring-forward day (2026-03-08): 09:00 EDT == 13:00 UTC
    const nyNext = computeNextCronTime(
      "0 9 * * *",
      "America/New_York",
      Date.parse("2026-03-08T06:00:00.000Z"),
    );
    expect(new Date(nyNext).toISOString()).toBe("2026-03-08T13:00:00.000Z");
  });

  it("computes next run timestamps and collects bounded due slots", () => {
    const baseMs = Date.parse("2026-12-29T08:00:00.000Z");
    const nextCron = computeNextCronTime("30 9 * * *", "UTC", baseMs);
    expect(new Date(nextCron).toISOString()).toBe("2026-12-29T09:30:00.000Z");
    expect(computeInitialNextRunAt({ type: "manual" }, baseMs)).toBeNull();

    const { dueSlots, nextRunAt } = collectDueSlots(
      { type: "interval", everyMs: 60_000 },
      "2026-12-29T08:00:00.000Z",
      Date.parse("2026-12-29T08:03:00.000Z"),
      2,
    );
    expect(dueSlots).toEqual(["2026-12-29T08:02:00.000Z", "2026-12-29T08:03:00.000Z"]);
    expect(nextRunAt).toBe("2026-12-29T08:04:00.000Z");
  });
});

describe("dataset-quality", () => {
  it("flags empty batches, row drops, missing fields, and duplicate primary keys", () => {
    expect(evaluateQualityGate([], 5).ok).toBe(false);
    expect(
      evaluateQualityGate([{ id: "1" }, { id: "1" }, {}], 10, {
        requiredFields: ["id"],
        primaryKeyField: "id",
        maxRowDropRatio: 0.5,
      }).issues.length,
    ).toBeGreaterThanOrEqual(3);
  });
});

describe("extension-manifest", () => {
  it("detects workflow cycles and missing dataset/operation references", () => {
    expect(
      hasWorkflowCycle([
        { stepId: "a", dependsOn: ["b"] },
        { stepId: "b", dependsOn: ["a"] },
      ]),
    ).toBe(true);
    expect(hasWorkflowCycle([{ stepId: "a" }, { stepId: "b", dependsOn: ["a"] }])).toBe(false);

    const errors = validateExtensionManifestRefs(
      {
        extensionId: "ext-1",
        title: "Ext",
        scope: "personal",
        checks: [
          { id: "c1", title: "C1", datasetId: "missing-ds", severity: "warning", queryRef: "q" },
        ],
        workflows: [
          {
            id: "w1",
            steps: [{ stepId: "s1", operationId: "missing-op", argsTemplate: {} }],
          },
        ],
      },
      {
        hasDatasetCheck: true,
        registeredDatasets: new Set(),
        hasOperationCheck: true,
        hasOperation: () => false,
      },
    );
    expect(errors).toHaveLength(2);
  });
});
