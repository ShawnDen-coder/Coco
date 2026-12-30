import { describe, expect, it } from "vitest";
import { splitMessageSegments } from "../renderer/renderers/splitter";

describe("splitMessageSegments", () => {
  it("returns empty array for empty input", () => {
    expect(splitMessageSegments("")).toEqual([]);
  });

  it("splits markdown and closed openui blocks cleanly", () => {
    const input = ["Intro text", "```openui", 'root = Card("Hi")', "```", "Outro text"].join("\n");

    expect(splitMessageSegments(input)).toEqual([
      { id: "md-0", type: "markdown", text: "Intro text" },
      {
        id: "blk-1-openui",
        type: "block",
        lang: "openui",
        code: 'root = Card("Hi")',
        closed: true,
      },
      { id: "md-2", type: "markdown", text: "Outro text" },
    ]);
  });

  it("marks unclosed streaming blocks with closed: false", () => {
    const input = ["Before", "```openui", "root = Stack("].join("\n");
    expect(splitMessageSegments(input)).toEqual([
      { id: "md-0", type: "markdown", text: "Before" },
      { id: "blk-1-openui", type: "block", lang: "openui", code: "root = Stack(", closed: false },
    ]);
  });

  it("handles tilde fences, longer fences containing backticks, and empty lang", () => {
    const input = [
      "~~~ts",
      "const x = 1;",
      "~~~",
      "````markdown",
      "```openui",
      'root = Text("literal")',
      "```",
      "````",
      "```",
      "plain",
      "```",
    ].join("\n");

    expect(splitMessageSegments(input)).toEqual([
      { id: "blk-0-ts", type: "block", lang: "ts", code: "const x = 1;", closed: true },
      {
        id: "blk-1-markdown",
        type: "block",
        lang: "markdown",
        code: '```openui\nroot = Text("literal")\n```',
        closed: true,
      },
      { id: "blk-2-text", type: "block", lang: "", code: "plain", closed: true },
    ]);
  });

  it("recovers inline openui payloads, single-line fences, and up to 3 leading spaces", () => {
    const inlineInput = [
      "我先查看实时紫外线。",
      '  ```openui root = Card("深圳 · 紫外线", "实时指数", [], null, null, [uv]) uv = WeatherUv("深圳")',
      "  ```",
      "说明：今日紫外线中等。",
    ].join("\n");

    expect(splitMessageSegments(inlineInput)).toEqual([
      { id: "md-0", type: "markdown", text: "我先查看实时紫外线。" },
      {
        id: "blk-1-openui",
        type: "block",
        lang: "openui",
        code: 'root = Card("深圳 · 紫外线", "实时指数", [], null, null, [uv]) uv = WeatherUv("深圳")',
        closed: true,
      },
      { id: "md-2", type: "markdown", text: "说明：今日紫外线中等。" },
    ]);

    const singleLine = '```openui root = Card("深圳") ```\n后续说明';
    expect(splitMessageSegments(singleLine)).toEqual([
      {
        id: "blk-0-openui",
        type: "block",
        lang: "openui",
        code: 'root = Card("深圳")',
        closed: true,
      },
      { id: "md-1", type: "markdown", text: "后续说明" },
    ]);
  });
});
