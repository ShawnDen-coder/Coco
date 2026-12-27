import { describe, expect, it } from "vitest";
import { splitMessageSegments } from "../src/renderers/splitter";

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
});
