import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";

const migration = async (name) => readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const oldRecent = "SELECT i.cap_url,i.attempts FROM smn_cap_items i WHERE i.processing_status IN ('pending','retry') AND (i.next_retry_at IS NULL OR i.next_retry_at<=?) AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL) ORDER BY i.first_seen_at DESC,i.cap_url ASC LIMIT 4";
const oldOldest = oldRecent.replace("DESC", "ASC").replace("LIMIT 4", "LIMIT 8");
const oldQ = "SELECT i.cap_url,i.attempts,1 AS quarantined FROM smn_cap_quarantine q JOIN smn_cap_items i ON i.cap_url=q.cap_url WHERE q.released_at IS NULL AND (q.reconsider_after IS NULL OR q.reconsider_after<=?) AND i.processing_status IN ('pending','retry') AND (i.next_retry_at IS NULL OR i.next_retry_at<=?) ORDER BY q.quarantined_at ASC,q.cap_url ASC LIMIT 1";
const newRecent = oldRecent.replace("smn_cap_items i", "smn_cap_items i INDEXED BY idx_smn_cap_queue_recent_eligible").replace(/NOT EXISTS\([^)]*\)/, "i.is_quarantined=0");
const newOldest = oldOldest.replace("smn_cap_items i", "smn_cap_items i INDEXED BY idx_smn_cap_queue_oldest_eligible").replace(/NOT EXISTS\([^)]*\)/, "i.is_quarantined=0");
const newQ = oldQ.replace("smn_cap_quarantine q", "smn_cap_quarantine q INDEXED BY idx_smn_cap_quarantine_operational");
const now = "2026-12-04T12:00:00.000Z";

function rows(db, sql, params) { return db.prepare(sql).all(...params); }
function plan(db, sql, params) { return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params).map((r) => r.detail); }

for (const total of [10_000, 50_000, 100_000]) {
  const db = new DatabaseSync(":memory:");
  db.exec(await migration("0006_create_smn_cap_ingestion.sql"));
  db.exec(await migration("0014_smn_recovery_control.sql"));
  db.exec(`WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<${total - 1})
    INSERT INTO smn_cap_items(cap_url,processing_status,priority,attempts,next_retry_at,first_seen_at,updated_at)
    SELECT printf('cap-%06d',x),CASE WHEN x<1658 THEN 'pending' ELSE 'success' END,0,0,NULL,
      printf('2026-01-01T00:%02d:%02d.000Z',(x/60)%60,x%60),printf('2026-01-01T00:%02d:%02d.000Z',(x/60)%60,x%60) FROM n;
    INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at)
    SELECT cap_url,'historical',first_seen_at,NULL,NULL FROM smn_cap_items WHERE processing_status='pending' ORDER BY cap_url LIMIT 1600;`);
  const expected = [rows(db, oldRecent, [now]), rows(db, oldOldest, [now]), rows(db, oldQ, [now, now])];
  assert.ok(plan(db, oldRecent, [now]).some((d) => /TEMP B-TREE/i.test(d)));
  db.exec(await migration("0021_optimize_smn_operational_queues.sql"));
  assert.deepEqual(rows(db, newRecent, [now]), expected[0]);
  assert.deepEqual(rows(db, newOldest, [now]), expected[1]);
  assert.deepEqual(rows(db, newQ, [now, now]), expected[2]);
  assert.ok(plan(db, newRecent, [now]).some((d) => /idx_smn_cap_queue_recent_eligible/i.test(d)));
  assert.ok(plan(db, newOldest, [now]).some((d) => /idx_smn_cap_queue_oldest_eligible/i.test(d)));
  assert.ok(plan(db, newQ, [now, now]).some((d) => /idx_smn_cap_quarantine_operational/i.test(d)));
  const cap = expected[2][0].cap_url;
  db.prepare("UPDATE smn_cap_quarantine SET released_at=? WHERE cap_url=?").run(now, cap);
  assert.equal(db.prepare("SELECT is_quarantined FROM smn_cap_items WHERE cap_url=?").get(cap).is_quarantined, 0);
  const unchanged = db.prepare("UPDATE smn_cap_quarantine SET released_at=? WHERE cap_url=?").run(now, cap);
  assert.equal(Number(unchanged.changes), 1, "canonical row update remains visible; projection trigger performs no redundant item update");
  db.prepare("UPDATE smn_cap_quarantine SET released_at=NULL WHERE cap_url=?").run(cap);
  assert.equal(db.prepare("SELECT is_quarantined FROM smn_cap_items WHERE cap_url=?").get(cap).is_quarantined, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM smn_cap_items WHERE is_quarantined=1").get().n, 1600);
  db.close();
}

console.log("RC7 SMN queue equivalence, projection triggers and 100k plans: PASS");
