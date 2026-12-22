import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { ingestSmnV3 } from "../src/smn-v3-ingestion.js";

const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "smn-v3-ingestion", compatibilityDate: "2026-09-10", modules: [{ type: "ESModule", path: "harness.mjs", contents: "export default {fetch(){return new Response('ok')}}" }], d1Databases: ["DB"] }] }));
try {
  const db = await mf.getD1Database("DB");
  await db.prepare("CREATE TABLE smn_origin_control(origin TEXT PRIMARY KEY,consecutive_failures INTEGER NOT NULL DEFAULT 0,retry_after TEXT,updated_at TEXT NOT NULL)").run();
  const sql = (await readFile(new URL("../migrations/0024_add_smn_v3_snapshot.sql", import.meta.url), "utf8")).replace(/^--.*$/gm, "");
  await db.batch(sql.split(";").map((statement) => statement.trim()).filter(Boolean).map((statement) => db.prepare(statement)));
  const sourceUrl = "https://official.test/rss.xml", capUrl = "https://official.test/cap.xml";
  const rss = `<rss><channel><item><guid>${capUrl}</guid><pubDate>Fri, 18 Dec 2026 14:00:00 GMT</pubDate></item></channel></rss>`;
  const cap = `<alert><identifier>urn:oid:integration</identifier><sender>smn@smn.gob.ar</sender><sent>2026-12-18T11:00:00-03:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Tormentas</event><urgency>Future</urgency><severity>Moderate</severity><certainty>Likely</certainty><onset>2026-12-18T18:00:00-03:00</onset><expires>2026-12-19T00:00:00-03:00</expires><area><polygon>-35,-59 -34,-59 -34,-58 -35,-58 -35,-59</polygon></area></info></alert>`;
  const now = Date.parse("2026-12-18T15:00:00Z"); let calls = 0;
  const env = { HISTORY_DB: db, SMN_V3_ENABLED: "true", SMN_V3_INTERVAL_MINUTES: "120", SMN_V3_CAP_LIMIT: "4" };
  const first = await ingestSmnV3(env, { now, sourceUrl, fetcher: async (url) => { calls++; return new Response(url === sourceUrl ? rss : cap, { headers: { ETag: '"v1"' } }); } });
  assert.equal(first.status, "ok"); assert.equal(first.processed, 1); assert.equal(calls, 2);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_v3_alert_snapshot").first()).n, 1);
  const originalSnapshotStamp = (await db.prepare("SELECT updated_at FROM smn_v3_alert_snapshot LIMIT 1").first()).updated_at;
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_v3_document_version").first()).n, 1);
  assert.equal((await db.prepare("SELECT lease_owner FROM smn_v3_source_state WHERE id=1").first()).lease_owner, null);
  const second = await ingestSmnV3(env, { now: now + 10 * 60 * 1000, sourceUrl, fetcher: async () => { throw new Error("not-due cycle must not access provider"); } });
  assert.equal(second.status, "not_due"); assert.equal(calls, 2);
  const limited = await ingestSmnV3(env, { now: now + 2 * 60 * 60 * 1000, sourceUrl, fetcher: async () => { calls++; return new Response("limited", { status: 429, headers: { "Retry-After": "3600" } }); } });
  assert.equal(limited.status, "cooldown");
  const state = await db.prepare("SELECT retry_after,last_error_code,lease_owner FROM smn_v3_source_state WHERE id=1").first();
  assert.ok(Date.parse(state.retry_after) > now); assert.equal(state.last_error_code, "cooldown"); assert.equal(state.lease_owner, null);
  const sharedCooldown = await db.prepare("SELECT retry_after FROM smn_origin_control WHERE origin='official.test'").first();
  assert.equal(sharedCooldown.retry_after, state.retry_after, "V3 publishes cooldown to the shared origin guard used after rollback");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_v3_alert_snapshot").first()).n, 1, "429 preserves known snapshot");
  assert.equal((await db.prepare("SELECT updated_at FROM smn_v3_alert_snapshot LIMIT 1").first()).updated_at, originalSnapshotStamp,
    "source failures update their checkpoint without rewriting the known snapshot");
  const ifrcFixture = JSON.parse(await readFile(new URL("./fixtures/smn-v3/ifrc-buenos-aires-active-2026-12-21.json", import.meta.url), "utf8"));
  const ifrcEnv = { ...env, SMN_V3_SOURCE_MODE: "ifrc", SMN_V3_INTERVAL_MINUTES: "20" };
  const ifrcFirst = await ingestSmnV3(ifrcEnv, { now: now + 2 * 60 * 60 * 1000 + 21 * 60000, fetcher: async () => new Response(JSON.stringify(ifrcFixture), { status: 200 }) });
  assert.equal(ifrcFirst.status, "ok", "the IFRC origin is not blocked by the preserved direct-SMN cooldown");
  const directRetry = (await db.prepare("SELECT retry_after FROM smn_v3_source_state WHERE id=1").first()).retry_after;
  const ifrcLimited = await ingestSmnV3(ifrcEnv, { now: now + 2 * 60 * 60 * 1000 + 42 * 60000, fetcher: async () => new Response("limited", { status: 429, headers: { "Retry-After": "3600" } }) });
  assert.equal(ifrcLimited.status, "cooldown");
  assert.equal((await db.prepare("SELECT retry_after FROM smn_v3_source_state WHERE id=1").first()).retry_after, directRetry,
    "IFRC does not overwrite the legacy direct-SMN state cooldown");
  const ifrcCooldown = await db.prepare("SELECT retry_after FROM smn_origin_control WHERE origin='alerthub-api.ifrc.org'").first();
  assert.ok(ifrcCooldown?.retry_after); assert.notEqual(ifrcCooldown.retry_after, sharedCooldown.retry_after);
  console.log("SMN V3 ingestion Miniflare: PASS (full cycle, two-hour gate, cooldown and snapshot preservation)");
} finally { await mf.dispose(); }
