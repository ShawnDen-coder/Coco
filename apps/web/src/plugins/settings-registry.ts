import type { ReactNode } from "react";

export type PluginSettingsCardRenderer = () => ReactNode;

const cardsByOwner = new Map<string, PluginSettingsCardRenderer>();
let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePluginSettingsRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPluginSettingsRegistryVersion(): number {
  return version;
}

export function registerPluginSettingsCard(
  ownerId: string,
  renderer: PluginSettingsCardRenderer,
): void {
  cardsByOwner.set(ownerId, renderer);
  notify();
}

export function unregisterPluginSettingsCardByOwner(ownerId: string): void {
  if (cardsByOwner.delete(ownerId)) {
    notify();
  }
}

export function getPluginSettingsCard(ownerId: string): PluginSettingsCardRenderer | undefined {
  return cardsByOwner.get(ownerId);
}
