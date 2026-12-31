import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadAppPreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

describe("interface typography", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["smaller", "compact", "default", "large", "larger"])(
    "restores %s from the existing preferences record",
    (fontSize) => {
      const getItem = vi.fn(() => JSON.stringify({ fontSize, fullWidth: true }));
      vi.stubGlobal("window", { localStorage: { getItem } });
      expect(loadAppPreferences()).toMatchObject({ fontSize, fullWidth: true });
      expect(getItem).toHaveBeenCalledWith("coco:app-prefs:v1");
    },
  );

  it("defaults invalid sizes without losing other preferences", () => {
    for (const fontSize of [null, 12, "constructor", ["compact"], "huge"]) {
      vi.stubGlobal("window", {
        localStorage: { getItem: () => JSON.stringify({ fontSize, fullWidth: true }) },
      });
      expect(loadAppPreferences()).toMatchObject({ fontSize: "default", fullWidth: true });
    }
  });

  it("merges type roles independently of text color and responsive variants", () => {
    for (const role of ["caption", "footnote", "subheadline", "body", "headline", "title"]) {
      expect(cn("text-body text-foreground md:text-title", `text-${role}`)).toBe(
        `text-foreground md:text-title text-${role}`,
      );
    }
  });

  it("keeps ordinary desktop and plugin text on the shared scale", () => {
    const root = resolve(import.meta.dirname, "../../..");
    const files = globSync(
      [
        "apps/desktop/renderer/**/*.{ts,tsx,css}",
        "packages/plugin-*/web.js",
        "packages/plugin-*/src/web.tsx",
        "packages/plugin-*/src/web/**/*.tsx",
        "examples/plugin-*/src/**/*.tsx",
        "packages/plugin-*/web/**/*.js",
        "examples/plugin-*/web.js",
      ],
      { cwd: root },
    );
    const violations: string[] = [];
    const utilities =
      /(?<!\.)\b(?:text-(?:(?:xs|sm|base|lg|\d*xl)\b|\[(?:length:)?[\d.]+(?:px|r?em)\])|leading-\d+|(?:leading|tracking|font)-\[)/g;
    const declarations =
      /(?<!-)\b(?:fontSize|fontWeight|lineHeight|letterSpacing|font-size|font-weight|line-height|letter-spacing)\s*:\s*["']?-?[\d.]/g;
    for (const file of files) {
      const path = file.replaceAll("\\", "/");
      const source = readFileSync(resolve(root, file), "utf8");
      for (const [index, line] of source.split("\n").entries()) {
        for (const [value] of [...line.matchAll(utilities), ...line.matchAll(declarations)]) {
          // Fixed-size weather instruments, not labels or regular UI text.
          if (
            path === "packages/plugin-weather/src/web/widgets.tsx" &&
            /^text-\[(24|26|44|52)px\]$/.test(value)
          )
            continue;
          violations.push(`${path}:${index + 1} ${value}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
