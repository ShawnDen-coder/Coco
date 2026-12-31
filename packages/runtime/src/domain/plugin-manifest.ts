import {
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_NAME_RE,
  AGENT_PLUGIN_SCHEMA_URL,
  COCO_EXTENSION_NAMESPACE,
  derivePluginToolName,
  ENV_SECRET_NAME_RE,
  evaluateRunPolicy,
  isAgentPluginManifest,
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
  AGENT_PLUGIN_HOOKS_SCHEMA_URL,
  AGENT_PLUGIN_MCP_SCHEMA_URL,
  AGENT_PLUGIN_NAME_RE,
  AGENT_PLUGIN_SCHEMA_URL,
  COCO_EXTENSION_NAMESPACE,
  derivePluginToolName,
  ENV_SECRET_NAME_RE,
  evaluateRunPolicy,
  isAgentPluginManifest,
  isReservedPluginName,
  PLUGIN_NAME_RE,
  type RunPolicy,
  type RunPolicyRule,
  type RunTarget,
  SEMVER_RE,
};

export const PluginCapabilitiesSchema = z
  .object({
    contract: z.string().trim().min(1).max(200).optional(),
    server: z.string().trim().min(1).max(200).optional(),
    web: z.string().trim().min(1).max(200).optional(),
    skills: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

export const PluginPermissionsSchema = z
  .object({
    outboundUrls: z.array(z.string().trim().min(1).max(300)).optional(),
    commands: z.array(z.string().trim().min(1).max(120)).optional(),
    toolsets: z.array(z.string().trim().min(1).max(64)).optional(),
  })
  .strict();

export const CocoPluginExtensionSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(64)
      .optional(),
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
  })
  .strict();

/**
 * Pure contract schema and policy helpers for both Agent Plugins 1.1.0 and
 * legacy vertical Coco plugin packages. Metadata is validated strictly without
 * executing any plugin code.
 */
export const LegacyPluginManifestSchema = z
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
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
  })
  .strict();

