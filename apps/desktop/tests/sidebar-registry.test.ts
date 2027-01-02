import { describe, expect, it } from "vitest";
import {
  moveItemId,
  orderByIds,
  reconcileSidebarPreferences,
  registerSidebarNavItem,
  registerSidebarSection,
  reorderItemIds,
} from "../renderer/sidebar/registry";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from "../renderer/sidebar/types";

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
    expect(reorderItemIds(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
    expect(reorderItemIds(["a", "b", "c"], "a", "c", "after")).toEqual(["b", "c", "a"]);
    expect(reorderItemIds(["a", "b", "c"], "b", "b", "before")).toEqual(["a", "b", "c"]);
  });

  it("clamps and persists sidebar width safely across reconciliation", () => {
    expect(clampSidebarWidth(undefined)).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
    expect(clampSidebarWidth(80)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(900)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(340.6)).toBe(341);

    const prefs = reconcileSidebarPreferences({
      version: 1,
      width: 360,
      navOrder: [],
      hiddenNavIds: [],
      sectionOrder: [],
      hiddenSectionIds: [],
      collapsedSectionIds: [],
    });
    expect(prefs.width).toBe(360);

    const clamped = reconcileSidebarPreferences({
      version: 1,
      width: 999,
      showRelativeTime: false,
      navOrder: [],
      hiddenNavIds: [],
      sectionOrder: [],
      hiddenSectionIds: [],
      collapsedSectionIds: [],
    });
    expect(clamped.width).toBe(SIDEBAR_MAX_WIDTH);
    expect(clamped.showRelativeTime).toBe(false);
  });
});
