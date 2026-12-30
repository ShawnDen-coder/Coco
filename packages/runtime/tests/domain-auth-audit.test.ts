import { describe, expect, it } from "vitest";
import { createAuditLogger } from "../src/domain/audit.js";
import { hasRole, localPrincipal } from "../src/domain/auth.js";
import { openDomainDb } from "../src/domain/storage/db.js";

it("keeps the desktop operator separate from scheduled jobs", () => {
  const actor = localPrincipal();
  expect(actor.actorId).toBe("local-user");
  expect(hasRole(actor, "operator")).toBe(true);
  expect(
    hasRole(
      {
        kind: "scheduler",
        ownerActorId: actor.actorId,
        actorId: "scheduler:test",
        grantId: null,
        scopes: [],
      },
      "admin",
    ),
  ).toBe(false);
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
