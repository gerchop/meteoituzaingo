// A bounded operator procedure. Nothing runs unless this module is invoked.
// The caller must supply a D1 adapter, durable snapshot storage outside Git,
// and ensure that old Worker versions cannot execute SMN concurrently.
import { acquireSmnLease, releaseSmnLease } from "../src/smn-recovery-control.js";

const stamp = () => new Date().toISOString();

export async function preflightQuarantine(db, { before, limit = 50 } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before || "") || !Number.isFinite(Date.parse(before))) throw new Error("SMN_INVALID_CUTOFF");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("SMN_INVALID_BATCH");
  const state=await db.prepare("SELECT lease_owner,lease_fence,lease_until FROM smn_ingestion_state WHERE id=1").first();
  if (!state) throw new Error("SMN_STATE_MISSING");
  const candidates=await db.prepare("SELECT i.cap_url FROM smn_cap_items i LEFT JOIN smn_cap_quarantine q ON q.cap_url=i.cap_url WHERE i.processing_status IN ('pending','retry') AND i.first_seen_at<? AND (q.cap_url IS NULL OR q.released_at IS NOT NULL) ORDER BY i.first_seen_at ASC,i.cap_url ASC LIMIT ?").bind(before,limit).all();
  return {leaseActive:Boolean(state.lease_until && Date.parse(state.lease_until)>Date.now()),fence:Number(state.lease_fence),candidateCount:(candidates.results||[]).length,limit};
}

export async function quarantineBatch(db, { before, limit = 50, saveSnapshot, oldWorkerDrained = false } = {}) {
  if (!oldWorkerDrained) throw new Error("SMN_OLD_WORKER_MUST_BE_DRAINED");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(before || "") || !Number.isFinite(Date.parse(before))) throw new Error("SMN_INVALID_CUTOFF");
  if (!Number.isInteger(limit) || limit < 1 || limit > 50 || typeof saveSnapshot !== "function") throw new Error("SMN_INVALID_BATCH");
  const lease = await acquireSmnLease(db, stamp());
  if (!lease) throw new Error("SMN_LEASE_BUSY");
  try {
    const result = await db.prepare("SELECT i.* FROM smn_cap_items i LEFT JOIN smn_cap_quarantine q ON q.cap_url=i.cap_url WHERE i.processing_status IN ('pending','retry') AND i.first_seen_at<? AND (q.cap_url IS NULL OR q.released_at IS NOT NULL) ORDER BY i.first_seen_at ASC,i.cap_url ASC LIMIT ?").bind(before,limit).all();
    const rows = result.results || [];
    const batchId = crypto.randomUUID();
    const snapshot = { version: 1, database: "meteoituzaingo-history", databaseId: "7cec06bd-da5d-4f6d-b04a-10df0e995579", batchId, createdAt: stamp(), before, rows };
    // The caller must atomically persist and verify this snapshot before returning.
    await saveSnapshot(snapshot);
    if (!rows.length) return { selected: 0, quarantined: 0, batchId };
    const guard = "EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
    const statements = rows.map((row) => db.prepare(`INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at) SELECT cap_url,?,?,NULL,NULL FROM smn_cap_items WHERE cap_url=? AND updated_at=? AND processing_status IN ('pending','retry') AND ${guard} ON CONFLICT(cap_url) DO UPDATE SET reason=excluded.reason,quarantined_at=excluded.quarantined_at,reconsider_after=NULL,released_at=NULL WHERE smn_cap_quarantine.released_at IS NOT NULL AND ${guard}`).bind(`batch:${batchId}`,snapshot.createdAt,row.cap_url,row.updated_at,lease.owner,lease.fence,lease.owner,lease.fence));
    // The batch is all-or-nothing if a candidate changed after the snapshot.
    statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=CASE WHEN lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now') AND (SELECT COUNT(*) FROM smn_cap_quarantine WHERE reason=? AND released_at IS NULL)=? THEN lease_fence ELSE NULL END WHERE id=1").bind(lease.owner,lease.fence,`batch:${batchId}`,rows.length));
    const written = await db.batch(statements);
    const count = written.slice(0,-1).reduce((sum,r)=>sum+Number(r.meta?.changes||0),0);
    if (count !== rows.length) throw new Error("SMN_PARTIAL_BATCH_REVIEW_SNAPSHOT");
    return { selected: rows.length, quarantined: count, batchId };
  } finally { await releaseSmnLease(db,lease,stamp()); }
}

export async function releaseQuarantineBatch(db, snapshot, { oldWorkerDrained = false } = {}) {
  if (!oldWorkerDrained || snapshot?.version !== 1 || snapshot.database !== "meteoituzaingo-history" || snapshot.databaseId !== "7cec06bd-da5d-4f6d-b04a-10df0e995579" || !/^[0-9a-f-]{36}$/i.test(snapshot.batchId || "") || !Array.isArray(snapshot.rows) || snapshot.rows.length > 50) throw new Error("SMN_INVALID_SNAPSHOT_OR_WORKER");
  const lease = await acquireSmnLease(db,stamp());
  if (!lease) throw new Error("SMN_LEASE_BUSY");
  try {
    const statements=snapshot.rows.map(row=>db.prepare("UPDATE smn_cap_quarantine SET released_at=? WHERE cap_url=? AND reason=? AND released_at IS NULL AND (reconsider_after IS NULL OR reconsider_after<>'9999-12-31T23:59:59.999Z') AND EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))").bind(stamp(),row.cap_url,`batch:${snapshot.batchId}`,lease.owner,lease.fence));
    statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=CASE WHEN lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN lease_fence ELSE NULL END WHERE id=1").bind(lease.owner,lease.fence));
    const result=await db.batch(statements);
    return { selected: snapshot.rows.length, released: result.slice(0,-1).reduce((sum,r)=>sum+Number(r.meta?.changes||0),0), batchId:snapshot.batchId };
  } finally { await releaseSmnLease(db,lease,stamp()); }
}
