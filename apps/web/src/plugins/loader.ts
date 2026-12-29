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
 * Browser-side plugin facet following "A factory only declares; host activates."
 * Atomic activation registers every UI contribution with `ownerId = facet.name`
 * and rolls back all partial registrations on error.
 */
export interface WebPluginDeclarationBuilder {
  sidebarNavItem(item: Omit<SidebarNavItemDefinition, "ownerId">): void;
  sidebarSection(section: Omit<SidebarSectionDefinition, "ownerId">): void;
  blockRenderer(lang: string, renderer: BlockRendererComponent): void;
  toolCardRenderer(toolName: string, renderer: ToolCardRenderer): void;
  openuiComponent(
    component: DefinedComponent,
    options?: {
      slots?: string[];
      selfFramed?: boolean;
      group?: string;
      example?: string;
    },
  ): void;
  openuiAction(action: OpenUIExtensionAction): void;
  settingsCard(renderer: PluginSettingsCardRenderer): void;
}

export interface WebPluginHostApi {
  readonly React: typeof React;
  invokeOperation: (operationId: string, input?: unknown) => Promise<unknown>;
  readSnapshotPage?: (
    dataRef: string,
    opts?: { offset?: number; limit?: number },
  ) => Promise<unknown>;
  copyText?: (text: string) => Promise<void>;
  readonly openui?: {
    defineComponent: typeof defineComponent;
    z: typeof z;
    useOpenUICardContext: typeof useOpenUICardContext;
    useDataSnapshot: typeof useDataSnapshot;
    useIsStreaming?: typeof useIsStreaming;
  };
}

export interface WebPluginFacet {
  name: string;
  version: string;
  declare(builder: WebPluginDeclarationBuilder, host?: WebPluginHostApi): void;
}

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

const activeWebPlugins = new Map<string, ActivatedWebPluginRecord>();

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
): ActivatedWebPluginRecord {
  if (activeWebPlugins.has(facet.name)) {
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
  activeWebPlugins.set(facet.name, record);
  return record;
}

export function deactivateWebPlugin(pluginName: string): boolean {
  if (!activeWebPlugins.has(pluginName)) return false;
  cleanupWebOwner(pluginName);
  activeWebPlugins.delete(pluginName);
  return true;
}

export function listActivatedWebPlugins(): ActivatedWebPluginRecord[] {
  return [...activeWebPlugins.values()];
}
