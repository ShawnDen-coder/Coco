/** Application-local navigation only. Never use this scheme to load resources. */
export const APP_LINK_PREFIX = "coco://ui/";
export const MAX_APP_VIEWS = 64;
export const VIEW_PRESENTATIONS = Object.freeze([
  "dialog",
  "panel",
  "workspace",
  "inline",
] as const);
export type ViewPresentation = (typeof VIEW_PRESENTATIONS)[number];
export type ViewParameters = Readonly<Record<string, "id" | "date" | "id?" | "date?">>;

/** The only metadata needed for discovery. No renderer, credentials or callbacks. */
export interface AppViewRoute {
  readonly path: string;
  readonly parameters: ViewParameters;
  /** Optional single-line discovery text from the desktop, never from plugin declarations. */
  readonly hint?: string;
  /** Plugin-authored discovery data, never a host hint or a navigation argument. */
  readonly description?: string;
}

export interface PluginViewSpec {
  readonly id: string;
  readonly title: string;
  /** Optional one-line purpose for model discovery. Shared with the model, up to 128 characters. */
  readonly description?: string;
  /** The host opens a dialog unless the plugin explicitly opts into another placement. */
  readonly presentation?: ViewPresentation;
  readonly parameters?: ViewParameters;
}

export interface AppViewIntent {
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
}

const MAX_PARAMS = 8;
const MAX_LENGTH = 2048;
const MAX_PATH_LENGTH = 192;
const pluginOwner = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/;
export function isPluginViewId(id: unknown): id is string {
  return typeof id === "string" && /^[a-z][a-z0-9-]{0,47}$/.test(id);
}

/** Contextual views never carry parameters in their address. */
export function pluginViewLink(owner: string, id: string): string | null {
  if (typeof owner !== "string" || !isPluginViewId(id)) return null;
  const path = `plugins/${owner}/${id}`;
  return pluginViewOwner(path) === owner ? APP_LINK_PREFIX + path : null;
}
const builtinPath = /^[a-z][a-z0-9-]{0,47}(?:\/[a-z][a-z0-9-]{0,47})+$/;

/** Derive provenance from the host-assigned namespace, not plugin-supplied metadata. */
export function pluginViewOwner(path: string): string | null {
  if (typeof path !== "string" || path.length > MAX_PATH_LENGTH) return null;
  const [namespace, owner, id, ...extra] = path.split("/");
  return namespace === "plugins" &&
    owner &&
    pluginOwner.test(owner) &&
    isPluginViewId(id) &&
    !extra.length
    ? owner
    : null;
}

function pathKind(path: string): "builtin" | "plugin" | null {
  if (path.length > MAX_PATH_LENGTH) return null;
  // Reserve the entire namespace, including malformed plugin addresses.
  if (path.startsWith("plugins/")) return pluginViewOwner(path) ? "plugin" : null;
  return builtinPath.test(path) ? "builtin" : null;
}

function isHint(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    value.trim().length > 0 &&
    /^[\p{L}\p{N} →()、，,/-]+$/u.test(value)
  );
}

function isPluginDescription(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 128 &&
    /[\p{L}\p{N}]/u.test(value) &&
    /^[\p{L}\p{N} ()（）、，。,.·!！?？/-]+$/u.test(value)
  );
}

const isKey = (key: string) =>
  /^[a-z][A-Za-z0-9]{0,31}$/.test(key) && !Object.hasOwn(Object.prototype, key);
const isId = (value: string) => /^[A-Za-z0-9_-]{1,128}$/.test(value);

function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export class AppProtocolError extends Error {
  override readonly name = "AppProtocolError";
  constructor(readonly code: "INVALID_VIEW" | "INVALID_ROUTE" | "INVALID_PARAMS") {
    super(
      {
        INVALID_VIEW: "Invalid app view declaration",
        INVALID_ROUTE: "Invalid app view route",
        INVALID_PARAMS: "Invalid app view parameters",
      }[code],
    );
  }
}

// Take one bounded snapshot of a plain data record. Never invoke getters or re-read
// caller-owned values between validation and serialization.
function readFields(value: unknown, limit: number): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const keys = Reflect.ownKeys(value);
    if (keys.length > limit) return null;
    const fields: Record<string, unknown> = Object.create(null);
    for (const key of keys) {
      if (typeof key !== "string") return null;
      const field = Object.getOwnPropertyDescriptor(value, key);
      if (!field?.enumerable || !Object.hasOwn(field, "value")) return null;
      fields[key] = field.value;
    }
    return fields;
  } catch {
    // Reflection can fail for a revoked proxy.
    return null;
  }
}

