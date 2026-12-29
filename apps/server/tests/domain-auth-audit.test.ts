import { describe, expect, it } from "vitest";
import { createAuditLogger } from "../src/domain/audit.js";
import { createLocalAuthPort, createTrustedHeaderAuthPort, hasRole } from "../src/domain/auth.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("AuthPort", () => {
  it("authenticates local loopback and single-token modes cleanly", () => {
    const openPort = createLocalAuthPort(null);
    expect(openPort.authRequired).toBe(false);
    expect(openPort.authenticate({ headers: new Headers() })?.actorId).toBe("local-user");

    const tokenPort = createLocalAuthPort("secret-123");
    expect(tokenPort.authRequired).toBe(true);
    expect(tokenPort.authenticate({ headers: new Headers() })).toBeNull();
    expect(
      tokenPort.authenticate({
        headers: new Headers({ authorization: "Bearer secret-123" }),
      })?.actorId,
    ).toBe("local-token-user");
    expect(tokenPort.authenticate({ headers: new Headers(), cookieToken: "secret-123" })).not.toBe(
      null,
    );
    expect(tokenPort.verifyLoginToken("wrong")).toBeNull();
  });

  it("enforces fail-closed trusted header auth with sanitization and role mapping", () => {
    const port = createTrustedHeaderAuthPort({
      userHeader: "x-auth-user",
      nameHeader: "x-auth-name",
      rolesHeader: "x-auth-roles",
    });

    expect(port.mode).toBe("team");
    expect(port.authenticate({ headers: new Headers() })).toBeNull();
    expect(port.verifyLoginToken("anything")).toBeNull();

    const rawHeaders = {
      get: (name: string) =>
        ({
          "x-auth-user": "alice\u0000",
          "x-auth-name": "Alice Chen",
          "x-auth-roles": "operator, unknown_role, approver",
        })[name.toLowerCase()] ?? null,
    } as unknown as Headers;
    const principal = port.authenticate({ headers: rawHeaders });
    expect(principal).toEqual({
      kind: "user",
      actorId: "alice",
      displayName: "Alice Chen",
      roles: ["operator", "approver"],
      scopes: ["*"],
      authMode: "team",
    });
    expect(principal && hasRole(principal, "operator")).toBe(true);
    expect(principal && hasRole(principal, "admin")).toBe(false);

    const defaultRole = port.authenticate({
      headers: new Headers({ "x-auth-user": "bob" }),
    });
    expect(defaultRole?.roles).toEqual(["viewer"]);
  });
});

describe("AuditLogger", () => {
  it("appends records and redacts sensitive fields defensively", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const audit = createAuditLogger(db);
      audit.record({
        actorId: "alice",
        action: "provider.setApiKey",
        targetUri: "coco:provider:deepseek",
        outcome: "ok",
        detail: { apiKey: "sk-live-secret", token: "tok-123", note: "rotated" },
      });

      const rows = audit.listRecent(10);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actorId: "alice",
        action: "provider.setApiKey",
        targetUri: "coco:provider:deepseek",
        outcome: "ok",
        detail: {
          apiKey: "[REDACTED]",
          token: "[REDACTED]",
          note: "rotated",
        },
      });
    } finally {
      db.close();
    }
  });
});
