import { capBoundaryPolygons } from "./smn-v2-geography.js";
import { applyCapDocuments } from "./smn-v3-snapshot.js";
import { synchronizeSmnV3 } from "./smn-v3-sync.js";
import {
  acquireSmnV3Lease, loadSmnV3DocumentStates, loadSmnV3Snapshot, loadSmnV3SourceState,
  loadSmnV3Tombstones, persistSmnV3Cycle, releaseSmnV3Lease, renewSmnV3Lease
} from "./smn-v3-store.js";

const DEFAULT_INTERVAL_MS = 2 * 60 * 60 * 1000;
const iso = (value = Date.now()) => new Date(value).toISOString();
const boundedInteger = (value, fallback, min, max) => Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max ? Number(value) : fallback;

export function smnV3SourceUrl(now = Date.now()) {
  return `https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_${new Date(now).getUTCFullYear()}.xml`;
}

export function smnV3ScheduledSlot(scheduledTime) {
  const date = new Date(scheduledTime);
  return Number.isFinite(date.getTime()) && date.getUTCMinutes() === 5 && date.getUTCHours() % 2 === 0;
}

export function smnV3Due(state, { now = Date.now(), intervalMs = DEFAULT_INTERVAL_MS } = {}) {
  const retry = Math.max(Date.parse(state?.retry_after || "") || 0, Date.parse(state?.origin_retry_after || "") || 0);
  if (Number.isFinite(retry) && retry > now) return false;
  const attempted = Date.parse(state?.last_attempt_at || "");
  return !Number.isFinite(attempted) || now - attempted >= intervalMs;
}

export async function ingestSmnV3(env, {
  fetcher = fetch, now = Date.now(), sourceUrl = smnV3SourceUrl(now),
  controls = { acquireSmnV3Lease, renewSmnV3Lease, releaseSmnV3Lease },
  store = { loadSmnV3SourceState, loadSmnV3Snapshot, loadSmnV3DocumentStates, loadSmnV3Tombstones, persistSmnV3Cycle }
} = {}) {
  if (env?.SMN_V3_ENABLED !== "true") return { status: "disabled", processed: 0 };
  const wallStartedAt = Date.now();
  const cycleNow = () => now + Math.max(0, Date.now() - wallStartedAt);
  const db = env.HISTORY_DB;
  const intervalMs = boundedInteger(env.SMN_V3_INTERVAL_MINUTES, 120, 60, 1440) * 60000;
  const capLimit = boundedInteger(env.SMN_V3_CAP_LIMIT, 4, 1, 4);
  let state = await store.loadSmnV3SourceState(db);
  if (!smnV3Due(state, { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: state?.retry_after || null };
  let lease = await controls.acquireSmnV3Lease(db, { now });
  if (!lease) return { status: "locked", processed: 0 };
  try {
    state = await store.loadSmnV3SourceState(db);
    if (!smnV3Due(state, { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: state?.retry_after || null };
    let snapshot = await store.loadSmnV3Snapshot(db);
    const result = await synchronizeSmnV3({
      sourceUrl, snapshot, fetcher, now, capLimit,
      cache: { etag: state?.etag, lastModified: state?.last_modified },
      candidateStateLoader: (urls) => store.loadSmnV3DocumentStates(db, urls),
      parseOptions: { municipality: capBoundaryPolygons() }
    });
    lease = await controls.renewSmnV3Lease(db, lease, { now: cycleNow() });
    if (!lease) throw new Error("SMN_V3_LEASE_LOST");
    const identities = result.documents?.flatMap((document) => [document.identifier, ...(document.references || [])]).filter(Boolean) || [];
    snapshot.tombstones = await store.loadSmnV3Tombstones(db, identities);
    const applied = result.documents?.length
      ? applyCapDocuments(snapshot, result.documents, { synchronizedAt: iso(now) })
      : { snapshot, changed: 0 };
    snapshot = applied.snapshot;
    const success = ["ok", "partial", "not_modified"].includes(result.status);
    const retryAfter = result.retryAt ? iso(result.retryAt) : null;
    const persistence = await store.persistSmnV3Cycle(db, lease, {
      snapshot,
      documentResults: result.documentResults || [],
      source: {
        status: result.status === "cooldown" ? "cooldown" : success ? "available" : "unavailable",
        success, revalidated: success, changed: applied.changed, retryAfter,
        error: success ? null : result.status,
        etag: result.indexMetadata?.etag, lastModified: result.indexMetadata?.lastModified,
        origin: new URL(sourceUrl).hostname
      },
      coverageStatus: result.deferred > 0 || result.status !== "ok" && result.status !== "not_modified" ? "partial" : "partial",
      candidateCount: result.selection?.totalCurrent || 0,
      pendingCount: result.deferred || 0,
      replaceSnapshot: applied.changed > 0,
      now
    });
    return { status: result.status, processed: result.documents?.length || 0, deferred: result.deferred || 0, requests: result.requests, persistence };
  } finally {
    await controls.releaseSmnV3Lease(db, lease, cycleNow()).catch(() => false);
  }
}
