/**
 * Public RPC schema and DTO facade.
 * Splits definitions by responsibility (`schemas/chat.ts`, `schemas/domain.ts`) while
 * keeping one stable import surface for `rpc/router.ts` and type-only web consumers.
 */
export * from "./schemas/chat.js";
export * from "./schemas/domain.js";
