import { randomUUID } from "node:crypto";
import { z } from "zod";
import { nowIso } from "../utils.js";
import {
  type HookEventName,
  HookEventNameSchema,
  type McpServerConfig,
  McpServerConfigSchema,
} from "./plugin-manifest.js";
import type { DomainDb } from "./storage/db.js";

export const MCP_USER_SERVERS_STATE_KEY = "mcp.user_servers";
export const HOOKS_USER_RULES_STATE_KEY = "hooks.user_rules";

export const UserMcpServerEntrySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, "Server name must be alphanumeric with . _ -"),
    enabled: z.boolean().default(true),
    config: McpServerConfigSchema,
  })
  .strict();

export type UserMcpServerEntry = z.infer<typeof UserMcpServerEntrySchema>;

export const UserHookRuleSchema = z
  .object({
    id: z.string().trim().min(1).max(128),
    eventName: HookEventNameSchema,
    command: z.string().trim().min(1).max(300),
    args: z.array(z.string()).default([]),
    enabled: z.boolean().default(true),
  })
  .strict();

export type UserHookRule = z.infer<typeof UserHookRuleSchema>;

export const SaveUserHookRuleInputSchema = z
  .object({
    id: z.string().trim().min(1).max(128).optional(),
    eventName: HookEventNameSchema,
    command: z.string().trim().min(1).max(300),
    args: z.array(z.string()).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

export type SaveUserHookRuleInput = z.infer<typeof SaveUserHookRuleInputSchema>;

function readJsonArray<T>(domainDb: DomainDb, key: string, schema: z.ZodType<T>): T[] {
  const row = domainDb.db.prepare("SELECT value FROM server_state WHERE key = ?").get(key) as
    | { value?: string }
    | undefined;
  if (!row?.value) return [];
  try {
    const raw = JSON.parse(row.value);
    if (!Array.isArray(raw)) return [];
    const parsed: T[] = [];
    for (const item of raw) {
      const result = schema.safeParse(item);
      if (result.success) parsed.push(result.data);
    }
    return parsed;
  } catch {
    return [];
  }
}

function writeJsonArray(domainDb: DomainDb, key: string, value: unknown[]): void {
  const serialized = JSON.stringify(value);
  const ts = nowIso();
  domainDb.db
    .prepare(
      `INSERT INTO server_state (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, serialized, ts);
}

export interface UserMcpHooksConfigStore {
  listUserServers(): UserMcpServerEntry[];
  getUserServer(name: string): UserMcpServerEntry | undefined;
  saveUserServer(entry: {
    name: string;
    enabled?: boolean;
    config: McpServerConfig;
  }): UserMcpServerEntry;
  removeUserServer(name: string): boolean;
  listUserHooks(): UserHookRule[];
  saveUserHook(input: {
    id?: string;
    eventName: HookEventName;
    command: string;
    args?: string[];
    enabled?: boolean;
  }): UserHookRule;
  removeUserHook(id: string): boolean;
}

export function createUserMcpHooksConfigStore(domainDb: DomainDb): UserMcpHooksConfigStore {
  return {
    listUserServers: () =>
      readJsonArray(domainDb, MCP_USER_SERVERS_STATE_KEY, UserMcpServerEntrySchema),

    getUserServer: (name) =>
      readJsonArray(domainDb, MCP_USER_SERVERS_STATE_KEY, UserMcpServerEntrySchema).find(
        (item) => item.name === name,
      ),

    saveUserServer: (input) => {
      const entry = UserMcpServerEntrySchema.parse({
        name: input.name,
        enabled: input.enabled ?? true,
        config: input.config,
      });
      const existing = readJsonArray(
        domainDb,
        MCP_USER_SERVERS_STATE_KEY,
        UserMcpServerEntrySchema,
      );
      const idx = existing.findIndex((item) => item.name === entry.name);
      if (idx === -1) existing.push(entry);
      else existing[idx] = entry;
      writeJsonArray(domainDb, MCP_USER_SERVERS_STATE_KEY, existing);
      return entry;
    },

    removeUserServer: (name) => {
      const existing = readJsonArray(
        domainDb,
        MCP_USER_SERVERS_STATE_KEY,
        UserMcpServerEntrySchema,
      );
      const next = existing.filter((item) => item.name !== name);
      if (next.length === existing.length) return false;
      writeJsonArray(domainDb, MCP_USER_SERVERS_STATE_KEY, next);
      return true;
    },

    listUserHooks: () => readJsonArray(domainDb, HOOKS_USER_RULES_STATE_KEY, UserHookRuleSchema),

    saveUserHook: (input) => {
      const rule = UserHookRuleSchema.parse({
        id: input.id ?? randomUUID(),
        eventName: input.eventName,
        command: input.command,
        args: input.args ?? [],
        enabled: input.enabled ?? true,
      });
      const existing = readJsonArray(domainDb, HOOKS_USER_RULES_STATE_KEY, UserHookRuleSchema);
      const idx = existing.findIndex((item) => item.id === rule.id);
      if (idx === -1) existing.push(rule);
      else existing[idx] = rule;
      writeJsonArray(domainDb, HOOKS_USER_RULES_STATE_KEY, existing);
      return rule;
    },

    removeUserHook: (id) => {
      const existing = readJsonArray(domainDb, HOOKS_USER_RULES_STATE_KEY, UserHookRuleSchema);
      const next = existing.filter((item) => item.id !== id);
      if (next.length === existing.length) return false;
      writeJsonArray(domainDb, HOOKS_USER_RULES_STATE_KEY, next);
      return true;
    },
  };
}
