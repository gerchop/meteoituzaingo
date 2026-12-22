import { capBoundaryPolygons } from "./smn-v2-geography.js";
import { applyCapDocuments } from "./smn-v3-snapshot.js";
import { synchronizeSmnV3 } from "./smn-v3-sync.js";
import { acquireIfrcSmnAlerts, IFRC_GRAPHQL_URL } from "./smn-v3-ifrc.js";
import { discoverApplicableSat, SMN_CAP_INDEX_URL } from "./smn-v3-sat-discovery.js";
import {
  acquireSmnV3Lease, loadSmnV3DocumentStates, loadSmnV3Snapshot, loadSmnV3SourceState,
  loadSmnV3ChannelState, loadSmnV3Tombstones, persistSmnV3Cycle, releaseSmnV3Lease, renewSmnV3Lease, reserveSmnV3SatRequests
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

export function smnV3SourceMode(env = {}) {
  if (env.SMN_V3_ENABLED !== "true") return "disabled";
  const mode = env.SMN_V3_SOURCE_MODE || "smn";
  return ["ifrc", "smn"].includes(mode) ? mode : "disabled";
}

export function smnV3ShouldRun(scheduledTime, env = {}) {
  return smnV3SourceMode(env) === "ifrc" || smnV3ScheduledSlot(scheduledTime);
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
  const sourceMode = smnV3SourceMode(env);
  if (sourceMode === "disabled") return { status: "disabled", processed: 0 };
  const wallStartedAt = Date.now();
  const cycleNow = () => now + Math.max(0, Date.now() - wallStartedAt);
  const db = env.HISTORY_DB;
  const useIfrc = sourceMode === "ifrc";
  const origin = useIfrc ? new URL(IFRC_GRAPHQL_URL).hostname : new URL(sourceUrl).hostname;
  const intervalMs = boundedInteger(env.SMN_V3_INTERVAL_MINUTES, useIfrc ? 20 : 120, useIfrc ? 10 : 60, 1440) * 60000;
  const capLimit = boundedInteger(env.SMN_V3_CAP_LIMIT, 4, 1, 4);
  let state = await store.loadSmnV3SourceState(db, origin);
  const dueState = () => useIfrc ? { ...state, retry_after: null } : state;
  if (!smnV3Due(dueState(), { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: useIfrc ? state?.origin_retry_after || null : state?.retry_after || state?.origin_retry_after || null };
  let lease = await controls.acquireSmnV3Lease(db, { now });
  if (!lease) return { status: "locked", processed: 0 };
  try {
    state = await store.loadSmnV3SourceState(db, origin);
    if (!smnV3Due(dueState(), { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: useIfrc ? state?.origin_retry_after || null : state?.retry_after || state?.origin_retry_after || null };
    let snapshot = await store.loadSmnV3Snapshot(db);
    const result = useIfrc
      ? await acquireIfrcSmnAlerts({ fetcher, now, options: { municipality: capBoundaryPolygons() } })
      : await synchronizeSmnV3({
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
    let documentResults = result.documentResults || [];
    if (useIfrc && documentResults.length) {
      const previous = await store.loadSmnV3DocumentStates(db, documentResults.map((entry) => entry.sourceUrl));
      documentResults = documentResults.filter((entry) => previous.get(entry.sourceUrl)?.rss_signature !== entry.rssSignature);
    }
    const success = ["ok", "partial", "not_modified"].includes(result.status);
    const retryAfter = result.retryAt ? iso(result.retryAt) : null;
    const persistence = await store.persistSmnV3Cycle(db, lease, {
      snapshot,
      documentResults,
      source: {
        status: result.status === "cooldown" ? "cooldown" : success ? "available" : "unavailable",
        success, revalidated: success, changed: applied.changed, retryAfter,
        error: success ? null : result.status,
        etag: result.indexMetadata?.etag, lastModified: result.indexMetadata?.lastModified,
        origin, updateStateRetryAfter: !useIfrc
      },
      coverageStatus: useIfrc ? result.coverageStatus : result.deferred > 0 || result.status !== "ok" && result.status !== "not_modified" ? "partial" : "partial",
      candidateCount: useIfrc ? result.count || 0 : result.selection?.totalCurrent || 0,
      pendingCount: useIfrc ? Math.max(0, Number(result.count || 0) - Number(result.documents?.length || 0)) : result.deferred || 0,
      replaceSnapshot: applied.changed > 0,
      now
    });
    if (useIfrc) {
      const relevant = (result.documents || []).filter((document) => document.infos?.some((info) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(info.coverageStatus)));
      const current = relevant.flatMap((document) => document.infos || []).filter((info) => Number.isFinite(Date.parse(info.expires)) && Date.parse(info.expires) > now);
      console.info("[smn-v3-ifrc]", JSON.stringify({
        version: "1", at: iso(now), source: "ifrc_alert_hub", httpStatus: result.httpStatus ?? null,
        graphqlStatus: result.graphqlStatus || "unknown", durationMs: result.durationMs ?? null,
        responseBytes: result.responseBytes ?? null, received: result.count ?? 0, valid: result.documents?.length || 0,
        changedDocuments: documentResults.length, relevant: relevant.length,
        active: current.filter((info) => !Number.isFinite(Date.parse(info.onset)) || Date.parse(info.onset) <= now).length,
        future: current.filter((info) => Number.isFinite(Date.parse(info.onset)) && Date.parse(info.onset) > now).length,
        updates: (result.documents || []).filter((document) => document.msgType === "Update").length,
        cancels: (result.documents || []).filter((document) => document.msgType === "Cancel").length,
        inventory: result.inventoryStatus || "unknown", coverage: result.coverageStatus || "unknown",
        cooldownUntil: retryAfter, persistedStatements: persistence.statements, persistedRows: persistence.rowsWritten
      }));
    }
    return { status: result.status, processed: result.documents?.length || 0, deferred: result.deferred || 0, coverageStatus: useIfrc ? result.coverageStatus : "partial", requests: result.requests, persistence };
  } finally {
    await controls.releaseSmnV3Lease(db, lease, cycleNow()).catch(() => false);
  }
}

export async function ingestSmnV3Sat(env, {
  fetcher = fetch, now = Date.now(),
  controls = { acquireSmnV3Lease, renewSmnV3Lease, releaseSmnV3Lease },
  store = { loadSmnV3ChannelState, loadSmnV3Snapshot, loadSmnV3DocumentStates, loadSmnV3Tombstones, persistSmnV3Cycle, reserveSmnV3SatRequests }
} = {}) {
  if (env.SMN_V3_ENABLED !== "true" || env.SMN_V3_SAT_ENABLED !== "true") return { status: "disabled", processed: 0 };
  const wallStartedAt = Date.now(), cycleNow = () => now + Math.max(0, Date.now() - wallStartedAt);
  const db = env.HISTORY_DB, origin = new URL(SMN_CAP_INDEX_URL).hostname;
  const intervalMs = boundedInteger(env.SMN_V3_SAT_INTERVAL_MINUTES, 60, 20, 1440) * 60000;
  const configuredLimit = boundedInteger(env.SMN_V3_SAT_CAP_LIMIT, 8, 8, 16);
  const capLimit = [8, 16].includes(configuredLimit) ? configuredLimit : 8;
  const dailyLimit = boundedInteger(env.SMN_V3_SAT_DAILY_REQUEST_LIMIT, 216, 9, 648);
  let state = await store.loadSmnV3ChannelState(db, "sat", origin);
  if (!smnV3Due(state, { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: state?.retry_after || state?.origin_retry_after || null };
  let lease = await controls.acquireSmnV3Lease(db, { now });
  if (!lease) return { status: "locked", processed: 0 };
  try {
    state = await store.loadSmnV3ChannelState(db, "sat", origin);
    if (!smnV3Due(state, { now, intervalMs })) return { status: "not_due", processed: 0, nextRetryAt: state?.retry_after || state?.origin_retry_after || null };
    // Reserve a conservative redirect allowance for every provider request.
    // Unused capacity is deliberately not refunded after ambiguous failures.
    const budgetDate = iso(now).slice(0, 10), reservation = await store.reserveSmnV3SatRequests(db, lease, { date: budgetDate, requested: (capLimit + 1) * 2, dailyLimit, now });
    if (!reservation) return { status: "daily_budget_exhausted", processed: 0 };
    let snapshot = await store.loadSmnV3Snapshot(db);
    const result = await discoverApplicableSat({ fetcher, now, maxDocuments: capLimit,
      cache: { etag: state?.etag, lastModified: state?.last_modified, candidates: (() => { try { return JSON.parse(state?.index_candidates_json || "[]"); } catch { return []; } })() },
      candidateStateLoader: (urls) => store.loadSmnV3DocumentStates(db, urls) });
    lease = await controls.renewSmnV3Lease(db, lease, { now: cycleNow() });
    if (!lease) throw new Error("SMN_V3_LEASE_LOST");
    const identities = result.documents?.flatMap((document) => [document.identifier, ...(document.references || [])]).filter(Boolean) || [];
    snapshot.tombstones = await store.loadSmnV3Tombstones(db, identities);
    const applied = result.documents?.length ? applyCapDocuments(snapshot, result.documents, { synchronizedAt: iso(now) }) : { snapshot, changed: 0 };
    snapshot = applied.snapshot;
    const success = ["ok", "partial", "not_modified"].includes(result.status);
    const persistence = await store.persistSmnV3Cycle(db, lease, {
      snapshot, documentResults: result.documentResults || [], channel: "sat", metrics: result.metrics, indexCandidates: result.indexCandidates,
      source: { status: result.status === "cooldown" ? "cooldown" : success ? "available" : "unavailable",
        success, revalidated: success, changed: applied.changed, retryAfter: result.retryAt || null,
        error: success ? null : result.status, etag: result.indexMetadata?.etag, lastModified: result.indexMetadata?.lastModified,
        origin, updateStateRetryAfter: true },
      coverageStatus: result.status === "ok" ? "verified" : "partial",
      candidateCount: result.metrics?.candidates || 0,
      pendingCount: result.selection?.pending || 0,
      replaceSnapshot: applied.changed > 0,
      now
    });
    console.info("[smn-v3-sat]", JSON.stringify({ version: "1", at: iso(now), status: result.status,
      requests: result.metrics?.requests || 0, redirects: result.metrics?.redirects || 0,
      candidates: result.metrics?.candidates || 0, examined: result.metrics?.examined || 0,
      relevant: result.documents?.length || 0, pending: result.selection?.pending || 0,
      bytes: Number(result.metrics?.indexBytes || 0) + Number(result.metrics?.capBytes || 0),
      durationMs: result.metrics?.durationMs || 0, cooldownUntil: result.retryAt || null,
      dailyRequestBudget: { date: reservation.date, reserved: reservation.reserved, limit: dailyLimit } }));
    return { status: result.status, processed: result.documents?.length || 0, deferred: result.selection?.pending || 0, requests: result.metrics?.requests || 0, persistence };
  } finally { await controls.releaseSmnV3Lease(db, lease, cycleNow()).catch(() => false); }
}

export async function ingestSmnV3Dual(env, options = {}) {
  let acp, sat;
  try { acp = await ingestSmnV3(env, options); } catch (error) { acp = { status: "error", error: error?.message || "unknown" }; }
  try { sat = await ingestSmnV3Sat(env, options); } catch (error) { sat = { status: "error", error: error?.message || "unknown" }; }
  return { status: acp.status === "error" && sat.status === "error" ? "error" : "completed", acp, sat };
}
