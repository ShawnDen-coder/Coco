import { defineComponent, useIsStreaming } from "@openuidev/react-lang";
import * as React from "react";
import { z } from "zod/v4";
import { useOpenUICardContext } from "@/genui/card-context";
import { getErrorMessage } from "@/lib/errors";
import { orpc, type WebPluginDescriptorDto } from "@/lib/orpc";
import { useDataSnapshot } from "@/renderers/data-views";
import {
  activateWebPlugin,
  deactivateWebPlugin,
  listActivatedWebPlugins,
  type WebPluginFacet,
} from "./loader";

const LazyOpenUIBlock = React.lazy(() =>
  import("@/genui/OpenUIBlock").then((m) => ({ default: m.OpenUIBlock })),
);

export interface WebPluginLoadIssue {
  name: string;
  version: string;
  message: string;
}

let issues: WebPluginLoadIssue[] = [];
let loadedOnce = false;
let loadGeneration = 0;
const loadedEntryUrlByName = new Map<string, string>();
const listeners = new Set<() => void>();

function emitIssues(next: WebPluginLoadIssue[]): void {
  issues = next;
  for (const listener of listeners) {
    listener();
  }
}

export function getWebPluginIssues(): WebPluginLoadIssue[] {
  return issues;
}

export function subscribeWebPluginIssues(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isWebPluginFacet(value: unknown): value is WebPluginFacet {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    typeof candidate.version === "string" &&
    typeof candidate.declare === "function"
  );
}

/**
 * Loads all enabled, checksum-verified renderer facets from the local runtime and mounts
 * them into Coco's UI registries with per-plugin error isolation.
 */
export async function loadInstalledWebPlugins(options?: {
  force?: boolean;
  listPlugins?: () => Promise<WebPluginDescriptorDto[]>;
  importModule?: (url: string) => Promise<Record<string, unknown>>;
}): Promise<{ loaded: string[]; issues: WebPluginLoadIssue[] }> {
  const snapshot = () => ({ loaded: listActivatedWebPlugins().map((p) => p.name), issues });
  if (loadedOnce && !options?.force) return snapshot();
  const generation = ++loadGeneration;

  const listPlugins = options?.listPlugins ?? (() => orpc.plugin.webList());
  const importModule =
    options?.importModule ??
    ((url: string) => import(/* @vite-ignore */ url) as Promise<Record<string, unknown>>);

  let descriptors: WebPluginDescriptorDto[] = [];
  try {
    descriptors = await listPlugins();
    if (generation !== loadGeneration) return snapshot();
  } catch (err) {
    if (generation !== loadGeneration) return snapshot();
    const nextIssues = [
      { name: "runtime", version: "0.0.0", message: getErrorMessage(err, "获取前端插件列表失败") },
    ];
    emitIssues(nextIssues);
    return { loaded: [], issues: nextIssues };
  }
  loadedOnce = true;

  const activeNames = new Set(listActivatedWebPlugins().map((p) => p.name));
  const wantedNames = new Set(descriptors.map((d) => d.name));
  for (const name of activeNames) {
    if (!wantedNames.has(name)) {
      deactivateWebPlugin(name);
      loadedEntryUrlByName.delete(name);
    }
  }

  const loaded: string[] = [];
  const nextIssues: WebPluginLoadIssue[] = [];

  for (const descriptor of descriptors) {
    const isActive = listActivatedWebPlugins().some((p) => p.name === descriptor.name);
    if (isActive && loadedEntryUrlByName.get(descriptor.name) === descriptor.entryUrl) {
      loaded.push(descriptor.name);
      continue;
    }
    if (isActive && !import.meta.env.DEV) {
      deactivateWebPlugin(descriptor.name);
      loadedEntryUrlByName.delete(descriptor.name);
    }
    try {
      const prefix = `coco://app/plugins/${encodeURIComponent(descriptor.name)}/`;
      if (!descriptor.entryUrl.startsWith(prefix)) throw new Error("插件资源地址无效");
      const mod = await importModule(descriptor.entryUrl);
      if (generation !== loadGeneration) return snapshot();
      const facet = mod.webFacet ?? mod.default;
      if (!isWebPluginFacet(facet)) {
        throw new Error("前端入口必须导出 default 或 webFacet");
      }
      if (facet.name !== descriptor.name || facet.version !== descriptor.version) {
        throw new Error(
          `前端插件身份 (${facet.name}@${facet.version}) 与清单 (${descriptor.name}@${descriptor.version}) 不一致`,
        );
      }
      activateWebPlugin(
        facet,
        {
          React,
          invokeOperation: (operationId, input) =>
            orpc.plugin.invokeOperation({
              pluginName: descriptor.name,
              operationId,
              input,
            }),
          readSnapshotPage: (dataRef, opts) =>
            orpc.dataRef.getPage({ dataRef, offset: opts?.offset, limit: opts?.limit }),
          copyText: async (text) => {
            await navigator.clipboard?.writeText(text);
          },
          installCliDependency: (dependencyId) =>
            orpc.plugin.installCli({
              pluginName: descriptor.name,
              dependencyId,
            }),
          renderOpenUI: (code, options) =>
            React.createElement(
              React.Suspense,
              { fallback: null },
              React.createElement(LazyOpenUIBlock, {
                lang: "openui",
                code,
                closed: true,
                messageId: options?.messageId ?? `${descriptor.name}-openui`,
                blockIndex: 0,
                sessionId: options?.sessionId ?? descriptor.name,
                onAction: () => {},
              }),
            ),
          openui: {
            defineComponent,
            z,
            useOpenUICardContext,
            useDataSnapshot,
            useIsStreaming,
          },
        },
        import.meta.env.DEV && isActive,
      );
      loadedEntryUrlByName.set(descriptor.name, descriptor.entryUrl);
      loaded.push(descriptor.name);
    } catch (err) {
      if (generation !== loadGeneration) return snapshot();
      nextIssues.push({
        name: descriptor.name,
        version: descriptor.version,
        message: getErrorMessage(err, "加载前端插件失败"),
      });
    }
  }

  emitIssues(nextIssues);
  return { loaded, issues: nextIssues };
}
