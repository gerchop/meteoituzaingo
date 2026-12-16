const REAL_STATUSES = new Set(["Actual"]);
const PUBLIC_SCOPES = new Set(["Public"]);
const MESSAGE_TYPES = new Set(["Alert", "Update", "Cancel"]);
const TERMINAL_HTTP = new Set([401, 403]);
export const SMN_V2_MAX_DOCUMENTS = 8;
export const SMN_V2_TIMEOUT_MS = 8000;
export const SMN_V2_INDEX_REVALIDATION_MAX_AGE_MS = 30 * 60 * 1000;
export const SMN_V2_UNVERIFIABLE_MAX_AGE_MS = 72 * 60 * 60 * 1000;
export const SMN_V2_POINT = Object.freeze({ lat: -34.655, lon: -58.667 });
const PERMANENT_DOCUMENT_ERRORS = new Set(["http_401", "http_403", "http_404", "unsafe_xml", "invalid_identity", "missing_status", "missing_scope", "missing_references"]);

const iso = (value = Date.now()) => new Date(value).toISOString();
const text = (value) => typeof value === "string" ? value.trim() : "";

function decodeXml(value) {
  return value.replace(/&#x([0-9a-f]+);|&#(\d+);|&amp;|&lt;|&gt;|&quot;|&apos;/gi, (match, hex, dec) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number(dec));
    return ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[match] || match;
  });
}

function values(source, tag) {
  const found = [];
  const expression = new RegExp(`<(?:(?:[\\w.-]+):)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${tag}>`, "gi");
  for (const match of source.matchAll(expression)) found.push(decodeXml(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim());
  return found;
}

function blocks(source, tag) {
  const expression = new RegExp(`<(?:(?:[\\w.-]+):)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${tag}>`, "gi");
  return [...source.matchAll(expression)].map((match) => match[1]);
}

export function parseRetryAfter(value, now = Date.now()) {
  if (!text(value)) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim()) * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed - now) : null;
}

export function createSourceAdapter({ id, kind, url, enabled = false, accredited = false, completeIndex = false, parseIndex = null, auth = "unknown" }) {
  if (!id || !kind || !url) throw new Error("SMN_V2_SOURCE_CONFIGURATION_INVALID");
  return Object.freeze({ id, kind, url, enabled: enabled === true, accredited: accredited === true, completeIndex: completeIndex === true, parseIndex, auth });
}

export const sourceAdapters = Object.freeze({
  warning: createSourceAdapter({ id: "smn-warning", kind: "warning-api", url: "https://api-test.smn.gob.ar/v1", auth: "api-token" }),
  wmoCap: createSourceAdapter({ id: "smn-wmo-cap", kind: "cap-index", url: "https://ssl.smn.gob.ar/CAP/AR.php", auth: "undetermined" }),
  annualRss: createSourceAdapter({ id: "smn-rss-annual", kind: "rss", url: "https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_2026.xml", auth: "none", parseIndex: (xml) => parseRssIndex(xml, { complete: false }) }),
  stableRss: createSourceAdapter({ id: "smn-rss-stable", kind: "rss", url: "https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo.xml", auth: "none", parseIndex: (xml) => parseRssIndex(xml, { complete: false }) })
});

export function parseRssIndex(xml, { complete = false } = {}) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("SMN_V2_XML_UNSAFE");
  if (!/<(?:(?:[\w.-]+):)?rss(?:\s[^>]*)?>/i.test(xml) || !/<(?:(?:[\w.-]+):)?channel(?:\s[^>]*)?>/i.test(xml)) throw new Error("SMN_V2_RSS_INVALID");
  const itemBlocks = blocks(xml, "item");
  // An official RSS channel with no items means that SMN currently publishes
  // no alerts. It is a valid, successfully fetched index, not a source error.
  if (!itemBlocks.length) return { complete, candidates: [] };
  const items = itemBlocks.map((item, position) => ({
    url: text(values(item, "guid")[0] || values(item, "link")[0]),
    identifier: text(values(item, "identifier")[0]) || null,
    sent: text(values(item, "pubDate")[0]) || null,
    title: text(values(item, "title")[0]) || null,
    position
  })).filter((item) => /^https:\/\//.test(item.url));
  if (!items.length) throw new Error("SMN_V2_RSS_NO_VALID_ITEMS");
  return { complete, candidates: items };
}

