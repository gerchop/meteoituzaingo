import assert from "node:assert/strict";
import { discoverApplicableSat, isOfficialSatUrl, parseSmnCapIndex, parseSmnCapIndexHtml } from "../src/smn-v3-sat-discovery.js";

const relevantUrl = "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/CAP_generation_Tormenta_Llanura_alertas_alertas_77.xml";
const irrelevantUrl = "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/CAP_generation_Tormenta_Patagonia_alertas_alertas_1.xml";
const index = `<html><div class="item"><div class="titulo">Tormentas</div><div class="fecha">Sun, 21 Dec 2026 00:00:00 GMT</div><div class="link"><a href="${irrelevantUrl}">CAP</a></div></div><div class="item"><div class="titulo">Tormentas</div><div class="fecha">Sun, 21 Dec 2026 00:00:00 GMT</div><div class="link"><a href="${relevantUrl}">CAP</a></div></div></html>`;
const cap = ({ id, polygon }) => `<alert><identifier>${id}</identifier><sender>smn@smn.gob.ar</sender><sent>2026-12-21T21:09:34-03:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Tormentas</event><urgency>Future</urgency><severity>Moderate</severity><certainty>Likely</certainty><onset>2026-12-21T21:09:34-03:00</onset><expires>2026-12-22T02:59:59-03:00</expires><area><areaDesc></areaDesc><polygon>${polygon}</polygon></area></info></alert>`;
const relevant = cap({ id: "unknown-before-discovery", polygon: "-34.60,-58.80 -34.60,-58.55 -34.80,-58.55 -34.80,-58.80 -34.60,-58.80" });
const irrelevant = cap({ id: "irrelevant", polygon: "-40,-70 -40,-69 -41,-69 -41,-70 -40,-70" });
const replies = new Map([[relevantUrl, relevant], [irrelevantUrl, irrelevant]]);
let requests = 0;
const fetcher = async (url) => { requests += 1; return new Response(url === "https://ssl.smn.gob.ar/CAP/AR.php" ? index : replies.get(url), { status: 200 }); };

assert.equal(isOfficialSatUrl(relevantUrl), true);
assert.equal(isOfficialSatUrl("https://ssl.smn.gob.ar/feeds/CAP/avisocortoplazo/acp.xml"), false);
assert.equal(parseSmnCapIndexHtml(index).candidates.length, 2);
const result = await discoverApplicableSat({ fetcher, maxDocuments: 2, now: Date.parse("2026-12-21T22:00:00-03:00") });
assert.equal(result.status, "ok"); assert.equal(requests, 3); assert.equal(result.documents.length, 1);
assert.equal(result.documents[0].identifier, "unknown-before-discovery", "discovery must not depend on a known identifier or suffix");
assert.ok(["ema_confirmed", "municipality_partial", "municipality_full"].includes(result.documents[0].infos[0].coverageStatus)); assert.equal(result.metrics.examined, 2);

const signature = result.outcomes.find((entry) => entry.sourceUrl === relevantUrl).rssSignature;
const known = new Map([[relevantUrl, { rss_signature: signature, outcome: "applied", processed_at: "2026-12-21T22:00:00-03:00" }]]);
const progressive = await discoverApplicableSat({ fetcher, states: known, maxDocuments: 2, now: Date.parse("2026-12-21T22:10:00-03:00") });
assert.equal(progressive.selection.terminalKnown, 1, "already processed documents are not downloaded again");
const cooldown = await discoverApplicableSat({ fetcher: async () => new Response("", { status: 429, headers: { "retry-after": "120" } }), now: Date.parse("2026-12-21T22:00:00-03:00") });
assert.equal(cooldown.status, "cooldown"); assert.equal(cooldown.retryAt, "2026-12-22T01:15:00.000Z", "provider cooldown has a conservative 15-minute floor");
assert.equal(cooldown.selection, undefined, "index-level 429 has no candidate selection");
const xmlIndex = `<?xml version="1.0"?><rss><channel><item><link>${relevantUrl}</link><title>Tormentas</title></item></channel></rss>`;
assert.equal(parseSmnCapIndex(xmlIndex).candidates.length, 1, "XML/RSS index remains supported");
const notModified = await discoverApplicableSat({ fetcher: async () => new Response(null, { status: 304 }), cache: { etag: '"v1"' } });
assert.equal(notModified.status, "not_modified");
let continuedCalls = 0;
const continued = await discoverApplicableSat({
  fetcher: async (url) => { continuedCalls++; return url.endsWith("AR.php") ? new Response(null, { status: 304 }) : new Response(relevant, { status: 200 }); },
  cache: { etag: '"v1"', candidates: parseSmnCapIndexHtml(index).candidates }, maxDocuments: 1,
  now: Date.parse("2026-12-21T22:20:00-03:00")
});
assert.equal(continued.status, "partial", "304 continues the pending cached inventory");
assert.equal(continuedCalls, 2); assert.equal(continued.selection.pending, 1);
const timeout = await discoverApplicableSat({ timeoutMs: 5, fetcher: async () => new Promise((_resolve, reject) => setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 10)) });
assert.equal(timeout.status, "timeout");
console.log("SMN V3 SAT discovery: PASS (HTML index, unknown CAP, geometry, progress and 429)");
