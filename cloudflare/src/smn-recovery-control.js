// Durable SMN control primitives; the ingestor uses the lease and fencing helpers.
import { smnCooldownMs } from "./smn-alerts.js";

export async function readOriginControl(db, origin, now = Date.now()) {
  const row = await db.prepare("SELECT consecutive_failures, retry_after FROM smn_origin_control WHERE origin = ?").bind(origin).first();
  return { failures: Number(row?.consecutive_failures || 0), retryAfter: row?.retry_after || null, blocked: Boolean(row?.retry_after && Date.parse(row.retry_after) > now) };
}
export async function recordOriginFailure(db, origin, { retryAfter = null, now = Date.now(), random = Math.random, lease } = {}) {
  if (!lease) throw new Error("SMN_LEASE_REQUIRED");
  const current = await readOriginControl(db, origin, now);
  const until = new Date(now + smnCooldownMs(retryAfter, current.failures, now, random)).toISOString();
  const guard = "EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
  const result = await db.prepare(`INSERT INTO smn_origin_control(origin,consecutive_failures,retry_after,updated_at) SELECT ?,1,?,? WHERE ${guard} ON CONFLICT(origin) DO UPDATE SET consecutive_failures=consecutive_failures+1,retry_after=excluded.retry_after,updated_at=excluded.updated_at WHERE ${guard}`).bind(origin,until,new Date(now).toISOString(),lease.owner,lease.fence,lease.owner,lease.fence).run();
  if (Number(result.meta?.changes || 0) !== 1) throw new Error("SMN_LEASE_LOST");
  return until;
}
export async function recordOriginSuccess(db, origin, now = Date.now(), lease) {
  if (!lease) throw new Error("SMN_LEASE_REQUIRED");
  const guard = "EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
  const result = await db.prepare(`INSERT INTO smn_origin_control(origin,consecutive_failures,retry_after,updated_at) SELECT ?,0,NULL,? WHERE ${guard} ON CONFLICT(origin) DO UPDATE SET consecutive_failures=0,retry_after=NULL,updated_at=excluded.updated_at WHERE ${guard}`).bind(origin,new Date(now).toISOString(),lease.owner,lease.fence,lease.owner,lease.fence).run();
  if (Number(result.meta?.changes || 0) !== 1) throw new Error("SMN_LEASE_LOST");
}
// All lease timestamps are caller-supplied for deterministic tests. Production
// callers must use the current clock immediately before every operation.
export async function acquireSmnLease(db, now, owner = crypto.randomUUID(), durationMs = 540000) {
  const expires = new Date(Date.parse(now) + durationMs).toISOString();
  const row = await db.prepare("UPDATE smn_ingestion_state SET lease_owner=?,lease_fence=lease_fence+1,lease_until=?,updated_at=? WHERE id=1 AND (lease_until IS NULL OR (lease_until<=? AND lease_until<=strftime('%Y-%m-%dT%H:%M:%fZ','now'))) RETURNING lease_fence").bind(owner,expires,now,now).first();
  return row ? { owner, fence: Number(row.lease_fence), until: expires } : null;
}
export async function renewSmnLease(db, lease, now, durationMs = 540000) {
  const expires = new Date(Date.parse(now) + durationMs).toISOString();
  const r = await db.prepare("UPDATE smn_ingestion_state SET lease_until=?,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(expires,now,lease.owner,lease.fence,now).run();
  return r.meta.changes === 1 ? { ...lease, until: expires } : null;
}
export async function releaseSmnLease(db, lease, now) {
  const r = await db.prepare("UPDATE smn_ingestion_state SET lease_owner=NULL,lease_until=NULL,updated_at=? WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')").bind(now,lease.owner,lease.fence,now).run();
  return r.meta.changes === 1;
}
export async function quarantineCap(db, url, reason, now, reconsiderAfter, lease) {
  return db.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at) SELECT cap_url,?,?,?,NULL FROM smn_cap_items WHERE cap_url=? AND processing_status IN ('pending','retry') AND EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(cap_url) DO UPDATE SET reason=excluded.reason, quarantined_at=excluded.quarantined_at, reconsider_after=excluded.reconsider_after, released_at=NULL WHERE smn_cap_quarantine.released_at IS NOT NULL AND EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))").bind(reason,now,reconsiderAfter,url,lease.owner,lease.fence,now,lease.owner,lease.fence).run();
}
export async function releaseQuarantinedCap(db, url, now, lease) {
  return db.prepare("UPDATE smn_cap_quarantine SET released_at=? WHERE cap_url=? AND released_at IS NULL AND (reconsider_after IS NULL OR reconsider_after<>'9999-12-31T23:59:59.999Z') AND EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))").bind(now,url,lease.owner,lease.fence,now).run();
}
