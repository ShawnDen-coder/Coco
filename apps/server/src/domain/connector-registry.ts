import type { ConnectorCallContext, ConnectorDescriptor } from "../connectors/types.js";
import {
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_CIRCUIT_COOLDOWN_MS,
  DEFAULT_CIRCUIT_FAILURE_THRESHOLD,
  DEFAULT_MAX_BACKOFF_MS,
  DEFAULT_MAX_READ_RETRIES,
  RATE_LIMIT_WINDOW_MS,
} from "../constants.js";
import { ConnectorError, toErrorMessage } from "../errors.js";
import type { ConnectorHealth, ConnectorHealthState } from "../types/primitives.js";
import { nowIso } from "../utils.js";
import type { CredentialPort } from "./credentials.js";

export interface ConnectorRegistryOptions {
  credentialPort: CredentialPort;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  circuitFailureThreshold?: number;
  circuitCooldownMs?: number;
  maxReadRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
}

export interface ConnectorRegistry {
  register(descriptor: ConnectorDescriptor, options?: { ownerId?: string }): ConnectorHealth;
  unregister(system: string): boolean;
  unregisterByOwner(ownerId: string): number;
  listHealth(): ConnectorHealth[];
  getHealth(system: string): ConnectorHealth | null;
  resetAuthDegradation(system: string): boolean;
  runRead<T>(
    system: string,
    scope: string,
    fn: (ctx: ConnectorCallContext) => Promise<T>,
  ): Promise<T>;
  runWrite<T>(
    system: string,
    scope: string,
    fn: (ctx: ConnectorCallContext) => Promise<T>,
  ): Promise<T>;
}

