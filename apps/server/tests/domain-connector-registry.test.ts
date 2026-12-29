import { describe, expect, it } from "vitest";
import { ConnectorError } from "../src/connectors/types.js";
import { createConnectorRegistry } from "../src/domain/connector-registry.js";
import { createServerSecretCredentialPort } from "../src/domain/credentials.js";

describe("ConnectorRegistry bulkhead", () => {
  it("isolates unavailable credential modes without blocking healthy connectors", async () => {
    const registry = createConnectorRegistry({
      credentialPort: createServerSecretCredentialPort(new Map([["alpha", "tok-a"]])),
    });

    expect(
      registry.register({
        system: "alpha",
        credentialMode: "server_secret",
        supportedScopes: ["p1"],
        maxConcurrency: 2,
        rateLimitPerMinute: 10,
        requestTimeoutMs: 1_000,
      }).state,
    ).toBe("healthy");

    expect(
      registry.register({
        system: "beta-local",
        credentialMode: "local_keyring",
        supportedScopes: ["*"],
        maxConcurrency: 1,
        rateLimitPerMinute: 10,
        requestTimeoutMs: 1_000,
      }).state,
    ).toBe("unavailable_in_mode");

    await expect(registry.runRead("beta-local", "p1", async () => "no")).rejects.toMatchObject({
      kind: "unavailable",
    });
    expect(
      await registry.runRead("alpha", "p1", async ({ credentialValue }) => credentialValue),
    ).toBe("tok-a");
  });

  it("retries read-only transient errors with Retry-After, and NEVER retries writes", async () => {
    const sleeps: number[] = [];
    const registry = createConnectorRegistry({
      credentialPort: createServerSecretCredentialPort(new Map([["alpha", "tok"]])),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      maxReadRetries: 2,
    });
    registry.register({
      system: "alpha",
      credentialMode: "server_secret",
      supportedScopes: ["*"],
      maxConcurrency: 2,
      rateLimitPerMinute: 20,
      requestTimeoutMs: 500,
    });

    let readCalls = 0;
    const value = await registry.runRead("alpha", "p1", async () => {
      readCalls += 1;
      if (readCalls === 1) {
        throw new ConnectorError("rate_limit", "alpha", "429", { retryAfterMs: 250 });
      }
      return "ok";
    });
    expect(value).toBe("ok");
    expect(readCalls).toBe(2);
    expect(sleeps).toEqual([250]);

    let writeCalls = 0;
    await expect(
      registry.runWrite("alpha", "p1", async () => {
        writeCalls += 1;
        throw new ConnectorError("transient", "alpha", "502 after send");
      }),
    ).rejects.toMatchObject({ kind: "unknown_outcome" });
    expect(writeCalls).toBe(1);
  });

  it("degrades immediately on auth_failed (no retry loop) and allows explicit reset", async () => {
    const registry = createConnectorRegistry({
      credentialPort: createServerSecretCredentialPort(new Map([["alpha", "bad-tok"]])),
      sleep: async () => {},
      maxReadRetries: 3,
    });
    registry.register({
      system: "alpha",
      credentialMode: "server_secret",
      supportedScopes: ["*"],
      maxConcurrency: 2,
      rateLimitPerMinute: 20,
      requestTimeoutMs: 500,
    });

    let calls = 0;
    await expect(
      registry.runRead("alpha", "p1", async () => {
        calls += 1;
        throw new ConnectorError("auth_failed", "alpha", "401 unauthorized");
      }),
    ).rejects.toMatchObject({ kind: "auth_failed" });
    expect(calls).toBe(1);
    expect(registry.getHealth("alpha")?.state).toBe("degraded_auth_required");

    // Subsequent calls fail fast without hitting upstream.
    await expect(
      registry.runRead("alpha", "p1", async () => {
        calls += 1;
        return "should-not-run";
      }),
    ).rejects.toMatchObject({ kind: "auth_failed" });
    expect(calls).toBe(1);

    expect(registry.resetAuthDegradation("alpha")).toBe(true);
    expect(registry.getHealth("alpha")?.state).toBe("healthy");
  });

  it("opens circuit breaker after threshold and recovers via single half-open probe", async () => {
    let clock = 1_000;
    const registry = createConnectorRegistry({
      credentialPort: createServerSecretCredentialPort(new Map([["alpha", "tok"]])),
      now: () => clock,
      sleep: async () => {},
      maxReadRetries: 0,
      circuitFailureThreshold: 2,
      circuitCooldownMs: 10_000,
    });
    registry.register({
      system: "alpha",
      credentialMode: "server_secret",
      supportedScopes: ["*"],
      maxConcurrency: 2,
      rateLimitPerMinute: 20,
      requestTimeoutMs: 500,
    });

    await expect(
      registry.runRead("alpha", "p1", async () => {
        throw new ConnectorError("transient", "alpha", "down1");
      }),
    ).rejects.toMatchObject({ kind: "transient" });
    await expect(
      registry.runRead("alpha", "p1", async () => {
        throw new ConnectorError("transient", "alpha", "down2");
      }),
    ).rejects.toMatchObject({ kind: "transient" });
    expect(registry.getHealth("alpha")?.state).toBe("circuit_open");

    // Still inside cooldown -> rejected immediately.
    await expect(registry.runRead("alpha", "p1", async () => "nope")).rejects.toMatchObject({
      kind: "transient",
    });

    // After cooldown -> half-open probe succeeds and restores healthy.
    clock += 10_001;
    expect(await registry.runRead("alpha", "p1", async () => "recovered")).toBe("recovered");
    expect(registry.getHealth("alpha")?.state).toBe("healthy");
  });

  it("enforces per-connector rate limit and timeout", async () => {
    let clock = 10_000;
    const registry = createConnectorRegistry({
      credentialPort: createServerSecretCredentialPort(new Map([["alpha", "tok"]])),
      now: () => clock,
      maxReadRetries: 0,
    });
    registry.register({
      system: "alpha",
      credentialMode: "server_secret",
      supportedScopes: ["*"],
      maxConcurrency: 2,
      rateLimitPerMinute: 1,
      requestTimeoutMs: 50,
    });

    expect(await registry.runRead("alpha", "p1", async () => "first")).toBe("first");
    await expect(registry.runRead("alpha", "p1", async () => "second")).rejects.toMatchObject({
      kind: "rate_limit",
    });

    clock += 61_000;
    await expect(
      registry.runWrite(
        "alpha",
        "p1",
        async () => new Promise((resolve) => setTimeout(() => resolve("late"), 300)),
      ),
    ).rejects.toMatchObject({ kind: "unknown_outcome" });
  });
});
