import { acquireSmnLease, renewSmnLease, releaseSmnLease, readOriginControl, recordOriginFailure, recordOriginSuccess } from "./smn-recovery-control.js";
const INDEX_URL = "https://ws2.smn.gob.ar/rss";
const FALLBACK_FEED = "https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_2026.xml";
const SMN_HOSTS = new Set(["ws2.smn.gob.ar", "ssl.smn.gob.ar"]);
const ITUZAINGO = { lat: -34.655, lon: -58.667 };
const TTL = 300;
export const CAP_BATCH_SIZE = 8;
export const CAP_CONCURRENCY = 3;
export const CAP_TIMEOUT_MS = 8000;
export const CAP_FAST_PATH_QUOTA = 4;
const DISCOVERY_INTERVAL_MS = 6 * 60 * 60 * 1000;
const LEASE_MS = 9 * 60 * 1000;
const iso = (ms = Date.now()) => new Date(ms).toISOString();
function safeUrl(raw) { try { const url = new URL(raw); return url.protocol === "https:" && SMN_HOSTS.has(url.hostname) ? url : null; } catch { return null; } }
function xml(body) { if (/<!DOCTYPE|<!ENTITY/i.test(body)) throw new Error("XML inseguro"); return body; }
function values(source, tag) { const result = []; let start = 0; const open = `<${tag}>`, close = `</${tag}>`; while ((start = source.indexOf(open, start)) >= 0) { const end = source.indexOf(close, start + open.length); if (end < 0) break; result.push(source.slice(start + open.length, end).replace(/&#x([0-9a-f]+);|&#(\d+);|&amp;|&lt;|&gt;/gi, (_, hex, dec) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ({ "&amp;": "&", "&lt;": "<", "&gt;": ">" }[_] || _)).trim()); start = end + close.length; } return result; }
function blocks(source, tag) { const result = []; let start = 0; const open = `<${tag}`, close = `</${tag}>`; while ((start = source.indexOf(open, start)) >= 0) { const begin = source.indexOf(">", start), end = source.indexOf(close, begin); if (begin < 0 || end < 0) break; result.push(source.slice(begin + 1, end)); start = end + close.length; } return result; }
function pointOnEdge(a, b) { const cross = (ITUZAINGO.lon - a.lon) * (b.lat - a.lat) - (ITUZAINGO.lat - a.lat) * (b.lon - a.lon); return Math.abs(cross) < 1e-9 && ITUZAINGO.lon >= Math.min(a.lon, b.lon) && ITUZAINGO.lon <= Math.max(a.lon, b.lon) && ITUZAINGO.lat >= Math.min(a.lat, b.lat) && ITUZAINGO.lat <= Math.max(a.lat, b.lat); }
export function pointInPolygon(raw) { const p = raw.trim().split(/\s+/).map((pair) => pair.split(",").map(Number)).filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)).map(([lat, lon]) => ({ lat, lon })); if (p.length < 3) return false; let inside = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) { if (pointOnEdge(p[j], p[i])) return true; if ((p[i].lat > ITUZAINGO.lat) !== (p[j].lat > ITUZAINGO.lat) && ITUZAINGO.lon < (p[j].lon - p[i].lon) * (ITUZAINGO.lat - p[i].lat) / (p[j].lat - p[i].lat) + p[i].lon) inside = !inside; } return inside; }
function active(info, now) { const expires = values(info, "expires")[0], onset = values(info, "onset")[0] || values(info, "effective")[0] || null; return expires && Date.parse(expires) > now && (!onset || Number.isFinite(Date.parse(onset))); }
function references(root) { return [...new Set((values(root, "references")[0] || "").match(/urn:oid:[^,\s]+/g) || [])]; }
/** Matches an exact CAP identifier or an SMN area-variant with its final dot component. */
export function referenceMatchesCapIdentifier(referencedIdentifier, capIdentifier) {
  return typeof referencedIdentifier === "string" && typeof capIdentifier === "string" && (capIdentifier === referencedIdentifier || capIdentifier.startsWith(`${referencedIdentifier}.`));
}
export function retryAfterMs(value, now = Date.now()) { if (!value) return null; if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000; const date = Date.parse(value); return Number.isFinite(date) ? Math.max(0, date - now) : null; }
export function smnCooldownMs(retryAfter, failures = 0, now = Date.now(), random = Math.random) { const requested = retryAfterMs(retryAfter, now); if (requested !== null) return requested; return Math.min(6 * 60 * 60 * 1000, 5 * 60 * 1000 * 2 ** Math.min(failures, 7)) + Math.floor(random() * 30000); }
async function fetchText(url, timeout = CAP_TIMEOUT_MS, fetcher = fetch) { const response = await fetcher(url, { signal: AbortSignal.timeout(timeout), headers: { Accept: "application/xml,text/xml,application/rss+xml,*/*", "User-Agent": "MeteoItuzaingo-SMNAlerts/1.13.2" } }); if (!response.ok) { const error = new Error(`SMN ${response.status}`); error.status = response.status; error.retryAfter = response.headers?.get("Retry-After"); throw error; } return xml(await response.text()); }
async function discoverFeed(fetcher = fetch) { const response = await fetcher(INDEX_URL, { signal: AbortSignal.timeout(CAP_TIMEOUT_MS), headers: { Accept: "text/html,*/*", "User-Agent": "MeteoItuzaingo-SMNAlerts/1.13.2" } }); if (!response.ok) { const error = new Error(`SMN ${response.status}`); error.status = response.status; error.retryAfter = response.headers?.get("Retry-After"); throw error; } const candidate = ((await response.text()).match(/https:\/\/ssl\.smn\.gob\.ar\/feeds\/CAP\/rss_alertaCAP_nuevo_[^"'<\s]+\.xml/) || [])[0]; if (!safeUrl(candidate)) throw new Error("Feed SMN no encontrado"); return candidate; }
export async function mapWithConcurrency(items, concurrency, handler) { const result = new Array(items.length); let cursor = 0; await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => { while (cursor < items.length) { const index = cursor++; result[index] = await handler(items[index], index); } })); return result; }
export function rssIdentities(rss) { return [...new Set(blocks(rss, "item").map((item) => safeUrl(values(item, "guid")[0] || values(item, "link")[0])).filter(Boolean).map(String))]; }
/** A bounded, evenly-spaced sample in RSS order. It never infers local applicability from RSS metadata. */
export function distributedCapSample(items, limit) {
  if (!Array.isArray(items) || limit <= 0) return [];
  if (items.length <= limit) return [...items];
  if (limit === 1) return [items[0]];
  return Array.from({ length: limit }, (_, index) => items[Math.round(index * (items.length - 1) / (limit - 1))]);
}
/** Half of each run gives a new RSS generation an immediate distributed first look; the rest is FIFO. */
export function selectCapBatch(freshItems, regularItems, batchSize = CAP_BATCH_SIZE, fastPathQuota = CAP_FAST_PATH_QUOTA) {
  const fast = distributedCapSample(freshItems, Math.min(batchSize, fastPathQuota));
  const selected = new Set(fast.map((item) => item.cap_url));
  const regular = regularItems.filter((item) => !selected.has(item.cap_url)).slice(0, Math.max(0, batchSize - fast.length));
  return { items: [...fast, ...regular], fastPathCount: fast.length };
}
/** Uses the persisted scan counter only as a deterministic round-robin offset. */
export function selectFastPathGeneration(generations, scanGeneration = 0) {
  if (!Array.isArray(generations) || !generations.length) return null;
  return generations[Math.abs(Number(scanGeneration) || 0) % generations.length];
}
export function normalizeCap(capUrl, root, now = Date.now()) { const msgType = values(root, "msgType")[0] || "Alert", id = values(root, "identifier")[0] || null; const infos = msgType === "Cancel" ? [] : blocks(root, "info").filter((info) => active(info, now)).map((info) => { const areas = blocks(info, "area"), geometry = areas.flatMap((area) => values(area, "polygon")); if (!geometry.some(pointInPolygon)) return null; return { id, source: "SMN", type: "alert", event: values(info, "event")[0] || "Alerta meteorológica", headline: values(info, "headline")[0] || null, description: values(info, "description")[0] || null, instructions: values(info, "instruction")[0] || null, areaDescription: areas.map((area) => values(area, "areaDesc")[0]).filter(Boolean).join(" · ") || null, effective: values(info, "effective")[0] || null, onset: values(info, "onset")[0] || null, expires: values(info, "expires")[0], severity: values(info, "severity")[0] || null, urgency: values(info, "urgency")[0] || null, certainty: values(info, "certainty")[0] || null, sent: values(root, "sent")[0] || null, msgType, references: values(root, "references")[0] || null, officialUrl: "https://ws2.smn.gob.ar/alertas", capUrl }; }).filter(Boolean); const first = blocks(root, "info")[0] || ""; return { capUrl, identifier: id, msgType, refs: references(root), sentAt: values(root, "sent")[0] || null, onsetAt: values(first, "onset")[0] || values(first, "effective")[0] || null, expiresAt: values(first, "expires")[0] || null, applicable: infos.length > 0, payload: infos }; }
function chunks(items, size) { return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size)); }
const LEASE_GUARD = "EXISTS (SELECT 1 FROM smn_ingestion_state WHERE id=1 AND lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))";
function leaseLost() { const error = new Error("SMN_LEASE_LOST"); error.code = "SMN_LEASE_LOST"; return error; }
async function saveState(db, fields, lease) { const keys = Object.keys(fields); const result = await db.prepare(`UPDATE smn_ingestion_state SET ${keys.map((key) => `${key} = ?`).join(", ")} WHERE id=1 AND ${LEASE_GUARD}`).bind(...keys.map((key) => fields[key]), lease.owner, lease.fence).run(); if (Number(result.meta?.changes || 0) !== 1) throw leaseLost(); }
async function state(db) { return db.prepare("SELECT * FROM smn_ingestion_state WHERE id = 1").first(); }
async function startLease(db, now) { await db.prepare("INSERT OR IGNORE INTO smn_ingestion_state (id, scan_generation, bootstrap_completed, updated_at) VALUES (1, 0, 0, ?)").bind(now).run(); return acquireSmnLease(db, now); }
async function ensureLease(db, lease) { const renewed = await renewSmnLease(db, lease, iso()); if (!renewed) throw leaseLost(); return renewed; }
async function registerItems(db, urls, priority, now, lease) { for (const group of chunks(urls, 25)) { const placeholders = group.map(() => "(?, ?, 'pending', ?, ?)").join(","); await db.prepare(`INSERT OR IGNORE INTO smn_cap_items (cap_url,first_seen_at,processing_status,priority,updated_at) SELECT column1,column2,column3,column4,column5 FROM (VALUES ${placeholders}) WHERE ${LEASE_GUARD}`).bind(...group.flatMap((url) => [url, now, priority ? 1 : 0, now]),lease.owner,lease.fence).run(); } }
function shouldDiscover(current, now) { return !current?.feed_url || !current.discovery_checked_at || Date.parse(current.discovery_checked_at) + DISCOVERY_INTERVAL_MS <= now || !current.feed_url.includes(`_${new Date(now).getUTCFullYear()}.xml`); }
function nextRetry(attempts, now) { return iso(now + Math.min(60, 5 * 2 ** Math.min(attempts, 4)) * 60000); }
async function persistResult(db, result, now, lease, cooldown = null) {
  const stamp=iso(now), statements=[];
  if (!result.ok) {
    statements.push(db.prepare(`UPDATE smn_cap_items SET processing_status='retry',attempts=attempts+1,next_retry_at=?,last_error=?,updated_at=? WHERE cap_url=? AND ${LEASE_GUARD}`).bind(nextRetry(result.item.attempts || 0,now),result.error,stamp,result.item.cap_url,lease.owner,lease.fence));
    if (cooldown) statements.push(db.prepare(`UPDATE smn_ingestion_state SET next_retry_at=?,last_error_code='SMN 429',updated_at=? WHERE id=1 AND ${LEASE_GUARD}`).bind(cooldown,stamp,lease.owner,lease.fence));
  } else {
    const cap=result.cap;
    statements.push(db.prepare(`UPDATE smn_cap_items SET cap_identifier=?,msg_type=?,references_text=?,sent_at=?,onset_at=?,expires_at=?,applicable_to_ituzaingo=?,public_payload_json=?,processing_status='success',attempts=attempts+1,next_retry_at=NULL,last_error=NULL,processed_at=?,updated_at=? WHERE cap_url=? AND ${LEASE_GUARD}`).bind(cap.identifier,cap.msgType,cap.refs.join(","),cap.sentAt,cap.onsetAt,cap.expiresAt,cap.applicable?1:0,JSON.stringify(cap.payload),stamp,stamp,cap.capUrl,lease.owner,lease.fence));
    if (cap.identifier && ["Update","Cancel"].includes(cap.msgType)) for (const referenced of cap.refs) statements.push(db.prepare(`INSERT OR IGNORE INTO smn_cap_references(source_identifier,referenced_identifier,relation_type,created_at) SELECT ?,?,?,? WHERE ${LEASE_GUARD} AND EXISTS (SELECT 1 FROM smn_cap_items WHERE cap_url=? AND cap_identifier=? AND processing_status='success')`).bind(cap.identifier,referenced,cap.msgType.toUpperCase(),stamp,lease.owner,lease.fence,cap.capUrl,cap.identifier));
    if (result.item.quarantined) statements.push(db.prepare(`UPDATE smn_cap_quarantine SET released_at=? WHERE cap_url=? AND released_at IS NULL AND (reconsider_after IS NULL OR reconsider_after<>'9999-12-31T23:59:59.999Z') AND ${LEASE_GUARD}`).bind(stamp,cap.capUrl,lease.owner,lease.fence));
  }
  // A failing NOT NULL constraint aborts the whole D1 batch if the lease
  // expired between the CAP update and any reference/cooldown statement.
  statements.push(db.prepare("UPDATE smn_ingestion_state SET lease_fence=CASE WHEN lease_owner=? AND lease_fence=? AND lease_until>strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN lease_fence ELSE NULL END WHERE id=1").bind(lease.owner,lease.fence));
  const results=await db.batch(statements);
  if (Number(results[0]?.meta?.changes || 0)!==1) throw leaseLost();
}
export async function ingestSmnAlerts(env, { now = Date.now(), fetcher = fetch } = {}) {
  const db = env.HISTORY_DB;
  let lease = await startLease(db, iso());
  if (!lease) return { status: "locked" };
  const nowIso = iso(now), started = Date.now();
  const lost = (error) => error?.code === "SMN_LEASE_LOST" || error?.message === "SMN_LEASE_LOST";
  async function originRequest(url, operation, resetOnSuccess) {
    const origin = new URL(url).hostname;
    const control = await readOriginControl(db, origin, now);
    if (control.blocked) { const error = new Error("SMN_ORIGIN_COOLDOWN"); error.code = "SMN_ORIGIN_COOLDOWN"; error.retryAt = control.retryAfter; throw error; }
    try {
      const value = await operation();
      lease = await ensureLease(db, lease);
      if (resetOnSuccess) await recordOriginSuccess(db, origin, now, lease);
      return value;
    } catch (error) {
      if (lost(error)) throw leaseLost();
      lease = await ensureLease(db, lease);
      // Retry-After starts at the provider response, not the cron start.
      error.originRetryAt = await recordOriginFailure(db, origin, { retryAfter: error.status === 429 ? error.retryAfter : null, now: Math.max(now, Date.now()), lease });
      throw error;
    }
  }
  try {
    let current = await state(db), feedUrl = current.feed_url || FALLBACK_FEED;
    if (current?.next_retry_at && Date.parse(current.next_retry_at) > now) return { status: "cooldown", nextRetryAt: current.next_retry_at };
    if (shouldDiscover(current, now)) {
      try {
        feedUrl = await originRequest(INDEX_URL, () => discoverFeed(fetcher), true);
        await saveState(db, { feed_url: feedUrl, discovery_checked_at: nowIso, updated_at: nowIso }, lease);
      } catch (error) {
        if (lost(error)) throw leaseLost();
        if (error.code !== "SMN_ORIGIN_COOLDOWN") {
          await saveState(db, { discovery_checked_at: nowIso, updated_at: nowIso }, lease);
          console.warn("[smn] discovery failed; using persisted feed", error?.message || String(error));
        }
      }
    }
    const rss = await originRequest(feedUrl, () => fetchText(safeUrl(feedUrl), CAP_TIMEOUT_MS, fetcher), false);
    const urls = rssIdentities(rss);
    if (!urls.length) throw new Error("RSS SMN sin items válidos");
    current = await state(db);
    await registerItems(db, urls, Boolean(current.bootstrap_completed), nowIso, lease);
    await saveState(db, { feed_fetched_at: nowIso, last_success_at: nowIso, next_retry_at: null, scan_generation: Number(current.scan_generation || 0) + 1, last_error_code: null, updated_at: nowIso }, lease);

    const eligible = "i.processing_status IN ('pending','retry') AND (i.next_retry_at IS NULL OR i.next_retry_at <= ?)";
    const active = "i.is_quarantined=0";
    const [recent, oldest, quarantined] = await Promise.all([
      db.prepare("SELECT i.cap_url,i.attempts FROM smn_cap_items i INDEXED BY idx_smn_cap_queue_recent_eligible WHERE " + eligible + " AND " + active + " ORDER BY i.first_seen_at DESC,i.cap_url ASC LIMIT 4").bind(nowIso).all(),
      db.prepare("SELECT i.cap_url,i.attempts FROM smn_cap_items i INDEXED BY idx_smn_cap_queue_oldest_eligible WHERE " + eligible + " AND " + active + " ORDER BY i.first_seen_at ASC,i.cap_url ASC LIMIT 8").bind(nowIso).all(),
      db.prepare("SELECT i.cap_url,i.attempts,1 AS quarantined FROM smn_cap_quarantine q INDEXED BY idx_smn_cap_quarantine_operational JOIN smn_cap_items i ON i.cap_url=q.cap_url WHERE q.released_at IS NULL AND q.reconsider_after IS NOT NULL AND q.reconsider_after<>'9999-12-31T23:59:59.999Z' AND q.reconsider_after<=? AND " + eligible + " ORDER BY q.quarantined_at ASC,q.cap_url ASC LIMIT 1").bind(nowIso,nowIso).all()
    ]);
    const selected = [], seen = new Set();
    const add = (rows, limit) => { for (const item of rows) { if (selected.length >= limit) break; if (!seen.has(item.cap_url)) { seen.add(item.cap_url); selected.push(item); } } };
    add(recent.results || [], 4);
    add(oldest.results || [], quarantined.results?.length ? 7 : 8);
    add(quarantined.results || [], 8);
    add(recent.results || [], 8);
    const results = [];
    for (const item of selected) {
      let result;
      try {
        const text = await originRequest(item.cap_url, () => fetchText(safeUrl(item.cap_url), CAP_TIMEOUT_MS, fetcher), false);
        result = { ok: true, item, cap: normalizeCap(item.cap_url, text, now) };
      } catch (error) {
        if (lost(error)) throw leaseLost();
        if (error.code === "SMN_ORIGIN_COOLDOWN") return { status: "cooldown", nextRetryAt: error.retryAt, processed: results.length };
        result = { ok: false, item, error: String(error?.message || error) };
        const retryAt = error.status === 429 ? error.originRetryAt : null;
        await persistResult(db, result, now, lease, retryAt);
        results.push(result);
        return { status: error.status === 429 ? "cooldown" : "origin_error", nextRetryAt: error.originRetryAt, processed: results.length };
      }
      await persistResult(db, result, now, lease);
      results.push(result);
    }
    await recordOriginSuccess(db, new URL(feedUrl).hostname, now, lease);
    const pending = await db.prepare("SELECT EXISTS(SELECT 1 FROM smn_cap_items WHERE processing_status IN ('pending','retry')) AS pending").first();
    if (!pending?.pending) await saveState(db, { bootstrap_completed: 1, last_complete_scan_at: iso(now), updated_at: iso(now) }, lease);
    console.log(JSON.stringify({ event: "smn_ingestion", discovered: urls.length, selected: selected.length, historical: results.filter((r) => r.item.quarantined).length, processed: results.filter((r) => r.ok).length, backlogRemaining: Boolean(pending?.pending), durationMs: Date.now() - started }));
    return { status: "ok", discovered: urls.length, processed: results.length, pending: Boolean(pending?.pending) };
  } catch (error) {
    if (lost(error)) return { status: "lease_lost" };
    if (error.code === "SMN_ORIGIN_COOLDOWN") return { status: "cooldown", nextRetryAt: error.retryAt };
    try {
      lease = await ensureLease(db, lease);
      await saveState(db, { last_error_code: String(error?.message || error).slice(0,180), ...(error.status === 429 ? { next_retry_at: error.originRetryAt || iso(now + smnCooldownMs(error.retryAfter,0,now)) } : {}), updated_at: nowIso }, lease);
    } catch (leaseError) { if (lost(leaseError)) return { status: "lease_lost" }; throw leaseError; }
    console.error("[smn] RSS failed", error?.message || String(error));
    return { status: "rss_failed" };
  } finally {
    await releaseSmnLease(db, lease, iso());
  }
}
export const SMN_FRESHNESS_MS = 25 * 60 * 1000;
export function smnAvailability(ingestion, now = Date.now()) { const lastHttpSuccess = Date.parse(ingestion?.last_http_success_at || ingestion?.last_success_at || ""); if (!Number.isFinite(lastHttpSuccess)) return "unavailable"; if ((ingestion?.next_retry_at && Date.parse(ingestion.next_retry_at) > now) || (ingestion?.origin_retry_at && Date.parse(ingestion.origin_retry_at) > now)) return "stale"; return now - lastHttpSuccess <= SMN_FRESHNESS_MS ? "available" : "stale"; }
export function smnCoverage(ingestion) { if (["verified", "partial", "stale", "unavailable"].includes(ingestion?.coverage_status)) return { status: ingestion.coverage_status, verifiedAt: ingestion.coverage_status === "verified" ? ingestion.coverage_verified_at || null : null }; const lastSuccess = Date.parse(ingestion?.last_success_at || ""), verifiedAt = Date.parse(ingestion?.coverage_verified_at || ""); return Number.isFinite(lastSuccess) && Number.isFinite(verifiedAt) && verifiedAt >= lastSuccess ? { status: "verified", verifiedAt: ingestion.coverage_verified_at } : { status: "partial", verifiedAt: null }; }
export async function alertsResponse(database, now = Date.now()) {
  const key = new Request("https://meteoituzaingo.internal/api/alerts"), hit = await caches.default.match(key);
  if (hit) return hit;
  const stamp = iso(now);
  const [items, ingestion] = await Promise.all([
    database.prepare("SELECT public_payload_json FROM smn_cap_items item WHERE item.processing_status='success' AND item.applicable_to_ituzaingo=1 AND item.msg_type!='Cancel' AND datetime(item.expires_at) > datetime(?) AND NOT EXISTS (SELECT 1 FROM smn_cap_quarantine q WHERE q.cap_url=item.cap_url AND q.released_at IS NULL) AND NOT EXISTS (SELECT 1 FROM smn_cap_references relation JOIN smn_cap_items successor ON successor.cap_identifier=relation.source_identifier AND successor.processing_status='success' WHERE (relation.referenced_identifier=item.cap_identifier OR item.cap_identifier LIKE relation.referenced_identifier || '.%') AND relation.relation_type IN ('UPDATE','CANCEL') AND NOT EXISTS (SELECT 1 FROM smn_cap_quarantine q2 WHERE q2.cap_url=successor.cap_url AND q2.released_at IS NULL)) ORDER BY datetime(item.expires_at) ASC").bind(stamp).all(),
    database.prepare(`SELECT last_success_at,last_http_success_at,last_index_revalidated_at,last_index_changed_at,
      last_cap_discovered_at,last_cap_processed_at,last_cycle_success_at,last_complete_scan_at,next_retry_at,
      coverage_status,coverage_verified_at,last_error_code,feed_url,
      (SELECT retry_after FROM smn_origin_control WHERE origin='ssl.smn.gob.ar') AS origin_retry_at,
      (SELECT operational_pending FROM smn_v2_operational_metrics WHERE id=1) AS operational_pending
      FROM smn_ingestion_state WHERE id=1`).first()
  ]);
  const alerts = items.results.flatMap((item) => { try { return JSON.parse(item.public_payload_json || "[]"); } catch { return []; } });
  const sourceStatus = smnAvailability(ingestion, now), coverage = smnCoverage(ingestion);
  const cooldownUntil = ingestion?.origin_retry_at || ingestion?.next_retry_at || null;
  const ingestionStatus = cooldownUntil && Date.parse(cooldownUntil) > now ? "cooldown" : ingestion?.last_error_code ? "degraded" : "healthy";
  const freshness = Number.isFinite(Date.parse(ingestion?.last_index_revalidated_at || "")) && now - Date.parse(ingestion.last_index_revalidated_at) <= SMN_FRESHNESS_MS ? "fresh" : "stale";
  const contentAgeMs = Number.isFinite(Date.parse(ingestion?.last_index_changed_at || "")) ? Math.max(0, now - Date.parse(ingestion.last_index_changed_at)) : null;
  const body = {
    ok: true, updatedAt: ingestion?.last_success_at || null, sourceStatus, coverage,
    location: "Ituzaing\u00f3, Buenos Aires", alerts,
    source: {
      name: "Servicio Meteorol\u00f3gico Nacional (SMN)", url: "https://ws2.smn.gob.ar/alertas",
      status: sourceStatus, connectivity: sourceStatus, freshness, ingestionStatus,
      lastSuccessAt: ingestion?.last_success_at || null, lastHttpSuccessAt: ingestion?.last_http_success_at || null,
      lastIndexRevalidatedAt: ingestion?.last_index_revalidated_at || null,
      lastIndexChangedAt: ingestion?.last_index_changed_at || null,
      indexContentAgeMs: contentAgeMs,
      indexContentStatus: contentAgeMs !== null && contentAgeMs <= 24 * 60 * 60 * 1000 ? "recent" : "unchanged_old",
      lastCapDiscoveredAt: ingestion?.last_cap_discovered_at || null,
      lastCapProcessedAt: ingestion?.last_cap_processed_at || null,
      lastErrorCode: ingestion?.last_error_code || null,
      operationalPending: Number(ingestion?.operational_pending || 0),
      coverage: coverage.status === "verified" ? "verified" : "unverified", cooldownUntil
    },
    feed: ingestion?.feed_url || null
  };
  const response = new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": `public, max-age=${TTL}` } });
  await caches.default.put(key, response.clone());
  return response;
}
