import type { PluginViewSpec } from "@coco/app-protocol";
import type {
  RendererPluginBuilder,
  RendererPluginFacet,
  RendererPluginHost,
  ResponseLayout,
} from "@coco/plugin-sdk/renderer";
import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import * as React from "react";
import { z } from "zod/v4";
import { AnswerStatement, PluginAnswerLink } from "@/components/AppViewButton";
import { useOpenUICardContext } from "@/genui/card-context";
import {
  checkOpenUINames,
  type ExtensionComponent,
  registerOpenUIAction,
  registerOpenUIComponent,
  unregisterOpenUIByOwner,
} from "@/genui/library";
import { useTurnDataRef, useTurnPreviews } from "@/genui/turn-previews";
import { type PluginView, preparePluginViews, unregisterAppViewsByOwner } from "@/lib/app-views";
import {
  type BlockRendererComponent,
  checkBlockNames,
  registerBlockRenderer,
  unregisterBlockRenderersByOwner,
} from "@/renderers/BlockRegistry";
import { useDataSnapshot } from "@/renderers/data-views";
import {
  checkToolCardNames,
  registerToolCardRenderer,
  type ToolCardRenderer,
  unregisterToolCardsByOwner,
} from "@/renderers/ToolCardRegistry";
import {
  checkNavNames,
  checkSectionNames,
  registerSidebarNavItem,
  registerSidebarSection,
  unregisterSidebarByOwner,
} from "@/sidebar/registry";
import type { SidebarNavItemDefinition, SidebarSectionDefinition } from "@/sidebar/types";
import {
  checkInspectorTabNames,
  type InspectorTabDefinition,
  registerInspectorTab,
  unregisterInspectorTabsByOwner,
} from "./inspector-registry";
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
  ExtensionComponent,
  OpenUIExtensionAction,
  PluginSettingsCardRenderer,
  PluginView["component"],
  Omit<InspectorTabDefinition, "ownerId">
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
    appViews: number;
    inspectorTabs: number;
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
  unregisterAppViewsByOwner(ownerId);
  unregisterSidebarByOwner(ownerId);
  unregisterBlockRenderersByOwner(ownerId);
  unregisterToolCardsByOwner(ownerId);
  unregisterOpenUIByOwner(ownerId);
  unregisterPluginSettingsCardByOwner(ownerId);
  unregisterInspectorTabsByOwner(ownerId);
}

