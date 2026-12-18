import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import {
  acquireSmnV3Lease, loadSmnV3Snapshot, loadSmnV3SourceState, persistSmnV3Cycle,
  releaseSmnV3Lease, renewSmnV3Lease
} from "../src/smn-v3-store.js";
import { alertsResponseV3 } from "../src/smn-v3-api.js";

const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{
  name: "smn-v3-store",
  modules: [{ type: "ESModule", path: "harness.mjs", contents: "export default {fetch(){return new Response('ok')}}" }],
  compatibilityDate: "2026-09-10",
  d1Databases: ["DB"]
}] }));
try {
  const db = await mf.getD1Database("DB");
  await db.prepare("CREATE TABLE smn_origin_control(origin TEXT PRIMARY KEY,consecutive_failures INTEGER NOT NULL DEFAULT 0,retry_after TEXT,updated_at TEXT NOT NULL)").run();
  const sql = (await readFile(new URL("../migrations/0024_add_smn_v3_snapshot.sql", import.meta.url), "utf8")).replace(/^--.*$/gm, "");
  await db.batch(sql.split(";").map((statement) => statement.trim()).filter(Boolean).map((statement) => db.prepare(statement)));
  const now = Date.parse("2026-12-18T15:00:00Z");
  await db.prepare("INSERT INTO smn_origin_control(origin,retry_after,updated_at) VALUES('ssl.smn.gob.ar',?,?)")
    .bind(new Date(now + 3600000).toISOString(), new Date(now).toISOString()).run();
  const emptyState = await loadSmnV3SourceState(db);
  assert.equal(emptyState.id, null); assert.equal(emptyState.origin_retry_after, new Date(now + 3600000).toISOString(),
    "the first V3 cycle inherits shared cooldown before source state exists");
  const [first, concurrent] = await Promise.all([
    acquireSmnV3Lease(db, { now, owner: "owner-a" }),
    acquireSmnV3Lease(db, { now, owner: "owner-b" })
  ]);
  const lease = first || concurrent;
  assert.ok(lease); assert.equal(Boolean(first) + Boolean(concurrent), 1, "only one concurrent owner acquires V3 lease");
  assert.ok(await renewSmnV3Lease(db, lease, { now: now + 1000 }));
  const snapshot = {
    generation: 1,
    source: { status: "available", lastAttemptAt: new Date(now).toISOString(), lastSuccessAt: new Date(now).toISOString(), lastError: null },
    tombstones: {},
    alerts: { "urn:oid:one": { identifier: "urn:oid:one", sender: "smn@smn.gob.ar", sent: "2026-12-18T14:00:00Z", msgType: "Alert", references: [], sourceUrl: "https://official.test/one.xml", infos: [{ infoIndex: 0, event: "Tormentas", severity: "Moderate", urgency: "Immediate", certainty: "Likely", effective: null, onset: "2026-12-18T14:00:00Z", expires: "2026-12-19T00:00:00Z", headline: "Tormentas", description: "Oficial", instruction: "Precaución", coverageStatus: "ema_confirmed", coverage: [{ status: "ema_confirmed" }] }] } }
  };
  const persisted = await persistSmnV3Cycle(db, lease, { snapshot, source: { status: "available", success: true, revalidated: true, changed: 1, origin: "ssl.smn.gob.ar" }, candidateCount: 1, now: now + 2000 });
  assert.ok(persisted.statements >= 4); assert.equal(Object.keys((await loadSmnV3Snapshot(db)).alerts).length, 1);
  const api = await alertsResponseV3(db, now + 3000); const body = await api.json();
  assert.equal(api.status, 200); assert.equal(body.alerts.length, 1); assert.equal(body.sourceStatus, "available");
  assert.equal(await releaseSmnV3Lease(db, lease, now + 3000), true);
  const successor = await acquireSmnV3Lease(db, { now: now + 4000, owner: "successor" });
  assert.ok(successor); assert.ok(successor.fence > lease.fence);
  await assert.rejects(() => persistSmnV3Cycle(db, lease, { snapshot: { ...snapshot, alerts: {} }, source: { status: "available", success: true }, now: now + 5000 }), /SMN_V3_LEASE_LOST/);
  assert.equal(Object.keys((await loadSmnV3Snapshot(db)).alerts).length, 1, "stale owner cannot overwrite successor snapshot");
  assert.equal(await releaseSmnV3Lease(db, lease, now + 6000), false, "stale owner cannot release successor lease");
  assert.equal((await loadSmnV3SourceState(db)).lease_owner, "successor");
  console.log("SMN V3 D1 store: PASS (atomic persistence, API, concurrent lease and stale fence)");
} finally { await mf.dispose(); }