interface SlotState {
  descriptor: ConnectorDescriptor;
  ownerId?: string;
  state: ConnectorHealthState;
  lastError?: string;
  updatedAt: string;
  activeCount: number;
  requestTimestamps: number[];
  consecutiveFailures: number;
  circuitOpenedAt: number | null;
  halfOpenProbeInFlight: boolean;
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(
  timeoutMs: number,
  system: string,
  fn: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(
        new ConnectorError(
          "timeout",
          system,
          `Connector "${system}" timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);
    timer.unref?.();
  });

  return Promise.race([fn(controller.signal), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function toHealth(slot: SlotState): ConnectorHealth {
  return {
    system: slot.descriptor.system,
    state: slot.state,
    ...(slot.lastError ? { lastError: slot.lastError } : {}),
    updatedAt: slot.updatedAt,
  };
}

/**
 * Bulkhead registry wrapping every external platform connector with:
 * - startup-mode credential availability validation
 * - per-connector concurrency cap & sliding-window rate limiter
 * - request timeout & circuit breaker with single half-open probe
 * - immediate auth degradation (`degraded_auth_required`) with no retry loops
 * - read-only exponential backoff retry; writes NEVER auto-retry (`unknown_outcome`)
 */
export function createConnectorRegistry(options: ConnectorRegistryOptions): ConnectorRegistry {
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? defaultSleep;
  const circuitThreshold = options.circuitFailureThreshold ?? DEFAULT_CIRCUIT_FAILURE_THRESHOLD;
  const circuitCooldownMs = options.circuitCooldownMs ?? DEFAULT_CIRCUIT_COOLDOWN_MS;
  const maxReadRetries = options.maxReadRetries ?? DEFAULT_MAX_READ_RETRIES;
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const maxBackoffMs = options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS;

  const slots = new Map<string, SlotState>();

  const setHealth = (slot: SlotState, state: ConnectorHealthState, error?: string) => {
    slot.state = state;
    slot.lastError = error;
    slot.updatedAt = nowIso(now);
  };

  const getSlotOrThrow = (system: string): SlotState => {
    const slot = slots.get(system);
    if (!slot) {
      throw new ConnectorError("unavailable", system, `Connector "${system}" is not registered`);
    }
    return slot;
  };

  const enterBulkhead = async (
    slot: SlotState,
    scope: string,
  ): Promise<{ credentialValue: string; isHalfOpenProbe: boolean }> => {
    const system = slot.descriptor.system;
    if (
      slot.descriptor.supportedScopes.length > 0 &&
      !slot.descriptor.supportedScopes.includes("*") &&
      !slot.descriptor.supportedScopes.includes(scope)
    ) {
      throw new ConnectorError(
        "client_error",
        system,
        `Scope "${scope}" is not allowed for connector "${system}"`,
      );
    }

    if (slot.state === "unavailable_in_mode") {
      throw new ConnectorError(
        "unavailable",
        system,
        `Connector "${system}" is unavailable in the current deployment mode`,
      );
    }
    if (slot.state === "degraded_auth_required") {
      throw new ConnectorError(
        "auth_failed",
        system,
        `Connector "${system}" requires credential re-authorization`,
      );
    }

    let isHalfOpenProbe = false;
    if (slot.state === "circuit_open") {
      const elapsed = now() - (slot.circuitOpenedAt ?? 0);
      if (elapsed < circuitCooldownMs || slot.halfOpenProbeInFlight) {
        throw new ConnectorError(
          "transient",
          system,
          `Circuit breaker is open for connector "${system}"`,
        );
      }
      isHalfOpenProbe = true;
      slot.halfOpenProbeInFlight = true;
    }

    if (slot.activeCount >= slot.descriptor.maxConcurrency) {
      if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;
      throw new ConnectorError(
        "rate_limit",
        system,
        `Connector "${system}" exceeded max concurrency (${slot.descriptor.maxConcurrency})`,
      );
    }

    const cutoff = now() - RATE_LIMIT_WINDOW_MS;
    slot.requestTimestamps = slot.requestTimestamps.filter((ts) => ts > cutoff);
    if (slot.requestTimestamps.length >= slot.descriptor.rateLimitPerMinute) {
      if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;
      setHealth(slot, "degraded_rate_limit", "Per-minute rate limit reached");
      throw new ConnectorError(
        "rate_limit",
        system,
        `Connector "${system}" exceeded rate limit (${slot.descriptor.rateLimitPerMinute}/min)`,
      );
    }

    // Reserve concurrency & rate-limit slots synchronously BEFORE awaiting credential resolution
    // so concurrent requests cannot race past bulkhead limits.
    const reservedTs = now();
    slot.requestTimestamps.push(reservedTs);
    slot.activeCount += 1;
    try {
      const cred = await options.credentialPort.resolve({
        system,
        scope,
        mode: slot.descriptor.credentialMode,
      });
      if (!cred) {
        if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;
        setHealth(slot, "degraded_auth_required", "Missing credential");
        throw new ConnectorError("auth_failed", system, `Missing credential for "${system}"`);
      }
      return { credentialValue: cred.value, isHalfOpenProbe };
    } catch (err) {
      slot.activeCount = Math.max(0, slot.activeCount - 1);
      if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;
      const idx = slot.requestTimestamps.indexOf(reservedTs);
      if (idx !== -1) slot.requestTimestamps.splice(idx, 1);
      throw err;
    }
  };

  const recordSuccess = (slot: SlotState, isHalfOpenProbe: boolean) => {
    slot.consecutiveFailures = 0;
    slot.circuitOpenedAt = null;
    if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;
    if (slot.state !== "healthy") {
      setHealth(slot, "healthy");
    }
  };

  const recordFailure = (slot: SlotState, err: ConnectorError, isHalfOpenProbe: boolean) => {
    if (isHalfOpenProbe) slot.halfOpenProbeInFlight = false;

    if (err.kind === "auth_failed") {
      setHealth(slot, "degraded_auth_required", err.message);
      return;
    }
    if (err.kind === "rate_limit") {
      setHealth(slot, "degraded_rate_limit", err.message);
      return;
    }
    if (err.kind === "client_error") {
      return;
    }

    slot.consecutiveFailures += 1;
    if (isHalfOpenProbe || slot.consecutiveFailures >= circuitThreshold) {
      slot.circuitOpenedAt = now();
      setHealth(slot, "circuit_open", err.message);
    }
  };

  const classifyUnexpectedError = (
    system: string,
    err: unknown,
    isWrite: boolean,
  ): ConnectorError => {
    if (err instanceof ConnectorError) return err;
    const message = toErrorMessage(err, String(err));
    return new ConnectorError(isWrite ? "unknown_outcome" : "transient", system, message, {
      cause: err,
    });
  };

  return {
    register: (descriptor, regOptions) => {
      const existing = slots.get(descriptor.system);
      if (existing && existing.activeCount > 0) {
        throw new ConnectorError(
          "client_error",
          descriptor.system,
          `Cannot re-register connector "${descriptor.system}" while ${existing.activeCount} request(s) are in flight`,
        );
      }
      const available = options.credentialPort.isAvailable(descriptor.credentialMode);
      const slot: SlotState = {
        descriptor,
        ownerId: regOptions?.ownerId,
        state: available ? "healthy" : "unavailable_in_mode",
        lastError: available
          ? undefined
          : `Credential mode "${descriptor.credentialMode}" is not enabled in this deployment mode`,
        updatedAt: nowIso(now),
        activeCount: 0,
        requestTimestamps: [],
        consecutiveFailures: 0,
        circuitOpenedAt: null,
        halfOpenProbeInFlight: false,
      };
      slots.set(descriptor.system, slot);
      return toHealth(slot);
    },

    unregister: (system) => {
      const slot = slots.get(system);
      if (!slot) return false;
      if (slot.activeCount > 0) {
        throw new ConnectorError(
          "client_error",
          system,
          `Cannot unregister connector "${system}" while ${slot.activeCount} request(s) are in flight`,
        );
      }
      return slots.delete(system);
    },

    unregisterByOwner: (ownerId) => {
      const targets = [...slots.entries()]
        .filter(([, slot]) => slot.ownerId === ownerId)
        .map(([system, slot]) => ({ system, activeCount: slot.activeCount }));
      const busy = targets.find((t) => t.activeCount > 0);
      if (busy) {
        throw new ConnectorError(
          "client_error",
          busy.system,
          `Cannot unregister owner "${ownerId}": connector "${busy.system}" has in-flight requests`,
        );
      }
      for (const target of targets) {
        slots.delete(target.system);
      }
      return targets.length;
    },

    listHealth: () => [...slots.values()].map(toHealth),

    getHealth: (system) => {
      const slot = slots.get(system);
      return slot ? toHealth(slot) : null;
    },

    resetAuthDegradation: (system) => {
      const slot = slots.get(system);
      if (slot?.state !== "degraded_auth_required") return false;
      slot.consecutiveFailures = 0;
      slot.circuitOpenedAt = null;
      setHealth(slot, "healthy");
      return true;
    },

    runRead: async (system, scope, fn) => {
      const slot = getSlotOrThrow(system);
      let attempt = 0;

      while (true) {
        const { credentialValue, isHalfOpenProbe } = await enterBulkhead(slot, scope);
        let backoffMs: number | null = null;
        try {
          const result = await withTimeout(slot.descriptor.requestTimeoutMs, system, (signal) =>
            fn({ signal, credentialValue, scope }),
          );
          recordSuccess(slot, isHalfOpenProbe);
          return result;
        } catch (rawErr) {
          const err = classifyUnexpectedError(system, rawErr, false);
          recordFailure(slot, err, isHalfOpenProbe);

          const retryable =
            err.kind === "rate_limit" || err.kind === "transient" || err.kind === "timeout";
          if (!retryable || attempt >= maxReadRetries || slot.state === "circuit_open") {
            throw err;
          }

          if (err.retryAfterMs !== undefined && err.retryAfterMs > maxBackoffMs) {
            throw err;
          }
          backoffMs = err.retryAfterMs ?? Math.min(baseBackoffMs * 2 ** attempt, maxBackoffMs);
          attempt += 1;
        } finally {
          slot.activeCount = Math.max(0, slot.activeCount - 1);
        }
        // Sleep outside `finally` so the bulkhead slot is freed during retry backoff.
        if (backoffMs !== null) {
          await sleep(backoffMs);
        }
      }
    },

    runWrite: async (system, scope, fn) => {
      const slot = getSlotOrThrow(system);
      const { credentialValue, isHalfOpenProbe } = await enterBulkhead(slot, scope);
      try {
        const result = await withTimeout(slot.descriptor.requestTimeoutMs, system, (signal) =>
          fn({ signal, credentialValue, scope }),
        );
        recordSuccess(slot, isHalfOpenProbe);
        return result;
      } catch (rawErr) {
        const err = classifyUnexpectedError(system, rawErr, true);
        recordFailure(slot, err, isHalfOpenProbe);
        // Writes dispatched to an external system MUST NEVER auto-retry;
        // ambiguous failures become `unknown_outcome` for read-only verification.
        if (err.kind === "timeout" || err.kind === "transient") {
          throw new ConnectorError("unknown_outcome", system, err.message, { cause: err });
        }
        throw err;
      } finally {
        slot.activeCount = Math.max(0, slot.activeCount - 1);
      }
    },
  };
}
