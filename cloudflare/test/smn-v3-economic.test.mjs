import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { performance } from "node:perf_hooks";

const db = new DatabaseSync(":memory:");
db.exec(await readFile(new URL("../migrations/0006_create_smn_cap_ingestion.sql", import.meta.url), "utf8"));
db.exec(await readFile(new URL("../migrations/0024_add_smn_v3_snapshot.sql", import.meta.url), "utf8"));
const insert = db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'success',?,?)");
db.exec("BEGIN");
for (let index = 0; index < 100000; index++) insert.run(`https://historical-v2.test/${index}.xml`, "2020-01-01T00:00:00Z", "2020-01-01T00:00:00Z");
db.exec("COMMIT");
db.prepare("INSERT INTO smn_v3_source_state(id,source_status,coverage_status,last_success_at,last_revalidated_at,updated_at) VALUES(1,'available','partial',?,?,?)")
  .run("2026-12-18T15:00:00Z", "2026-12-18T15:00:00Z", "2026-12-18T15:00:00Z");
db.prepare(`INSERT INTO smn_v3_alert_snapshot(identifier,info_index,sender,sent_at,msg_type,event,onset_at,expires_at,coverage_status,coverage_json,references_json,source_url,generation,updated_at)
  VALUES('urn:oid:one',0,'smn@smn.gob.ar','2026-12-18T14:00:00Z','Alert','Tormentas','2026-12-18T14:00:00Z','2026-12-19T00:00:00Z','ema_confirmed','[]','[]','https://official.test/one.xml',1,'2026-12-18T15:00:00Z')`).run();
const started = performance.now();
for (let index = 0; index < 100; index++) {
  assert.equal(db.prepare("SELECT identifier FROM smn_v3_alert_snapshot WHERE expires_at>? ORDER BY onset_at,expires_at,identifier,info_index").all("2026-12-18T18:00:00Z").length, 1);
  assert.equal(db.prepare("SELECT * FROM smn_v3_source_state WHERE id=1").get().id, 1);
}
const durationMs = performance.now() - started;
const plan = db.prepare("EXPLAIN QUERY PLAN SELECT identifier FROM smn_v3_alert_snapshot WHERE expires_at>? ORDER BY onset_at,expires_at,identifier,info_index").all("2026-12-18T18:00:00Z");
assert.ok(plan.some((row) => String(row.detail).includes("idx_smn_v3_alert_snapshot_active")));
assert.ok(plan.every((row) => !String(row.detail).includes("smn_cap_items")), "V3 plan is independent of 100k V2 history");
for (const file of ["smn-v3-store.js", "smn-v3-api.js"]) {
  const source = await readFile(new URL(`../src/${file}`, import.meta.url), "utf8");
  assert.doesNotMatch(source, /smn_cap_items|smn_cap_references|smn_cap_quarantine/, `${file} never scans V2 history`);
}
console.log(JSON.stringify({ event: "smn_v3_local_economic_evidence", kind: "sqlite_not_d1_billing", v2HistoricalRows: 100000, v3Queries: 200, v3RowsReturned: 200, durationMs: Number(durationMs.toFixed(2)), plan: plan.map((row) => row.detail) }));
