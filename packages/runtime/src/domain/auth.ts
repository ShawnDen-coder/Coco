import type { Role } from "../types/primitives.js";
export interface UserPrincipal {
  kind: "user";
  actorId: string;
  displayName: string;
  roles: Role[];
  scopes: string[];
  // Kept in the plugin principal contract. The desktop has no login modes.
  authMode: "local";
}

export interface SchedulerPrincipal {
  kind: "scheduler";
  actorId: string;
  ownerActorId: string;
  grantId: string | null;
  scopes: string[];
}

export type Principal = UserPrincipal | SchedulerPrincipal;

export function localPrincipal(
  actorId: "local-user" | "local-token-user" = "local-user",
): UserPrincipal {
  return {
    kind: "user",
    actorId,
    displayName: "Local Operator",
    roles: ["admin"],
    scopes: ["*"],
    authMode: "local",
  };
}
export function hasRole(principal: Principal, required: Role): boolean {
  if (principal.kind !== "user") return false;
  if (principal.roles.includes("admin")) return true;
  if (required === "viewer") return principal.roles.length > 0;
  return principal.roles.includes(required);
}
