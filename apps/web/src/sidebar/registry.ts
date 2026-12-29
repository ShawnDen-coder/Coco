import { STORAGE_KEYS } from "@/lib/constants";
import { readStorageJson, writeStorageJson } from "@/lib/storage";
import type {
  SidebarNavItemDefinition,
  SidebarPreferences,
  SidebarSectionDefinition,
} from "./types";

const navRegistry = new Map<string, SidebarNavItemDefinition>();
const sectionRegistry = new Map<string, SidebarSectionDefinition>();
const registryListeners = new Set<() => void>();
let sidebarRegistryVersion = 0;

function notifySidebarListeners(): void {
  sidebarRegistryVersion += 1;
  for (const listener of registryListeners) listener();
}

export function subscribeSidebarRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => registryListeners.delete(listener);
}

export function getSidebarRegistryVersion(): number {
  return sidebarRegistryVersion;
}

/**
 * Extension seam: register a top navigation item in the sidebar.
 * Calling again with the same `id` replaces the existing definition.
 */
export function registerSidebarNavItem(item: SidebarNavItemDefinition): void {
  navRegistry.set(item.id, item);
  notifySidebarListeners();
}

export function unregisterSidebarNavItem(id: string): boolean {
  const removed = navRegistry.delete(id);
  if (removed) notifySidebarListeners();
  return removed;
}

/**
 * Extension seam: register a collapsible data section in the sidebar.
 * Calling again with the same `id` replaces the existing definition.
 */
export function registerSidebarSection(section: SidebarSectionDefinition): void {
  sectionRegistry.set(section.id, section);
  notifySidebarListeners();
}

export function unregisterSidebarSection(id: string): boolean {
  const removed = sectionRegistry.delete(id);
  if (removed) notifySidebarListeners();
  return removed;
}

/**
 * Removes every sidebar nav item and section owned by `ownerId`.
 */
export function unregisterSidebarByOwner(ownerId: string): number {
  let count = 0;
  for (const [id, item] of navRegistry.entries()) {
    if (item.ownerId === ownerId) {
      navRegistry.delete(id);
      count += 1;
    }
  }
  for (const [id, section] of sectionRegistry.entries()) {
    if (section.ownerId === ownerId) {
      sectionRegistry.delete(id);
      count += 1;
    }
  }
  if (count > 0) notifySidebarListeners();
  return count;
}

export function getSidebarNavItem(id: string): SidebarNavItemDefinition | undefined {
  return navRegistry.get(id);
}

export function getAllSidebarNavItems(): SidebarNavItemDefinition[] {
  return [...navRegistry.values()].sort((a, b) => a.order - b.order);
}

export function getAllSidebarSections(): SidebarSectionDefinition[] {
  return [...sectionRegistry.values()].sort((a, b) => a.order - b.order);
}

export function createDefaultSidebarPreferences(): SidebarPreferences {
  const navItems = getAllSidebarNavItems();
  const sections = getAllSidebarSections();
  return {
    version: 1,
    collapsed: false,
    navOrder: navItems.map((n) => n.id),
    hiddenNavIds: navItems.filter((n) => !n.defaultVisible).map((n) => n.id),
    sectionOrder: sections.map((s) => s.id),
    hiddenSectionIds: sections.filter((s) => !s.defaultVisible).map((s) => s.id),
    collapsedSectionIds: sections.filter((s) => s.defaultCollapsed).map((s) => s.id),
  };
}

/**
 * Reconciles persisted user preferences with the currently registered modules so
 * newly added sidebar extensions automatically appear in order without wiping user tweaks.
 */
export function reconcileSidebarPreferences(
  raw: Partial<SidebarPreferences> | null | undefined,
): SidebarPreferences {
  const defaults = createDefaultSidebarPreferences();
  if (raw?.version !== 1) return defaults;

  const navIds = new Set(defaults.navOrder);
  const sectionIds = new Set(defaults.sectionOrder);

  const navOrder = [
    ...(raw.navOrder ?? []).filter((id) => navIds.has(id)),
    ...defaults.navOrder.filter((id) => !(raw.navOrder ?? []).includes(id)),
  ];
  const sectionOrder = [
    ...(raw.sectionOrder ?? []).filter((id) => sectionIds.has(id)),
    ...defaults.sectionOrder.filter((id) => !(raw.sectionOrder ?? []).includes(id)),
  ];

  // For newly registered modules not mentioned in saved order, respect their defaultVisible/defaultCollapsed.
  const knownNav = new Set(raw.navOrder ?? []);
  const hiddenNavIds = [
    ...(raw.hiddenNavIds ?? []).filter((id) => navIds.has(id)),
    ...defaults.hiddenNavIds.filter((id) => !knownNav.has(id)),
  ];

  const knownSections = new Set(raw.sectionOrder ?? []);
  const hiddenSectionIds = [
    ...(raw.hiddenSectionIds ?? []).filter((id) => sectionIds.has(id)),
    ...defaults.hiddenSectionIds.filter((id) => !knownSections.has(id)),
  ];
  const collapsedSectionIds = [
    ...(raw.collapsedSectionIds ?? []).filter((id) => sectionIds.has(id)),
    ...defaults.collapsedSectionIds.filter((id) => !knownSections.has(id)),
  ];

  return {
    version: 1,
    collapsed: Boolean(raw.collapsed),
    navOrder,
    hiddenNavIds: [...new Set(hiddenNavIds)],
    sectionOrder,
    hiddenSectionIds: [...new Set(hiddenSectionIds)],
    collapsedSectionIds: [...new Set(collapsedSectionIds)],
  };
}

export function loadSidebarPreferences(): SidebarPreferences {
  const parsed = readStorageJson<SidebarPreferences>(STORAGE_KEYS.sidebarPrefs);
  if (!parsed) return createDefaultSidebarPreferences();
  return reconcileSidebarPreferences(parsed);
}

export function saveSidebarPreferences(prefs: SidebarPreferences): void {
  writeStorageJson(STORAGE_KEYS.sidebarPrefs, prefs);
}

export function orderByIds<T extends { id: string }>(items: T[], order: string[]): T[] {
  const rank = new Map(order.map((id, idx) => [id, idx]));
  return [...items].sort((a, b) => {
    const ra = rank.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const rb = rank.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

export function moveItemId(list: string[], id: string, direction: "up" | "down"): string[] {
  const index = list.indexOf(id);
  if (index === -1) return list;
  const target = direction === "up" ? index - 1 : index + 1;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  const [moved] = next.splice(index, 1);
  if (moved !== undefined) {
    next.splice(target, 0, moved);
  }
  return next;
}
