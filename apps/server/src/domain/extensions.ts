import { and, asc, desc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { AppError, toErrorMessage } from "../errors.js";
import {
  type ExtensionScope,
  ExtensionScopeSchema,
  type ExtensionStatus,
  FindingSeveritySchema,
  type RiskLevel,
} from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { AuditLogger } from "./audit.js";
import { canonicalizeJson, maxRiskLevel, sha256Hex } from "./canonical.js";
import type { DatasetStore } from "./datasets.js";
import type { OperationRegistry } from "./operations.js";
import type { DomainDb } from "./storage/db.js";
import { extensionRevisions } from "./storage/schema.js";

/**
 * Strict declarative manifest schema for user-authored extensions.
 * Uses `.strict()` at every level so executable code keys (`script`, `eval`, etc.)
 * are rejected at parse time rather than silently ignored or evaluated.
 */
export const ExtensionManifestSchema = z
  .object({
    extensionId: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
    title: z.string().trim().min(1).max(120),
    scope: ExtensionScopeSchema.default("personal"),
    glossary: z
      .array(
        z
          .object({
            term: z.string().trim().min(1).max(80),
            aliases: z.array(z.string().trim().min(1).max(80)).default([]),
            definition: z.string().trim().min(1).max(1000),
            skillRef: z.string().trim().max(200).optional(),
          })
          .strict(),
      )
      .optional(),
    entityMappings: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            leftDatasetId: z.string().trim().min(1),
            leftKeyField: z.string().trim().min(1),
            rightDatasetId: z.string().trim().min(1),
            rightKeyField: z.string().trim().min(1),
            relation: z.string().trim().min(1).max(64),
          })
          .strict(),
      )
      .optional(),
    checks: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            title: z.string().trim().min(1).max(120),
            datasetId: z.string().trim().min(1),
            severity: FindingSeveritySchema,
            queryRef: z.string().trim().min(1).max(200),
          })
          .strict(),
      )
      .optional(),
    workflows: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            steps: z
              .array(
                z
                  .object({
                    stepId: z.string().trim().min(1).max(64),
                    operationId: z.string().trim().min(1),
                    dependsOn: z.array(z.string().trim().min(1)).optional(),
                    argsTemplate: z.record(z.string(), z.unknown()).default({}),
                  })
                  .strict(),
              )
              .min(1),
          })
          .strict(),
      )
      .optional(),
    dashboards: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(64),
            title: z.string().trim().min(1).max(120),
            datasetIds: z.array(z.string().trim().min(1)),
            widgets: z.array(
              z
                .object({
                  id: z.string().trim().min(1).max(64),
                  type: z.enum(["kpi", "table", "findings"]),
                  title: z.string().trim().min(1).max(120),
                  config: z.record(z.string(), z.unknown()).default({}),
                })
                .strict(),
            ),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export type ExtensionManifest = z.infer<typeof ExtensionManifestSchema>;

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

export interface ExtensionRegistry {
  saveDraft(rawManifest: unknown, ownerActorId: string): ExtensionRevisionRecord;
  validateDraft(extensionId: string, version: number): ExtensionRevisionRecord;
  diffRevisions(
    extensionId: string,
    fromVersion: number | null,
    toVersion: number,
  ): ExtensionDiffEntry[];
  activate(extensionId: string, version: number, actorId: string): ExtensionRevisionRecord;
  rollback(extensionId: string, targetVersion: number, actorId: string): ExtensionRevisionRecord;
  disable(extensionId: string, actorId: string): boolean;
  listActive(): ExtensionRevisionRecord[];
  listRevisions(extensionId?: string): ExtensionRevisionRecord[];
  runIsolated<T>(
    extensionId: string,
    actorId: string,
    fn: () => Promise<T>,
  ): Promise<{ ok: true; value: T } | { ok: false; error: string }>;
}

type ExtensionRow = typeof extensionRevisions.$inferSelect;

