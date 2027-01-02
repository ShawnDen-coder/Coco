export const MANIFEST_LIMITS = Object.freeze({
  name: 64,
  title: 120,
  description: 500,
  icon: 64,
  capability: 200,
  outboundUrls: 300,
  commands: 120,
  toolsets: 64,
});
export const PLUGIN_NAME_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
export const AGENT_PLUGIN_NAME_RE = /^(?!.*--)(?!.*\.\.)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const ENV_SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

export const AGENT_PLUGIN_SPEC_VERSION = "1.1.0";
export const AGENT_PLUGIN_SCHEMA_URL = "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json";
export const AGENT_PLUGIN_MCP_SCHEMA_URL =
  "https://agent-plugins.org/schemas/1.1.0/mcp.schema.json";
export const AGENT_PLUGIN_HOOKS_SCHEMA_URL =
  "https://agent-plugins.org/schemas/1.1.0/hooks.schema.json";
export const COCO_EXTENSION_NAMESPACE = "com.coco.desktop";

export const ALLOWED_MANIFEST_KEYS = new Set([
  "discovery",
  "name",
  "version",
  "title",
  "description",
  "icon",
  "capabilities",
  "permissions",
  "cliDependencies",
]);
export const ALLOWED_AGENT_PLUGIN_MANIFEST_KEYS = new Set([
  "$schema",
  "name",
  "version",
  "displayName",
  "description",
  "author",
  "homepage",
  "repository",
  "license",
  "privacyPolicyUrl",
  "termsOfServiceUrl",
  "keywords",
  "extensions",
]);
export const ALLOWED_COCO_EXTENSION_KEYS = new Set([
  "discovery",
  "title",
  "icon",
  "capabilities",
  "permissions",
  "cliDependencies",
]);
export const ALLOWED_CAPABILITY_KEYS = new Set(["contract", "server", "web", "skills"]);
export const ALLOWED_PERMISSION_KEYS = new Set(["outboundUrls", "commands", "toolsets"]);
export const AGENT_PLUGIN_HOOK_EVENTS = new Set([
  "SessionStart",
  "UserPromptSubmit",
  "Stop",
  "PreToolUse",
  "PostToolUse",
]);

function isDiscoveryLine(value, max) {
  return (
    typeof value === "string" &&
    value.length <= max &&
    value === value.trim() &&
    /[\p{L}\p{N}]/u.test(value) &&
    !/[\p{C}\p{Zl}\p{Zp}]/u.test(value)
  );
}

export function isPluginDiscovery(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !Object.hasOwn(value, "summary") ||
    !isDiscoveryLine(value.summary, 160)
  )
    return false;
  return Object.entries(value).every(
    ([key, items]) =>
      key === "summary" ||
      (["useWhen", "covers", "limitations"].includes(key) &&
        Array.isArray(items) &&
        items.length <= 8 &&
        items.every((item) => isDiscoveryLine(item, 96))),
  );
}

export function isAgentPluginManifest(raw) {
  return (
    Boolean(raw) &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    typeof raw.$schema === "string" &&
    raw.$schema.startsWith("https://agent-plugins.org/schemas/")
  );
}

export function normalizePluginManifest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if (!isAgentPluginManifest(raw)) {
    return { ...raw, format: "coco" };
  }
  const cocoExt =
    raw.extensions &&
    typeof raw.extensions === "object" &&
    !Array.isArray(raw.extensions) &&
    raw.extensions[COCO_EXTENSION_NAMESPACE] &&
    typeof raw.extensions[COCO_EXTENSION_NAMESPACE] === "object" &&
    !Array.isArray(raw.extensions[COCO_EXTENSION_NAMESPACE])
      ? raw.extensions[COCO_EXTENSION_NAMESPACE]
      : {};
  const title =
    (typeof raw.displayName === "string" && raw.displayName.trim()) ||
    (typeof cocoExt.title === "string" && cocoExt.title.trim()) ||
    (typeof raw.name === "string" ? raw.name : "");
  const version = typeof raw.version === "string" && raw.version ? raw.version : "0.0.0";
  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  const icon = typeof cocoExt.icon === "string" ? cocoExt.icon.trim() : undefined;
  return {
    format: "agent-plugins",
    $schema: raw.$schema,
    name: raw.name,
    version,
    title,
    description,
    ...(icon ? { icon } : {}),
    ...(cocoExt.capabilities ? { capabilities: cocoExt.capabilities } : {}),
    ...(isPluginDiscovery(cocoExt.discovery) ? { discovery: cocoExt.discovery } : {}),
    ...(cocoExt.permissions ? { permissions: cocoExt.permissions } : {}),
    ...(raw.extensions ? { extensions: raw.extensions } : {}),
  };
}
export const HOST_ONLY_PACKAGES = new Set([
  "react",
  "react-dom",
  "@openuidev/react-lang",
  "@earendil-works/pi-coding-agent",
  "@coco/runtime",
  "@coco/server",
  "@coco/desktop",
  "@coco/web",
  "@coco/plugin-sdk",
]);

export function isReservedPluginName(name) {
  return name === "builtin" || name.startsWith("builtin.") || name.startsWith("coco.");
}

/**
 * Deterministic Agent tool name derivation per RFC 0002:
 * `("acme.reading-list", "item", "update")` -> `"acme__reading_list__item__update"`.
 */
export function derivePluginToolName(pluginName, resource, verb) {
  const normalizePart = (value) =>
    value
      .trim()
      .toLowerCase()
      .replaceAll(".", "__")
      .replaceAll("-", "_")
      .replace(/[^a-z0-9_]/g, "");
  return [pluginName, resource, verb].map(normalizePart).filter(Boolean).join("__");
}

/**
 * Converts an arbitrary dotted operation ID (e.g. `studio.shotgrid.entities`)
 * into a safe Pi / LLM tool name (`studio_shotgrid_entities`).
 */
export function sanitizePluginToolName(operationId) {
  const cleaned = operationId
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned.slice(0, 64) || "plugin_operation";
}

function matchesRunRule(target, rule) {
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
export function evaluateRunPolicy(target, policy) {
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

/**
 * Lightweight Zod-compatible schema wrapper for self-contained JS plugins.
 */
export function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) {
        return { success: false, error: { message: result.message } };
      }
      return { success: true, data: result.data };
    },
  };
}
