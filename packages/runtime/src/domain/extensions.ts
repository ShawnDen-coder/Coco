import { and, asc, desc, eq } from "drizzle-orm";
import { AppError, toErrorMessage } from "../errors.js";
import type { ExtensionScope, ExtensionStatus, RiskLevel } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import { hasRole, type UserPrincipal } from "./auth.js";
import { canonicalizeJson, maxRiskLevel, sanitizeInline, sha256Hex } from "./canonical.js";
import type { DatasetStore } from "./datasets.js";
import {
  type ExtensionManifest,
  ExtensionManifestSchema,
  validateExtensionManifestRefs,
} from "./extension-manifest.js";
import type { OperationRegistry } from "./operations.js";
import type { DomainDb } from "./storage/db.js";
import { extensionRevisions } from "./storage/schema/index.js";

export { type ExtensionManifest, ExtensionManifestSchema };

export interface ExtensionRevisionRecord {
  extensionId: string;
  version: number;
  status: ExtensionStatus;
  scope: ExtensionScope;
  ownerActorId: string;
  manifest: ExtensionManifest;
  checksum: string;
  validationErrors: string[];
  synthesizedRiskLevels: Record<string, RiskLevel>;
  createdAt: string;
}

export interface ExtensionDiffEntry {
  section: string;
  before: unknown;
  after: unknown;
}

export interface ExtensionGlossaryEntry {
  extensionId: string;
  term: string;
  aliases: string[];
  definition: string;
}

export interface ExtensionRegistry {
  saveDraft(
    rawManifest: unknown,
    ownerActorId: string,
    actor?: UserPrincipal,
  ): ExtensionRevisionRecord;
  validateDraft(extensionId: string, version: number): ExtensionRevisionRecord;
  diffRevisions(
    extensionId: string,
    fromVersion: number | null,
    toVersion: number,
  ): ExtensionDiffEntry[];
  activate(
    extensionId: string,
    version: number,
    actorId: string,
    actor?: UserPrincipal,
  ): ExtensionRevisionRecord;
  rollback(
    extensionId: string,
    targetVersion: number,
    actorId: string,
    actor?: UserPrincipal,
  ): ExtensionRevisionRecord;
  disable(extensionId: string, actorId: string, actor?: UserPrincipal): boolean;
  listActive(): ExtensionRevisionRecord[];
  listRevisions(extensionId?: string): ExtensionRevisionRecord[];
  getActiveGlossary(): ExtensionGlossaryEntry[];
  runIsolated<T>(
    extensionId: string,
    actorId: string,
    fn: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: string }>;
}

type ExtensionRow = typeof extensionRevisions.$inferSelect;

/**
 * Declarative extension registry (`draft -> validated -> active -> disabled`) via Drizzle ORM,
 * with version snapshots, diff preview, rollback, monotonic workflow risk synthesis,
 * and single-extension fault isolation.
 */
