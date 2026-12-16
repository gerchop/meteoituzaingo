import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { ingestSmnAlerts } from "../src/smn-alerts.js";
const sqlite = new DatabaseSync(":memory:");
sqlite.exec(await readFile(new URL("../migrations/0006_create_smn_cap_ingestion.sql", import.meta.url), "utf8"));
sqlite.exec(await readFile(new URL("../migrations/0014_smn_recovery_control.sql", import.meta.url), "utf8"));
sqlite.exec(await readFile(new URL("../migrations/0021_optimize_smn_operational_queues.sql", import.meta.url), "utf8"));
const database = { async batch(statements) { sqlite.exec("BEGIN"); try { const results=[]; for (const statement of statements) results.push(await statement.run()); sqlite.exec("COMMIT"); return results; } catch (error) { sqlite.exec("ROLLBACK"); throw error; } }, prepare(sql) { let params = []; return { bind(...values) { params = values; return this; }, async first() { return sqlite.prepare(sql).get(...params) || null; }, async all() { return { results: sqlite.prepare(sql).all(...params) }; }, async run() { const result = sqlite.prepare(sql).run(...params); return { meta: { changes: Number(result.changes) } }; } }; } };
const now = Date.now();
sqlite.prepare("INSERT INTO smn_ingestion_state(id,feed_url,discovery_checked_at,updated_at) VALUES(1,?,?,?)").run(`https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_${new Date(now).getUTCFullYear()}.xml`, new Date(now).toISOString(), new Date(now).toISOString());
const urls = ["https://ssl.smn.gob.ar/feeds/CAP/a.xml", "https://ssl.smn.gob.ar/feeds/CAP/b.xml"];
const rss = `<rss><channel>${urls.map(url => `<item><guid>${url}</guid></item>`).join("")}</channel></rss>`;
let calls = 0;
let responseAt = 0;
const realNow = Date.now;
const fetcher = async (url) => {
  calls++;
  if (String(url).includes("rss_alertaCAP")) return new Response(rss);
  // Advance the application clock at response time without sleeping.
  responseAt = now + 30000;
  Date.now = () => responseAt;
  return new Response("limited", { status: 429, headers: { "Retry-After": "120" } });
};
let first;
try { first = await ingestSmnAlerts({ HISTORY_DB: database }, { now, fetcher }); }
finally { Date.now = realNow; }
assert.equal(first.status, "cooldown");
assert.equal(calls, 2, "RSS and first CAP only; second CAP must not be requested");
const state = sqlite.prepare("SELECT next_retry_at,lease_until,last_error_code FROM smn_ingestion_state WHERE id=1").get();
assert.equal(state.next_retry_at, new Date(responseAt + 120000).toISOString(), "the entire delay begins at the 429 response");
assert.equal(state.lease_until, null);
assert.equal(state.last_error_code, "SMN 429");
const second = await ingestSmnAlerts({ HISTORY_DB: database }, { now: now + 60000, fetcher });
assert.equal(second.status, "cooldown");
assert.equal(calls, 2, "durable cooldown blocks network calls after a new invocation");
assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM smn_cap_items WHERE processing_status='pending'").get().n, 1);
const recovery = await ingestSmnAlerts({ HISTORY_DB: database }, { now: now + 301000, fetcher: async (url) => { calls++; return new Response(String(url).includes("rss_alertaCAP") ? rss : "<alert><identifier>urn:oid:test</identifier><msgType>Alert</msgType></alert>"); } });
assert.equal(recovery.status, "ok");
assert.ok(calls > 2, "the origin is retried after cooldown");
const cronStart=now+320000, providerResponse=cronStart+45000;
const absoluteRetry=Math.ceil((providerResponse+240000)/1000)*1000;
let dateResult;
try {
  dateResult=await ingestSmnAlerts({HISTORY_DB:database},{now:cronStart,fetcher:async()=>{
    Date.now=()=>providerResponse;
    return new Response("limited",{status:429,headers:{"Retry-After":new Date(absoluteRetry).toUTCString()}});
  }});
} finally { Date.now=realNow; }
assert.equal(dateResult.status,"rss_failed");
assert.equal(Date.parse(sqlite.prepare("SELECT next_retry_at FROM smn_ingestion_state WHERE id=1").get().next_retry_at),absoluteRetry,"HTTP-date is an absolute timestamp");
sqlite.close();
console.log("SMN durable cooldown integration: OK");
