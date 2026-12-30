export const PLUGIN_NAME_RE = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
export const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export const ENV_SECRET_NAME_RE = /^[A-Z][A-Z0-9_]*$/;

export const ALLOWED_MANIFEST_KEYS = new Set([
  "name",
  "version",
  "title",
  "description",
  "icon",
  "capabilities",
  "permissions",
]);
export const ALLOWED_CAPABILITY_KEYS = new Set(["contract", "server", "web", "skills"]);
export const ALLOWED_PERMISSION_KEYS = new Set(["outboundUrls", "commands", "toolsets"]);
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
