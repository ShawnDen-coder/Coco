import { z } from "zod";
import { AppError } from "../errors.js";

/**
 * Pure contract schema and policy helpers for vertical Coco plugin packages.
 * Mirrors Pi Roam's static `plugin.json` rule: metadata is validated strictly
 * without executing any plugin code.
 */
export const PLUGIN_NAME_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const ENV_SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

export const PluginManifestSchema = z
  .object({
    name: z.string().trim().regex(PLUGIN_NAME_RE, "Plugin name must be dot-separated kebab-case"),
    version: z.string().trim().regex(SEMVER_RE, "Plugin version must be valid semver"),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(64)
      .optional(),
    capabilities: z
      .object({
        contract: z.string().trim().min(1).max(200).optional(),
        server: z.string().trim().min(1).max(200).optional(),
        web: z.string().trim().min(1).max(200).optional(),
        skills: z.string().trim().min(1).max(200).optional(),
      })
      .strict()
      .optional(),
    permissions: z
      .object({
        outboundUrls: z.array(z.string().trim().min(1).max(300)).optional(),
        commands: z.array(z.string().trim().min(1).max(120)).optional(),
        toolsets: z.array(z.string().trim().min(1).max(64)).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

export function isReservedPluginName(name: string): boolean {
  return name === "builtin" || name.startsWith("builtin.") || name.startsWith("coco.");
}

/**
 * Deterministic Agent tool name derivation:
 * `("acme.reading-list", "item", "update")` -> `"acme__reading_list__item__update"`.
 */
export function derivePluginToolName(pluginName: string, resource: string, verb: string): string {
  const normalizePart = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replaceAll(".", "__")
      .replaceAll("-", "_")
      .replace(/[^a-z0-9_]/g, "");
  return [pluginName, resource, verb].map(normalizePart).filter(Boolean).join("__");
}

export type SecretRef = { kind: "env"; name: string } | { kind: "command"; command: string };

/**
 * Parses a config secret reference (`"$ENV_NAME"` or `"!command"`).
 * Rejects raw plaintext values so declarative plugin configs never commit secrets.
 */
export function parseSecretRef(raw: string): SecretRef {
  const value = raw.trim();
  if (value.startsWith("$")) {
    const name = value.slice(1);
    if (!ENV_SECRET_NAME_RE.test(name)) {
      throw new AppError(
        "BAD_REQUEST",
        `Invalid env secret reference "${raw}": expected $UPPER_SNAKE_CASE`,
      );
    }
    return { kind: "env", name };
  }
  if (value.startsWith("!")) {
    const command = value.slice(1).trim();
    if (!command) {
      throw new AppError("BAD_REQUEST", "Command secret reference cannot be empty");
    }
    return { kind: "command", command };
  }
  throw new AppError(
    "BAD_REQUEST",
    'Secrets in declarative config must use a reference ("$ENV_NAME" or "!command"), never plaintext',
  );
}

export type RunTarget = { kind: "url"; url: string } | { kind: "command"; executable: string };

export interface RunPolicyRule {
  urlPrefix?: string;
  command?: string;
}

export interface RunPolicy {
  allow?: readonly RunPolicyRule[];
  deny?: readonly RunPolicyRule[];
}

function matchesRunRule(target: RunTarget, rule: RunPolicyRule): boolean {
  if (target.kind === "url" && rule.urlPrefix) {
    return target.url.startsWith(rule.urlPrefix);
  }
  if (target.kind === "command" && rule.command) {
    return target.executable === rule.command;
  }
  return false;
}

/**
 * Evaluates a plugin's declared outbound URL or command target against host policy.
 * - `deny` always wins over `allow`.
 * - When `allow` is provided (even if empty), unmatched targets fail closed.
 */
export function evaluateRunPolicy(
  target: RunTarget,
  policy: RunPolicy | undefined,
): { allowed: boolean; reason?: string } {
  if (!policy) return { allowed: true };

  if (policy.deny?.some((rule) => matchesRunRule(target, rule))) {
    const label = target.kind === "url" ? target.url : target.executable;
    return { allowed: false, reason: `Run target "${label}" is explicitly denied by host policy` };
  }

  if (policy.allow !== undefined) {
    const matched = policy.allow.some((rule) => matchesRunRule(target, rule));
    if (!matched) {
      const label = target.kind === "url" ? target.url : target.executable;
      return {
        allowed: false,
        reason: `Run target "${label}" is not in the host policy allowlist`,
      };
    }
  }

  return { allowed: true };
}
