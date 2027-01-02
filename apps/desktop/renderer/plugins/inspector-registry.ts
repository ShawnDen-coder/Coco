import type { ComponentType, ReactNode } from "react";
import { createOwnerMapRegistry } from "@/lib/owner-registry";

export interface PluginInspectorTabContext {
  sessionId: string;
  onSendPrompt: (text: string) => void;
  onSelectView?: (view: string) => void;
}

export interface InspectorTabDefinition {
  id: string;
  label: string;
  icon?: ComponentType<{ className?: string; size?: number }>;
  order?: number;
  ownerId?: string;
  render: (ctx: PluginInspectorTabContext) => ReactNode;
}

const inspectorTabRegistry = createOwnerMapRegistry<InspectorTabDefinition>();

export const checkInspectorTabNames = inspectorTabRegistry.checkNames;

export function subscribeInspectorTabRegistry(listener: () => void): () => void {
  return inspectorTabRegistry.subscribe(listener);
}

export function getInspectorTabRegistryVersion(): number {
  return inspectorTabRegistry.getVersion();
}

export function registerInspectorTab(tab: InspectorTabDefinition): void {
  inspectorTabRegistry.set(tab.id, tab, tab.ownerId);
}

export function unregisterInspectorTabsByOwner(ownerId: string): number {
  return inspectorTabRegistry.unregisterByOwner(ownerId);
}

export function getAllInspectorTabs(): InspectorTabDefinition[] {
  return inspectorTabRegistry.values().sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
}
