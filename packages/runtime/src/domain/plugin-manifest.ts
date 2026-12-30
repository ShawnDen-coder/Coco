import {
  derivePluginToolName,
  ENV_SECRET_NAME_RE,
  evaluateRunPolicy,
  isReservedPluginName,
  PLUGIN_NAME_RE,
  type RunPolicy,
  type RunPolicyRule,
  type RunTarget,
  SEMVER_RE,
} from "@coco/plugin-sdk";
import { z } from "zod";
import { AppError } from "../errors.js";

export {
  derivePluginToolName,
  ENV_SECRET_NAME_RE,
  evaluateRunPolicy,
  isReservedPluginName,
  PLUGIN_NAME_RE,
  type RunPolicy,
  type RunPolicyRule,
  type RunTarget,
  SEMVER_RE,
};

/**
 * Pure contract schema and policy helpers for vertical Coco plugin packages.
 * Mirrors Pi Roam's static `plugin.json` rule: metadata is validated strictly
 * without executing any plugin code.
 */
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
