import { hasRole, type Principal } from "../domain/auth.js";
import { AppError } from "../errors.js";
import type { CocoEvent } from "../rpc/types.js";
import type { SessionMetaStore } from "../session-meta.js";

export class SessionAccess {
  // Deleted sessions no longer have metadata. Retain ownership only while the
  // corresponding deletion event is buffered, never on the public wire.
  private readonly deletedOwners = new WeakMap<CocoEvent, string>();
  constructor(private readonly meta: SessionMetaStore) {}
  canRead(sessionId: string, actor?: Principal, event?: CocoEvent): boolean {
    if (actor?.kind !== "user" || actor.authMode !== "team" || hasRole(actor, "admin")) return true;
    const owner =
      event?.type === "session_deleted"
        ? this.deletedOwners.get(event)
        : this.meta.get(sessionId).ownerActorId;
    return owner === actor.actorId;
  }
  rememberDeletion(event: CocoEvent) {
    if (!event.sessionId) return;
    const owner = this.meta.get(event.sessionId).ownerActorId;
    if (owner) this.deletedOwners.set(event, owner);
  }
  assert(sessionId: string, actor?: Principal) {
    if (!this.canRead(sessionId, actor))
      throw new AppError("UNAUTHORIZED", "You do not have access to this session");
  }
}
