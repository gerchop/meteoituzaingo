import { acquireSmnLease, readOriginControl, recordOriginFailure, recordOriginSuccess, releaseSmnLease, renewSmnLease } from "./smn-recovery-control.js";
import { attachGeographicClassification, capBoundaryPolygons } from "./smn-v2-geography.js";
import { createSmnV2D1Store } from "./smn-v2-d1-store.js";
import { runSmnV2Cycle, sourceAdapters } from "./smn-v2.js";

const iso = (value = Date.now()) => new Date(value).toISOString();
const SOURCE_BY_ID = Object.freeze(Object.fromEntries(Object.values(sourceAdapters).map((source) => [source.id, source])));
const GUARD = "lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export async function ingestSmnV2(env, {
  adapter = null, fetcher = fetch, now = Date.now(), testMode = false, logger = (event) => console.log(JSON.stringify(event)),
  controls = { acquireSmnLease, readOriginControl, recordOriginFailure, recordOriginSuccess, releaseSmnLease, renewSmnLease },
  storeFactory = createSmnV2D1Store,
  boundaryProvider = capBoundaryPolygons
} = {}) {
  if (!adapter && env?.SMN_V2_ENABLED !== "true") return { status: "disabled", processed: 0 };
  const configured = adapter || SOURCE_BY_ID[env.SMN_V2_SOURCE_ID || "smn-rss-annual"] || null;
  const selected = adapter ? adapter : configured && {
    ...configured,
    enabled: true,
    accredited: env.SMN_V2_SOURCE_ACCREDITED === "true"
  };
  if (!selected || selected.enabled !== true || (!testMode && selected.accredited !== true)) {
    return { status: selected?.enabled === false ? "source_disabled" : "source_not_accredited", processed: 0 };
  }
  const db = env.HISTORY_DB;
  const at = iso(now);
  await db.prepare("INSERT OR IGNORE INTO smn_ingestion_state(id,scan_generation,bootstrap_completed,updated_at) VALUES(1,0,0,?)").bind(at).run();
  let lease = await controls.acquireSmnLease(db, at);
  if (!lease) return { status: "locked", processed: 0 };
  try {
    const origin = new URL(selected.url).hostname;
    lease = await controls.renewSmnLease(db, lease, iso(Date.now()));
    if (!lease) throw new Error("SMN_LEASE_LOST");
    const store = storeFactory(db, lease, { sourceUrl: selected.url });
    const expiredUnverifiable = store.expireUnverifiableRetries
      ? await store.expireUnverifiableRetries({ limit: 32 })
      : 0;
    const control = await controls.readOriginControl(db, origin, now);
    if (control.blocked) return { status: "cooldown", nextRetryAt: control.retryAfter, processed: 0, expiredUnverifiable };
    const result = await runSmnV2Cycle({
      adapter: selected, fetcher, store, now, logger,
      administrativeBoundary: boundaryProvider(),
      classifyGeography: async (candidates) => attachGeographicClassification(candidates)
    });
    result.expiredUnverifiable = expiredUnverifiable;
    const completedAt = iso(Date.now());
    if (result.originFailure) {
      const cooldownUntil = await controls.recordOriginFailure(db, origin, {
        retryAfter: result.originFailure.metadata?.retryAfter || null,
        now: Date.now(), lease
      });
      result.cooldownUntil = cooldownUntil;
      if (store.incrementMetrics) await store.incrementMetrics({
        http_429: result.originFailure.error === "http_429" ? 1 : 0,
        cooldowns_activated: 1,
        cooldown_ms_total: Math.max(0, Date.parse(cooldownUntil) - Date.now())
      });
    } else if (result.httpSuccessful) {
      await controls.recordOriginSuccess(db, origin, Date.now(), lease);
    }
    const verified = result.coverage?.status === "verified" ? completedAt : null;
    const update = await db.prepare(`UPDATE smn_ingestion_state SET
      feed_url=?,feed_fetched_at=?,
      last_http_success_at=CASE WHEN ? THEN ? ELSE last_http_success_at END,
      last_index_revalidated_at=CASE WHEN ? THEN ? ELSE last_index_revalidated_at END,
      last_index_changed_at=CASE WHEN ? THEN ? ELSE last_index_changed_at END,
      last_cap_discovered_at=CASE WHEN ?>0 THEN ? ELSE last_cap_discovered_at END,
      last_cap_processed_at=CASE WHEN ? THEN ? ELSE last_cap_processed_at END,
      last_cycle_success_at=CASE WHEN ? THEN ? ELSE last_cycle_success_at END,
      last_success_at=CASE WHEN ? THEN ? ELSE last_success_at END,
      scan_generation=scan_generation+1,last_error_code=?,coverage_status=?,
      coverage_verified_at=CASE WHEN ? IS NOT NULL THEN ? WHEN ?<>'verified' THEN NULL ELSE coverage_verified_at END,
      updated_at=? WHERE id=1 AND ${GUARD}`)
      .bind(
        selected.url, completedAt,
        result.httpSuccessful ? 1 : 0, completedAt,
        result.indexRevalidated ? 1 : 0, completedAt,
        result.indexChanged ? 1 : 0, completedAt,
        Number(result.discovered || 0), completedAt,
        result.usefulIngestion ? 1 : 0, completedAt,
        result.status === "ok" ? 1 : 0, completedAt,
        result.status === "ok" ? 1 : 0, completedAt,
        result.status === "ok" ? null : result.status,
        result.coverage?.status || "unavailable",
        verified, verified, result.coverage?.status || "unavailable",
        completedAt, lease.owner, lease.fence
      ).run();
    if (Number(update.meta?.changes || 0) !== 1) throw new Error("SMN_LEASE_LOST");
    return result;
  } finally {
    await controls.releaseSmnLease(db, lease, iso(Date.now())).catch(() => false);
  }
}
