import { parseCapDocument, parseRssSnapshot } from "./smn-v3-cap.js";
import { rssSignature, selectProgressiveCandidates } from "./smn-v3-selection.js";

export const SMN_CAP_INDEX_URL = "https://ssl.smn.gob.ar/CAP/AR.php";
export const SMN_SAT_DISCOVERY_LIMIT = 16;
const MAX_INDEX_BYTES = 2_000_000;
const MAX_CAP_BYTES = 512_000;
const SAT_PATHS = ["/feeds/CAP/xml_generados/", "/feeds/CAP/oladecalor/"];
const text = (value) => typeof value === "string" ? value.trim() : "";

function decodeHtml(value) {
  return text(value).replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export function isOfficialSatUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "ssl.smn.gob.ar"
      && SAT_PATHS.some((prefix) => url.pathname.startsWith(prefix));
  } catch { return false; }
}

export function parseSmnCapIndexHtml(html) {
  if (typeof html !== "string" || html.length > MAX_INDEX_BYTES || /<!ENTITY/i.test(html)) return { ok: false, reason: "invalid_index", candidates: [] };
  const itemBlocks = [...html.matchAll(/<div\s+class=["']item["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi)].map((match) => match[1]);
  const sourceBlocks = itemBlocks.length ? itemBlocks : [html];
  const candidates = [], seen = new Set();
  for (const block of sourceBlocks) for (const match of block.matchAll(/href=["']([^"']+)["']/gi)) {
    const url = decodeHtml(match[1]);
    if (!isOfficialSatUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const title = decodeHtml(block.match(/<div\s+class=["']titulo["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") || null;
    const publishedAt = decodeHtml(block.match(/<div\s+class=["']fecha["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "") || null;
    candidates.push({ url, title, publishedAt, messageTypeHint: null, geographicPriority: /_Llanura_/i.test(new URL(url).pathname) ? "probable" : "unknown" });
  }
  return { ok: true, candidates, empty: candidates.length === 0, authoritativeInventory: false };
}

export function parseSmnCapIndex(payload) {
  if (/<(?:(?:[\w.-]+):)?rss(?:\s|>)/i.test(payload || "")) {
    const rss = parseRssSnapshot(payload);
    return rss.ok ? { ...rss, candidates: rss.candidates.filter((candidate) => isOfficialSatUrl(candidate.url)).map((candidate) => ({ ...candidate, geographicPriority: /_Llanura_/i.test(new URL(candidate.url).pathname) ? "probable" : "unknown" })) } : rss;
  }
  return parseSmnCapIndexHtml(payload);
}

const officialSender = (sender) => ["smn@smn.gob.ar", "smn@smn.gov.ar"].includes(text(sender).toLowerCase());
const relevantInfos = (document) => (document?.infos || []).filter((info) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(info.coverageStatus));
function retryAt(response, now) {
  const value = response.headers?.get?.("retry-after"), seconds = Number(value), date = Date.parse(value || "");
  const target = Number.isFinite(seconds) && seconds >= 0 ? now + Math.max(900, Math.min(seconds, 21600)) * 1000
    : Number.isFinite(date) && date > now ? Math.min(date, now + 21600000) : now + 900000;
  return new Date(target).toISOString();
}
async function boundedText(response, maxBytes) { const raw = await response.text(); return raw.length <= maxBytes ? raw : null; }

export async function discoverApplicableSat({ fetcher = fetch, indexUrl = SMN_CAP_INDEX_URL, states = new Map(), candidateStateLoader, cache = {}, maxDocuments = SMN_SAT_DISCOVERY_LIMIT, timeoutMs = 8000, totalTimeoutMs = 25000, now = Date.now(), signal } = {}) {
  const startedAt = Date.now(), metrics = { requests: 0, redirects: 0, indexBytes: 0, capBytes: 0, candidates: 0, generations: 0, examined: 0, relevant: 0 };
  const totalSignal = AbortSignal.timeout(totalTimeoutMs);
  const requestSignal = () => AbortSignal.any([...(signal ? [signal] : []), totalSignal, AbortSignal.timeout(timeoutMs)]);
  let indexResponse;
  try { indexResponse = await fetcher(indexUrl, { method: "GET", headers: { accept: "text/html,application/rss+xml;q=0.9", ...(cache.etag ? { "if-none-match": cache.etag } : {}), ...(cache.lastModified ? { "if-modified-since": cache.lastModified } : {}) }, signal: requestSignal() }); }
  catch (error) { return { status: error?.name === "TimeoutError" ? "timeout" : "unavailable", documents: [], metrics: { ...metrics, durationMs: Date.now() - startedAt } }; }
  metrics.requests += 1;
  metrics.redirects += indexResponse.redirected ? 1 : 0;
  let parsed;
  if (indexResponse.status === 304) {
    const candidates = Array.isArray(cache.candidates) ? cache.candidates.filter((candidate) => isOfficialSatUrl(candidate?.url)) : [];
    if (!candidates.length) return { status: "not_modified", documents: [], outcomes: [], indexCandidates: [], indexMetadata: { etag: cache.etag || null, lastModified: cache.lastModified || null }, metrics: { ...metrics, durationMs: Date.now() - startedAt } };
    parsed = { ok: true, candidates, authoritativeInventory: false };
  }
  if (indexResponse.status === 429) return { status: "cooldown", retryAt: retryAt(indexResponse, now), documents: [], metrics: { ...metrics, durationMs: Date.now() - startedAt } };
  if (indexResponse.status !== 304 && !indexResponse.ok) return { status: "unavailable", httpStatus: indexResponse.status, documents: [], metrics: { ...metrics, durationMs: Date.now() - startedAt } };
  if (!parsed) {
    const index = await boundedText(indexResponse, MAX_INDEX_BYTES);
    if (index === null) return { status: "error", reason: "index_too_large", documents: [], metrics: { ...metrics, durationMs: Date.now() - startedAt } };
    metrics.indexBytes = index.length;
    parsed = parseSmnCapIndex(index);
    if (!parsed.ok) return { status: "error", reason: parsed.reason, documents: [], metrics: { ...metrics, durationMs: Date.now() - startedAt } };
  }
  metrics.candidates = parsed.candidates.length;
  metrics.generations = new Set(parsed.candidates.map((candidate) => candidate.url.match(/CAP_(\d{14})_/i)?.[1]).filter(Boolean)).size;
  if (candidateStateLoader) states = await candidateStateLoader(parsed.candidates.map((candidate) => candidate.url));
  const priorityOrdered = [...parsed.candidates].sort((left, right) => (left.geographicPriority === "probable" ? 0 : 1) - (right.geographicPriority === "probable" ? 0 : 1) || left.url.localeCompare(right.url));
  const selection = selectProgressiveCandidates(priorityOrdered, states, { now, limit: Math.max(1, Math.min(maxDocuments, 32)), revalidationLimit: 0 });
  const documents = [], outcomes = [];
  for (const candidate of selection.selected) {
    let response;
    const previous = states.get(candidate.url);
    try { response = await fetcher(candidate.url, { method: "GET", headers: { accept: "application/xml,text/xml;q=0.9", ...(previous?.etag ? { "if-none-match": previous.etag } : {}), ...(previous?.last_modified ? { "if-modified-since": previous.last_modified } : {}) }, signal: requestSignal() }); }
    catch (error) { outcomes.push({ sourceUrl: candidate.url, outcome: "retry", reason: error?.name === "TimeoutError" ? "timeout" : "network_error", rssSignature: rssSignature(candidate) }); continue; }
    metrics.requests += 1; metrics.examined += 1;
    metrics.redirects += response.redirected ? 1 : 0;
    if (response.status === 304) continue;
    if (response.status === 429) return { status: "cooldown", retryAt: retryAt(response, now), documents, outcomes, selection, metrics: { ...metrics, relevant: documents.length, durationMs: Date.now() - startedAt } };
    if (!response.ok) { outcomes.push({ sourceUrl: candidate.url, outcome: "retry", reason: `http_${response.status}`, rssSignature: rssSignature(candidate) }); continue; }
    const raw = await boundedText(response, MAX_CAP_BYTES);
    if (raw === null) { outcomes.push({ sourceUrl: candidate.url, outcome: "rejected", reason: "cap_too_large", rssSignature: rssSignature(candidate) }); continue; }
    metrics.capBytes += raw.length;
    const document = parseCapDocument(raw);
    if (!document.ok || !officialSender(document.sender)) { outcomes.push({ sourceUrl: candidate.url, outcome: "rejected", reason: document.reason || "unverified_sender", rssSignature: rssSignature(candidate) }); continue; }
    const infos = relevantInfos(document);
    outcomes.push({ sourceUrl: candidate.url, outcome: infos.length ? "applied" : "not_applicable", reason: null, rssSignature: rssSignature(candidate), identifier: document.identifier, sent: document.sent, etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified") });
    if (infos.length) documents.push({ ...document, infos, sourceUrl: candidate.url, productType: "sat" });
  }
  metrics.relevant = documents.length; metrics.durationMs = Date.now() - startedAt;
  return { status: selection.pending || selection.retryDeferred ? "partial" : "ok", documents, outcomes, documentResults: outcomes, selection, indexCandidates: parsed.candidates, indexMetadata: { etag: indexResponse.headers.get("etag") || cache.etag || null, lastModified: indexResponse.headers.get("last-modified") || cache.lastModified || null }, metrics };
}
