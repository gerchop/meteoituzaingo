import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { ingestSmnV3Sat } from "../src/smn-v3-ingestion.js";

const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "smn-v3-dual", compatibilityDate: "2026-09-10", modules: [{ type: "ESModule", path: "harness.mjs", contents: "export default {fetch(){return new Response('ok')}}" }], d1Databases: ["DB"] }] }));
try {
  const db = await mf.getD1Database("DB");
  await db.prepare("CREATE TABLE smn_origin_control(origin TEXT PRIMARY KEY,consecutive_failures INTEGER NOT NULL DEFAULT 0,retry_after TEXT,updated_at TEXT NOT NULL)").run();
  for (const migration of ["0024_add_smn_v3_snapshot.sql", "0025_add_smn_v3_channel_state.sql"]) {
    const sql = (await readFile(new URL(`../migrations/${migration}`, import.meta.url), "utf8")).replace(/^--.*$/gm, "");
    await db.batch(sql.split(";").map((statement) => statement.trim()).filter(Boolean).map((statement) => db.prepare(statement)));
  }
  const capUrl = "https://ssl.smn.gob.ar/feeds/CAP/xml_generados/CAP_new_Tormenta_Llanura_alertas_alertas_77.xml";
  const index = `<html><div class="item"><div class="titulo">Tormentas</div><div class="fecha">Tue, 22 Dec 2026 00:00:00 GMT</div><div class="link"><a href="${capUrl}">CAP</a></div></div></html>`;
  const cap = `<alert><identifier>urn:oid:sat-new</identifier><sender>smn@smn.gob.ar</sender><sent>2026-12-22T00:00:00-03:00</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Tormentas</event><urgency>Future</urgency><severity>Moderate</severity><certainty>Likely</certainty><onset>2026-12-22T01:00:00-03:00</onset><expires>2026-12-22T06:00:00-03:00</expires><area><polygon>-34.60,-58.80 -34.60,-58.55 -34.80,-58.55 -34.80,-58.80 -34.60,-58.80</polygon></area></info></alert>`;
  const env = { HISTORY_DB: db, SMN_V3_ENABLED: "true", SMN_V3_SAT_ENABLED: "true", SMN_V3_SAT_INTERVAL_MINUTES: "60", SMN_V3_SAT_CAP_LIMIT: "8", SMN_V3_SAT_DAILY_REQUEST_LIMIT: "216" };
  const now = Date.parse("2026-12-22T03:05:00Z"); let calls = 0;
  const fetcher = async (url) => { calls++; return new Response(url.includes("AR.php") ? index : cap, { status: 200, headers: { ETag: '"sat-1"' } }); };
  const first = await ingestSmnV3Sat(env, { now, fetcher });
  assert.equal(first.status, "ok"); assert.equal(first.processed, 1); assert.equal(calls, 2);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_v3_alert_snapshot WHERE identifier='urn:oid:sat-new'").first()).n, 1);
  const state = await db.prepare("SELECT * FROM smn_v3_channel_state WHERE channel='sat'").first();
  assert.equal(state.source_status, "available"); assert.equal(state.current_pending_count, 0); assert.equal(state.requests_last_cycle, 2);
  assert.equal(state.requests_reserved, 18); assert.ok(state.index_candidates_json.includes(capUrl));
  assert.equal((await db.prepare("SELECT lease_owner FROM smn_v3_source_state WHERE id=1").first()).lease_owner, null);
  const second = await ingestSmnV3Sat(env, { now: now + 61 * 60000, fetcher });
  assert.equal(second.processed, 0); assert.equal(calls, 3, "persisted terminal URL prevents a second CAP download");
  const cooldown = await ingestSmnV3Sat(env, { now: now + 122 * 60000, fetcher: async () => new Response("", { status: 429, headers: { "Retry-After": "600" } }) });
  assert.equal(cooldown.status, "cooldown");
  assert.equal((await db.prepare("SELECT source_status FROM smn_v3_channel_state WHERE channel='sat'").first()).source_status, "cooldown");
  assert.ok((await db.prepare("SELECT retry_after FROM smn_origin_control WHERE origin='ssl.smn.gob.ar'").first()).retry_after);
  assert.equal((await db.prepare("SELECT requests_reserved FROM smn_v3_channel_state WHERE channel='sat'").first()).requests_reserved, 54);
  console.log("SMN V3 dual SAT Miniflare: PASS (migration, cache, lease, snapshot, channel state and cooldown)");
} finally { await mf.dispose(); }
