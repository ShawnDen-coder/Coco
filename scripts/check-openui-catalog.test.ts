import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePluginPackageDir } from "@coco/plugin-sdk/node";
import { describe, expect, it } from "vitest";
import {
  createParser,
  type DefinedComponent,
  defineComponent,
} from "../apps/desktop/node_modules/@openuidev/react-lang/dist/index.mjs";
import { z } from "../apps/desktop/node_modules/zod/v4/index.js";
import {
  cocoOpenUILibrary,
  getActiveOpenUILibrary,
  OPENUI_CORE_COMPONENT_GROUPS as RENDERER_CORE_COMPONENT_GROUPS,
  registerOpenUIComponent,
  unregisterOpenUIByOwner,
} from "../apps/desktop/renderer/genui/library.js";
import {
  formatCoreOpenUIPrompt,
  OPENUI_CORE_ACTIONS,
  OPENUI_CORE_COMPONENT_GROUPS,
  OPENUI_CORE_COMPONENTS,
  OPENUI_CORE_PROMPT_EXAMPLES,
  OPENUI_CORE_ROOT,
  type OpenUIComponentCatalogEntry,
} from "../packages/runtime/src/genui/catalog.js";

describe("OpenUI catalog parity between runtime prompt and renderer library", () => {
  it("matches root, component names, prop keys, and action names exactly", () => {
    expect(cocoOpenUILibrary.root).toBe(OPENUI_CORE_ROOT);

    const rendererSchema = cocoOpenUILibrary.toJSONSchema() as {
      $defs?: Record<string, { properties?: Record<string, unknown> }>;
    };
    const rendererComponentNames = Object.keys(cocoOpenUILibrary.components).sort();
    const catalogComponentNames = Object.keys(OPENUI_CORE_COMPONENTS).sort();
    expect(rendererComponentNames).toEqual(catalogComponentNames);

    for (const [name, catalogProps] of Object.entries(OPENUI_CORE_COMPONENTS)) {
      const def = rendererSchema.$defs?.[name];
      expect(def, `Missing JSON schema def for ${name}`).toBeDefined();
      const rendererProps = Object.keys(def?.properties ?? {}).sort();
      expect(rendererProps, `Prop drift detected on component ${name}`).toEqual(
        [...catalogProps].sort(),
      );
    }

    const rendererActions = Object.keys(cocoOpenUILibrary.actions ?? {}).sort();
    expect(rendererActions).toEqual([...OPENUI_CORE_ACTIONS].sort());

    // Component groups stay identical between runtime prompt and renderer library.
    expect(RENDERER_CORE_COMPONENT_GROUPS).toEqual(OPENUI_CORE_COMPONENT_GROUPS);
    const groupedNames = OPENUI_CORE_COMPONENT_GROUPS.flatMap((g) => g.components).sort();
    expect(groupedNames).toEqual(catalogComponentNames);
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

  it("keeps every plugin server/web OpenUI component declaration and example in sync", async () => {
    const packagesRoot = resolve(import.meta.dirname, "../packages");
    const pluginDirs = readdirSync(packagesRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith("plugin-") && d.name !== "plugin-sdk")
      .map((d) => join(packagesRoot, d.name));

    for (const project of pluginDirs) {
      const pluginDir = resolvePluginPackageDir(project);
      if (!pluginDir) throw Error(`Build plugin first: ${project}`);
      const serverEntry = join(pluginDir, "server.js");
      const webEntry = join(pluginDir, "web.js");
      const serverMod = (await import(pathToFileURL(serverEntry).href)) as {
        serverFacet?: { declare(b: unknown): void };
        default?: { declare(b: unknown): void };
      };
      const webMod = (await import(pathToFileURL(webEntry).href)) as {
        webFacet?: { name: string; declare(b: unknown, host: unknown): void };
        default?: { name: string; declare(b: unknown, host: unknown): void };
      };
      const serverFacet = serverMod.serverFacet ?? serverMod.default;
      const webFacet = webMod.webFacet ?? webMod.default;
      if (!serverFacet || !webFacet) continue;

      const serverSpecs: OpenUIComponentCatalogEntry[] = [];
      serverFacet.declare({
        operation: () => {},
        connector: () => {},
        uiAction: () => {},
        runsOf: () => {},
        onDispose: () => {},
        openuiComponent: (spec: OpenUIComponentCatalogEntry) => serverSpecs.push(spec),
      });

      const webComponents: DefinedComponent[] = [];
      webFacet.declare(
        {
          sidebarNavItem: () => {},
          sidebarSection: () => {},
          blockRenderer: () => {},
          toolCardRenderer: () => {},
          openuiComponent: (comp: DefinedComponent) => webComponents.push(comp),
          openuiAction: () => {},
          settingsCard: () => {},
          appView: () => {},
        },
        {
          React: {
            createElement: () => null,
            useState: () => [null, () => {}],
            useEffect: () => {},
            useCallback: (fn: unknown) => fn,
          },
          renderViewLink: () => null,
          invokeOperation: async () => ({ outcome: "confirmed", data: {} }),
          openui: {
            defineComponent,
            z,
            useOpenUICardContext: () => {
              throw new Error("unused in parity check");
            },
            useDataSnapshot: () => {
              throw new Error("unused in parity check");
            },
          },
        },
      );

      // Every plugin that contributes OpenUI components must match 1:1 on name, props, and requiredness.
      expect(
        webComponents.map((c) => c.name).sort(),
        `Component list drift in ${pluginDir}`,
      ).toEqual(serverSpecs.map((s) => s.name).sort());

      if (serverSpecs.length === 0) continue;

      const ownerId = `parity:${webFacet.name}`;
      try {
        for (const comp of webComponents) {
          registerOpenUIComponent(comp, { ownerId });
        }
        const activeLib = getActiveOpenUILibrary();
        const schema = activeLib.toJSONSchema() as {
          $defs?: Record<string, { properties?: Record<string, unknown>; required?: string[] }>;
        };
        const parser = createParser(schema, activeLib.root);
        const prompt = formatCoreOpenUIPrompt("", serverSpecs);

        for (const spec of serverSpecs) {
          const def = schema.$defs?.[spec.name];
          expect(def, `Missing schema def for ${spec.name}`).toBeDefined();
          expect(Object.keys(def?.properties ?? {}).sort(), `Arg drift on ${spec.name}`).toEqual(
            spec.args.map((a) => a.name).sort(),
          );
          const expectedRequired = spec.args
            .filter((a) => a.required)
            .map((a) => a.name)
            .sort();
          expect((def?.required ?? []).sort(), `Requiredness drift on ${spec.name}`).toEqual(
            expectedRequired,
          );
          expect(prompt).toContain(`${spec.name}(`);

          if (spec.example) {
            const parsed = parser.parse(spec.example);
            expect(parsed.meta.errors, `Invalid example on ${spec.name}:\n${spec.example}`).toEqual(
              [],
            );
            expect(parsed.root).toBeTruthy();
          }
        }
      } finally {
        unregisterOpenUIByOwner(ownerId);
      }
    }
  });
});
