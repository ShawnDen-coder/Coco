import { describe, expect, it } from "vitest";
import { createDatasetStore } from "../src/domain/datasets.js";
import { openDomainDb } from "../src/domain/storage/db.js";

describe("DatasetStore atomic swap & quality gate", () => {
  it("preserves healthy snapshot when empty, duplicate-PK, missing-field, or steep-drop batches arrive", async () => {
    let clock = Date.parse("2026-12-29T00:00:00.000Z");
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = createDatasetStore(db, { now: () => clock });
      store.registerDataset({ datasetId: "items", staleAfterMs: 60_000 });

      const first = store.stageAndPublish({
        datasetId: "items",
        rows: [
          { id: "1", status: "open" },
          { id: "2", status: "done" },
          { id: "3", status: "open" },
          { id: "4", status: "done" },
        ],
        quality: { requiredFields: ["id", "status"], primaryKeyField: "id" },
        cursor: { sourceSystem: "sys-a", sourceScope: "p1", cursorValue: "cursor-v1" },
      });
      expect(first.published).toBe(true);
      expect(store.getCursor("items", "sys-a", "p1")).toBe("cursor-v1");

      // Empty batch rejected -> cursor and snapshot unchanged
      const empty = store.stageAndPublish({
        datasetId: "items",
        rows: [],
        quality: { allowEmpty: false },
        cursor: { sourceSystem: "sys-a", sourceScope: "p1", cursorValue: "cursor-bad" },
      });
      expect(empty.published).toBe(false);
      expect(store.getCursor("items", "sys-a", "p1")).toBe("cursor-v1");

      // Duplicate PK rejected
      const dup = store.stageAndPublish({
        datasetId: "items",
        rows: [
          { id: "1", status: "open" },
          { id: "1", status: "done" },
        ],
        quality: { primaryKeyField: "id" },
      });
      expect(dup.published).toBe(false);

      // Missing required field rejected
      const missingField = store.stageAndPublish({
        datasetId: "items",
        rows: [{ id: "10" }],
        quality: { requiredFields: ["id", "status"] },
      });
      expect(missingField.published).toBe(false);

      // Steep drop (4 -> 1 = 75% drop > 50% threshold) rejected
      const steepDrop = store.stageAndPublish({
        datasetId: "items",
        rows: [{ id: "1", status: "open" }],
        quality: { maxRowDropRatio: 0.5 },
      });
      expect(steepDrop.published).toBe(false);

      // Active snapshot must still be `first`!
      const page = store.readActiveRows("items", { offset: 0, limit: 10 });
      expect(page.snapshotId).toBe(first.snapshotId);
      expect(page.totalRows).toBe(4);
      expect(page.lastSyncStatus).toBe("rejected");
      expect(page.isStale).toBe(false);

      // Freshness flag flips once staleAfterMs elapses.
      clock += 61_000;
      expect(store.readActiveRows("items").isStale).toBe(true);
    } finally {
      db.close();
    }
  });

  it("recovers dangling staging snapshots on restart and enforces row/byte caps", async () => {
    const db = await openDomainDb({ dbPath: ":memory:" });
    try {
      const store = createDatasetStore(db, { maxSnapshotRows: 2, maxSnapshotBytes: 200 });
      store.registerDataset({ datasetId: "capped" });

      expect(() =>
        store.stageAndPublish({
          datasetId: "capped",
          rows: [{ id: 1 }, { id: 2 }, { id: 3 }],
        }),
      ).toThrow(/max rows/i);

      // Simulate crash leaving a staging snapshot behind.
      db.db
        .prepare(
          `INSERT INTO dataset_snapshots (
            snapshot_id, dataset_id, row_count, checksum, status, created_at
          ) VALUES ('dangling-1', 'capped', 1, 'abc', 'staging', '2026-12-29T00:00:00.000Z')`,
        )
        .run();
      db.db
        .prepare(
          "INSERT INTO dataset_payloads (snapshot_id, rows_json, byte_size) VALUES ('dangling-1', '[{\"id\":1}]', 10)",
        )
        .run();

      expect(store.recoverStaleStaging()).toBe(1);
      const statusRow = db.db
        .prepare("SELECT status FROM dataset_snapshots WHERE snapshot_id = 'dangling-1'")
        .get() as { status: string };
      expect(statusRow.status).toBe("rejected");
    } finally {
      db.close();
    }
  });
});