export function candidateIdentity(candidate) {
  const raw = text(candidate?.url);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    return url.href;
  } catch {
    return null;
  }
}

export function classifyCandidate(candidate, now = Date.now()) {
  const type = text(candidate.msgType);
  if (type === "Cancel") return "cancel";
  if (type === "Update") return "update";
  const expires = Date.parse(candidate.expires || "");
  const onset = Date.parse(candidate.onset || candidate.effective || "");
  if (Number.isFinite(expires) && expires <= now) return "historical";
  if (Number.isFinite(onset) && onset > now) return "future";
  if (Number.isFinite(expires) && expires > now) return "active";
  return "unknown";
}

function distributed(items, limit, offset = 0) {
  if (items.length <= limit) return [...items];
  if (limit === 1) return [items[offset % items.length]];
  return Array.from({ length: limit }, (_, index) => items[(Math.round(index * (items.length - 1) / (limit - 1)) + offset) % items.length]);
}

export function selectCandidates(candidates, {
  known = new Set(), limit = SMN_V2_MAX_DOCUMENTS, generation = 0, historicalEnabled = false
} = {}) {
  const unique = [];
  const seen = new Set();
  for (const candidate of candidates || []) {
    const identity = candidateIdentity(candidate);
    if (!identity || known.has(identity) || seen.has(identity)) continue;
    seen.add(identity); unique.push({ ...candidate, url: identity, identity, class: classifyCandidate(candidate) });
  }
  const geographicallyExcluded = unique.filter((item) => item.geographic?.exclude === true);
  const relevant = unique.filter((item) => item.class !== "historical" && item.geographic?.exclude !== true);
  const historical = historicalEnabled ? unique.filter((item) => item.class === "historical") : [];
  const geoRank = (item) => item.geographic?.class === "local_accredited" ? 0 : item.geographic?.class === "local_probable" ? 1 : 2;
  const ranked = ["cancel", "update", "active", "future"].flatMap((kind) => relevant.filter((item) => item.class === kind).sort((a, b) => geoRank(a) - geoRank(b)));
  const unknown = relevant.filter((item) => item.class === "unknown");
  const geographicallyPrioritizedUnknown = unknown.filter((item) => geoRank(item) < 2).sort((a, b) => geoRank(a) - geoRank(b));
  const geographicallyUnknown = unknown.filter((item) => geoRank(item) === 2);
  const selected = ranked.slice(0, limit);
  if (selected.length < limit) selected.push(...geographicallyPrioritizedUnknown.slice(0, limit - selected.length));
  if (selected.length < limit) selected.push(...distributed(geographicallyUnknown, limit - selected.length, generation));
  if (selected.length < limit) selected.push(...historical.slice(0, limit - selected.length));
  return {
    selected,
    relevantPending: Math.max(0, relevant.length - selected.filter((item) => item.class !== "historical").length),
    historicalDeferred: historicalEnabled ? Math.max(0, historical.length - selected.filter((item) => item.class === "historical").length) : unique.filter((item) => item.class === "historical").length,
    duplicatesAvoided: (candidates || []).length - unique.length,
    geographicallyExcluded: geographicallyExcluded.length,
    geographicallyUnknown: relevant.filter((item) => (item.geographic?.class || "unknown") === "unknown").length
  };
}

function responseMetadata(response) {
  return {
    status: response.status,
    date: response.headers.get("Date"),
    retryAfter: response.headers.get("Retry-After"),
    etag: response.headers.get("ETag"),
    lastModified: response.headers.get("Last-Modified"),
    cacheControl: response.headers.get("Cache-Control")
  };
}

