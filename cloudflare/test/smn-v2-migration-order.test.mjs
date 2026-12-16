import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
try {
  db.exec(migration("0006_create_smn_cap_ingestion.sql"));
  db.exec(migration("0014_smn_recovery_control.sql"));
  db.exec(migration("0021_optimize_smn_operational_queues.sql"));
  db.exec(migration("0020_add_smn_v2_http_cache.sql"));
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='smn_v2_http_cache'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='idx_smn_v2_http_cache_class_updated'").get());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND tbl_name='smn_cap_quarantine'").get().n, 5);
  assert.ok(db.prepare("SELECT 1 FROM pragma_table_info('smn_cap_items') WHERE name='is_quarantined'").get());
  console.log("SMN V2 migration 0020 remains additive and compatible after applied 0021: PASS");
} finally {
  db.close();
}
