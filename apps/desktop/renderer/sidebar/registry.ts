import { STORAGE_KEYS } from "@/lib/constants";
import { createOwnerMapRegistry, createVersionedNotifier } from "@/lib/owner-registry";
import { readStorageJson, writeStorageJson } from "@/lib/storage";
import {
  clampSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  type SidebarNavItemDefinition,
  type SidebarPreferences,
  type SidebarSectionDefinition,
} from "./types";

const sidebarNotifier = createVersionedNotifier();
const navRegistry = createOwnerMapRegistry<SidebarNavItemDefinition>();
const sectionRegistry = createOwnerMapRegistry<SidebarSectionDefinition>();

export const checkNavNames = navRegistry.checkNames;
export const checkSectionNames = sectionRegistry.checkNames;
navRegistry.subscribe(sidebarNotifier.notify);
sectionRegistry.subscribe(sidebarNotifier.notify);

export function subscribeSidebarRegistry(listener: () => void): () => void {
  return sidebarNotifier.subscribe(listener);
}

export function getSidebarRegistryVersion(): number {
  return sidebarNotifier.getVersion();
}

/**
 * Extension seam: register a top navigation item in the sidebar.
 * Calling again with the same `id` replaces the existing definition.
 */
export function registerSidebarNavItem(item: SidebarNavItemDefinition): void {
  navRegistry.set(item.id, item, item.ownerId);
}

/**
 * Extension seam: register a collapsible data section in the sidebar.
 * Calling again with the same `id` replaces the existing definition.
 */
export function registerSidebarSection(section: SidebarSectionDefinition): void {
  sectionRegistry.set(section.id, section, section.ownerId);
}

/**
 * Removes every sidebar nav item and section owned by `ownerId`.
 */
export function unregisterSidebarByOwner(ownerId: string): number {
  return navRegistry.unregisterByOwner(ownerId) + sectionRegistry.unregisterByOwner(ownerId);
}

export function getSidebarNavItem(id: string): SidebarNavItemDefinition | undefined {
  return navRegistry.get(id);
}

export function getAllSidebarNavItems(): SidebarNavItemDefinition[] {
  return navRegistry.values().sort((a, b) => a.order - b.order);
}

export function getAllSidebarSections(): SidebarSectionDefinition[] {
  return sectionRegistry.values().sort((a, b) => a.order - b.order);
}

export function createDefaultSidebarPreferences(): SidebarPreferences {
  const navItems = getAllSidebarNavItems();
  const sections = getAllSidebarSections();
  return {
    version: 1,
    collapsed: false,
    width: SIDEBAR_DEFAULT_WIDTH,
    showRelativeTime: true,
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
    width: clampSidebarWidth(raw.width),
    showRelativeTime: raw.showRelativeTime !== false,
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

export function reorderItemIds(
  list: string[],
  fromId: string,
  toId: string,
  position: "before" | "after" = "before",
): string[] {
  const fromIndex = list.indexOf(fromId);
  const toIndex = list.indexOf(toId);
  if (fromIndex === -1 || toIndex === -1 || fromId === toId) return list;
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return list;
  const targetIndex = next.indexOf(toId);
  if (targetIndex === -1) return list;
  next.splice(position === "after" ? targetIndex + 1 : targetIndex, 0, moved);
  return next;
}
