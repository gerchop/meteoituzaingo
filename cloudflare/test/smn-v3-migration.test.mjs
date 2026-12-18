import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const sql = await readFile(new URL("../migrations/0024_add_smn_v3_snapshot.sql", import.meta.url), "utf8");
assert.doesNotMatch(sql, /^\s*(?:DROP|DELETE|UPDATE)\s/im, "proposal is strictly additive");
const db = new DatabaseSync(":memory:");
db.exec(await readFile(new URL("../migrations/0006_create_smn_cap_ingestion.sql", import.meta.url), "utf8"));
db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'success',?,?)").run("https://preserved.test/cap.xml", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");
const v2Before = db.prepare("SELECT COUNT(*) AS n FROM smn_cap_items").get().n;
db.exec(sql);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'smn_v3_%' ORDER BY name").all().map((row) => row.name);
assert.deepEqual(tables, ["smn_v3_alert_snapshot", "smn_v3_alert_tombstone", "smn_v3_document_version", "smn_v3_source_state"]);
const indexes = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_smn_v3_alert_snapshot_active'").all();
assert.equal(indexes.length, 1);
db.exec(sql);
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM smn_v3_source_state").get().n, 0, "migration does not activate or seed V3");
assert.equal(db.prepare("SELECT COUNT(*) AS n FROM smn_cap_items").get().n, v2Before, "migration preserves every V2 document");
console.log("SMN V3 additive migration proposal: PASS");
