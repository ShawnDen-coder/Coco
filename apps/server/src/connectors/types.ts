import type { CredentialMode } from "../types/primitives.js";

/**
 * L1 connector interface contracts.
 * Shared value types (`RiskLevel`, `CredentialMode`, `ConnectorHealth`) live in `src/types/primitives.ts`
 * and normalized errors (`ConnectorError`, `ConnectorErrorKind`) live in `src/errors.ts`.
 */
export interface ConnectorDescriptor {
  system: string;
  credentialMode: CredentialMode;
  supportedScopes: string[];
  maxConcurrency: number;
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
}

export interface ConnectorCallContext {
  signal: AbortSignal;
  credentialValue: string;
  scope: string;
}
