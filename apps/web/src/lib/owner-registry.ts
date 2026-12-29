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

export interface OwnedEntry<T> {
  value: T;
  ownerId?: string;
}

export interface OwnerMapRegistry<T> {
  set(key: string, value: T, ownerId?: string): void;
  get(key: string): T | undefined;
  delete(key: string): boolean;
  unregisterByOwner(ownerId: string): number;
  values(): T[];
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
    set: (key, value, ownerId) => {
      map.set(normalize(key), { value, ownerId });
      notifier.notify();
    },
    get: (key) => map.get(normalize(key))?.value,
    delete: (key) => {
      const removed = map.delete(normalize(key));
      if (removed) notifier.notify();
      return removed;
    },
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
    subscribe: notifier.subscribe,
    getVersion: notifier.getVersion,
  };
}