export function activateWebPlugin(
  facet: WebPluginFacet,
  host?: WebPluginHostApi,
  replace = false,
): ActivatedWebPluginRecord {
  const { name: owner, version } = facet;
  const previous = activeWebPlugins.get(owner);
  if (previous && !replace) {
    throw new Error(`Web plugin "${owner}" is already active`);
  }

  const navItems: Array<Omit<SidebarNavItemDefinition, "ownerId">> = [];
  const sections: Array<Omit<SidebarSectionDefinition, "ownerId">> = [];
  const blocks: Array<{ lang: string; renderer: BlockRendererComponent }> = [];
  const toolCards: Array<{
    toolName: string;
    renderer: ToolCardRenderer;
    responseLayout?: ResponseLayout;
  }> = [];
  const openuiComponents: Array<{
    component: ExtensionComponent;
    slots?: string[];
    selfFramed?: boolean;
    responseLayout?: ResponseLayout;
    group?: string;
    example?: string;
  }> = [];
  const openuiActions: OpenUIExtensionAction[] = [];
  const settingsCards: PluginSettingsCardRenderer[] = [];
  const inspectorTabs: Array<Omit<InspectorTabDefinition, "ownerId">> = [];
  const appViews: Array<{
    spec: PluginViewSpec;
    component: PluginView["component"];
    requires?: PluginView["requires"];
  }> = [];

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
      toolCardRenderer: (toolName, renderer, opts) =>
        toolCards.push({ toolName, renderer, responseLayout: opts?.responseLayout }),
      openuiComponent: (component, opts) =>
        openuiComponents.push({
          component,
          slots: opts?.slots,
          selfFramed: opts?.selfFramed,
          responseLayout: opts?.responseLayout,
          group: opts?.group,
          example: opts?.example,
        }),
      openuiAction: (action) => openuiActions.push(action),
      settingsCard: (renderer) => settingsCards.push(renderer),
      inspectorTab: (tab) => inspectorTabs.push(tab),
      appView: (spec, component, opts) =>
        appViews.push({ spec, component, requires: opts?.requires }),
    },
    {
      ...resolvedHost,
      renderViewLink: (id, draft) => React.createElement(PluginAnswerLink, { owner, id, draft }),
      useTurnDataRef: useTurnDataRef.bind(null, owner),
      useTurnPreviews: useTurnPreviews.bind(null, owner),
    },
  );

  // Collect first: syntax and declaration failures must leave the live UI mounted.
  if (facet.name !== owner || facet.version !== version)
    throw new Error("Plugin identity changed during declaration");
  checkNavNames(
    navItems.map((i) => i.id),
    owner,
  );
  checkSectionNames(
    sections.map((i) => i.id),
    owner,
  );
  checkBlockNames(
    blocks.map((b) => b.lang),
    owner,
  );
  checkToolCardNames(
    toolCards.map((c) => c.toolName),
    owner,
  );
  checkInspectorTabNames(
    inspectorTabs.map((t) => t.id),
    owner,
  );
  checkOpenUINames(
    owner,
    openuiComponents.map((c) => c.component.name),
    openuiActions.map((a) => a.name),
  );
  const registerViews = preparePluginViews(owner, appViews);
  if (previous) deactivateWebPlugin(owner);
  try {
    for (const item of navItems) {
      registerSidebarNavItem({ ...item, ownerId: owner });
    }
    for (const section of sections) {
      registerSidebarSection({ ...section, ownerId: owner });
    }
    for (const block of blocks) {
      registerBlockRenderer(block.lang, block.renderer, { ownerId: owner });
    }
    for (const card of toolCards) {
      registerToolCardRenderer(card.toolName, card.renderer, {
        ownerId: owner,
        responseLayout: card.responseLayout,
      });
    }
    for (const comp of openuiComponents) {
      const Component = comp.component.component;
      registerOpenUIComponent(
        {
          ...comp.component,
          component: function AnswerWidget(props) {
            const ctx = useOpenUICardContext();
            if (ctx.isStreaming || !ctx.closed)
              return React.createElement("span", { role: "status" }, "正在生成内容…");
            return React.createElement(
              AnswerStatement.Provider,
              { value: props.statementId },
              React.createElement(
                "div",
                {
                  className: "min-w-0",
                  "data-ui-kind": "openui-widget",
                  "data-ui-component": comp.component.name,
                  "data-ui-owner": owner,
                  "data-ui-key": `${ctx.cardId}:${comp.component.name}:${props.statementId ?? ""}`,
                },
                React.createElement(Component, props),
              ),
            );
          },
        },
        {
          ownerId: owner,
          slots: comp.slots,
          selfFramed: comp.selfFramed,
          responseLayout: comp.responseLayout,
          group: comp.group,
          example: comp.example,
        },
      );
    }
    for (const action of openuiActions) {
      registerOpenUIAction(action, { ownerId: owner });
    }

    for (const card of settingsCards) {
      registerPluginSettingsCard(owner, card);
    }
    for (const tab of inspectorTabs) {
      registerInspectorTab({ ...tab, ownerId: owner });
    }
    registerViews();
  } catch (err) {
    cleanupWebOwner(owner);
    previous?.restore();
    throw err;
  }

  const record: ActivatedWebPluginRecord = {
    name: owner,
    version,
    counts: {
      sidebarNavItems: navItems.length,
      sidebarSections: sections.length,
      blockRenderers: blocks.length,
      toolCardRenderers: toolCards.length,
      openuiComponents: openuiComponents.length,
      openuiActions: openuiActions.length,
      settingsCards: settingsCards.length,
      appViews: appViews.length,
      inspectorTabs: inspectorTabs.length,
    },
  };
  activeWebPlugins.set(owner, {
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
