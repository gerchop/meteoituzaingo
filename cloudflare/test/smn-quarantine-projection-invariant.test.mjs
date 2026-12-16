import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const migration = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=ON");
db.exec(migration("0006_create_smn_cap_ingestion.sql"));
db.exec(migration("0014_smn_recovery_control.sql"));
db.exec(migration("0021_optimize_smn_operational_queues.sql"));

const item = (url) => db.prepare("SELECT processing_status,is_quarantined FROM smn_cap_items WHERE cap_url=?").get(url);
const active = (url) => Number(db.prepare("SELECT EXISTS(SELECT 1 FROM smn_cap_quarantine WHERE cap_url=? AND released_at IS NULL) AS n").get(url).n);
const assertProjection = (url) => assert.equal(item(url).is_quarantined, active(url), `projection mismatch for ${url}`);
const insertItem = (url) => db.prepare("INSERT OR IGNORE INTO smn_cap_items(cap_url,processing_status,priority,first_seen_at,updated_at) VALUES(?,'pending',0,'2026-12-01T00:00:00.000Z','2026-12-01T00:00:00.000Z')").run(url);
const oldEligible = (url) => Number(db.prepare("SELECT EXISTS(SELECT 1 FROM smn_cap_items i WHERE i.cap_url=? AND i.processing_status IN ('pending','retry') AND NOT EXISTS(SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)) AS n").get(url).n);
const newEligible = (url) => Number(db.prepare("SELECT EXISTS(SELECT 1 FROM smn_cap_items i WHERE i.cap_url=? AND i.processing_status IN ('pending','retry') AND i.is_quarantined=0) AS n").get(url).n);
const assertEligibility = (url, expected) => {
  assert.equal(oldEligible(url), expected, `canonical selector for ${url}`);
  assert.equal(newEligible(url), expected, `optimized selector for ${url}`);
};

// Canonical quarantine cannot predate its candidate: the FK rejects it.
assert.throws(() => db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at) VALUES('missing','test','2026-12-01T00:01:00.000Z')").run(), /FOREIGN KEY/);

insertItem("active");
db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,released_at) VALUES('active','test','2026-12-01T00:01:00.000Z',NULL)").run();
assertProjection("active");
assertEligibility("active", 0);

// INSERT OR IGNORE/upsert discovery is idempotent and cannot replace the PK row.
const duplicate = insertItem("active");
assert.equal(Number(duplicate.changes), 0);
assertProjection("active");
assertEligibility("active", 0);

// A candidate referenced by quarantine cannot be deleted/reinserted.
assert.throws(() => db.prepare("DELETE FROM smn_cap_items WHERE cap_url='active'").run(), /FOREIGN KEY/);

// Release, repeated release, reactivation and repeated reactivation remain equivalent.
db.prepare("UPDATE smn_cap_quarantine SET released_at='2026-12-01T00:02:00.000Z' WHERE cap_url='active'").run();
assertProjection("active");
assertEligibility("active", 1);
const beforeRepeatedRelease = Number(db.prepare("SELECT total_changes() AS n").get().n);
db.prepare("UPDATE smn_cap_quarantine SET released_at='2026-12-01T00:02:00.000Z' WHERE cap_url='active'").run();
assert.equal(Number(db.prepare("SELECT total_changes() AS n").get().n) - beforeRepeatedRelease, 1, "only the canonical no-op UPDATE is counted");
assertProjection("active");

db.prepare("UPDATE smn_cap_quarantine SET released_at=NULL WHERE cap_url='active'").run();
assertProjection("active");
assertEligibility("active", 0);
const beforeRepeatedActive = Number(db.prepare("SELECT total_changes() AS n").get().n);
db.prepare("UPDATE smn_cap_quarantine SET released_at=NULL WHERE cap_url='active'").run();
assert.equal(Number(db.prepare("SELECT total_changes() AS n").get().n) - beforeRepeatedActive, 1, "repeated active state does not rewrite the projection");

// Deleting canonical quarantine releases the projection and eligibility.
db.prepare("DELETE FROM smn_cap_quarantine WHERE cap_url='active'").run();
assertProjection("active");
assertEligibility("active", 1);

// A released row inserted directly never quarantines the candidate.
insertItem("released");
db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,released_at) VALUES('released','test','2026-12-01T00:01:00.000Z','2026-12-01T00:02:00.000Z')").run();
assertProjection("released");
assertEligibility("released", 1);

assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='trigger' AND name LIKE 'smn_cap_quarantine_project_%'").get().n, 5);
db.close();
console.log("SMN quarantine projection invariant across every reachable lifecycle transition: PASS");
