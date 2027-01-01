export const PLUGIN_NAME = "studio.shotgrid";
export const PLUGIN_VERSION = "0.1.0";

export const OP_CLI_STATUS = "studio.shotgrid.cliStatus";
export const OP_SUMMARIZE = "studio.shotgrid.summarize";
export const OP_AUTH_STATUS = "studio.shotgrid.authStatus";
export const OP_AUTH_CONNECT = "studio.shotgrid.authConnect";
export const OP_AUTH_DISCONNECT = "studio.shotgrid.authDisconnect";
export const OP_AUTH_LIST = "studio.shotgrid.authList";
export const OP_AUTH_USE = "studio.shotgrid.authUse";
export const OP_AUTH_LOGOUT = "studio.shotgrid.authLogout";
export const OP_BIND_PROJECT = "studio.shotgrid.bindProject";
export const RESOURCE_PROVIDER = "project";

export const OP_ENTITIES = "studio.shotgrid.entities";
export const OP_EXPLAIN = "studio.shotgrid.explain";
export const OP_FIND = "studio.shotgrid.find";
export const OP_GET = "studio.shotgrid.get";
export const OP_PREVIEW_CREATE = "studio.shotgrid.previewCreate";
export const OP_UPDATE = "studio.shotgrid.update";
export const OP_DELETE = "studio.shotgrid.delete";
export const OP_REVIVE = "studio.shotgrid.revive";
export const CREATE_ENTRY = {
  name: "ShotGridCreate",
  description:
    "为新记录提供核对入口。只传已核对的项目 ID、实体名和非敏感候选字段，不传确认、令牌或凭据。用户点击后加载字段、编辑和预览。",
  group: "记录",
  operations: [],
  args: [
    { name: "entity", type: "string", required: true },
    { name: "projectId", type: "number", required: true },
    { name: "defaults", type: "object" },
  ],
  example:
    'root = Card("新建记录", null, [], null, null, [entry])\nentry = ShotGridCreate("Shot", 101, {code:"010_020"})',
};
export const OP_CREATE = "studio.shotgrid.create";
export const OP_RECENT_CREATES = "studio.shotgrid.recentCreates";

export const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export const ENTITY_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
export const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
export const TARGET_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)?$/;
export const FIELD_PATH_RE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;

export const SHOTGRID_FORM_BLOCK_LANG = "shotgrid-form";

export interface Profile {
  name: string;
  site: string;
}
export interface AuthInfo extends Partial<Profile> {
  source?: string;
  method?: "script" | "password" | "session";
  verified?: boolean;
  expiresAt?: number;
  accessExpiresAt?: number;
  removed?: string;
}
export interface AuthState {
  settings?: { baseUrl: string; method: string; account: string; defaultProject: string };
  authenticated: boolean;
  info?: AuthInfo | null;
  code?: string;
  message?: string;
}
export interface CliStatus {
  canSave?: boolean;
  saved?: boolean;
  ready: boolean;
  version?: string;
  contractVersion?: number;
  readOnly?: boolean;
  message?: string;
  code?: string;
}
export interface Field {
  name: string;
  label?: string;
  type: string;
  required?: boolean;
}
export interface EntityRef {
  type: string;
  id: number;
}
export interface RecordSummary extends EntityRef {
  name?: string;
  code?: string;
  content?: string;
  title?: string;
}
export interface Page {
  page: number;
  limit: number;
  count: number;
  hasMore: boolean | null;
}
export interface CreatePreview {
  previewToken: string;
  site: string;
  profile?: string;
  changes: { field: string; proposed: unknown }[];
}
export interface RecentCreate {
  seq: number;
  entity: string;
  id: number | null;
  status: "confirmed" | "unknown" | "rejected";
  at: string;
  summary: string;
  errorMessage?: string;
}
export type Credentials = { baseUrl: string; defaultProject?: string } & (
  | { method: "password"; username: string; password: string; authToken?: string }
  | { method: "script"; scriptName: string; scriptKey: string }
  | { method: "session"; sessionToken: string }
);
interface CreateInput {
  entity: string;
  data: Record<string, unknown>;
  returnFields?: string[];
}
type Call<Output, Input = Record<string, never>> = { input: Input; output: Output };
// Only calls made by the renderer. Agent-only mutations go through approval.
export interface RendererCalls {
  [OP_BIND_PROJECT]: Call<{ projectId: number | null }, { project: string } | { useDefault: true }>;
  [OP_CLI_STATUS]: Call<CliStatus>;
  [OP_AUTH_STATUS]: Call<AuthState>;
  [OP_AUTH_CONNECT]: Call<AuthState, Credentials>;
  [OP_AUTH_DISCONNECT]: Call<{ cleared: boolean }>;
  [OP_AUTH_USE]: Call<Profile, { name: string }>;
  [OP_AUTH_LOGOUT]: Call<{ removed: string | null }>;
  [OP_AUTH_LIST]: Call<{ profiles: Profile[]; current: string | null }>;
  [OP_ENTITIES]: Call<{ entities: unknown[] }>;
  [OP_FIND]: Call<
    { records: RecordSummary[]; pagination: Page },
    { entity: string; projectId?: number; page: number; limit: number }
  >;
  [OP_EXPLAIN]: Call<
    { fields?: Field[]; constraints?: { validValues?: string[] } },
    { target: string; projectId?: number; editable?: boolean; limit?: number }
  >;
  [OP_PREVIEW_CREATE]: Call<CreatePreview, CreateInput>;
  [OP_CREATE]: Call<EntityRef, CreateInput & { confirmed: true; previewToken: string }>;
  [OP_RECENT_CREATES]: Call<{ items: RecentCreate[] }>;
}
