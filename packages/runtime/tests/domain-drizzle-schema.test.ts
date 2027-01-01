import { getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openDomainDb } from "../src/domain/storage/db.js";
import * as schema from "../src/domain/storage/schema/index.js";
import {
  clampLimit,
  clampOffset,
  parseJsonOrNull,
  parseJsonOrUndefined,
  stripControlChars,
} from "../src/utils.js";

describe("Drizzle schema parity with SQLite migrations", () => {
  it("can query every table declared in the schema against a migrated database", async () => {
    const domainDb = await openDomainDb({ dbPath: ":memory:" });
    try {
      const tables = Object.values(schema);
      const migrated = domainDb.db
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name!='__drizzle_migrations' ORDER BY name",
        )
        .all();
      expect(migrated.map((row) => row.name)).toEqual(tables.map((t) => getTableName(t)).sort());
      for (const table of tables) {
        expect(() => domainDb.orm.select().from(table).limit(1).all()).not.toThrow();
      }
    } finally {
      domainDb.close();
    }
  });
});

describe("server utils", () => {
  it("clamps list limits and offsets cleanly", () => {
    expect(clampLimit(undefined, 50, 200)).toBe(50);
    expect(clampLimit(0, 50, 200)).toBe(1);
    expect(clampLimit(999, 50, 200)).toBe(200);
    expect(clampLimit(12.9, 50, 200)).toBe(12);
    expect(clampOffset(undefined)).toBe(0);
    expect(clampOffset(-5)).toBe(0);
    expect(clampOffset(4.8)).toBe(4);
  });

  it("parses optional JSON safely", () => {
    expect(parseJsonOrUndefined<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonOrUndefined("{bad")).toBeUndefined();
    expect(parseJsonOrUndefined(null)).toBeUndefined();
    expect(parseJsonOrNull<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonOrNull("{bad")).toBeNull();
    expect(parseJsonOrNull(undefined)).toBeNull();
  });

  it("strips control and bidi characters according to options", () => {
    expect(
      stripControlChars("a\u202eb\nc\t\u0000d", { dropBidi: true, replaceWithSpace: true }),
    ).toBe("a b c d");
    expect(stripControlChars("alice\u0000\n", { maxLength: 10 })).toBe("alice");
    expect(stripControlChars("hello world", { maxLength: 5 })).toBe("hello");
  });
});
