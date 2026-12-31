import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import { diagnosticSchema } from "@coco/runtime/diagnostics";

export interface DiagnosticOptions {
  directory: string;
  dev: boolean;
}
const FILE_LIMIT_BYTES = 1024 * 1024;
// The main process is the single writer. Use synchronous, bounded records so
// an exit followed immediately by relaunch cannot drop the final event.
export function createRuntimeDiagnostics(options: DiagnosticOptions) {
  const runtimeRunId = randomUUID();
  const startedAt = performance.now();
  const file = join(options.directory, "runtime.jsonl");
  let warned = false;
  return (component: "main" | "runtime", input: unknown) => {
    const parsed = diagnosticSchema.safeParse(input);
    if (!parsed.success) return;
    const record = parsed.data;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      runtimeRunId,
      elapsedMs: Math.round(performance.now() - startedAt),
      component,
      ...record,
    });
    if (options.dev) console.info(line);
    // Reconnecting a renderer and successful inventory scans are dev details.
    if (["runtime.connected", "plugins.discovered"].includes(record.event)) return;
    try {
      mkdirSync(options.directory, { recursive: true, mode: 0o700 });
      const bytes = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      if (bytes + Buffer.byteLength(line) + 1 > FILE_LIMIT_BYTES) renameSync(file, `${file}.1`);
      appendFileSync(file, `${line}\n`, { mode: 0o600 });
    } catch {
      if (!warned) console.warn("[coco] Cannot write local diagnostics");
      warned = true;
    }
  };
}
