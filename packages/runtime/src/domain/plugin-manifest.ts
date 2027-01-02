import { validateHeaderName, validateHeaderValue } from "node:http";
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
  isPluginDiscovery,
  isReservedPluginName,
  MANIFEST_LIMITS,
  PLUGIN_NAME_RE,
  type PluginDiscovery,
  type RunPolicy,
  type RunPolicyRule,
  type RunTarget,
  SEMVER_RE,
} from "@coco/plugin-sdk";
import { z } from "zod";
import { AppError } from "../errors.js";
import { diagnosticSubject, logDiagnostic } from "../logger.js";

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
    contract: z.string().trim().min(1).max(MANIFEST_LIMITS.capability).optional(),
    server: z.string().trim().min(1).max(MANIFEST_LIMITS.capability).optional(),
    web: z.string().trim().min(1).max(MANIFEST_LIMITS.capability).optional(),
    skills: z.string().trim().min(1).max(MANIFEST_LIMITS.capability).optional(),
  })
  .strict();

export const PluginPermissionsSchema = z
  .object({
    outboundUrls: z.array(z.string().trim().min(1).max(MANIFEST_LIMITS.outboundUrls)).optional(),
    commands: z.array(z.string().trim().min(1).max(MANIFEST_LIMITS.commands)).optional(),
    toolsets: z.array(z.string().trim().min(1).max(MANIFEST_LIMITS.toolsets)).optional(),
  })
  .strict();

const CLI_DEP_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const NPM_PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const NPM_VERSION_RE = /^[A-Za-z0-9^~>=<.+-]{1,48}$/;
const CLI_BIN_NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const CLI_ENTRY_SCRIPT_RE = /^(?!\/)(?!.*\.\.)[a-zA-Z0-9._/-]+\.(?:js|mjs|cjs)$/;

export const PluginCliDependencySchema = z
  .object({
    id: z.string().trim().regex(CLI_DEP_ID_RE, "Invalid CLI dependency id"),
    package: z.string().trim().regex(NPM_PACKAGE_NAME_RE, "Invalid npm package name"),
    version: z
      .string()
      .trim()
      .regex(NPM_VERSION_RE, "Invalid package version specifier")
      .optional(),
    bin: z.string().trim().regex(CLI_BIN_NAME_RE, "Invalid CLI executable name"),
    entryScript: z
      .string()
      .trim()
      .regex(CLI_ENTRY_SCRIPT_RE, "entryScript must be a relative JS path")
      .optional(),
    minNodeMajor: z.number().int().min(18).max(99).optional(),
  })
  .strict();
export type PluginCliDependencySpec = z.infer<typeof PluginCliDependencySchema>;

const discovery = z
  .custom<PluginDiscovery>(isPluginDiscovery, "Invalid plugin discovery")
  .transform((value) => structuredClone(value))
  .optional();

export const CocoPluginExtensionSchema = z
  .object({
    discovery,
    title: z.string().trim().min(1).max(MANIFEST_LIMITS.title).optional(),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(MANIFEST_LIMITS.icon)
      .optional(),
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
    cliDependencies: z.array(PluginCliDependencySchema).max(8).optional(),
  })
  .strict();

/**
 * Pure contract schema and policy helpers for both Agent Plugins 1.1.0 and
 * legacy vertical Coco plugin packages. Metadata is validated strictly without
 * executing any plugin code.
 */
export const LegacyPluginManifestSchema = z
  .object({
    discovery,
    name: z
      .string()
      .trim()
      .max(MANIFEST_LIMITS.name)
      .regex(PLUGIN_NAME_RE, "Plugin name must be dot-separated kebab-case"),
    version: z.string().trim().regex(SEMVER_RE, "Plugin version must be valid semver"),
    title: z.string().trim().min(1).max(MANIFEST_LIMITS.title),
    description: z.string().trim().min(1).max(MANIFEST_LIMITS.description),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(MANIFEST_LIMITS.icon)
      .optional(),
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
    cliDependencies: z.array(PluginCliDependencySchema).max(8).optional(),
  })
  .strict();