export async function requestOfficialResource(resource, {
  fetcher = fetch, cache = {}, now = Date.now(), timeoutMs = SMN_V2_TIMEOUT_MS, logger = () => {}
} = {}) {
  const started = performance.now();
  const headers = new Headers({ Accept: resource.accept || "application/xml,text/xml,application/rss+xml,application/json;q=0.9,*/*;q=0.1" });
  if (cache.etag) headers.set("If-None-Match", cache.etag);
  if (cache.lastModified) headers.set("If-Modified-Since", cache.lastModified);
  let response;
  try {
    response = await fetcher(resource.url, { method: "GET", headers, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const event = { event: "smn_v2_http", resourceClass: resource.class, hostname: new URL(resource.url).hostname, outcome: error?.name === "TimeoutError" ? "timeout" : "network_error", durationMs: Math.round(performance.now() - started) };
    logger(event); return { ok: false, stopOrigin: true, error: event.outcome, telemetry: event };
  }
  const metadata = responseMetadata(response);
  const base = { event: "smn_v2_http", resourceClass: resource.class, hostname: new URL(resource.url).hostname, status: response.status, durationMs: Math.round(performance.now() - started), ...metadata };
  if (response.status === 304) { logger({ ...base, outcome: "not_modified" }); return { ok: true, notModified: true, metadata }; }
  if (response.status === 429) {
    const retryMs = parseRetryAfter(metadata.retryAfter, now);
    const telemetry = { ...base, outcome: "rate_limited", cooldownScope: resource.rateLimitScope || "origin", retryAt: iso(now + (retryMs ?? 5 * 60 * 1000)) };
    logger(telemetry); return { ok: false, stopOrigin: true, error: "http_429", telemetry, metadata: { ...metadata, retryAt: telemetry.retryAt } };
  }
  if (response.status === 503) { logger({ ...base, outcome: "unavailable", cooldownScope: "origin" }); return { ok: false, stopOrigin: true, error: "http_503", telemetry: base, metadata }; }
  if (response.status === 404) { logger({ ...base, outcome: "missing_document", cooldownScope: "resource" }); return { ok: false, stopOrigin: false, error: "http_404", telemetry: base, metadata }; }
  if (TERMINAL_HTTP.has(response.status)) { logger({ ...base, outcome: "authorization_error" }); return { ok: false, stopOrigin: true, error: `http_${response.status}`, telemetry: base, metadata }; }
  if (!response.ok) { logger({ ...base, outcome: "http_error" }); return { ok: false, stopOrigin: response.status >= 500, error: `http_${response.status}`, telemetry: base, metadata }; }
  const body = await response.text();
  logger({ ...base, outcome: "downloaded" });
  return { ok: true, body, metadata };
}

function parsePolygon(raw) {
  const points = text(raw).split(/\s+/).map((pair) => pair.split(",").map(Number)).filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)).map(([lat, lon]) => ({ lat, lon }));
  return points.length >= 3 ? points : null;
}

function orientation(a, b, c) { return Math.sign((b.lon - a.lon) * (c.lat - a.lat) - (b.lat - a.lat) * (c.lon - a.lon)); }
function onSegment(a, b, p) { return orientation(a, b, p) === 0 && p.lat >= Math.min(a.lat, b.lat) && p.lat <= Math.max(a.lat, b.lat) && p.lon >= Math.min(a.lon, b.lon) && p.lon <= Math.max(a.lon, b.lon); }
function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c), o2 = orientation(a, b, d), o3 = orientation(c, d, a), o4 = orientation(c, d, b);
  return o1 !== o2 && o3 !== o4 || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    if (onSegment(polygon[j], polygon[i], point)) return true;
    if ((polygon[i].lat > point.lat) !== (polygon[j].lat > point.lat) && point.lon < (polygon[j].lon - polygon[i].lon) * (point.lat - polygon[i].lat) / (polygon[j].lat - polygon[i].lat) + polygon[i].lon) inside = !inside;
  }
  return inside;
}

export function polygonsIntersect(left, right) {
  if (left.some((point) => pointInPolygon(point, right)) || right.some((point) => pointInPolygon(point, left))) return true;
  for (let i = 0; i < left.length; i++) for (let j = 0; j < right.length; j++) if (segmentsIntersect(left[i], left[(i + 1) % left.length], right[j], right[(j + 1) % right.length])) return true;
  return false;
}

