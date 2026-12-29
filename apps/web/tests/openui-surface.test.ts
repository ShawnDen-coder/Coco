import { createParser } from "@openuidev/react-lang";
import { describe, expect, it } from "vitest";
import { COCO_OPENUI_SYSTEM_PROMPT, cocoOpenUILibrary } from "../src/genui/library";
import { SurfaceStateStore } from "../src/renderers/surface-state";

describe("SurfaceStateStore", () => {
  it("preserves user edits across re-declarations and tracks dirtySnapshot", () => {
    const store = new SurfaceStateStore();
    store.declare("s1:m1:0", "status", "pending");
    expect(store.get("s1:m1:0", "status")).toBe("pending");
    expect(store.isDirty("s1:m1:0")).toBe(false);

    store.set("s1:m1:0", "status", "approved");
    // Re-declaring the field (e.g. after streaming/partial rerender) must keep user's edit.
    store.declare("s1:m1:0", "status", "pending");
    store.declare("s1:m1:0", "note", "");

    expect(store.get("s1:m1:0", "status")).toBe("approved");
    expect(store.getDirtySnapshot("s1:m1:0")).toEqual({ status: "approved" });
    expect(store.getSnapshot("s1:m1:0")).toEqual({ status: "approved", note: "" });
  });
});

describe("cocoOpenUILibrary", () => {
  it("generates a prompt and parses a valid OpenUI Lang program cleanly", () => {
    expect(COCO_OPENUI_SYSTEM_PROMPT).toContain("Card");
    expect(COCO_OPENUI_SYSTEM_PROMPT).toContain("expectedPreimageHash");

    const parser = createParser(cocoOpenUILibrary.toJSONSchema(), cocoOpenUILibrary.root);
    const program = [
      'root = Card("Item #101", "Ready for review", ["sys-a:scope-a:Item/101"], "ref_abc", "hash123", [kv, tbl, form, bar])',
      'kv = KvList([{ label: "Status", value: "pending" }])',
      'tbl = DataTable([{ key: "id", label: "ID" }], [{ id: "101" }])',
      'form = Form("edit", [noteField])',
      'noteField = TextField("note", "Note", "Optional note", "")',
      "bar = ActionBar([btn])",
      'btn = ActionButton("Approve", "item.set_status", "m1:0:approve", "item.set_status", "scope-a", "rpc", "primary", true, ["sys-a:scope-a:Item/101"], "hash123", { id: "101" })',
    ].join("\n");

    const result = parser.parse(program);
    expect(result.meta.errors).toEqual([]);
    expect(result.root).toBeTruthy();
  });
});