export const AgentPluginManifestSchema = z
  .object({
    $schema: z.literal(AGENT_PLUGIN_SCHEMA_URL),
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(
        AGENT_PLUGIN_NAME_RE,
        "Agent plugin name must be 1-64 lowercase alphanumeric characters with single '-' or '.' separators",
      ),
    version: z.string().optional(),
    displayName: z.string().optional(),
    description: z.string().optional(),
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
  .strip();

export const PluginManifestSchema = z
  .object({
    discovery,
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(AGENT_PLUGIN_NAME_RE, "Plugin name must be valid kebab/dot identifier"),
    version: z.string().min(1),
    title: z.string().trim().min(1),
    description: z.string(),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]+$/)
      .max(64)
      .optional(),
    capabilities: PluginCapabilitiesSchema.optional(),
    permissions: PluginPermissionsSchema.optional(),
    cliDependencies: z.array(PluginCliDependencySchema).max(8).optional(),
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
    (v) => /^\$\{PLUGIN_(?:ROOT|DATA)\}(?:\/|$)/.test(v) || v.startsWith("./"),
    "cwd must be relative (./) or rooted at PLUGIN_ROOT or PLUGIN_DATA",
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

export function isPortableCommand(command: string) {
  if (!command || command.includes("\0")) return false;
  if (command.startsWith("./")) return command.length > 2;
  return !/[\s/\\:]/.test(command) && command !== "." && command !== "..";
}

function validEndpoint(value: string) {
  if (
    !/^https?:\/\/[^/?#]+/i.test(value) ||
    /[\s#\\]/.test(value) ||
    value.split(/[/?#]/)[3]?.includes("@")
  )
    return false;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return (
      url.protocol === "https:" ||
      url.hostname === "localhost" ||
      url.hostname === "[::1]" ||
      /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
    );
  } catch {
    return false;
  }
}

function validHeaders(headers: Record<string, string>) {
  const names = new Set<string>();
  try {
    for (const [name, value] of Object.entries(headers)) {
      validateHeaderName(name);
      validateHeaderValue(name, value);
      if (names.has(name.toLowerCase())) return false;
      names.add(name.toLowerCase());
    }
    return true;
  } catch {
    return false;
  }
}

export const McpHttpServerSchema = z
  .object({
    type: z.enum(["streamable-http", "sse"]),
    url: z
      .string()
      .refine(validEndpoint, "Expected HTTPS or loopback HTTP without credentials or fragment"),
    headers: z
      .record(z.string(), z.string())
      .refine(validHeaders, "Invalid or duplicate HTTP header")
      .optional(),
    extensions: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export const McpServerConfigSchema = z.discriminatedUnion("type", [
  McpStdioServerSchema,
  McpHttpServerSchema,
]);

export const PortableMcpServerSchema = McpServerConfigSchema.refine(
  (cfg) => cfg.type !== "stdio" || isPortableCommand(cfg.command),
  "Expected a bare command or ./ executable",
);
export const McpConfigSchema = z
  .object({
    $schema: z.literal(AGENT_PLUGIN_MCP_SCHEMA_URL),
    mcpServers: z.record(z.string(), PortableMcpServerSchema),
  })
  .strict();

export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;
export type McpConfig = z.infer<typeof McpConfigSchema>;

export const HookHandlerSchema = z
  .object({
    command: z.string().refine(isPortableCommand),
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
    for (const key of Object.keys(raw as object)) {
      if (!Object.hasOwn(AgentPluginManifestSchema.shape, key))
        logDiagnostic("manifest.unknown_field", {
          subjectRef: diagnosticSubject(parsed.data.name),
        });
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
    const version = parsed.data.version || "0.0.0";
    const normalized: PluginManifest = {
      format: "agent-plugins",
      $schema: parsed.data.$schema,
      name: parsed.data.name,
      version,
      title: parsed.data.displayName?.trim() || cocoExt.title || parsed.data.name,
      description: parsed.data.description ?? "",
      ...(cocoExt.discovery ? { discovery: cocoExt.discovery } : {}),
      ...(cocoExt.icon ? { icon: cocoExt.icon } : {}),
      ...(cocoExt.capabilities ? { capabilities: cocoExt.capabilities } : {}),
      ...(cocoExt.permissions ? { permissions: cocoExt.permissions } : {}),
      ...(cocoExt.cliDependencies ? { cliDependencies: cocoExt.cliDependencies } : {}),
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