export function validateCap(xml, { now = Date.now(), location = SMN_V2_POINT, administrativeBoundary = null } = {}) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, reason: "unsafe_xml" };
  const status = text(values(xml, "status")[0]);
  const scope = text(values(xml, "scope")[0]);
  const msgType = text(values(xml, "msgType")[0]);
  const sender = text(values(xml, "sender")[0]);
  const identifier = text(values(xml, "identifier")[0]);
  const sent = text(values(xml, "sent")[0]);
  if (!REAL_STATUSES.has(status)) return { ok: false, reason: status ? `non_public_status_${status.toLowerCase()}` : "missing_status" };
  if (!PUBLIC_SCOPES.has(scope)) return { ok: false, reason: scope ? `non_public_scope_${scope.toLowerCase()}` : "missing_scope" };
  if (!MESSAGE_TYPES.has(msgType) || !sender || !identifier || !Number.isFinite(Date.parse(sent))) return { ok: false, reason: "invalid_identity" };
  const refs = [...new Set((values(xml, "references")[0] || "").match(/urn:oid:[^,\s]+/g) || [])];
  if (["Update", "Cancel"].includes(msgType) && !refs.length) return { ok: false, reason: "missing_references" };
  const administrativePolygons = !administrativeBoundary ? [] : Array.isArray(administrativeBoundary[0]) ? administrativeBoundary : [administrativeBoundary];
  const infos = msgType === "Cancel" ? [] : blocks(xml, "info").map((info) => {
    const effective = text(values(info, "effective")[0]) || null;
    const onset = text(values(info, "onset")[0]) || effective;
    const expires = text(values(info, "expires")[0]) || null;
    const onsetTime = onset ? Date.parse(onset) : Date.parse(sent);
    const expiresTime = Date.parse(expires || "");
    if (!Number.isFinite(onsetTime) || !Number.isFinite(expiresTime) || expiresTime <= onsetTime || expiresTime <= now) return null;
    const polygons = blocks(info, "area").flatMap((area) => values(area, "polygon")).map(parsePolygon).filter(Boolean);
    const pointMatch = polygons.some((polygon) => pointInPolygon(location, polygon));
    const boundaryMatch = administrativePolygons.some((boundary) => polygons.some((polygon) => polygonsIntersect(polygon, boundary)));
    if (!pointMatch && !boundaryMatch) return null;
    return {
      event: text(values(info, "event")[0]) || "Alerta meteorológica",
      headline: text(values(info, "headline")[0]) || null,
      description: text(values(info, "description")[0]) || null,
      instruction: text(values(info, "instruction")[0]) || null,
      effective, onset, expires,
      severity: text(values(info, "severity")[0]) || null,
      urgency: text(values(info, "urgency")[0]) || null,
      certainty: text(values(info, "certainty")[0]) || null,
      future: onsetTime > now,
      geographicEvidence: boundaryMatch ? "boundary_intersection" : "configured_point"
    };
  }).filter(Boolean);
  return { ok: true, sender, identifier, sent, msgType, references: refs, applicable: infos.length > 0, infos, identity: `${sender}\u0000${identifier}\u0000${sent}`, geography: administrativePolygons.length ? "boundary" : "point_only" };
}

export function assessCoverage({ indexComplete, indexFresh, relevantPending, relevantFailed, geography, relationsComplete, sourceAvailable }) {
  if (!sourceAvailable) return { status: "unavailable", verifiedAt: null };
  if (!indexFresh) return { status: "stale", verifiedAt: null };
  const verified = indexComplete === true && relevantPending === 0 && relevantFailed === 0 && geography === "boundary" && relationsComplete === true;
  return { status: verified ? "verified" : "partial", verifiedAt: verified ? iso() : null };
}

export function indexFreshness({ revalidatedAt, now = Date.now(), maxAgeMs = SMN_V2_INDEX_REVALIDATION_MAX_AGE_MS } = {}) {
  const checked = Date.parse(revalidatedAt || "");
  return Number.isFinite(checked) && now - checked <= maxAgeMs;
}

