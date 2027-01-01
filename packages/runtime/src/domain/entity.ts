import { and, asc, eq, or } from "drizzle-orm";
import { AppError } from "../errors.js";
import type { CanonicalUri } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { DomainDb } from "./storage/db.js";
import { entityLinks } from "./storage/schema/index.js";

export interface EntityRef {
  uri: CanonicalUri;
  system: string;
  scope: string;
  entityType: string;
  entityId: string;
  displayLabel?: string;
}

export interface EntityLinkRecord {
  leftUri: CanonicalUri;
  rightUri: CanonicalUri;
  relation: string;
  extensionId: string | null;
  createdAt: string;
}

function isValidUriSegment(value: string): boolean {
  if (!value) return false;
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || /\s/.test(ch) || ch === ":" || ch === "/") {
      return false;
    }
  }
  return true;
}

export function formatCanonicalUri(parts: {
  system: string;
  scope: string;
  entityType: string;
  entityId: string;
}): CanonicalUri {
  const { system, scope, entityType, entityId } = parts;
  for (const [label, value] of Object.entries({ system, scope, entityType, entityId })) {
    if (!isValidUriSegment(value)) {
      throw new AppError("BAD_REQUEST", `Invalid CanonicalUri ${label}: "${value}"`);
    }
  }
  return `${system}:${scope}:${entityType}/${entityId}`;
}

export function parseCanonicalUri(uri: string): Omit<EntityRef, "displayLabel"> {
  const slashIdx = uri.indexOf("/");
  if (slashIdx <= 0 || uri.indexOf("/", slashIdx + 1) !== -1) {
    throw new AppError("BAD_REQUEST", `Invalid CanonicalUri format: "${uri}"`);
  }
  const left = uri.slice(0, slashIdx);
  const entityId = uri.slice(slashIdx + 1);
  const parts = left.split(":");
  if (parts.length !== 3) {
    throw new AppError("BAD_REQUEST", `Invalid CanonicalUri format: "${uri}"`);
  }
  const [system, scope, entityType] = parts as [string, string, string];
  const normalized = formatCanonicalUri({ system, scope, entityType, entityId });
  return { uri: normalized, system, scope, entityType, entityId };
}

export interface EntityLinkStore {
  link(input: {
    leftUri: string;
    rightUri: string;
    relation: string;
    extensionId?: string;
  }): EntityLinkRecord;
  unlink(input: { leftUri: string; rightUri: string; relation: string }): boolean;
  listForEntity(uri: string): EntityLinkRecord[];
}

type EntityLinkRow = typeof entityLinks.$inferSelect;

function rowToLink(row: EntityLinkRow): EntityLinkRecord {
  return {
    leftUri: row.leftUri as CanonicalUri,
    rightUri: row.rightUri as CanonicalUri,
    relation: row.relation,
    extensionId: row.extensionId,
    createdAt: row.createdAt,
  };
}

export function createEntityLinkStore(domainDb: DomainDb): EntityLinkStore {
  return {
    link: (input) => {
      const left = parseCanonicalUri(input.leftUri);
      const right = parseCanonicalUri(input.rightUri);
      const relation = input.relation.trim();
      if (!relation) {
        throw new AppError("BAD_REQUEST", "Entity link relation is required");
      }
      const createdAt = nowIso();
      const extensionId = input.extensionId ?? null;
      domainDb.orm
        .insert(entityLinks)
        .values({ leftUri: left.uri, rightUri: right.uri, relation, extensionId, createdAt })
        .onConflictDoUpdate({
          target: [entityLinks.leftUri, entityLinks.rightUri, entityLinks.relation],
          set: { extensionId },
        })
        .run();
      return {
        leftUri: left.uri,
        rightUri: right.uri,
        relation,
        extensionId,
        createdAt,
      };
    },
    unlink: (input) => {
      const left = parseCanonicalUri(input.leftUri);
      const right = parseCanonicalUri(input.rightUri);
      const result = domainDb.orm
        .delete(entityLinks)
        .where(
          and(
            eq(entityLinks.leftUri, left.uri),
            eq(entityLinks.rightUri, right.uri),
            eq(entityLinks.relation, input.relation.trim()),
          ),
        )
        .run();
      return Number(result.changes) > 0;
    },
    listForEntity: (uri) => {
      const parsed = parseCanonicalUri(uri);
      const rows = domainDb.orm
        .select()
        .from(entityLinks)
        .where(or(eq(entityLinks.leftUri, parsed.uri), eq(entityLinks.rightUri, parsed.uri)))
        .orderBy(asc(entityLinks.createdAt))
        .all();
      return rows.map(rowToLink);
    },
  };
}
