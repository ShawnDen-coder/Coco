import { describe, expect, it } from "vitest";
import {
  OPENUI_CORE_ACTIONS,
  OPENUI_CORE_COMPONENTS,
  OPENUI_CORE_ROOT,
} from "../apps/server/src/genui/catalog.js";
import { cocoOpenUILibrary } from "../apps/web/src/genui/library.js";

describe("OpenUI catalog parity between server prompt and web library", () => {
  it("matches root, component names, prop keys, and action names exactly", () => {
    expect(cocoOpenUILibrary.root).toBe(OPENUI_CORE_ROOT);

    const webSchema = cocoOpenUILibrary.toJSONSchema() as {
      $defs?: Record<string, { properties?: Record<string, unknown> }>;
    };
    const webComponentNames = Object.keys(cocoOpenUILibrary.components).sort();
    const serverComponentNames = Object.keys(OPENUI_CORE_COMPONENTS).sort();
    expect(webComponentNames).toEqual(serverComponentNames);

    for (const [name, serverProps] of Object.entries(OPENUI_CORE_COMPONENTS)) {
      const def = webSchema.$defs?.[name];
      expect(def, `Missing JSON schema def for ${name}`).toBeDefined();
      const webProps = Object.keys(def?.properties ?? {}).sort();
      expect(webProps, `Prop drift detected on component ${name}`).toEqual([...serverProps].sort());
    }

    const webActions = Object.keys(cocoOpenUILibrary.actions ?? {}).sort();
    expect(webActions).toEqual([...OPENUI_CORE_ACTIONS].sort());
  });
});
