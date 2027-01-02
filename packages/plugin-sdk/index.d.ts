export const MANIFEST_LIMITS: Readonly<
  Record<
    | "name"
    | "title"
    | "description"
    | "icon"
    | "capability"
    | "outboundUrls"
    | "commands"
    | "toolsets",
    number
  >
>;
export const PLUGIN_NAME_RE: RegExp;
export const AGENT_PLUGIN_NAME_RE: RegExp;
export const SEMVER_RE: RegExp;
export const ENV_SECRET_NAME_RE: RegExp;

export const AGENT_PLUGIN_SPEC_VERSION: string;
export const AGENT_PLUGIN_SCHEMA_URL: string;
export const AGENT_PLUGIN_MCP_SCHEMA_URL: string;
export const AGENT_PLUGIN_HOOKS_SCHEMA_URL: string;
export const COCO_EXTENSION_NAMESPACE: string;

export const ALLOWED_MANIFEST_KEYS: ReadonlySet<string>;
export const ALLOWED_AGENT_PLUGIN_MANIFEST_KEYS: ReadonlySet<string>;
export const ALLOWED_COCO_EXTENSION_KEYS: ReadonlySet<string>;
export const ALLOWED_CAPABILITY_KEYS: ReadonlySet<string>;
export const ALLOWED_PERMISSION_KEYS: ReadonlySet<string>;
export const AGENT_PLUGIN_HOOK_EVENTS: ReadonlySet<string>;
export const HOST_ONLY_PACKAGES: ReadonlySet<string>;

export type PluginManifestFormat = "coco" | "agent-plugins";

export interface PluginManifestCapabilities {
  contract?: string;
  server?: string;
  web?: string;
  skills?: string;
}

export interface PluginManifestPermissions {
  outboundUrls?: string[];
  commands?: string[];
  toolsets?: string[];
}

export interface PluginCliDependency {
  id: string;
  package: string;
  version?: string;
  bin: string;
  entryScript?: string;
  minNodeMajor?: number;
}

/** Search hints only. No executable instructions, permissions or priority. */
export interface PluginDiscovery {
  summary: string;
  useWhen?: string[];
  covers?: string[];
  limitations?: string[];
}
export function isPluginDiscovery(value: unknown): value is PluginDiscovery;

export interface PluginManifestShape {
  discovery?: PluginDiscovery;
  name: string;
  version: string;
  title: string;
  description: string;
  icon?: string;
  capabilities?: PluginManifestCapabilities;
  permissions?: PluginManifestPermissions;
  cliDependencies?: PluginCliDependency[];
  format?: PluginManifestFormat;
  $schema?: string;
  extensions?: Record<string, Record<string, unknown>>;
}

export function isAgentPluginManifest(raw: unknown): raw is Record<string, unknown>;
export function normalizePluginManifest(raw: unknown): PluginManifestShape | null;

export type RunTarget = { kind: "url"; url: string } | { kind: "command"; executable: string };

export interface RunPolicyRule {
  urlPrefix?: string;
  command?: string;
}

export interface RunPolicy {
  allow?: readonly RunPolicyRule[];
  deny?: readonly RunPolicyRule[];
}

export function isReservedPluginName(name: string): boolean;
export function derivePluginToolName(pluginName: string, resource: string, verb: string): string;
export function sanitizePluginToolName(operationId: string): string;
export function evaluateRunPolicy(
  target: RunTarget,
  policy: RunPolicy | undefined,
): { allowed: boolean; reason?: string };

export interface ObjectSchemaValidationSuccess<T> {
  ok: true;
  data: T;
}

export interface ObjectSchemaValidationFailure {
  ok: false;
  message: string;
}

export function objectSchema<T>(
  validate: (
    raw: Record<string, unknown>,
  ) => ObjectSchemaValidationSuccess<T> | ObjectSchemaValidationFailure,
): {
  safeParse(
    value: unknown,
  ): { success: true; data: T } | { success: false; error: { message: string } };
};
