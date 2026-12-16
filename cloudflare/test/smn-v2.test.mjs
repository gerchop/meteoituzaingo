import assert from "node:assert/strict";
import {
  SMN_V2_MAX_DOCUMENTS, SMN_V2_POINT, assessCoverage, candidateIdentity,
  createSourceAdapter, parseRetryAfter, parseRssIndex, pointInPolygon,
  polygonsIntersect, requestOfficialResource, runSmnV2Cycle, selectCandidates,
  sourceAdapters, validateCap
} from "../src/smn-v2.js";

const NOW = Date.parse("2026-12-01T18:00:00-03:00");
const INSIDE = "-34.50,-58.50 -34.80,-58.50 -34.80,-58.90 -34.50,-58.90 -34.50,-58.50";
const CORRIENTES = "-27.40,-56.50 -27.80,-56.50 -27.80,-57.00 -27.40,-57.00 -27.40,-56.50";
const PARTY = [{ lat: -34.61, lon: -58.75 }, { lat: -34.61, lon: -58.61 }, { lat: -34.71, lon: -58.61 }, { lat: -34.71, lon: -58.75 }];
const PARTIAL = "-34.58,-58.78 -34.66,-58.78 -34.66,-58.70 -34.58,-58.70 -34.58,-58.78";

function cap({ status = "Actual", scope = "Public", type = "Alert", id = "urn:oid:test.1", sender = "smn@smn.gob.ar", onset = "2026-12-01T21:00:00-03:00", expires = "2026-12-02T08:59:59-03:00", polygon = INSIDE, refs = "", event = "Viento" } = {}) {
  return `<alert><identifier>${id}</identifier><sender>${sender}</sender><sent>2026-12-01T12:28:50-03:00</sent><status>${status}</status><msgType>${type}</msgType><scope>${scope}</scope>${refs ? `<references>${refs}</references>` : ""}<info><event>${event}</event><severity>Moderate</severity><urgency>Future</urgency><certainty>Likely</certainty><onset>${onset}</onset><expires>${expires}</expires><area><areaDesc>fixture sintético</areaDesc>${polygon ? `<polygon>${polygon}</polygon>` : ""}</area></info></alert>`;
}

assert.equal(sourceAdapters.warning.enabled, false);
assert.equal(sourceAdapters.wmoCap.enabled, false);
assert.equal(sourceAdapters.annualRss.enabled, false);
assert.equal(sourceAdapters.stableRss.enabled, false);
assert.equal(sourceAdapters.warning.parseIndex, null, "unknown Warning contract is not invented");

assert.equal(parseRetryAfter("120", NOW), 120000);
assert.equal(parseRetryAfter(new Date(NOW + 60000).toUTCString(), NOW), 60000);

const rss = `<rss><channel><item><guid>https://ssl.smn.gob.ar/a.xml</guid><title>Viento</title></item><item><link>https://ssl.smn.gob.ar/b.xml</link></item></channel></rss>`;
assert.equal(parseRssIndex(rss).candidates.length, 2);

const mass = Array.from({ length: 834 }, (_, index) => ({ url: `https://ssl.smn.gob.ar/cap-${index}.xml`, title: index < 153 ? "Viento" : "Tormenta" }));
const massSelected = selectCandidates(mass, { limit: 8, generation: 0 });
assert.equal(massSelected.selected.length, 8);
assert.equal(massSelected.relevantPending, 826);
assert.equal(new Set(massSelected.selected.map((item) => item.url)).size, 8);
assert.ok(massSelected.selected.some((item) => item.url === mass.at(-1).url), "distributed selection reaches the end of a 834-document generation");
const nextMass = selectCandidates(mass, { limit: 8, generation: 1 });
assert.notDeepEqual(nextMass.selected.map((item) => item.url), massSelected.selected.map((item) => item.url));
assert.equal(selectCandidates(Array.from({ length: 589 }, (_, index) => ({ url: `https://x/${index}` }))).selected.length, 8);
assert.equal(selectCandidates(Array.from({ length: 1658 }, (_, index) => ({ url: `https://x/old-${index}`, expires: "2026-11-01T00:00:00Z" }))).historicalDeferred, 1658);

