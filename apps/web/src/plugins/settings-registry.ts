import type { ReactNode } from "react";
import { createOwnerMapRegistry } from "@/lib/owner-registry";

export type PluginSettingsCardRenderer = () => ReactNode;

const settingsCardRegistry = createOwnerMapRegistry<PluginSettingsCardRenderer>();

export function subscribePluginSettingsRegistry(listener: () => void): () => void {
  return settingsCardRegistry.subscribe(listener);
}

export function getPluginSettingsRegistryVersion(): number {
  return settingsCardRegistry.getVersion();
}

export function registerPluginSettingsCard(
  ownerId: string,
  renderer: PluginSettingsCardRenderer,
): void {
  settingsCardRegistry.set(ownerId, renderer, ownerId);
}

export function unregisterPluginSettingsCardByOwner(ownerId: string): void {
  settingsCardRegistry.unregisterByOwner(ownerId);
}

export function getPluginSettingsCard(ownerId: string): PluginSettingsCardRenderer | undefined {
  return settingsCardRegistry.get(ownerId);
}