export const AgentPluginManifestSchema = z
  .object({
    $schema: z.literal(AGENT_PLUGIN_SCHEMA_URL),
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(
        AGENT_PLUGIN_NAME_RE,
        "Agent plugin name must be 1-64 lowercase alphanumeric characters with single '-' or '.' separators",
      ),
    version: z.string().trim().min(1).max(64).optional(),
    displayName: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).optional(),
    author: z
      .object({
        name: z.string().optional(),
        email: z.string().optional(),
        url: z.string().optional(),
      })
      .strict()
      .optional(),
    homepage: z.string().optional(),
    repository: z.string().optional(),
    license: z.string().optional(),
    privacyPolicyUrl: z.string().optional(),
    termsOfServiceUrl: z.string().optional(),
    keywords: z.array(z.string()).optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .passthrough();

export const PluginManifestSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(AGENT_PLUGIN_NAME_RE, "Plugin name must be valid kebab/dot identifier"),
    version: z.string().trim().regex(SEMVER_RE, "Plugin version must be valid semver"),
    title: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(64)
      .optional(),
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
    format: z.enum(["coco", "agent-plugins"]).optional(),
    $schema: z.string().optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export type PluginManifest = z.infer<typeof PluginManifestSchema>;

const McpCwdSchema = z
  .string()
  .min(1)
  .refine(
    (v) =>
      v === "${PLUGIN_ROOT}" ||
      v.startsWith("${PLUGIN_ROOT}/") ||
      v === "${PLUGIN_DATA}" ||
      v.startsWith("${PLUGIN_DATA}/") ||
      v.startsWith("./"),
    "cwd must be relative (./) or rooted at ${PLUGIN_ROOT} or ${PLUGIN_DATA}",
  );

export const McpStdioServerSchema = z
  .object({
    type: z.literal("stdio"),
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z
      .record(z.string(), z.string())
      .refine(
        (env) => !("PLUGIN_ROOT" in env) && !("PLUGIN_DATA" in env),
        "env cannot override PLUGIN_ROOT or PLUGIN_DATA",
      )
      .optional(),
    cwd: McpCwdSchema.optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export const McpHttpServerSchema = z
  .object({
    type: z.enum(["streamable-http", "sse"]),
    url: z.string().min(1),
    headers: z.record(z.string(), z.string()).optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export const McpServerConfigSchema = z.discriminatedUnion("type", [
  McpStdioServerSchema,
  McpHttpServerSchema,
]);

export const McpConfigSchema = z
  .object({
    $schema: z.literal(AGENT_PLUGIN_MCP_SCHEMA_URL),
    mcpServers: z.record(z.string().min(1), McpServerConfigSchema),
  })
  .strict();

export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;
export type McpConfig = z.infer<typeof McpConfigSchema>;

export const HookHandlerSchema = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export const HookEventNameSchema = z.enum([
  "SessionStart",
  "UserPromptSubmit",
  "Stop",
  "PreToolUse",
  "PostToolUse",
]);

export const HooksConfigSchema = z
  .object({
    $schema: z.literal(AGENT_PLUGIN_HOOKS_SCHEMA_URL),
    hooks: z
      .object({
        SessionStart: z.array(HookHandlerSchema).min(1).optional(),
        UserPromptSubmit: z.array(HookHandlerSchema).min(1).optional(),
        Stop: z.array(HookHandlerSchema).min(1).optional(),
        PreToolUse: z.array(HookHandlerSchema).min(1).optional(),
        PostToolUse: z.array(HookHandlerSchema).min(1).optional(),
      })
      .strict(),
  })
  .strict();

export type HookEventName = z.infer<typeof HookEventNameSchema>;
export type HookHandler = z.infer<typeof HookHandlerSchema>;
export type HooksConfig = z.infer<typeof HooksConfigSchema>;

/**
 * Parses either an Agent Plugins 1.1.0 `plugin.json` or a legacy Coco `plugin.json`
 * into the normalized `PluginManifest` shape.
 */
export function parsePluginManifest(raw: unknown): PluginManifest {
  if (isAgentPluginManifest(raw)) {
    const parsed = AgentPluginManifestSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError("BAD_REQUEST", `Invalid plugin.json: ${parsed.error.message}`);
    }
    const rawCocoExt = parsed.data.extensions?.[COCO_EXTENSION_NAMESPACE];
    let cocoExt: z.infer<typeof CocoPluginExtensionSchema> = {};
    if (rawCocoExt !== undefined) {
      const extParsed = CocoPluginExtensionSchema.safeParse(rawCocoExt);
      if (!extParsed.success) {
        throw new AppError(
          "BAD_REQUEST",
          `Invalid plugin.json extensions["${COCO_EXTENSION_NAMESPACE}"]: ${extParsed.error.message}`,
        );
      }
      cocoExt = extParsed.data;
    }
    const version =
      parsed.data.version && SEMVER_RE.test(parsed.data.version) ? parsed.data.version : "0.0.0";
    const normalized: PluginManifest = {
      format: "agent-plugins",
      $schema: parsed.data.$schema,
      name: parsed.data.name,
      version,
      title: parsed.data.displayName ?? cocoExt.title ?? parsed.data.name,
      description: parsed.data.description ?? "",
      ...(cocoExt.icon ? { icon: cocoExt.icon } : {}),
      ...(cocoExt.capabilities ? { capabilities: cocoExt.capabilities } : {}),
      ...(cocoExt.permissions ? { permissions: cocoExt.permissions } : {}),
      ...(parsed.data.extensions ? { extensions: parsed.data.extensions } : {}),
    };
    return normalized;
  }

  const parsed = LegacyPluginManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("BAD_REQUEST", `Invalid plugin.json: ${parsed.error.message}`);
  }
  return { ...parsed.data, format: "coco" };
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