const canonicalUrl = "https://SSL.SMN.GOB.AR:443/a/../CAP/test.xml?kind=alert#official";
const identity = candidateIdentity({ sender: "a", identifier: "b", sent: "c", url: canonicalUrl });
assert.equal(identity, "https://ssl.smn.gob.ar/CAP/test.xml?kind=alert#official");
assert.equal(candidateIdentity({ url: canonicalUrl, sent: "different" }), identity, "pubDate never changes URL identity");
assert.equal(candidateIdentity({ url: "not-a-url", sent: "c" }), null);
assert.equal(selectCandidates([{ url: canonicalUrl }, { url: identity }], { known: new Set([identity]) }).selected.length, 0);
const stableChanged = [{ url: canonicalUrl, sent: "v1" }, { url: identity, sent: "v2" }];
assert.deepEqual(selectCandidates(stableChanged).selected.map((item) => item.sent), ["v1"], "same canonical URL is one candidate regardless of pubDate");

assert.equal(validateCap(cap(), { now: NOW }).applicable, true);
const currentCap = validateCap(cap({ onset: "2026-12-01T17:00:00-03:00" }), { now: NOW });
assert.equal(currentCap.applicable, true); assert.equal(currentCap.infos[0].future, false);
assert.equal(validateCap(cap({ polygon: CORRIENTES }), { now: NOW }).applicable, false, "Ituzaingó Corrientes is not Buenos Aires");
assert.equal(validateCap(cap({ polygon: PARTIAL }), { now: NOW, administrativeBoundary: PARTY }).applicable, true, "partial boundary intersection is detected");
assert.equal(validateCap(cap({ polygon: "" }), { now: NOW }).applicable, false, "ambiguous text alone does not prove geography");
assert.equal(validateCap(cap({ status: "Test" }), { now: NOW }).reason, "non_public_status_test");
assert.equal(validateCap(cap({ status: "Draft" }), { now: NOW }).reason, "non_public_status_draft");
assert.equal(validateCap(cap({ status: "Exercise" }), { now: NOW }).reason, "non_public_status_exercise");
assert.equal(validateCap(cap({ status: "System" }), { now: NOW }).reason, "non_public_status_system");
assert.equal(validateCap(cap({ scope: "Restricted" }), { now: NOW }).reason, "non_public_scope_restricted");
assert.equal(validateCap(cap({ type: "Update" }), { now: NOW }).reason, "missing_references");
assert.equal(validateCap(cap({ type: "Update", refs: "smn@smn.gob.ar,urn:oid:test.0,2026-12-01T10:00:00-03:00" }), { now: NOW }).msgType, "Update");
assert.equal(validateCap(cap({ type: "Cancel", refs: "smn@smn.gob.ar,urn:oid:test.0,2026-12-01T10:00:00-03:00" }), { now: NOW }).msgType, "Cancel");
assert.equal(validateCap(cap({ expires: "2026-12-01T17:59:59-03:00" }), { now: NOW }).applicable, false);
assert.equal(validateCap(cap({ onset: "invalid" }), { now: NOW }).applicable, false);
assert.equal(validateCap("<!DOCTYPE x><alert/>", { now: NOW }).reason, "unsafe_xml");
assert.equal(pointInPolygon(SMN_V2_POINT, INSIDE.split(" ").map((pair) => { const [lat, lon] = pair.split(",").map(Number); return { lat, lon }; })), true);
assert.equal(polygonsIntersect(PARTY, PARTIAL.split(" ").map((pair) => { const [lat, lon] = pair.split(",").map(Number); return { lat, lon }; })), true);

const headers = (entries = {}) => new Headers(entries);
let seenHeaders;
let result = await requestOfficialResource({ url: "https://ssl.smn.gob.ar/index", class: "index" }, { now: NOW, cache: { etag: '"abc"', lastModified: "Mon, 01 Dec 2026 10:00:00 GMT" }, fetcher: async (_url, options) => { seenHeaders = options.headers; return new Response(null, { status: 304, headers: headers({ ETag: '"abc"' }) }); } });
assert.equal(result.notModified, true); assert.equal(seenHeaders.get("If-None-Match"), '"abc"'); assert.ok(seenHeaders.get("If-Modified-Since"));
result = await requestOfficialResource({ url: "https://ssl.smn.gob.ar/a", class: "cap-document" }, { now: NOW, fetcher: async () => new Response("", { status: 429, headers: headers({ "Retry-After": "120" }) }) });
assert.equal(result.error, "http_429"); assert.equal(result.stopOrigin, true); assert.equal(result.telemetry.retryAt, new Date(NOW + 120000).toISOString());
assert.equal((await requestOfficialResource({ url: "https://ssl.smn.gob.ar/missing", class: "cap-document" }, { fetcher: async () => new Response("", { status: 404 }) })).stopOrigin, false);
assert.equal((await requestOfficialResource({ url: "https://ssl.smn.gob.ar/down", class: "cap-document" }, { fetcher: async () => new Response("", { status: 503 }) })).stopOrigin, true);
assert.equal((await requestOfficialResource({ url: "https://ssl.smn.gob.ar/forbidden", class: "cap-document" }, { fetcher: async () => new Response("", { status: 403 }) })).stopOrigin, true);
assert.equal((await requestOfficialResource({ url: "https://ssl.smn.gob.ar/timeout", class: "cap-document" }, { fetcher: async () => { throw new DOMException("timeout", "TimeoutError"); } })).error, "timeout");