export async function runSmnV2Cycle({ adapter, fetcher = fetch, store, now = Date.now(), limit = SMN_V2_MAX_DOCUMENTS, logger = () => {}, administrativeBoundary = null, classifyGeography = null }) {
  if (!adapter?.enabled) return { status: "disabled", source: adapter?.id || null };
  if (typeof adapter.parseIndex !== "function") return { status: "contract_pending", source: adapter.id };
  const indexCache = await store.getHttpCache(adapter.url);
  const indexResponse = await requestOfficialResource({ url: adapter.url, class: "index", rateLimitScope: "origin" }, { fetcher, cache: indexCache || {}, now, logger });
  if (!indexResponse.ok) return { status: indexResponse.error, processed: 0, httpSuccessful: false, originFailure: indexResponse.stopOrigin ? { error: indexResponse.error, metadata: indexResponse.metadata || null } : null };
  if (indexResponse.notModified && !store.getLastIndex) return { status: "partial", reason: "not_modified_without_durable_index", processed: 0 };
  const index = indexResponse.notModified ? await store.getLastIndex(adapter.id) : adapter.parseIndex(indexResponse.body);
  if (!index || !Array.isArray(index.candidates)) return { status: "partial", reason: "missing_durable_index", processed: 0, httpSuccessful: true, indexRevalidated: true };
  if (classifyGeography) index.candidates = await classifyGeography(index.candidates);
  if (!indexResponse.notModified) await store.rememberIndex(adapter.id, index, indexResponse.metadata);
  const revalidatedAt = iso(now);
  const fresh = indexFreshness({ revalidatedAt, now });
  const contentUpdatedAt = indexResponse.notModified ? indexCache?.contentUpdatedAt || null : revalidatedAt;
  const contentAgeMs = Number.isFinite(Date.parse(contentUpdatedAt || "")) ? Math.max(0, now - Date.parse(contentUpdatedAt)) : null;
  const contentOld = contentAgeMs === null || contentAgeMs > 24 * 60 * 60 * 1000;
  let discardedAbsent = 0;
  // A non-empty, successfully revalidated RSS can prove that a previously
  // failed operational document is no longer advertised. Empty/inaccessible
  // indexes never trigger absence disposal.
  if (fresh && index.candidates.length > 0 && store.discardMissingRetries) discardedAbsent = await store.discardMissingRetries(index.candidates);
  const known = await store.knownIdentities(index.candidates.map(candidateIdentity).filter(Boolean));
  const selection = selectCandidates(index.candidates, { known, limit, generation: await store.nextGeneration(adapter.id), historicalEnabled: false });
  const quarantine = store.filterProcessableCandidates ? await store.filterProcessableCandidates(selection.selected) : { processable: selection.selected, quarantined: [] };
  if (quarantine.quarantined.length) logger({ event: "smn_v2_quarantine_collision", count: quarantine.quarantined.length, action: "skipped" });
  const states = store.candidateStates ? await store.candidateStates(quarantine.processable) : new Map();
  const metrics = { new_discovered: 0, first_attempt_success: 0, retry_required: 0, retry_success: 0, retry_failed: 0, discarded_absent: discardedAbsent, discarded_permanent: 0, discarded_exhausted: 0 };
  const eligible = [];
  let retryDeferred = 0;
  let newlyDiscovered = 0;
  for (const candidate of quarantine.processable) {
    const state = states.get(candidate.url);
    if (!state) { newlyDiscovered += 1; metrics.new_discovered += 1; eligible.push({ ...candidate, attemptKind: "initial" }); continue; }
    if (state.processing_status !== "retry") continue;
    if (Number(state.attempts || 0) >= 2) {
      if (store.discardCandidate && (await store.discardCandidate(candidate, "attempts_exhausted")).discarded) metrics.discarded_exhausted += 1;
      continue;
    }
    if (!state.next_retry_at) {
      if (store.scheduleLegacyRetry) await store.scheduleLegacyRetry(candidate);
      retryDeferred += 1;
      continue;
    }
    if (Date.parse(state.next_retry_at) > now) { retryDeferred += 1; continue; }
    eligible.push({ ...candidate, attemptKind: "retry" });
  }
  const results = [];
  let originFailure = null;
  for (const candidate of eligible) {
    if (store.isProcessableCandidate && !await store.isProcessableCandidate(candidate)) { logger({ event: "smn_v2_quarantine_collision", count: 1, action: "skipped_before_download" }); continue; }
    const response = await requestOfficialResource({ url: candidate.url, class: "cap-document", rateLimitScope: "origin" }, { fetcher, cache: await store.getHttpCache(candidate.url) || {}, now, logger });
    if (!response.ok) {
      const failure = await store.recordFailure(candidate, response.error, response.metadata || null, {
        permanent: PERMANENT_DOCUMENT_ERRORS.has(response.error), retryAt: response.metadata?.retryAt || null
      });
      if (failure?.skipped === "quarantined") { logger({ event: "smn_v2_quarantine_collision", count: 1, action: "skipped_failure_write" }); continue; }
      results.push({ identity: candidate.identity, ok: false, error: response.error, terminal: Boolean(failure?.terminal), attemptKind: candidate.attemptKind });
      if (failure?.terminal) {
        if (candidate.attemptKind === "retry") metrics.retry_failed += 1;
        metrics[PERMANENT_DOCUMENT_ERRORS.has(response.error) ? "discarded_permanent" : "discarded_exhausted"] += 1;
      } else metrics.retry_required += 1;
      if (response.stopOrigin) { originFailure = { error: response.error, metadata: response.metadata || null }; break; }
      continue;
    }
    if (response.notModified) { results.push({ identity: candidate.identity, ok: true, unchanged: true }); continue; }
    const cap = validateCap(response.body, { now, administrativeBoundary });
    if (!cap.ok) { const failure = await store.recordFailure(candidate, cap.reason, response.metadata, { permanent: true }); if (failure?.skipped === "quarantined") continue; if (candidate.attemptKind === "retry") metrics.retry_failed += 1; metrics.discarded_permanent += 1; results.push({ identity: candidate.identity, ok: false, error: cap.reason, terminal: true, attemptKind: candidate.attemptKind }); continue; }
    const persisted = await store.persistCap(candidate, cap, response.metadata);
    if (persisted?.skipped === "quarantined") { logger({ event: "smn_v2_quarantine_collision", count: 1, action: "skipped_persist" }); continue; }
    metrics[candidate.attemptKind === "retry" ? "retry_success" : "first_attempt_success"] += 1;
    results.push({ identity: cap.identity, ok: true, applicable: cap.applicable, msgType: cap.msgType, attemptKind: candidate.attemptKind });
  }
  const durablePending = store.operationalPendingCount ? await store.operationalPendingCount() : 0;
  metrics.operational_pending = durablePending;
  if (store.incrementMetrics) await store.incrementMetrics(metrics);
  const pending = selection.relevantPending + retryDeferred + durablePending;
  const coverage = assessCoverage({ indexComplete: index.complete === true && adapter.completeIndex, indexFresh: fresh, relevantPending: pending, relevantFailed: results.filter((item) => !item.ok).length + discardedAbsent, geography: administrativeBoundary ? "boundary" : "point_only", relationsComplete: await store.relationsComplete(), sourceAvailable: true });
  const status = results.some((item) => !item.ok) ? "partial" : "ok";
  return {
    status, processed: results.filter((item) => item.ok).length, selected: selection.selected.length,
    results, selection, coverage, httpSuccessful: true, indexRevalidated: true,
    indexChanged: !indexResponse.notModified, indexCandidateCount: index.candidates.length,
    indexContentUpdatedAt: contentUpdatedAt, indexContentAgeMs: contentAgeMs, indexContentOld: contentOld,
    discovered: newlyDiscovered, discardedAbsent, retryDeferred, originFailure,
    usefulIngestion: results.some((item) => item.ok && !item.unchanged)
  };
}
