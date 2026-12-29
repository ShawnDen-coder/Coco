import { timingSafeEqual } from "node:crypto";

export type Role = "viewer" | "operator" | "approver" | "admin";

export interface UserPrincipal {
  kind: "user";
  actorId: string;
  displayName: string;
  roles: Role[];
  scopes: string[];
  authMode: "local" | "team";
}

export interface SchedulerPrincipal {
  kind: "scheduler";
  actorId: string;
  ownerActorId: string;
  grantId: string | null;
  scopes: string[];
}

export type Principal = UserPrincipal | SchedulerPrincipal;

export interface AuthRequestInput {
  headers: Headers;
  cookieToken?: string;
}

/**
 * Startup-immutable authentication port.
 * Local mode maps loopback or `COCO_ACCESS_TOKEN` requests to a fixed local principal;
 * team mode verifies identity asserted by an SSO reverse proxy.
 */
export interface AuthPort {
  readonly mode: "local" | "team";
  readonly authRequired: boolean;
  authenticate(input: AuthRequestInput): UserPrincipal | null;
  verifyLoginToken(token: string): UserPrincipal | null;
}

const VALID_ROLES = new Set<Role>(["viewer", "operator", "approver", "admin"]);

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function sanitizeHeaderValue(raw: string | null | undefined, maxLength = 128): string {
  if (!raw) return "";
  return [...raw]
    .map((ch) => (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f ? "" : ch))
    .join("")
    .trim()
    .slice(0, maxLength);
}

function parseRoles(raw: string | null): Role[] {
  if (!raw) return ["viewer"];
  const roles: Role[] = [];
  for (const part of raw.split(",")) {
    const candidate = part.trim().toLowerCase() as Role;
    if (VALID_ROLES.has(candidate) && !roles.includes(candidate)) {
      roles.push(candidate);
    }
  }
  return roles.length > 0 ? roles : ["viewer"];
}

export function createLocalAuthPort(accessToken: string | null): AuthPort {
  const localPrincipal: UserPrincipal = {
    kind: "user",
    actorId: accessToken ? "local-token-user" : "local-user",
    displayName: "Local Operator",
    roles: ["admin"],
    scopes: ["*"],
    authMode: "local",
  };

  return {
    mode: "local",
    authRequired: Boolean(accessToken),
    authenticate: ({ headers, cookieToken }) => {
      if (!accessToken) return localPrincipal;
      const authHeader = headers.get("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const token = authHeader.slice(7).trim();
        if (token && safeEqual(token, accessToken)) return localPrincipal;
      }
      if (cookieToken && safeEqual(cookieToken, accessToken)) return localPrincipal;
      return null;
    },
    verifyLoginToken: (token) => {
      if (!accessToken) return localPrincipal;
      if (token && safeEqual(token, accessToken)) return localPrincipal;
      return null;
    },
  };
}

export function createTrustedHeaderAuthPort(options: {
  userHeader: string;
  nameHeader?: string;
  rolesHeader?: string;
}): AuthPort {
  const userHeader = options.userHeader.toLowerCase();
  const nameHeader = options.nameHeader?.toLowerCase();
  const rolesHeader = options.rolesHeader?.toLowerCase();

  return {
    mode: "team",
    authRequired: true,
    authenticate: ({ headers }) => {
      const actorId = sanitizeHeaderValue(headers.get(userHeader));
      if (!actorId) return null;
      const displayName =
        (nameHeader ? sanitizeHeaderValue(headers.get(nameHeader)) : "") || actorId;
      const roles: Role[] = rolesHeader ? parseRoles(headers.get(rolesHeader)) : ["viewer"];
      return {
        kind: "user",
        actorId,
        displayName,
        roles,
        scopes: ["*"],
        authMode: "team",
      };
    },
    verifyLoginToken: () => null,
  };
}

export function createAuthPortFromConfig(options: {
  mode: "local" | "team_trusted_header";
  accessToken: string | null;
  trustedUserHeader?: string;
  trustedNameHeader?: string;
  trustedRolesHeader?: string;
}): AuthPort {
  if (options.mode === "team_trusted_header") {
    return createTrustedHeaderAuthPort({
      userHeader: options.trustedUserHeader || "x-auth-user",
      nameHeader: options.trustedNameHeader || "x-auth-name",
      rolesHeader: options.trustedRolesHeader || "x-auth-roles",
    });
  }
  return createLocalAuthPort(options.accessToken);
}

export function hasRole(principal: Principal, required: Role): boolean {
  if (principal.kind !== "user") return false;
  if (principal.roles.includes("admin")) return true;
  if (required === "viewer") return principal.roles.length > 0;
  return principal.roles.includes(required);
}
