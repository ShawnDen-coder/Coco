import { MAX_APP_VIEWS, pluginViewRoute } from "@coco/app-protocol";
import { describe, expect, it } from "vitest";
import { formatAppViewPrompt } from "../src/genui/catalog.js";
import { SendInputSchema } from "../src/rpc/schemas/chat.js";

const route = pluginViewRoute("sample.times", {
  id: "calendar",
  title: "Private UI label",
  presentation: "workspace",
  parameters: { day: "date?" },
});
const message = { text: "open", capabilities: { genui: "openui", appViews: [route] } };

describe("app view discovery", () => {
  it("only advertises route metadata and preserves legacy clients", () => {
    expect(SendInputSchema.parse({ text: "hi" }).capabilities).toEqual({ genui: "none" });
    const routes = SendInputSchema.parse(message).capabilities.appViews ?? [];
    const prompt = formatAppViewPrompt(routes, true);
    expect(prompt).toContain("coco://ui/plugins/sample.times/calendar");
    expect(prompt).toContain("day: date?");
    expect(prompt).toContain("OpenView(uri)");
    expect(prompt).toContain("inline in the sentence");
    expect(prompt).toContain("Do not create a card just for navigation");
    expect(prompt).not.toContain("Private UI label");
    expect(formatAppViewPrompt(routes, false)).not.toContain("OpenView");
  });
  it("rejects unbounded or non-routing data before building an agent prompt", () => {
    for (const appViews of [
      [{ ...route, callback: "ignored" }],
      [{ ...route, path: "settings/preferences\nextra" }],
      [{ ...route, parameters: { id: "arbitrary text" } }],
      [route, route],
      [null],
      Array.from({ length: MAX_APP_VIEWS + 1 }, (_, i) => ({
        ...route,
        path: `plugins/demo/view-${i}`,
      })),
    ]) {
      expect(SendInputSchema.safeParse({ text: "open", capabilities: { appViews } }).success).toBe(
        false,
      );
    }
  });
});
