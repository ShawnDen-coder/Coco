import { AppError } from "../errors.js";
import type { DomainDb } from "./storage/db.js";

/**
 * Canonical cross-platform resource locator: `<system>:<scope>:<Type>/<ID>`.
 * Examples:
 *   - physical locator: `platform-a:proj-1:Task/123`
 *   - aggregate anchor: `entity:workspace:Item/8801`
 */
export type CanonicalUri = `${string}:${string}:${string}/${string}`;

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

interface EntityLinkRow {
  left_uri: string;
  right_uri: string;
  relation: string;
  extension_id: string | null;
  created_at: string;
}

function rowToLink(row: EntityLinkRow): EntityLinkRecord {
  return {
    leftUri: row.left_uri as CanonicalUri,
    rightUri: row.right_uri as CanonicalUri,
    relation: row.relation,
    extensionId: row.extension_id,
    createdAt: row.created_at,
  };
}

export function createEntityLinkStore(domainDb: DomainDb): EntityLinkStore {
  const upsertStmt = domainDb.db.prepare(`
    INSERT INTO entity_links (left_uri, right_uri, relation, extension_id, created_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(left_uri, right_uri, relation) DO UPDATE SET
      extension_id = excluded.extension_id
  `);
  const deleteStmt = domainDb.db.prepare(
    "DELETE FROM entity_links WHERE left_uri = ? AND right_uri = ? AND relation = ?",
  );
  const listStmt = domainDb.db.prepare(
    `SELECT left_uri, right_uri, relation, extension_id, created_at
     FROM entity_links
     WHERE left_uri = ? OR right_uri = ?
     ORDER BY created_at ASC`,
  );

  return {
    link: (input) => {
      const left = parseCanonicalUri(input.leftUri);
      const right = parseCanonicalUri(input.rightUri);
      const relation = input.relation.trim();
      if (!relation) {
        throw new AppError("BAD_REQUEST", "Entity link relation is required");
      }
      const createdAt = new Date().toISOString();
      upsertStmt.run(left.uri, right.uri, relation, input.extensionId ?? null, createdAt);
      return {
        leftUri: left.uri,
        rightUri: right.uri,
        relation,
        extensionId: input.extensionId ?? null,
        createdAt,
      };
    },
    unlink: (input) => {
      const left = parseCanonicalUri(input.leftUri);
      const right = parseCanonicalUri(input.rightUri);
      const result = deleteStmt.run(left.uri, right.uri, input.relation.trim());
      return Number(result.changes) > 0;
    },
    listForEntity: (uri) => {
      const parsed = parseCanonicalUri(uri);
      const rows = listStmt.all(parsed.uri, parsed.uri) as unknown as EntityLinkRow[];
      return rows.map(rowToLink);
    },
  };
}
