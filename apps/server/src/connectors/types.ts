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
