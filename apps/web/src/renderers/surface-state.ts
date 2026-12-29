/**
 * Host-owned per-card interaction state store modeled on Revision semantics:
 * - Re-declaring a field keeps the user's committed value so streaming updates
 *   or partial re-renders never wipe in-progress edits.
 * - Tracks `touched` keys so submit handlers can send `getDirtySnapshot()`.
 */
export interface CardSurfaceSnapshot {
  values: Record<string, unknown>;
  dirty: Record<string, unknown>;
  isDirty: boolean;
}

interface CardSlot {
  initial: Map<string, unknown>;
  values: Map<string, unknown>;
  touched: Set<string>;
}

export class SurfaceStateStore {
  private readonly cards = new Map<string, CardSlot>();

  private ensure(cardKey: string): CardSlot {
    let slot = this.cards.get(cardKey);
    if (!slot) {
      slot = {
        initial: new Map(),
        values: new Map(),
        touched: new Set(),
      };
      this.cards.set(cardKey, slot);
    }
    return slot;
  }

  /** Declare a field default once; existing committed values are preserved. */
  declare(cardKey: string, field: string, initialValue: unknown): void {
    const slot = this.ensure(cardKey);
    if (!slot.values.has(field)) {
      slot.initial.set(field, initialValue);
      slot.values.set(field, initialValue);
    }
  }

  get(cardKey: string, field: string): unknown {
    return this.cards.get(cardKey)?.values.get(field);
  }

  set(cardKey: string, field: string, nextValue: unknown): void {
    const slot = this.ensure(cardKey);
    slot.values.set(field, nextValue);
    slot.touched.add(field);
  }

  hydrate(cardKey: string, state: Record<string, unknown>): void {
    const slot = this.ensure(cardKey);
    for (const [key, value] of Object.entries(state)) {
      slot.values.set(key, value);
      if (!slot.initial.has(key)) {
        slot.initial.set(key, value);
      } else if (!Object.is(slot.initial.get(key), value)) {
        slot.touched.add(key);
      }
    }
  }

  getSnapshot(cardKey: string): Record<string, unknown> {
    const slot = this.cards.get(cardKey);
    if (!slot) return {};
    return Object.fromEntries(slot.values);
  }

  getDirtySnapshot(cardKey: string): Record<string, unknown> {
    const slot = this.cards.get(cardKey);
    if (!slot) return {};
    const out: Record<string, unknown> = {};
    for (const key of slot.touched) {
      if (slot.values.has(key)) {
        out[key] = slot.values.get(key);
      }
    }
    return out;
  }

  getState(cardKey: string): CardSurfaceSnapshot {
    const slot = this.cards.get(cardKey);
    if (!slot) return { values: {}, dirty: {}, isDirty: false };
    return {
      values: this.getSnapshot(cardKey),
      dirty: this.getDirtySnapshot(cardKey),
      isDirty: slot.touched.size > 0,
    };
  }

  isDirty(cardKey: string): boolean {
    return (this.cards.get(cardKey)?.touched.size ?? 0) > 0;
  }

  clear(cardKey: string): void {
    this.cards.delete(cardKey);
  }

  clearAll(): void {
    this.cards.clear();
  }
}

export const sharedSurfaceState = new SurfaceStateStore();
