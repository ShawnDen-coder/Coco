import { describe, expect, it } from "vitest";
import { createServerSecretCredentialPort } from "../src/domain/credentials.js";
import {
  createEntityLinkStore,
  formatCanonicalUri,
  parseCanonicalUri,
} from "../src/domain/entity.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("EntityRef & EntityLinkStore", () => {
  it("validates, formats, and parses canonical URIs strictly", () => {
    const uri = formatCanonicalUri({
      system: "sys-a",
      scope: "proj-1",
      entityType: "Item",
      entityId: "42",
    });
    expect(uri).toBe("sys-a:proj-1:Item/42");
    expect(parseCanonicalUri(uri)).toEqual({
      uri,
      system: "sys-a",
      scope: "proj-1",
      entityType: "Item",
      entityId: "42",
    });

    expect(() => parseCanonicalUri("bad-uri")).toThrow();
    expect(() => parseCanonicalUri("a:b:c/d/e")).toThrow();
    expect(() => parseCanonicalUri("a:b:c/has space")).toThrow();
  });

  it("links entities idempotently, lists bidirectionally, and unlinks cleanly", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = createEntityLinkStore(db);
      store.link({
        leftUri: "sys-a:p1:Asset/1",
        rightUri: "sys-b:w9:Issue/99",
        relation: "tracks",
        extensionId: "ext-1",
      });
      // Upsert same key does not duplicate.
      store.link({
        leftUri: "sys-a:p1:Asset/1",
        rightUri: "sys-b:w9:Issue/99",
        relation: "tracks",
        extensionId: "ext-2",
      });

      const fromRight = store.listForEntity("sys-b:w9:Issue/99");
      expect(fromRight).toHaveLength(1);
      expect(fromRight[0]?.extensionId).toBe("ext-2");

      expect(
        store.unlink({
          leftUri: "sys-a:p1:Asset/1",
          rightUri: "sys-b:w9:Issue/99",
          relation: "tracks",
        }),
      ).toBe(true);
      expect(store.listForEntity("sys-a:p1:Asset/1")).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("CredentialPort", () => {
  it("resolves mode-scoped secrets without mixing modes", async () => {
    const serverPort = createServerSecretCredentialPort(
      new Map([
        ["sys-a", "default-secret"],
        ["sys-a:prod", "prod-secret"],
      ]),
    );

    expect(serverPort.isAvailable("server_secret")).toBe(true);
    expect(
      (await serverPort.resolve({ system: "sys-a", scope: "prod", mode: "server_secret" }))?.value,
    ).toBe("prod-secret");
    expect(
      (await serverPort.resolve({ system: "sys-a", scope: "dev", mode: "server_secret" }))?.value,
    ).toBe("default-secret");
    for (const mode of ["local_keyring", "delegated_user"] as const) {
      expect(serverPort.isAvailable(mode)).toBe(false);
      expect(await serverPort.resolve({ system: "sys-a", scope: "prod", mode })).toBeNull();
    }
  });
});
