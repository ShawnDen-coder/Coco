export interface VersionedNotifier {
  subscribe(listener: () => void): () => void;
  getVersion(): number;
  notify(): void;
}

/**
 * Lightweight external-store notifier compatible with `useSyncExternalStore`.
 */
export function createVersionedNotifier(): VersionedNotifier {
  const listeners = new Set<() => void>();
  let version = 0;
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVersion: () => version,
    notify: () => {
      version += 1;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

/** Check the whole declaration before deactivating an existing revision. */
export function checkOwnedNames(
  keys: string[],
  owner: string,
  entries: ReadonlyMap<string, { ownerId?: string }>,
) {
  const seen = new Set<string>();
  for (const key of keys) {
    if (!key.trim() || seen.has(key) || (entries.has(key) && entries.get(key)?.ownerId !== owner)) {
      throw new Error(`Invalid or duplicate UI registration: ${key}`);
    }
    seen.add(key);
  }
}
export interface OwnedEntry<T> {
  value: T;
  ownerId?: string;
}

export interface OwnerMapRegistry<T> {
  checkNames(keys: string[], owner: string): void;
  set(key: string, value: T, ownerId?: string): void;
  get(key: string): T | undefined;
  getEntry(key: string): OwnedEntry<T> | undefined;
  unregisterByOwner(ownerId: string): number;
  values(): T[];
  entries(): Array<{ key: string; value: T; ownerId?: string }>;
  subscribe(listener: () => void): () => void;
  getVersion(): number;
}

/**
 * Map-backed registry (immune to prototype keys such as `constructor` / `toString`)
 * with owner-scoped bulk cleanup and `useSyncExternalStore` notifications.
 */
export function createOwnerMapRegistry<T>(options?: {
  normalizeKey?: (key: string) => string;
  initialEntries?: ReadonlyArray<readonly [string, T, string?]>;
}): OwnerMapRegistry<T> {
  const normalize = options?.normalizeKey ?? ((key: string) => key);
  const notifier = createVersionedNotifier();
  const map = new Map<string, OwnedEntry<T>>();

  for (const [key, value, ownerId] of options?.initialEntries ?? []) {
    map.set(normalize(key), { value, ownerId });
  }

  return {
    checkNames: (keys, owner) => checkOwnedNames(keys.map(normalize), owner, map),
    set: (key, value, ownerId) => {
      map.set(normalize(key), { value, ownerId });
      notifier.notify();
    },
    get: (key) => map.get(normalize(key))?.value,
    getEntry: (key) => map.get(normalize(key)),
    unregisterByOwner: (ownerId) => {
      let count = 0;
      for (const [key, entry] of map.entries()) {
        if (entry.ownerId === ownerId) {
          map.delete(key);
          count += 1;
        }
      }
      if (count > 0) notifier.notify();
      return count;
    },
    values: () => [...map.values()].map((entry) => entry.value),
    entries: () =>
      [...map.entries()].map(([key, entry]) => ({
        key,
        value: entry.value,
        ownerId: entry.ownerId,
      })),
    subscribe: notifier.subscribe,
    getVersion: notifier.getVersion,
  };
}
