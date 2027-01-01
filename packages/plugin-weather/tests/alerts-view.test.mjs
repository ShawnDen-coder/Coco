import assert from "node:assert/strict";
import test from "node:test";
import { OP_ALERTS } from "../dist/contract.js";
import { createWeatherAlerts } from "../dist/web/alerts.js";

for (const inline of [true, false])
  test(`loads only one alert list on mount (inline=${inline})`, async () => {
    const calls = [];
    const effects = [];
    const react = {
      createElement: (type, props, ...children) => ({ type, props, children }),
      useState: (initial) => [initial, () => {}],
      useCallback: (fn) => fn,
      useRef: (current) => ({ current }),
      useEffect: (fn) => effects.push(fn),
    };
    const Alerts = createWeatherAlerts(react, async (id) => {
      calls.push(id);
      return { outcome: "confirmed", data: { records: [] } };
    });
    const counts = [];
    Alerts({ inline, onCount: (count) => counts.push(count) });
    for (const effect of effects) effect();
    await Promise.resolve();
    assert.deepEqual(calls, [OP_ALERTS]);
    assert.deepEqual(counts, [0]);
  });
