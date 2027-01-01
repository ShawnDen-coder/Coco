import { createHash } from "node:crypto";
import { z } from "zod";

// Only closed codes, opaque references and measurements cross the diagnostic boundary.
// In particular there is no message, payload, URL, argv or Error field.
export const diagnosticSchema = z.object({
  event: z.enum([
    "runtime.starting",
    "runtime.initializing",
    "runtime.ready",
    "runtime.start_failed",
    "runtime.start_timeout",
    "runtime.stop_requested",
    "runtime.stop_timeout",
    "runtime.exited",
    "runtime.connected",
    "authorization.open_failed",
    "plugin.reload_failed",
    "plugins.discovered",
    "runtime.recovered",
    "hook.continuation_skipped",
    "model.fallback",
    "maintenance.failed",
    "scheduler.tick_failed",
    "scheduler.invalid_trigger",
    "mcp.invalid_config",
    "mcp.connect_failed",
    "mcp.discovery_failed",
    "plugin.cleanup_failed",
    "plugin.audit_failed",
    "plugin.manifest_unreadable",
    "plugin.watch_failed",
    "plugin.sync_failed",
    "plugin.hot_load_failed",
    "hook.invalid_event",
    "hook.invalid_handler",
    "hook.invalid_executable",
    "hook.not_completed",
    "hook.failed",
    "skill.invalid",
    "skill.directory_invalid",
    "manifest.unknown_field",
  ]),
  stage: z
    .enum([
      "credentials",
      "fork",
      "startup",
      "import",
      "configure",
      "create",
      "running",
      "shutdown",
    ])
    .optional(),
  errorCode: z
    .enum(["ENOENT", "EACCES", "EPERM", "ECONNREFUSED", "ETIMEDOUT", "ECONNRESET", "UNKNOWN"])
    .optional(),
  subjectRef: z
    .string()
    .regex(/^[a-f0-9]{16}$/)
    .optional(),
  expected: z.boolean().optional(),
  exitCode: z.number().int().nullable().optional(),
  plugins: z.number().int().optional(),
  skills: z.number().int().optional(),
  issues: z.number().int().optional(),
  abortedStaging: z.number().int().optional(),
  abortedReadOnly: z.number().int().optional(),
  interruptedUnknown: z.number().int().optional(),
  unknownSteps: z.number().int().optional(),
  unknownUiActions: z.number().int().optional(),
  expiredApprovals: z.number().int().optional(),
  cleanedSnapshots: z.number().int().optional(),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;
export function diagnosticSubject(id: string) {
  return createHash("sha256").update(id).digest("hex").slice(0, 16);
}
export function diagnosticErrorCode(error: unknown): NonNullable<Diagnostic["errorCode"]> {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const parsed = diagnosticSchema.shape.errorCode.unwrap().safeParse(code);
  return parsed.success ? parsed.data : "UNKNOWN";
}
let sink = (record: Diagnostic) => console.info("[coco]", JSON.stringify(record));
export function setDiagnosticSink(next: (record: Diagnostic) => void) {
  sink = next;
}
export function logDiagnostic(event: Diagnostic["event"], fields: Omit<Diagnostic, "event"> = {}) {
  const parsed = diagnosticSchema.safeParse({ ...fields, event });
  if (parsed.success) sink(parsed.data);
}
