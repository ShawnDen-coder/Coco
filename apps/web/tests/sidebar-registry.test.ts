import { describe, expect, it } from "vitest";
import {
  moveItemId,
  orderByIds,
  reconcileSidebarPreferences,
  registerSidebarNavItem,
  registerSidebarSection,
} from "../src/sidebar/registry";

const dummyIcon = (() => null) as never;

describe("sidebar extensible registry", () => {
  it("reconciles saved preferences while appending newly registered modules", () => {
    registerSidebarNavItem({
      id: "alpha",
      label: "Alpha",
      icon: dummyIcon,
      defaultVisible: true,
      order: 1,
      onSelect: () => {},
    });
    registerSidebarNavItem({
      id: "beta",
      label: "Beta",
      icon: dummyIcon,
      defaultVisible: false,
      order: 2,
      onSelect: () => {},
    });
    registerSidebarSection({
      id: "sec_a",
      label: "A",
      defaultVisible: true,
      defaultCollapsed: false,
      order: 1,
      render: () => null,
    });
    registerSidebarSection({
      id: "sec_b",
      label: "B",
      defaultVisible: true,
      defaultCollapsed: true,
      order: 2,
      render: () => null,
    });

    const prefs = reconcileSidebarPreferences({
      version: 1,
      collapsed: true,
      navOrder: ["alpha", "removed_item"],
      hiddenNavIds: ["removed_item"],
      sectionOrder: ["sec_a"],
      hiddenSectionIds: [],
      collapsedSectionIds: [],
    });

    expect(prefs.collapsed).toBe(true);
    expect(prefs.navOrder).toEqual(["alpha", "beta"]);
    expect(prefs.hiddenNavIds).toEqual(["beta"]);
    expect(prefs.sectionOrder).toEqual(["sec_a", "sec_b"]);
    expect(prefs.collapsedSectionIds).toEqual(["sec_b"]);
  });

  it("reorders items safely", () => {
    expect(moveItemId(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveItemId(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(moveItemId(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
    expect(
      orderByIds([{ id: "c" }, { id: "a" }, { id: "b" }], ["b", "a"]).map((x) => x.id),
    ).toEqual(["b", "a", "c"]);
  });
});