export function createExtensionRegistry(
  domainDb: DomainDb,
  options: {
    datasets?: DatasetStore;
    operations?: OperationRegistry;
    audit?: AuditLogger;
    now?: () => number;
  } = {},
): ExtensionRegistry {
  const now = options.now ?? (() => Date.now());

  const synthesizeWorkflowRisks = (manifest: ExtensionManifest): Record<string, RiskLevel> => {
    const out: Record<string, RiskLevel> = {};
    for (const wf of manifest.workflows ?? []) {
      const levels: RiskLevel[] = wf.steps.map((step) =>
        options.operations
          ? options.operations.computeEffectiveRiskLevel(step.operationId)
          : "prod_write",
      );
      out[wf.id] = maxRiskLevel(levels);
    }
    return out;
  };

  const rowToRecord = (row: ExtensionRow): ExtensionRevisionRecord => {
    const manifest = JSON.parse(row.manifestJson) as ExtensionManifest;
    return {
      extensionId: row.extensionId,
      version: row.version,
      status: row.status,
      scope: row.scope,
      ownerActorId: row.ownerActorId,
      manifest,
      checksum: row.checksum,
      validationErrors: row.validationErrorsJson
        ? (JSON.parse(row.validationErrorsJson) as string[])
        : [],
      synthesizedRiskLevels: synthesizeWorkflowRisks(manifest),
      createdAt: row.createdAt,
    };
  };

  const getRevision = (extensionId: string, version: number): ExtensionRevisionRecord | null => {
    const row = domainDb.orm
      .select()
      .from(extensionRevisions)
      .where(
        and(
          eq(extensionRevisions.extensionId, extensionId),
          eq(extensionRevisions.version, version),
        ),
      )
      .get();
    return row ? rowToRecord(row) : null;
  };

  const collectValidationErrors = (manifest: ExtensionManifest): string[] => {
    const registeredDatasets = new Set(
      (options.datasets?.listDatasets() ?? []).map((d) => d.datasetId),
    );
    return validateExtensionManifestRefs(manifest, {
      hasDatasetCheck: Boolean(options.datasets),
      registeredDatasets,
      hasOperationCheck: Boolean(options.operations),
      hasOperation: (operationId) => Boolean(options.operations?.get(operationId)),
    });
  };

  const assertActorAuthorized = (target: ExtensionRevisionRecord, actor?: UserPrincipal): void => {
    if (!actor) return;
    if (target.scope === "team") {
      if (!hasRole(actor, "approver")) {
        throw new AppError(
          "UNAUTHORIZED",
          `Role "approver" is required to manage team-scoped extension "${target.extensionId}"`,
        );
      }
      return;
    }
    if (actor.actorId !== target.ownerActorId && !hasRole(actor, "admin")) {
      throw new AppError(
        "UNAUTHORIZED",
        `Only owner "${target.ownerActorId}" or an admin can manage extension "${target.extensionId}"`,
      );
    }
  };

  const disableInternal = (
    extensionId: string,
    actorId: string,
    reason?: string,
    actor?: UserPrincipal,
  ): boolean => {
    if (actor) {
      const active = domainDb.orm
        .select()
        .from(extensionRevisions)
        .where(
          and(
            eq(extensionRevisions.extensionId, extensionId),
            eq(extensionRevisions.status, "active"),
          ),
        )
        .get();
      if (active) {
        assertActorAuthorized(rowToRecord(active), actor);
      }
    }
    const res = domainDb.orm
      .update(extensionRevisions)
      .set({ status: "disabled" })
      .where(
        and(
          eq(extensionRevisions.extensionId, extensionId),
          eq(extensionRevisions.status, "active"),
        ),
      )
      .run();
    const changed = Number(res.changes) > 0;
    if (changed) {
      options.audit?.record({
        actorId,
        action: "extension.disable",
        targetUri: `coco:extension:${extensionId}`,
        outcome: "ok",
        detail: reason ? { reason } : undefined,
      });
    }
    return changed;
  };

  const promoteRevision = (
    extensionId: string,
    version: number,
    actorId: string,
    action: "extension.activate" | "extension.rollback",
    guard: (target: ExtensionRevisionRecord) => void,
    detail: Record<string, unknown>,
  ): ExtensionRevisionRecord => {
    return domainDb.runTransaction(() => {
      const target = getRevision(extensionId, version);
      if (!target) {
        throw new AppError("NOT_FOUND", `Extension ${extensionId}@v${version} not found`);
      }
      guard(target);
      domainDb.orm
        .update(extensionRevisions)
        .set({ status: "disabled" })
        .where(
          and(
            eq(extensionRevisions.extensionId, extensionId),
            eq(extensionRevisions.status, "active"),
          ),
        )
        .run();
      domainDb.orm
        .update(extensionRevisions)
        .set({ status: "active" })
        .where(
          and(
            eq(extensionRevisions.extensionId, extensionId),
            eq(extensionRevisions.version, version),
          ),
        )
        .run();

      options.audit?.record({
        actorId,
        ownerActorId: target.ownerActorId,
        action,
        targetUri: `coco:extension:${extensionId}`,
        outcome: "ok",
        detail: action === "extension.activate" ? { ...detail, checksum: target.checksum } : detail,
      });

      const active = getRevision(extensionId, version);
      if (!active) throw new AppError("INTERNAL", "Failed to load active extension");
      return active;
    });
  };

  return {
    saveDraft: (rawManifest, ownerActorId, actor) => {
      const parsed = ExtensionManifestSchema.safeParse(rawManifest);
      if (!parsed.success) {
        throw new AppError("BAD_REQUEST", `Invalid ExtensionManifest: ${parsed.error.message}`);
      }
      const manifest = parsed.data;
      const canonical = canonicalizeJson(manifest);
      const checksum = sha256Hex(canonical);
      const createdAt = nowIso(now);

      return domainDb.runTransaction(() => {
        const latestRow = domainDb.orm
          .select()
          .from(extensionRevisions)
          .where(eq(extensionRevisions.extensionId, manifest.extensionId))
          .orderBy(desc(extensionRevisions.version))
          .limit(1)
          .get();
        if (latestRow && actor) {
          assertActorAuthorized(rowToRecord(latestRow), actor);
        }
        const version = Number(latestRow?.version ?? 0) + 1;

        domainDb.orm
          .insert(extensionRevisions)
          .values({
            extensionId: manifest.extensionId,
            version,
            status: "draft",
            scope: manifest.scope,
            ownerActorId,
            manifestJson: canonical,
            checksum,
            createdAt,
          })
          .run();

        const rec = getRevision(manifest.extensionId, version);
        if (!rec) throw new AppError("INTERNAL", "Failed to load saved extension draft");
        return rec;
      });
    },

    validateDraft: (extensionId, version) => {
      const rec = getRevision(extensionId, version);
      if (!rec) {
        throw new AppError("NOT_FOUND", `Extension ${extensionId}@v${version} not found`);
      }
      const errors = collectValidationErrors(rec.manifest);

      const nextStatus: ExtensionStatus = errors.length === 0 ? "validated" : "draft";
      domainDb.orm
        .update(extensionRevisions)
        .set({ status: nextStatus, validationErrorsJson: JSON.stringify(errors) })
        .where(
          and(
            eq(extensionRevisions.extensionId, extensionId),
            eq(extensionRevisions.version, version),
          ),
        )
        .run();

      const updated = getRevision(extensionId, version);
      if (!updated) throw new AppError("INTERNAL", "Failed to reload validated extension");
      return updated;
    },

    diffRevisions: (extensionId, fromVersion, toVersion) => {
      const to = getRevision(extensionId, toVersion);
      if (!to) throw new AppError("NOT_FOUND", `Extension ${extensionId}@v${toVersion} not found`);
      const from = fromVersion === null ? null : getRevision(extensionId, fromVersion);
      const sections: Array<keyof ExtensionManifest> = [
        "title",
        "scope",
        "glossary",
        "entityMappings",
        "checks",
        "workflows",
        "dashboards",
      ];
      const diffs: ExtensionDiffEntry[] = [];
      for (const section of sections) {
        const beforeVal = from?.manifest[section] ?? null;
        const afterVal = to.manifest[section] ?? null;
        if (canonicalizeJson(beforeVal) !== canonicalizeJson(afterVal)) {
          diffs.push({ section, before: beforeVal, after: afterVal });
        }
      }
      return diffs;
    },

    activate: (extensionId, version, actorId, actor) =>
      promoteRevision(
        extensionId,
        version,
        actorId,
        "extension.activate",
        (target) => {
          assertActorAuthorized(target, actor);
          if (target.status !== "validated" && target.status !== "disabled") {
            throw new AppError(
              "CONFLICT",
              `Extension ${extensionId}@v${version} must be validated before activation (status=${target.status})`,
            );
          }
          const errors = collectValidationErrors(target.manifest);
          if (errors.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Extension ${extensionId}@v${version} failed re-validation before activation: ${errors.join("; ")}`,
            );
          }
        },
        { version },
      ),

    rollback: (extensionId, targetVersion, actorId, actor) =>
      promoteRevision(
        extensionId,
        targetVersion,
        actorId,
        "extension.rollback",
        (target) => {
          assertActorAuthorized(target, actor);
          if (target.validationErrors.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Cannot rollback to invalid extension ${extensionId}@v${targetVersion}`,
            );
          }
          const errors = collectValidationErrors(target.manifest);
          if (errors.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Cannot rollback to ${extensionId}@v${targetVersion}; referenced dependencies changed: ${errors.join("; ")}`,
            );
          }
        },
        { targetVersion },
      ),

    disable: (extensionId, actorId, actor) =>
      disableInternal(extensionId, actorId, undefined, actor),

    getActiveGlossary: () => {
      const activeRows = domainDb.orm
        .select()
        .from(extensionRevisions)
        .where(eq(extensionRevisions.status, "active"))
        .orderBy(asc(extensionRevisions.extensionId))
        .all();
      const entries: ExtensionGlossaryEntry[] = [];
      for (const row of activeRows) {
        const manifest = JSON.parse(row.manifestJson) as ExtensionManifest;
        for (const item of manifest.glossary ?? []) {
          entries.push({
            extensionId: row.extensionId,
            term: sanitizeInline(item.term, 80),
            aliases: item.aliases.map((a) => sanitizeInline(a, 80)),
            definition: sanitizeInline(item.definition, 500),
          });
        }
      }
      return entries;
    },

    listActive: () => {
      const rows = domainDb.orm
        .select()
        .from(extensionRevisions)
        .where(eq(extensionRevisions.status, "active"))
        .orderBy(asc(extensionRevisions.extensionId))
        .all();
      return rows.map(rowToRecord);
    },

    listRevisions: (extensionId) => {
      const rows = extensionId
        ? domainDb.orm
            .select()
            .from(extensionRevisions)
            .where(eq(extensionRevisions.extensionId, extensionId))
            .orderBy(desc(extensionRevisions.version))
            .all()
        : domainDb.orm
            .select()
            .from(extensionRevisions)
            .orderBy(asc(extensionRevisions.extensionId), desc(extensionRevisions.version))
            .all();
      return rows.map(rowToRecord);
    },

    runIsolated: async (extensionId, actorId, fn) => {
      try {
        const value = await fn();
        return { ok: true, value };
      } catch (err) {
        const message = toErrorMessage(err, String(err));
        disableInternal(extensionId, actorId, `Auto-disabled after runtime failure: ${message}`);
        return { ok: false, error: message };
      }
    },
  };
}
