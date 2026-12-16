import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

const migration = async (name) => readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const temp = await mkdtemp(path.join(tmpdir(), "rc7-smn-cost-"));
const report = [];
try {
  for (const total of [14_390, 100_000]) {
    const file = path.join(temp, `${total}.sqlite`);
    const db = new DatabaseSync(file);
    db.exec(await migration("0006_create_smn_cap_ingestion.sql"));
    db.exec(await migration("0014_smn_recovery_control.sql"));
    db.exec(`WITH RECURSIVE n(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM n WHERE x<${total - 1})
      INSERT INTO smn_cap_items(cap_url,processing_status,priority,attempts,next_retry_at,first_seen_at,updated_at)
      SELECT printf('cap-%06d',x),CASE WHEN x<1658 THEN 'pending' ELSE 'success' END,0,0,NULL,
        printf('2026-01-01T00:%02d:%02d.000Z',(x/60)%60,x%60),printf('2026-01-01T00:%02d:%02d.000Z',(x/60)%60,x%60) FROM n;
      INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at)
      SELECT cap_url,'historical',first_seen_at,NULL,NULL FROM smn_cap_items WHERE processing_status='pending' LIMIT 1658;`);
    const pageSize = db.prepare("PRAGMA page_size").get().page_size;
    const beforePages = db.prepare("PRAGMA page_count").get().page_count;
    const beforeChanges = db.prepare("SELECT total_changes() n").get().n;
    const started = performance.now();
    db.exec(await migration("0021_optimize_smn_operational_queues.sql"));
    const durationMs = Number((performance.now() - started).toFixed(2));
    const afterPages = db.prepare("PRAGMA page_count").get().page_count;
    const changed = db.prepare("SELECT total_changes() n").get().n - beforeChanges;
    assert.equal(changed, 1658);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM smn_cap_items WHERE is_quarantined=1").get().n, 1658);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM smn_cap_items i JOIN smn_cap_quarantine q ON q.cap_url=i.cap_url WHERE q.released_at IS NULL AND i.is_quarantined<>1").get().n, 0);
    // RC6's original selector remains executable after the additive migration.
    assert.equal(db.prepare("SELECT COUNT(*) n FROM smn_cap_items i WHERE i.processing_status IN ('pending','retry') AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)").get().n, 0);
    report.push({ total, quarantined: 1658, backfillRowsUpdated: changed, durationMs, additionalBytes: (afterPages - beforePages) * pageSize });
    db.close();
  }
  console.log(JSON.stringify({ kind: "local-sqlite-not-d1-billing", report }, null, 2));
} finally {
  await rm(temp, { recursive: true, force: true });
}
