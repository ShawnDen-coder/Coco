import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  OP_ALERTS,
  OP_COMPARE,
  OP_CURRENT,
  OP_FORECAST,
  OP_PREVIEW_ALERT,
  OP_SET_ALERT,
} from "../contract.js";
import { createWeatherServerFacet } from "../server.js";

function collectOps(facet) {
  const ops = new Map();
  facet.declare({
    operation: (def) => ops.set(def.operationId, def),
    connector: () => {},
    uiAction: () => {},
    runsOf: () => {},
    onDispose: () => {},
  });
  return ops;
}

describe("studio.weather example plugin", () => {
  it("returns pinned uiHints for table, record, chart, diff, and exit-7 recovery", async () => {
    const ops = collectOps(createWeatherServerFacet());

    const fc = await ops.get(OP_FORECAST).execute({ city: undefined });
    assert.equal(fc.outcome, "confirmed");
    assert.equal(fc.data.records.length, 20);
    assert.equal(fc.details.uiHint.view, "table");
    assert.equal(fc.details.uiHint.pinned, true);

    const parsedCur = ops.get(OP_CURRENT).inputSchema.safeParse({ city: "上海" });
    assert.equal(parsedCur.success, true);
    const cur = await ops.get(OP_CURRENT).execute(parsedCur.data);
    assert.equal(cur.details.uiHint.view, "record");

    const cmp = await ops.get(OP_COMPARE).execute({ metric: "rainPct" });
    assert.equal(cmp.details.uiHint.view, "chart");
    assert.equal(cmp.data.records.length, 5);

    const prev = await ops.get(OP_PREVIEW_ALERT).execute({
      city: "Shanghai",
      minTempC: 4,
      maxTempC: 36,
      rainThresholdPct: 60,
    });
    assert.equal(prev.details.uiHint.view, "diff");
    assert.ok(prev.data.previewToken);

    // Simulated exit-7 unknown outcome returns recovery uiHint and never mutates alert table.
    const unknown = await ops.get(OP_SET_ALERT).execute({
      city: "Shanghai",
      minTempC: 4,
      maxTempC: 36,
      rainThresholdPct: 60,
      previewToken: prev.data.previewToken,
      simulateUnknown: true,
    });
    assert.equal(unknown.outcome, "unknown");
    assert.equal(unknown.details.uiHint.view, "recovery");
    assert.deepEqual(unknown.details.uiHint.recoveryCommand, [
      "weather",
      "alerts",
      "--city",
      "Shanghai",
      "--json",
    ]);

    // Fresh preview -> real save updates alert list.
    const prev2 = await ops.get(OP_PREVIEW_ALERT).execute({
      city: "Beijing",
      minTempC: 2,
      maxTempC: 38,
      rainThresholdPct: 50,
    });
    const saved = await ops.get(OP_SET_ALERT).execute({
      city: "Beijing",
      minTempC: 2,
      maxTempC: 38,
      rainThresholdPct: 50,
      previewToken: prev2.data.previewToken,
      simulateUnknown: false,
    });
    assert.equal(saved.outcome, "confirmed");
    const alerts = await ops.get(OP_ALERTS).execute({});
    assert.equal(alerts.data.records.length, 2);
  });
});
