import type {
  RendererPluginBuilder,
  RendererPluginFacet,
  RendererPluginHost,
} from "@coco/plugin-sdk/renderer";
import { type DefinedComponent, defineComponent, useIsStreaming } from "@openuidev/react-lang";
import * as React from "react";
import { z } from "zod/v4";
import { useOpenUICardContext } from "@/genui/card-context";
import {
  registerOpenUIAction,
  registerOpenUIComponent,
  unregisterOpenUIByOwner,
} from "@/genui/library";
import {
  type BlockRendererComponent,
  registerBlockRenderer,
  unregisterBlockRenderersByOwner,
} from "@/renderers/BlockRegistry";
import { useDataSnapshot } from "@/renderers/data-views";
import {
  registerToolCardRenderer,
  type ToolCardRenderer,
  unregisterToolCardsByOwner,
} from "@/renderers/ToolCardRegistry";
import {
  registerSidebarNavItem,
  registerSidebarSection,
  unregisterSidebarByOwner,
} from "@/sidebar/registry";
import type { SidebarNavItemDefinition, SidebarSectionDefinition } from "@/sidebar/types";
import {
  type PluginSettingsCardRenderer,
  registerPluginSettingsCard,
  unregisterPluginSettingsCardByOwner,
} from "./settings-registry";

type OpenUIExtensionAction = Parameters<typeof registerOpenUIAction>[0];

/**
 * Renderer plugin facet following "A factory only declares; host activates."
 * Atomic activation registers every UI contribution with `ownerId = facet.name`
 * and rolls back all partial registrations on error.
 */
export type WebPluginDeclarationBuilder = RendererPluginBuilder<
  Omit<SidebarNavItemDefinition, "ownerId">,
  Omit<SidebarSectionDefinition, "ownerId">,
  BlockRendererComponent,
  ToolCardRenderer,
  DefinedComponent,
  OpenUIExtensionAction,
  PluginSettingsCardRenderer
>;
export type WebPluginHostApi = RendererPluginHost<
  typeof React,
  {
    defineComponent: typeof defineComponent;
    z: typeof z;
    useOpenUICardContext: typeof useOpenUICardContext;
    useDataSnapshot: typeof useDataSnapshot;
    useIsStreaming?: typeof useIsStreaming;
  }
>;
export type WebPluginFacet = RendererPluginFacet<WebPluginDeclarationBuilder, WebPluginHostApi>;

export interface ActivatedWebPluginRecord {
  name: string;
  version: string;
  counts: {
    sidebarNavItems: number;
    sidebarSections: number;
    blockRenderers: number;
    toolCardRenderers: number;
    openuiComponents: number;
    openuiActions: number;
    settingsCards: number;
  };
}

const activeWebPlugins = new Map<
  string,
  {
    record: ActivatedWebPluginRecord;
    restore: () => void;
  }
>();

function cleanupWebOwner(ownerId: string): void {
  unregisterSidebarByOwner(ownerId);
  unregisterBlockRenderersByOwner(ownerId);
  unregisterToolCardsByOwner(ownerId);
  unregisterOpenUIByOwner(ownerId);
  unregisterPluginSettingsCardByOwner(ownerId);
}

export function activateWebPlugin(
  facet: WebPluginFacet,
  host?: WebPluginHostApi,
  replace = false,
): ActivatedWebPluginRecord {
  const previous = activeWebPlugins.get(facet.name);
  if (previous && !replace) {
    throw new Error(`Web plugin "${facet.name}" is already active`);
  }

  const navItems: Array<Omit<SidebarNavItemDefinition, "ownerId">> = [];
  const sections: Array<Omit<SidebarSectionDefinition, "ownerId">> = [];
  const blocks: Array<{ lang: string; renderer: BlockRendererComponent }> = [];
  const toolCards: Array<{ toolName: string; renderer: ToolCardRenderer }> = [];
  const openuiComponents: Array<{
    component: DefinedComponent;
    slots?: string[];
    selfFramed?: boolean;
    group?: string;
    example?: string;
  }> = [];
  const openuiActions: OpenUIExtensionAction[] = [];
  const settingsCards: PluginSettingsCardRenderer[] = [];

  const resolvedHost: WebPluginHostApi = host ?? {
    React,
    invokeOperation: async () => {
      throw new Error("Plugin host invokeOperation is unavailable in this environment");
    },
    openui: {
      defineComponent,
      z,
      useOpenUICardContext,
      useDataSnapshot,
      useIsStreaming,
    },
  };

  facet.declare(
    {
      sidebarNavItem: (item) => navItems.push(item),
      sidebarSection: (section) => sections.push(section),
      blockRenderer: (lang, renderer) => blocks.push({ lang, renderer }),
      toolCardRenderer: (toolName, renderer) => toolCards.push({ toolName, renderer }),
      openuiComponent: (component, opts) =>
        openuiComponents.push({
          component,
          slots: opts?.slots,
          selfFramed: opts?.selfFramed,
          group: opts?.group,
          example: opts?.example,
        }),
      openuiAction: (action) => openuiActions.push(action),
      settingsCard: (renderer) => settingsCards.push(renderer),
    },
    resolvedHost,
  );

  // Collect first: syntax and declaration failures must leave the live UI mounted.
  if (previous) deactivateWebPlugin(facet.name);
  try {
    for (const item of navItems) {
      registerSidebarNavItem({ ...item, ownerId: facet.name });
    }
    for (const section of sections) {
      registerSidebarSection({ ...section, ownerId: facet.name });
    }
    for (const block of blocks) {
      registerBlockRenderer(block.lang, block.renderer, { ownerId: facet.name });
    }
    for (const card of toolCards) {
      registerToolCardRenderer(card.toolName, card.renderer, { ownerId: facet.name });
    }
    for (const comp of openuiComponents) {
      registerOpenUIComponent(comp.component, {
        ownerId: facet.name,
        slots: comp.slots,
        selfFramed: comp.selfFramed,
        group: comp.group,
        example: comp.example,
      });
    }
    for (const action of openuiActions) {
      registerOpenUIAction(action, { ownerId: facet.name });
    }
    for (const card of settingsCards) {
      registerPluginSettingsCard(facet.name, card);
    }
  } catch (err) {
    cleanupWebOwner(facet.name);
    previous?.restore();
    throw err;
  }

  const record: ActivatedWebPluginRecord = {
    name: facet.name,
    version: facet.version,
    counts: {
      sidebarNavItems: navItems.length,
      sidebarSections: sections.length,
      blockRenderers: blocks.length,
      toolCardRenderers: toolCards.length,
      openuiComponents: openuiComponents.length,
      openuiActions: openuiActions.length,
      settingsCards: settingsCards.length,
    },
  };
  activeWebPlugins.set(facet.name, {
    record,
    restore: () => activateWebPlugin(facet, resolvedHost),
  });
  return record;
}

export function deactivateWebPlugin(pluginName: string): boolean {
  if (!activeWebPlugins.has(pluginName)) return false;
  cleanupWebOwner(pluginName);
  activeWebPlugins.delete(pluginName);
  return true;
}

export function listActivatedWebPlugins(): ActivatedWebPluginRecord[] {
  return [...activeWebPlugins.values()].map(({ record }) => record);
}
