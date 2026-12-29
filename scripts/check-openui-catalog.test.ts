import { describe, expect, it } from "vitest";
import {
  formatCoreOpenUIPrompt,
  OPENUI_CORE_ACTIONS,
  OPENUI_CORE_COMPONENTS,
  OPENUI_CORE_PROMPT_EXAMPLES,
  OPENUI_CORE_ROOT,
} from "../apps/server/src/genui/catalog.js";
import { createParser } from "../apps/web/node_modules/@openuidev/react-lang/dist/index.mjs";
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

  it("emits strictly positional OpenUI prompt examples that parse without errors", () => {
    const prompt = formatCoreOpenUIPrompt();
    expect(prompt).not.toContain("dataRef=");
    expect(prompt).toContain("STRICTLY POSITIONAL");

    const parser = createParser(cocoOpenUILibrary.toJSONSchema(), cocoOpenUILibrary.root);
    for (const example of OPENUI_CORE_PROMPT_EXAMPLES) {
      const result = parser.parse(example);
      expect(result.meta.errors, `Invalid prompt example:\n${example}`).toEqual([]);
      expect(result.root).toBeTruthy();
    }
  });
});
