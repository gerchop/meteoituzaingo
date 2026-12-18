import { parseCapDocument, parseRssSnapshot } from "./smn-v3-cap.js";
import { applyCapDocuments, markSourceFailure } from "./smn-v3-snapshot.js";
import { selectProgressiveCandidates } from "./smn-v3-selection.js";

export const SMN_V3_CAP_LIMIT = 4;
export const SMN_V3_TIMEOUT_MS = 8000;
export const SMN_V3_MAX_DOCUMENT_CHARS = 1_000_000;

export function parseRetryAfter(value, now = Date.now()) {
  if (!value) return null;
  if (/^\d+$/.test(String(value).trim())) return now + Number(value) * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? Math.max(now, parsed) : null;
}

async function request(url, { fetcher, headers, timeoutMs }) {
  try {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    return { response };
  } catch (error) {
    return { error: error?.name === "TimeoutError" ? "timeout" : "network_error" };
  }
}

export async function synchronizeSmnV3({
  sourceUrl, snapshot, candidateStates = new Map(), candidateStateLoader = null, cache = {}, fetcher = fetch,
  now = Date.now(), capLimit = SMN_V3_CAP_LIMIT, timeoutMs = SMN_V3_TIMEOUT_MS,
  parseOptions = {}
}) {
  const stamp = new Date(now).toISOString();
  const headers = new Headers({ Accept: "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.1" });
  if (cache.etag) headers.set("If-None-Match", cache.etag);
  if (cache.lastModified) headers.set("If-Modified-Since", cache.lastModified);
  const indexRequest = await request(sourceUrl, { fetcher, headers, timeoutMs });
  if (indexRequest.error) return { status: indexRequest.error, snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: indexRequest.error }), requests: 1 };
  const indexResponse = indexRequest.response;
  if (indexResponse.status === 429) return {
    status: "cooldown", retryAt: parseRetryAfter(indexResponse.headers.get("Retry-After"), now),
    snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: "http_429" }), requests: 1
  };
  const indexMetadata = { etag: indexResponse.headers.get("ETag"), lastModified: indexResponse.headers.get("Last-Modified") };
  if (indexResponse.status === 304) return {
    status: "not_modified", snapshot: { ...snapshot, source: { status: "available", lastAttemptAt: stamp, lastSuccessAt: stamp, lastError: null } }, indexMetadata, requests: 1
  };
  if (!indexResponse.ok) return { status: `http_${indexResponse.status}`, snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: `http_${indexResponse.status}` }), requests: 1 };
  const indexBody = await indexResponse.text();
  if (indexBody.length > SMN_V3_MAX_DOCUMENT_CHARS) return { status: "rss_too_large", snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: "rss_too_large" }), requests: 1 };
  const index = parseRssSnapshot(indexBody);
  if (!index.ok) return { status: index.reason, snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: index.reason }), requests: 1 };
  if (index.empty) return { status: "empty_unverified", snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: "empty_rss" }), requests: 1 };
  const states = candidateStateLoader ? await candidateStateLoader(index.candidates.map((candidate) => candidate.url)) : candidateStates;
  const selection = selectProgressiveCandidates(index.candidates, states, { now, limit: capLimit });
  const pending = selection.selected;
  const documents = [];
  const documentResults = [];
  let requests = 1;
  for (const candidate of pending) {
    const state = states.get(candidate.url) || {};
    const capHeaders = new Headers({ Accept: "application/xml,text/xml" });
    if (state.etag) capHeaders.set("If-None-Match", state.etag);
    if (state.last_modified) capHeaders.set("If-Modified-Since", state.last_modified);
    const capRequest = await request(candidate.url, { fetcher, headers: capHeaders, timeoutMs });
    requests++;
    if (capRequest.error) {
      documentResults.push({ sourceUrl: candidate.url, rssSignature: candidate.rssSignature, outcome: "retry", reason: capRequest.error });
      continue;
    }
    if (capRequest.response.status === 429) return {
      status: "cooldown", retryAt: parseRetryAfter(capRequest.response.headers.get("Retry-After"), now),
      snapshot: markSourceFailure(snapshot, { attemptedAt: stamp, reason: "http_429" }), documents, documentResults, selection, indexMetadata, requests
    };
    if (capRequest.response.status === 304) {
      documentResults.push({ sourceUrl: candidate.url, rssSignature: candidate.rssSignature, outcome: state.outcome || "applied", identifier: state.identifier || null, sent: state.sent_at || null, notModified: true });
      continue;
    }
    if (!capRequest.response.ok) {
      const terminal = [400, 401, 403, 404, 410].includes(capRequest.response.status);
      documentResults.push({ sourceUrl: candidate.url, rssSignature: candidate.rssSignature, outcome: terminal ? "rejected" : "retry", reason: `http_${capRequest.response.status}` });
      continue;
    }
    const capBody = await capRequest.response.text();
    if (capBody.length > SMN_V3_MAX_DOCUMENT_CHARS) {
      documentResults.push({ sourceUrl: candidate.url, rssSignature: candidate.rssSignature, outcome: "rejected", reason: "document_too_large" });
      continue;
    }
    const parsed = parseCapDocument(capBody, parseOptions);
    const document = { ...parsed, sourceUrl: candidate.url };
    documents.push(document);
    const infos = parsed.ok ? parsed.infos || [] : [];
    const outcome = !parsed.ok ? "rejected" : infos.some((info) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(info.coverageStatus))
      || parsed.msgType === "Cancel" ? "applied" : infos.some((info) => info.coverageStatus === "indeterminate") ? "indeterminate" : "not_applicable";
    documentResults.push({ sourceUrl: candidate.url, rssSignature: candidate.rssSignature, outcome, reason: parsed.ok ? null : parsed.reason, identifier: parsed.identifier || null, sent: parsed.sent || null, etag: capRequest.response.headers.get("ETag"), lastModified: capRequest.response.headers.get("Last-Modified") });
  }
  const applied = applyCapDocuments(snapshot, documents, { synchronizedAt: stamp });
  const hasRetry = documentResults.some((result) => result.outcome === "retry");
  return { status: selection.coverage === "partial" || hasRetry ? "partial" : "ok", deferred: selection.pending + selection.retryDeferred + (hasRetry ? 1 : 0), snapshot: applied.snapshot, documents, documentResults, selection, indexMetadata, changed: applied.changed, requests };
}
