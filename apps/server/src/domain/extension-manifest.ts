import { z } from "zod";
import { ExtensionScopeSchema, FindingSeveritySchema } from "../types/primitives.js";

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

export function hasWorkflowCycle(steps: Array<{ stepId: string; dependsOn?: string[] }>): boolean {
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

export function validateExtensionManifestRefs(
  manifest: ExtensionManifest,
  ctx: {
    hasDatasetCheck: boolean;
    registeredDatasets: ReadonlySet<string>;
    hasOperationCheck: boolean;
    hasOperation: (operationId: string) => boolean;
  },
): string[] {
  const errors: string[] = [];

  for (const mapping of manifest.entityMappings ?? []) {
    if (ctx.hasDatasetCheck && !ctx.registeredDatasets.has(mapping.leftDatasetId)) {
      errors.push(
        `entityMapping "${mapping.id}" references unknown dataset "${mapping.leftDatasetId}"`,
      );
    }
    if (ctx.hasDatasetCheck && !ctx.registeredDatasets.has(mapping.rightDatasetId)) {
      errors.push(
        `entityMapping "${mapping.id}" references unknown dataset "${mapping.rightDatasetId}"`,
      );
    }
  }

  for (const check of manifest.checks ?? []) {
    if (ctx.hasDatasetCheck && !ctx.registeredDatasets.has(check.datasetId)) {
      errors.push(`check "${check.id}" references unknown dataset "${check.datasetId}"`);
    }
  }

  for (const dash of manifest.dashboards ?? []) {
    for (const dsId of dash.datasetIds) {
      if (ctx.hasDatasetCheck && !ctx.registeredDatasets.has(dsId)) {
        errors.push(`dashboard "${dash.id}" references unknown dataset "${dsId}"`);
      }
    }
  }

  for (const wf of manifest.workflows ?? []) {
    const ids = new Set<string>();
    for (const step of wf.steps) {
      if (ids.has(step.stepId)) {
        errors.push(`workflow "${wf.id}" has duplicate stepId "${step.stepId}"`);
      }
      ids.add(step.stepId);
      if (ctx.hasOperationCheck && !ctx.hasOperation(step.operationId)) {
        errors.push(`workflow "${wf.id}" references unknown operation "${step.operationId}"`);
      }
    }
    for (const step of wf.steps) {
      for (const dep of step.dependsOn ?? []) {
        if (!ids.has(dep)) {
          errors.push(`workflow "${wf.id}" step "${step.stepId}" depends on unknown step "${dep}"`);
        }
      }
    }
    if (hasWorkflowCycle(wf.steps)) {
      errors.push(`workflow "${wf.id}" contains a dependency cycle`);
    }
  }

  return errors;
}