assert.deepEqual(assessCoverage({ sourceAvailable: false }), { status: "unavailable", verifiedAt: null });
assert.deepEqual(assessCoverage({ sourceAvailable: true, indexFresh: false }), { status: "stale", verifiedAt: null });
assert.equal(assessCoverage({ sourceAvailable: true, indexFresh: true, indexComplete: false, relevantPending: 0, relevantFailed: 0, geography: "boundary", relationsComplete: true }).status, "partial");
assert.equal(assessCoverage({ sourceAvailable: true, indexFresh: true, indexComplete: true, relevantPending: 0, relevantFailed: 0, geography: "boundary", relationsComplete: true }).status, "verified");

function memoryStore() {
  const state = { caps: [], failures: [], indexes: [], generations: 0 };
  return {
    state,
    getHttpCache: async () => ({}), getLastIndex: async () => state.indexes.at(-1)?.index,
    rememberIndex: async (id, index, metadata) => state.indexes.push({ id, index, metadata }),
    knownIdentities: async () => new Set(), nextGeneration: async () => state.generations++,
    recordFailure: async (candidate, error) => state.failures.push({ candidate, error }),
    persistCap: async (candidate, parsed) => state.caps.push({ candidate, parsed }),
    relationsComplete: async () => true
  };
}

const adapter = createSourceAdapter({ id: "fixture-rss", kind: "rss", url: "https://ssl.smn.gob.ar/index.xml", enabled: true, completeIndex: true, parseIndex: (body) => parseRssIndex(body, { complete: true }) });
const store = memoryStore();
const bodies = new Map([[adapter.url, `<rss><channel><item><guid>https://ssl.smn.gob.ar/missing.xml</guid></item><item><guid>https://ssl.smn.gob.ar/invalid.xml</guid></item><item><guid>https://ssl.smn.gob.ar/good.xml</guid></item></channel></rss>`], ["https://ssl.smn.gob.ar/invalid.xml", "<not-cap/>"], ["https://ssl.smn.gob.ar/good.xml", cap()]]);
const cycle = await runSmnV2Cycle({ adapter, store, now: NOW, administrativeBoundary: PARTY, fetcher: async (url) => url.endsWith("missing.xml") ? new Response("", { status: 404 }) : new Response(bodies.get(url), { status: 200 }) });
assert.equal(cycle.results.length, 3, "isolated 404 and invalid XML do not abort a valid following CAP");
assert.equal(store.state.caps.length, 1);
assert.equal(cycle.coverage.status, "partial", "a failed relevant document prevents verified coverage");

let originRequests = 0;
const limitedStore = memoryStore();
const limitedCycle = await runSmnV2Cycle({ adapter, store: limitedStore, now: NOW, fetcher: async (url) => {
  originRequests += 1;
  if (url === adapter.url) return new Response(`<rss><channel><item><guid>https://ssl.smn.gob.ar/limited.xml</guid></item><item><guid>https://ssl.smn.gob.ar/not-requested.xml</guid></item></channel></rss>`, { status: 200 });
  return new Response("", { status: 429, headers: { "Retry-After": "120" } });
} });
assert.equal(limitedCycle.status, "partial");
assert.equal(originRequests, 2, "429 stops all further work against the origin");

const leaseLostStore = memoryStore();
leaseLostStore.persistCap = async () => { throw new Error("SMN_LEASE_LOST"); };
await assert.rejects(() => runSmnV2Cycle({
  adapter,
  store: leaseLostStore,
  now: NOW,
  fetcher: async (url) => new Response(url === adapter.url ? `<rss><channel><item><guid>https://ssl.smn.gob.ar/good.xml</guid></item></channel></rss>` : cap(), { status: 200 })
}), /SMN_LEASE_LOST/, "lease loss prevents late persistence and safely interrupts the cycle");

const disabled = await runSmnV2Cycle({ adapter: sourceAdapters.annualRss, store: memoryStore() });
assert.equal(disabled.status, "disabled");
console.log("SMN V2: mass generations, HTTP policy, strict CAP, synthetic geography and coverage PASS");
