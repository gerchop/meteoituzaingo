import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { emptySnapshot, projectSnapshot } from "../src/smn-v3-snapshot.js";
import { synchronizeSmnV3 } from "../src/smn-v3-sync.js";
import { parseCapDocument, parseRssSnapshot } from "../src/smn-v3-cap.js";

const officialRss = await readFile(new URL("./fixtures/smn-v2/official-4f1/rss-37.xml", import.meta.url), "utf8");
const officialCap = await readFile(new URL("./fixtures/smn-v2/official-4f1/cap-01.xml", import.meta.url), "utf8");
assert.equal(parseRssSnapshot(officialRss).ok, true, "preserved official RSS parses locally");
const official = parseCapDocument(officialCap);
assert.equal(official.ok, true, "preserved official CAP parses locally");
assert.equal(official.msgType, "Update");
assert.equal(official.infos[0].coverageStatus, "not_applicable", "official Córdoba geometry does not cover the accredited EMA point");

const sourceUrl = "https://example.invalid/rss.xml";
const capUrl = "https://example.invalid/cap.xml";
const rss = `<rss><channel><item><guid>${capUrl}</guid></item></channel></rss>`;
const cap = `<alert><identifier>urn:oid:local</identifier><sender>smn@smn.gob.ar</sender><sent>2026-12-18T10:00:00-03:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Tormentas</event><severity>Moderate</severity><urgency>Future</urgency><certainty>Likely</certainty><onset>2026-12-18T18:00:00-03:00</onset><expires>2026-12-19T00:00:00-03:00</expires><area><polygon>-35,-59 -34,-59 -34,-58 -35,-58 -35,-59</polygon></area></info></alert>`;
let calls = 0;
const successful = await synchronizeSmnV3({ sourceUrl, snapshot: emptySnapshot(), now: Date.parse("2026-12-18T15:00:00Z"), fetcher: async (url, init) => {
  calls++;
  assert.ok(init.signal, "every provider request has a timeout signal");
  return new Response(url === sourceUrl ? rss : cap, { status: 200, headers: url === sourceUrl ? { ETag: '"one"' } : {} });
} });
assert.equal(successful.status, "ok"); assert.equal(calls, 2); assert.equal(successful.requests, 2);
assert.equal(projectSnapshot(successful.snapshot, { now: Date.parse("2026-12-18T19:00:00-03:00") }).alerts.length, 1);

calls = 0;
const limited = await synchronizeSmnV3({ sourceUrl, snapshot: successful.snapshot, now: Date.parse("2026-12-18T16:00:00Z"), fetcher: async () => {
  calls++; return new Response("limited", { status: 429, headers: { "Retry-After": "120" } });
} });
assert.equal(limited.status, "cooldown"); assert.equal(calls, 1, "429 stops the origin without CAP requests or retries");
assert.equal(Object.keys(limited.snapshot.alerts).length, 1, "429 preserves durable snapshot");
assert.equal(limited.retryAt, Date.parse("2026-12-18T16:02:00Z"));

const empty = await synchronizeSmnV3({ sourceUrl, snapshot: successful.snapshot, fetcher: async () => new Response("<rss><channel></channel></rss>") });
assert.equal(empty.status, "empty_unverified"); assert.equal(Object.keys(empty.snapshot.alerts).length, 1);
const malformed = await synchronizeSmnV3({ sourceUrl, snapshot: successful.snapshot, fetcher: async () => new Response("<html/>") });
assert.equal(malformed.status, "invalid_rss"); assert.equal(Object.keys(malformed.snapshot.alerts).length, 1);

console.log("SMN V3 bounded sync prototype: PASS (official fixture, conditional boundary, 429 and conservative failures)");
