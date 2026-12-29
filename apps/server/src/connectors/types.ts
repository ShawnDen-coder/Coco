export type CredentialMode = "server_secret" | "local_keyring" | "delegated_user";
export type RiskLevel = "read" | "draft_write" | "prod_write" | "destructive";

export interface ConnectorDescriptor {
  system: string;
  credentialMode: CredentialMode;
  supportedScopes: string[];
  maxConcurrency: number;
  rateLimitPerMinute: number;
  requestTimeoutMs: number;
}

export type ConnectorHealthState =
  | "healthy"
  | "degraded_rate_limit"
  | "degraded_auth_required"
  | "circuit_open"
  | "unavailable_in_mode";

export interface ConnectorHealth {
  system: string;
  state: ConnectorHealthState;
  lastError?: string;
  updatedAt: string;
}

export type ConnectorErrorKind =
  | "rate_limit"
  | "auth_failed"
  | "timeout"
  | "transient"
  | "client_error"
  | "unknown_outcome"
  | "unavailable";

export class ConnectorError extends Error {
  readonly kind: ConnectorErrorKind;
  readonly system: string;
  readonly retryAfterMs?: number;

  constructor(
    kind: ConnectorErrorKind,
    system: string,
    message: string,
    options?: { retryAfterMs?: number; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ConnectorError";
    this.kind = kind;
    this.system = system;
    this.retryAfterMs = options?.retryAfterMs;
  }
}

export interface ConnectorCallContext {
  signal: AbortSignal;
  credentialValue: string;
  scope: string;
}
