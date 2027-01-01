import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TurnTools, useTurnPreviews } from "../renderer/genui/turn-previews";
import type { ToolCallView } from "../renderer/lib/orpc";

const owner = "example.weather";
const operationId = "example.weather.current";
const meta = { ownerId: owner, system: "weather", operationId };
function tool(id: string, overrides: Partial<ToolCallView> = {}): ToolCallView {
  return {
    toolCallId: id,
    toolName: "cli_call",
    argsSummary: "{}",
    status: "completed",
    outcome: "confirmed",
    uiHint: { view: "record", ...meta },
    output: JSON.stringify({ ok: true, meta, preview: id }),
    ...overrides,
  };
}
function Preview() {
  return useTurnPreviews(owner, operationId).join(",");
}
function render(tools: ToolCallView[]) {
  return renderToStaticMarkup(
    createElement(TurnTools.Provider, { value: tools }, createElement(Preview)),
  );
}
it("returns only successful previews in this answer, newest first, checking both the UI hint and receipt", () => {
  expect(
    render([
      tool("earlier"),
      tool("wrong owner", { uiHint: { view: "record", ...meta, ownerId: "other" } }),
      tool("unbound", { uiHint: { view: "record", system: owner, operationId } }),
      tool("wrong operation", { uiHint: { view: "record", ...meta, operationId: "other" } }),
      tool("failed", { outcome: "rejected" }),
      tool("truncated", { output: '{"ok":true,' }),
      tool("bad receipt", { output: JSON.stringify({ ok: false, meta, preview: 3 }) }),
      tool("mismatched source", {
        output: JSON.stringify({ ok: true, meta: { ...meta, system: "other" }, preview: 4 }),
      }),
      tool("latest"),
    ]),
  ).toBe("latest,earlier");
  expect(render([])).toBe("");
  expect(renderToStaticMarkup(createElement(Preview))).toBe("");
});
