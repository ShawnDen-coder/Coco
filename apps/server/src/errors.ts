export type AppErrorCode =
  "BAD_REQUEST" | "UNAUTHORIZED" | "NOT_FOUND" | "CONFLICT" | "TOO_MANY_REQUESTS" | "INTERNAL";

/**
 * Transport-agnostic application error. Mapped to HTTP/oRPC errors at the router edge
 * so core modules stay independent of `@orpc/server` and Hono.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AppError";
    this.code = code;
  }
}

export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}

export type ConnectorErrorKind =
  | "rate_limit"
  | "auth_failed"
  | "timeout"
  | "transient"
  | "client_error"
  | "unknown_outcome"
  | "unavailable";

/**
 * Normalized external-platform error thrown across L1 connectors and the L2 bulkhead registry.
 * Ambiguous post-dispatch write failures must use `unknown_outcome` to forbid blind retries.
 */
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

export function isConnectorError(err: unknown): err is ConnectorError {
  return err instanceof ConnectorError;
}

/**
 * Converts a `ConnectorError` into a transport-agnostic `AppError` at domain/RPC boundaries.
 */
export function connectorErrorToAppError(err: ConnectorError): AppError {
  switch (err.kind) {
    case "auth_failed":
      return new AppError("UNAUTHORIZED", err.message, { cause: err });
    case "client_error":
      return new AppError("BAD_REQUEST", err.message, { cause: err });
    case "rate_limit":
    case "unavailable":
    case "unknown_outcome":
      return new AppError("CONFLICT", err.message, { cause: err });
    case "timeout":
    case "transient":
      return new AppError("INTERNAL", err.message, { cause: err });
  }
}

export function toErrorMessage(err: unknown, fallback = "Unexpected error"): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "string" && err) return err;
  return fallback;
}
