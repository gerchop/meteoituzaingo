import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { readSmnQueueMetrics } from "../src/smn-queue-metrics.js";

const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=ON");
db.exec(migration("0006_create_smn_cap_ingestion.sql"));
db.exec(migration("0014_smn_recovery_control.sql"));
db.exec("BEGIN");
const item = db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,?,?,?)");
const quarantine = db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at) VALUES(?,?,?,?,?)");
for (let n=0;n<1481;n++) { const url=`https://ssl.smn.gob.ar/discarded-${n}.xml`; item.run(url,n<1464?"pending":"retry","2026-01-01T00:00:00.000Z","2026-12-01T20:30:00.000Z"); quarantine.run(url,"batch:rc3","2026-12-01T20:30:00.000Z",null,null); }
for (let n=0;n<177;n++) { const url=`https://ssl.smn.gob.ar/released-${n}.xml`; item.run(url,"success","2026-01-01T00:00:00.000Z","2026-12-04T00:00:00.000Z"); quarantine.run(url,"batch:rc3","2026-12-01T20:30:00.000Z",null,"2026-12-04T00:00:00.000Z"); }
db.exec("COMMIT");
db.exec(migration("0021_optimize_smn_operational_queues.sql"));
db.exec(migration("0022_protect_terminal_cap_quarantine.sql"));

const scalar = (sql) => Number(db.prepare(sql).get().n);
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine"),1658); // 1
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine WHERE released_at IS NULL"),1481); // 2
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine WHERE released_at IS NOT NULL"),177); // 3
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine_disposition WHERE disposition='discarded_terminal'"),1481); // 4
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine_disposition WHERE cap_url LIKE '%released-%'"),0); // 5
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine q JOIN smn_cap_items i USING(cap_url) WHERE q.released_at IS NULL AND i.is_quarantined=1"),1481); // 6
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine q WHERE q.released_at IS NULL AND q.reconsider_after='9999-12-31T23:59:59.999Z'"),1481); // 7
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine q JOIN smn_cap_quarantine_disposition d USING(cap_url) WHERE q.released_at IS NULL AND d.disposition='quarantined_reconsiderable' AND q.reconsider_after IS NOT NULL AND q.reconsider_after<='2026-12-08T00:00:00.000Z'"),0); // 8
assert.throws(()=>db.prepare("UPDATE smn_cap_quarantine SET released_at='2026-12-08T00:00:00.000Z' WHERE cap_url='https://ssl.smn.gob.ar/discarded-0.xml'").run(),/TERMINAL/); // 9
assert.throws(()=>db.prepare("DELETE FROM smn_cap_quarantine WHERE cap_url='https://ssl.smn.gob.ar/discarded-0.xml'").run(),/TERMINAL/); // 10
db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES('https://ssl.smn.gob.ar/reconsider.xml','pending','2026-12-08T00:00:00.000Z','2026-12-08T00:00:00.000Z')").run();
db.prepare("INSERT INTO smn_cap_quarantine VALUES('https://ssl.smn.gob.ar/reconsider.xml','manual','2026-12-08T00:00:00.000Z','2026-12-08T00:01:00.000Z',NULL)").run();
db.prepare("INSERT INTO smn_cap_quarantine_disposition VALUES('https://ssl.smn.gob.ar/reconsider.xml','quarantined_reconsiderable',NULL,'2026-12-08T00:00:00.000Z')").run();
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine q JOIN smn_cap_quarantine_disposition d USING(cap_url) WHERE d.disposition='quarantined_reconsiderable' AND q.reconsider_after<='2026-12-08T00:02:00.000Z'"),1); // 11
db.prepare("UPDATE smn_cap_quarantine SET released_at='2026-12-08T00:02:00.000Z' WHERE cap_url='https://ssl.smn.gob.ar/reconsider.xml'").run();
assert.equal(scalar("SELECT is_quarantined n FROM smn_cap_items WHERE cap_url='https://ssl.smn.gob.ar/reconsider.xml'"),0); // 12

const adapter={prepare(sql){return {first(){return Promise.resolve(db.prepare(sql).get());}}}};
const metrics=await readSmnQueueMetrics(adapter);
assert.equal(metrics.unresolved_raw,1482); // 13 (includes the explicit reconsiderable fixture)
assert.equal(metrics.operational_pending,1); // 14
assert.equal(metrics.quarantined_active,1481); // 15
assert.equal(metrics.discarded_terminal,1481); // 16
assert.equal(metrics.operational_retry,0); // 17
assert.equal(metrics.released_historical,178); // 18 (177 historical + explicit reconsiderable test)

const legacy=readFileSync(new URL("../src/smn-alerts.js",import.meta.url),"utf8");
const v2=readFileSync(new URL("../src/smn-v2-d1-store.js",import.meta.url),"utf8");
assert.match(legacy,/q\.reconsider_after IS NOT NULL/); // 19
assert.match(v2,/NOT_QUARANTINED[\s\S]*filterProcessableCandidates/); // 20
assert.match(legacy,/NOT EXISTS \(SELECT 1 FROM smn_cap_quarantine q WHERE q\.cap_url=item\.cap_url AND q\.released_at IS NULL\)/,"public API excludes active quarantine even after accidental success");
assert.match(legacy,/q2\.cap_url=successor\.cap_url AND q2\.released_at IS NULL/,"quarantined Update/Cancel successors cannot suppress valid alerts");
db.exec(migration("0022_protect_terminal_cap_quarantine.sql"));
assert.equal(scalar("SELECT COUNT(*) n FROM smn_cap_quarantine_disposition WHERE disposition='discarded_terminal'"),1481); // idempotent replay

const mismatch = new DatabaseSync(":memory:");
mismatch.exec("PRAGMA foreign_keys=ON");
mismatch.exec(migration("0006_create_smn_cap_ingestion.sql"));
mismatch.exec(migration("0014_smn_recovery_control.sql"));
const mismatchItem=mismatch.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'pending','2026-01-01T00:00:00.000Z','2026-12-01T20:30:00.000Z')");
const mismatchQ=mismatch.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at) VALUES(?,'batch:rc3','2026-12-01T20:30:00.000Z')");
mismatch.exec("BEGIN");
for(let n=0;n<1480;n++){const url=`https://ssl.smn.gob.ar/mismatch-${n}.xml`;mismatchItem.run(url);mismatchQ.run(url);}
mismatch.exec("COMMIT");
mismatch.exec(migration("0021_optimize_smn_operational_queues.sql"));
assert.throws(()=>mismatch.exec(`BEGIN;${migration("0022_protect_terminal_cap_quarantine.sql")}COMMIT;`),/CHECK constraint failed/);
try { mismatch.exec("ROLLBACK"); } catch {}
assert.equal(mismatch.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='smn_cap_quarantine_disposition'").get().n,0,"cardinality mismatch rolls back the migration");

console.log("smn terminal quarantine: 20 checks passed");
