import { defineComponent } from "@openuidev/react-lang";
import { Blocks } from "lucide-react";
import { describe, expect, it } from "vitest";
import { z } from "zod/v4";
import { getActiveOpenUILibrary } from "../renderer/genui/library";
import {
  activateWebPlugin,
  deactivateWebPlugin,
  listActivatedWebPlugins,
} from "../renderer/plugins/loader";
import { getPluginSettingsCard } from "../renderer/plugins/settings-registry";
import { getBlockRenderer } from "../renderer/renderers/BlockRegistry";
import { getToolCardRenderer } from "../renderer/renderers/ToolCardRegistry";
import { getSidebarNavItem } from "../renderer/sidebar/registry";

describe("web plugin facet loader", () => {
  it("rejects reserved and cross-owner names before replacing a working facet", () => {
    const badge = defineComponent({
      name: "OwnedBadge",
      description: "Demo",
      props: z.object({}),
      component: () => null,
    });
    const original = () => null;
    const other = () => null;
    const first = { name: "demo.first", version: "1" };
    const second = { name: "demo.second", version: "1" };
    activateWebPlugin({
      ...first,
      declare: (b) => {
        b.blockRenderer("owned", original);
        b.openuiComponent(badge);
        b.toolCardRenderer("demo.read", original);
      },
    });
    activateWebPlugin({ ...second, declare: (b) => b.blockRenderer("other", other) });
    try {
      for (const key of ["OPENUI", "Owned"]) {
        expect(() =>
          activateWebPlugin(
            { ...second, declare: (b) => b.blockRenderer(key, other) },
            undefined,
            true,
          ),
        ).toThrow();
      }
      expect(() =>
        activateWebPlugin({ ...second, declare: (b) => b.openuiComponent(badge) }, undefined, true),
      ).toThrow();
      expect(() =>
        activateWebPlugin(
          { ...second, declare: (b) => b.toolCardRenderer("demo.read", other) },
          undefined,
          true,
        ),
      ).toThrow();
      expect(getBlockRenderer("owned")).toBe(original);
      expect(getBlockRenderer("other")).toBe(other);
      expect(getToolCardRenderer("demo.read")).toBe(original);
    } finally {
      deactivateWebPlugin(first.name);
      deactivateWebPlugin(second.name);
    }
  });
  it("rolls back all partial registrations if any contribution fails", () => {
    const coreOverride = defineComponent({
      name: "Card",
      description: "illegal override",
      props: z.object({ title: z.string() }),
      component: () => null,
    });

    expect(() =>
      activateWebPlugin({
        name: "acme.bad-web",
        version: "0.1.0",
        declare: (b) => {
          b.sidebarNavItem({
            id: "acme_bad_nav",
            label: "Bad",
            icon: Blocks,
            defaultVisible: true,
            order: 60,
            onSelect: () => {},
          });
          b.blockRenderer("acme_bad_block", () => null);
          b.toolCardRenderer("acme_bad_tool", () => null);
          b.settingsCard(() => null);
          b.openuiComponent(coreOverride);
        },
      }),
    ).toThrow(/override/i);

    expect(getSidebarNavItem("acme_bad_nav")).toBeUndefined();
    expect(getBlockRenderer("acme_bad_block")).toBeUndefined();
    expect(getToolCardRenderer("acme_bad_tool")).toBeUndefined();
    expect(getPluginSettingsCard("acme.bad-web")).toBeUndefined();
    expect(listActivatedWebPlugins()).toEqual([]);
  });

  it("activates and cleanly deactivates all UI facet contributions together", () => {
    const badge = defineComponent({
      name: "AcmeBadge",
      description: "Badge",
      props: z.object({ text: z.string() }),
      component: () => null,
    });

    const record = activateWebPlugin({
      name: "acme.good-web",
      version: "0.1.0",
      declare: (b) => {
        b.sidebarNavItem({
          id: "acme_good_nav",
          label: "Acme",
          icon: Blocks,
          defaultVisible: true,
          order: 60,
          renderView: () => null,
          onSelect: () => {},
        });
        b.blockRenderer("acme_block", () => null);
        b.toolCardRenderer("acme_tool", () => null);
        b.settingsCard(() => null);
        b.openuiComponent(badge);
      },
    });

    expect(record.counts.sidebarNavItems).toBe(1);
    expect(record.counts.settingsCards).toBe(1);
    expect(getSidebarNavItem("acme_good_nav")?.renderView).toBeTypeOf("function");
    expect(getBlockRenderer("acme_block")).toBeTypeOf("function");
    expect(getToolCardRenderer("acme_tool")).toBeTypeOf("function");
    expect(getPluginSettingsCard("acme.good-web")).toBeTypeOf("function");
    expect(Object.keys(getActiveOpenUILibrary().components)).toContain("AcmeBadge");

    expect(deactivateWebPlugin("acme.good-web")).toBe(true);
    expect(getSidebarNavItem("acme_good_nav")).toBeUndefined();
    expect(getBlockRenderer("acme_block")).toBeUndefined();
    expect(getToolCardRenderer("acme_tool")).toBeUndefined();
    expect(getPluginSettingsCard("acme.good-web")).toBeUndefined();
    expect(Object.keys(getActiveOpenUILibrary().components)).not.toContain("AcmeBadge");
  });
});
