import { defineComponent } from "@openuidev/react-lang";
import { Blocks } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import {
  getActiveOpenUILibrary,
  registerOpenUIComponent,
  unregisterOpenUIByOwner,
} from "../renderer/genui/library";
import {
  getBlockRenderer,
  registerBlockRenderer,
  subscribeBlockRegistry,
  unregisterBlockRenderersByOwner,
} from "../renderer/renderers/BlockRegistry";
import {
  getToolCardRenderer,
  registerToolCardRenderer,
  subscribeToolCardRegistry,
  unregisterToolCardsByOwner,
} from "../renderer/renderers/ToolCardRegistry";
import {
  getSidebarNavItem,
  registerSidebarNavItem,
  subscribeSidebarRegistry,
  unregisterSidebarByOwner,
} from "../renderer/sidebar/registry";

describe("UI registries safety and owner lifecycle", () => {
  it("guards BlockRegistry against prototype keys and cleans up by owner", () => {
    expect(getBlockRenderer("constructor")).toBeUndefined();
    expect(getBlockRenderer("toString")).toBeUndefined();
    expect(getBlockRenderer("__proto__")).toBeUndefined();

    const listener = vi.fn();
    const unsubscribe = subscribeBlockRegistry(listener);
    registerBlockRenderer("custom_chart", () => null, { ownerId: "plugin-a" });
    expect(getBlockRenderer("custom_chart")).toBeTypeOf("function");
    expect(listener).toHaveBeenCalledTimes(1);

    expect(unregisterBlockRenderersByOwner("plugin-a")).toBe(1);
    expect(getBlockRenderer("custom_chart")).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it("supports ToolCardRegistry custom renderers and owner cleanup", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToolCardRegistry(listener);
    registerToolCardRenderer("custom_tool", () => null, { ownerId: "plugin-b" });
    expect(getToolCardRenderer("custom_tool")).toBeTypeOf("function");
    expect(listener).toHaveBeenCalledTimes(1);

    expect(unregisterToolCardsByOwner("plugin-b")).toBe(1);
    expect(getToolCardRenderer("custom_tool")).toBeUndefined();
    unsubscribe();
  });

  it("supports Sidebar nav renderView registration and owner cleanup", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSidebarRegistry(listener);
    registerSidebarNavItem({
      id: "plugin_view",
      label: "Plugin",
      icon: Blocks,
      defaultVisible: true,
      order: 50,
      ownerId: "plugin-c",
      renderView: () => null,
      onSelect: () => {},
    });
    expect(getSidebarNavItem("plugin_view")?.renderView).toBeTypeOf("function");
    expect(listener).toHaveBeenCalledTimes(1);

    expect(unregisterSidebarByOwner("plugin-c")).toBe(1);
    expect(getSidebarNavItem("plugin_view")).toBeUndefined();
    unsubscribe();
  });

  it("extends OpenUI library safely without overriding core components", () => {
    const fakeCard = defineComponent({
      name: "Card",
      description: "override attempt",
      props: z.object({ title: z.string() }),
      component: () => null,
    });
    expect(() => registerOpenUIComponent(fakeCard, { ownerId: "plugin-d" })).toThrow(/override/i);

    const customBadge = defineComponent({
      name: "StatusPill",
      description: "Plugin status pill",
      props: z.object({ label: z.string() }),
      component: () => null,
    });
    registerOpenUIComponent(customBadge, { ownerId: "plugin-d" });
    expect(Object.keys(getActiveOpenUILibrary().components)).toContain("StatusPill");

    expect(unregisterOpenUIByOwner("plugin-d")).toBe(1);
    expect(Object.keys(getActiveOpenUILibrary().components)).not.toContain("StatusPill");
  });
});
