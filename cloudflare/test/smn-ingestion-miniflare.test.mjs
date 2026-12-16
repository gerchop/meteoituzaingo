import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
const harness = `import { ingestSmnAlerts } from "./smn-alerts.js";
export default { async fetch(request,env) { const now=Date.now(); const year=new Date(now).getUTCFullYear(); const feed=\`https://ssl.smn.gob.ar/feeds/CAP/rss_alertaCAP_nuevo_\${year}.xml\`; const url="https://ssl.smn.gob.ar/feeds/CAP/test.xml"; const rss=\`<rss><item><guid>\${url}</guid></item></rss>\`; const cap="<alert><identifier>urn:oid:new</identifier><msgType>Update</msgType><references>sender,urn:oid:old,2026-01-01</references><info><expires>2099-01-01T00:00:00Z</expires></info></alert>"; await env.DB.prepare("INSERT OR IGNORE INTO smn_ingestion_state(id,feed_url,discovery_checked_at,updated_at) VALUES(1,?,?,?)").bind(feed,new Date(now).toISOString(),new Date(now).toISOString()).run(); const r=await ingestSmnAlerts({HISTORY_DB:env.DB},{fetcher:async u=>new Response(String(u)===feed?rss:cap)}); return Response.json(r); } };`;
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"smn-fencing",compatibilityDate:"2026-09-10",modules:[{type:"ESModule",path:"harness.mjs",contents:harness},{type:"ESModule",path:"smn-alerts.js",contents:await source("../src/smn-alerts.js")},{type:"ESModule",path:"smn-recovery-control.js",contents:await source("../src/smn-recovery-control.js")}],d1Databases:["DB"]}]}));
try {
  const db=await mf.getD1Database("DB");
  for(const file of ["../migrations/0006_create_smn_cap_ingestion.sql","../migrations/0014_smn_recovery_control.sql"]) {
    const content=(await source(file)).replace(/^--.*$/gm,"");
    const statements=content.split(";").map(s=>s.trim()).filter(Boolean);
    await db.batch(statements.map(statement=>db.prepare(statement)));
  }
  await db.batch([
    db.prepare("ALTER TABLE smn_cap_items ADD COLUMN is_quarantined INTEGER NOT NULL DEFAULT 0 CHECK (is_quarantined IN (0, 1))"),
    db.prepare("CREATE INDEX idx_smn_cap_queue_recent_eligible ON smn_cap_items(first_seen_at DESC, cap_url ASC, next_retry_at) WHERE processing_status IN ('pending', 'retry') AND is_quarantined = 0"),
    db.prepare("CREATE INDEX idx_smn_cap_queue_oldest_eligible ON smn_cap_items(first_seen_at ASC, cap_url ASC, next_retry_at) WHERE processing_status IN ('pending', 'retry') AND is_quarantined = 0"),
    db.prepare("CREATE INDEX idx_smn_cap_quarantine_operational ON smn_cap_quarantine(quarantined_at ASC, cap_url ASC, reconsider_after) WHERE released_at IS NULL")
  ]);
  const response=await mf.dispatchFetch("https://harness.test/"); assert.equal(response.status,200); const outcome=await response.json(); assert.equal(outcome.status,"ok");
  assert.equal((await db.prepare("SELECT processing_status FROM smn_cap_items LIMIT 1").first()).processing_status,"success");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_cap_references").first()).n,1);
  const state=await db.prepare("SELECT lease_owner,lease_until,lease_fence FROM smn_ingestion_state WHERE id=1").first(); assert.equal(state.lease_owner,null); assert.equal(state.lease_until,null); assert.equal(state.lease_fence,1);
  await db.prepare("UPDATE smn_cap_items SET processing_status='pending' WHERE cap_url='https://ssl.smn.gob.ar/feeds/CAP/test.xml'").run();
  await db.prepare("DELETE FROM smn_cap_references").run();
  await db.prepare("CREATE TRIGGER expire_during_cap AFTER UPDATE OF processing_status ON smn_cap_items WHEN NEW.processing_status='success' BEGIN UPDATE smn_ingestion_state SET lease_until='2000-01-01T00:00:00.000Z' WHERE id=1; END").run();
  const interrupted=await mf.dispatchFetch("https://harness.test/"); assert.equal((await interrupted.json()).status,"rss_failed");
  assert.equal((await db.prepare("SELECT processing_status FROM smn_cap_items LIMIT 1").first()).processing_status,"pending");
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_cap_references").first()).n,0);
  console.log("SMN Miniflare D1 lease and batch: OK");
} finally { await mf.dispose(); }