function hasCycle(steps: Array<{ stepId: string; dependsOn?: string[] }>): boolean {
  const byId = new Map(steps.map((s) => [s.stepId, s.dependsOn ?? []]));
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const dep of byId.get(id) ?? []) {
      if (byId.has(dep) && dfs(dep)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };

  for (const s of steps) {
    if (dfs(s.stepId)) return true;
  }
  return false;
}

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

  const disableInternal = (extensionId: string, actorId: string, reason?: string): boolean => {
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
    saveDraft: (rawManifest, ownerActorId) => {
      const parsed = ExtensionManifestSchema.safeParse(rawManifest);
      if (!parsed.success) {
        throw new AppError("BAD_REQUEST", `Invalid ExtensionManifest: ${parsed.error.message}`);
      }
      const manifest = parsed.data;
      const canonical = canonicalizeJson(manifest);
      const checksum = sha256Hex(canonical);
      const createdAt = nowIso(now);

      return domainDb.runTransaction(() => {
        const maxRow = domainDb.orm
          .select({ maxVersion: max(extensionRevisions.version) })
          .from(extensionRevisions)
          .where(eq(extensionRevisions.extensionId, manifest.extensionId))
          .get();
        const version = Number(maxRow?.maxVersion ?? 0) + 1;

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
      const errors: string[] = [];
      const registeredDatasets = new Set(
        (options.datasets?.listDatasets() ?? []).map((d) => d.datasetId),
      );

      for (const mapping of rec.manifest.entityMappings ?? []) {
        if (options.datasets && !registeredDatasets.has(mapping.leftDatasetId)) {
          errors.push(
            `entityMapping "${mapping.id}" references unknown dataset "${mapping.leftDatasetId}"`,
          );
        }
        if (options.datasets && !registeredDatasets.has(mapping.rightDatasetId)) {
          errors.push(
            `entityMapping "${mapping.id}" references unknown dataset "${mapping.rightDatasetId}"`,
          );
        }
      }

      for (const check of rec.manifest.checks ?? []) {
        if (options.datasets && !registeredDatasets.has(check.datasetId)) {
          errors.push(`check "${check.id}" references unknown dataset "${check.datasetId}"`);
        }
      }

      for (const dash of rec.manifest.dashboards ?? []) {
        for (const dsId of dash.datasetIds) {
          if (options.datasets && !registeredDatasets.has(dsId)) {
            errors.push(`dashboard "${dash.id}" references unknown dataset "${dsId}"`);
          }
        }
      }

      for (const wf of rec.manifest.workflows ?? []) {
        const ids = new Set<string>();
        for (const step of wf.steps) {
          if (ids.has(step.stepId)) {
            errors.push(`workflow "${wf.id}" has duplicate stepId "${step.stepId}"`);
          }
          ids.add(step.stepId);
          if (options.operations && !options.operations.get(step.operationId)) {
            errors.push(`workflow "${wf.id}" references unknown operation "${step.operationId}"`);
          }
        }
        for (const step of wf.steps) {
          for (const dep of step.dependsOn ?? []) {
            if (!ids.has(dep)) {
              errors.push(
                `workflow "${wf.id}" step "${step.stepId}" depends on unknown step "${dep}"`,
              );
            }
          }
        }
        if (hasCycle(wf.steps)) {
          errors.push(`workflow "${wf.id}" contains a dependency cycle`);
        }
      }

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

    activate: (extensionId, version, actorId) =>
      promoteRevision(
        extensionId,
        version,
        actorId,
        "extension.activate",
        (target) => {
          if (target.status !== "validated" && target.status !== "disabled") {
            throw new AppError(
              "CONFLICT",
              `Extension ${extensionId}@v${version} must be validated before activation (status=${target.status})`,
            );
          }
        },
        { version },
      ),

    rollback: (extensionId, targetVersion, actorId) =>
      promoteRevision(
        extensionId,
        targetVersion,
        actorId,
        "extension.rollback",
        (target) => {
          if (target.validationErrors.length > 0) {
            throw new AppError(
              "CONFLICT",
              `Cannot rollback to invalid extension ${extensionId}@v${targetVersion}`,
            );
          }
        },
        { targetVersion },
      ),

    disable: (extensionId, actorId) => disableInternal(extensionId, actorId),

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