function readRoute(value: unknown): AppViewRoute | null {
  // A host hint and a plugin description are mutually exclusive.
  const route = readFields(value, 3);
  if (!route || typeof route.path !== "string") return null;
  const kind = pathKind(route.path);
  if (!kind) return null;
  const metadataKey = kind === "builtin" ? "hint" : "description";
  if (
    Object.keys(route).some((key) => key !== "path" && key !== "parameters" && key !== metadataKey)
  )
    return null;
  const parameters = readFields(route.parameters, MAX_PARAMS);
  if (!parameters || (kind === "builtin" && Object.keys(parameters).length)) return null;
  for (const [key, rule] of Object.entries(parameters)) {
    if (!isKey(key) || (rule !== "date" && rule !== "date?" && rule !== "id" && rule !== "id?"))
      return null;
  }
  const declaration = { path: route.path, parameters: parameters as ViewParameters };
  if (!Object.hasOwn(route, metadataKey)) return declaration;
  if (kind === "builtin") return isHint(route.hint) ? { ...declaration, hint: route.hint } : null;
  if (!isPluginDescription(route.description)) return null;
  return { ...declaration, description: route.description.trim() };
}

export function isAppViewRoute(value: unknown): value is AppViewRoute {
  return readRoute(value) !== null;
}

/** Host declarations are navigation-only and cannot occupy a plugin path. */
export function builtinViewRoute(path: string, hint: string): AppViewRoute {
  const route = readRoute({ path, parameters: {}, hint });
  if (!route) throw new AppProtocolError("INVALID_ROUTE");
  Object.freeze(route.parameters);
  return Object.freeze(route);
}

/** The host supplies the owner. A declaration can't choose its own namespace. */
export function pluginViewDefinition(owner: string, spec: PluginViewSpec) {
  const fields = readFields(spec, 5);
  if (
    !fields ||
    typeof owner !== "string" ||
    owner.length > MAX_PATH_LENGTH ||
    Object.keys(fields).some(
      (key) => !["id", "title", "description", "presentation", "parameters"].includes(key),
    )
  ) {
    throw new AppProtocolError("INVALID_VIEW");
  }
  const { id, title, presentation = "dialog", parameters = {} } = fields;
  if (
    !isPluginViewId(id) ||
    typeof title !== "string" ||
    title.length > 64 ||
    !title.trim() ||
    /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(title) ||
    !VIEW_PRESENTATIONS.some((item) => item === presentation)
  ) {
    throw new AppProtocolError("INVALID_VIEW");
  }
  const route = readRoute({
    path: `plugins/${owner}/${id}`,
    parameters,
    ...(fields.description === undefined ? {} : { description: fields.description }),
  });
  if (!route) throw new AppProtocolError("INVALID_VIEW");
  Object.freeze(route.parameters);
  return {
    route: Object.freeze(route),
    title: title.trim(),
    presentation: presentation as ViewPresentation,
  };
}

export function pluginViewRoute(owner: string, spec: PluginViewSpec): AppViewRoute {
  return pluginViewDefinition(owner, spec).route;
}

/** Parse the original bytes, not a normalized URL. V1 permits only ASCII identifiers and dates. */
export function parseAppLink(uri: string): AppViewIntent | null {
  if (typeof uri !== "string" || uri.length > MAX_LENGTH || !uri.startsWith(APP_LINK_PREFIX))
    return null;
  const [path, query, extra] = uri.slice(APP_LINK_PREFIX.length).split("?");
  if (!path || extra !== undefined) return null;
  const kind = pathKind(path);
  if (!kind || (kind === "builtin" && query !== undefined)) return null;
  const params: Record<string, string> = {};
  if (query !== undefined) {
    const pairs = query.split("&");
    if (pairs.length > MAX_PARAMS) return null;
    for (const pair of pairs) {
      const [key, value, tail] = pair.split("=");
      if (
        !key ||
        !isKey(key) ||
        !value ||
        !isId(value) ||
        tail !== undefined ||
        Object.hasOwn(params, key)
      )
        return null;
      params[key] = value;
    }
  }
  return { path, params };
}

function readParams(route: AppViewRoute, value: unknown): AppViewIntent["params"] | null {
  const params = readFields(value, MAX_PARAMS);
  if (!params) return null;
  for (const [key, item] of Object.entries(params)) {
    const rule = route.parameters[key];
    if (typeof rule !== "string" || typeof item !== "string" || !isId(item)) return null;
    if (rule.startsWith("date") && !isDate(item)) return null;
  }
  for (const [key, rule] of Object.entries(route.parameters)) {
    if (!rule.endsWith("?") && !Object.hasOwn(params, key)) return null;
  }
  return params as AppViewIntent["params"];
}

/** Syntax alone never grants access: match the currently registered route on every click. */
export function matchesAppView(route: AppViewRoute, intent: AppViewIntent): boolean {
  const declaration = readRoute(route);
  const target = readFields(intent, 2);
  return (
    !!declaration &&
    target?.path === declaration.path &&
    readParams(declaration, target.params) !== null
  );
}

export function buildAppLink(route: AppViewRoute, params: AppViewIntent["params"] = {}): string {
  const declaration = readRoute(route);
  if (!declaration) throw new AppProtocolError("INVALID_ROUTE");
  const values = readParams(declaration, params);
  if (!values) throw new AppProtocolError("INVALID_PARAMS");
  const query = Object.keys(values)
    .sort()
    .map((key) => `${key}=${values[key]}`)
    .join("&");
  return `${APP_LINK_PREFIX}${declaration.path}${query ? `?${query}` : ""}`;
}
