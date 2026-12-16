import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
try {
  db.exec(migration("0006_create_smn_cap_ingestion.sql"));
  db.exec(migration("0014_smn_recovery_control.sql"));
  db.exec(migration("0020_add_smn_v2_http_cache.sql"));
  db.exec(migration("0021_optimize_smn_operational_queues.sql"));
  const insertItem = db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'retry',?,?)");
  const insertQuarantine = db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at) VALUES(?,'batch:rc3',?,'9999-12-31T23:59:59.999Z',?)");
  const stamp = "2026-12-01T00:00:00.000Z";
  db.exec("BEGIN");
  for (let index = 0; index < 1481; index += 1) {
    const url = `https://historical.invalid/terminal-${index}.xml`;
    insertItem.run(url, stamp, stamp);
    insertQuarantine.run(url, stamp, null);
  }
  for (let index = 0; index < 177; index += 1) {
    const url = `https://historical.invalid/released-${index}.xml`;
    insertItem.run(url, stamp, stamp);
    insertQuarantine.run(url, stamp, stamp);
  }
  insertItem.run("https://ssl.smn.gob.ar/CAP/CAP_20261211084534_Tormenta_Llanura_alertas_alertas_32.xml", stamp, stamp);
  db.exec("COMMIT");
  db.exec(migration("0022_protect_terminal_cap_quarantine.sql"));
  const before = {
    items: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_items").get().n,
    active: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine WHERE released_at IS NULL").get().n,
    released: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine WHERE released_at IS NOT NULL").get().n,
    terminal: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine_disposition WHERE disposition='discarded_terminal'").get().n
  };
  db.exec(migration("0023_simplify_smn_v2_operational_processing.sql"));
  const after = {
    items: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_items").get().n,
    active: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine WHERE released_at IS NULL").get().n,
    released: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine WHERE released_at IS NOT NULL").get().n,
    terminal: db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine_disposition WHERE disposition='discarded_terminal'").get().n
  };
  assert.equal(after.items, before.items, "0023 preserves every CAP item");
  assert.equal(after.released, before.released, "0023 preserves all 177 historically released documents");
  assert.equal(after.terminal, before.terminal, "0023 preserves all 1481 terminal dispositions");
  assert.deepEqual(after, { items: 1659, active: 1482, released: 177, terminal: 1481 });
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='smn_cap_operational_discard'").get());
  assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='smn_v2_operational_metrics'").get());
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM smn_cap_operational_discard").get().n, 1);
  assert.equal(db.prepare("SELECT discard_reason FROM smn_cap_operational_discard").get().discard_reason, "owner_directive");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM smn_v2_operational_metrics").get().n, 1);
  console.log("SMN V2 migration 0023 additive compatibility and terminal cohort preservation: PASS");
} finally {
  db.close();
}
