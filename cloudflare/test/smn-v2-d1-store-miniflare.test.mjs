import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";

const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
function splitMigration(sql) {
  const statements = [];
  let buffer = "", trigger = false;
  for (const line of sql.replace(/^--.*$/gm, "").split(/\r?\n/)) {
    if (!buffer && !line.trim()) continue;
    if (!buffer && /^\s*CREATE\s+TRIGGER\b/i.test(line)) trigger = true;
    buffer += `${line}\n`;
    if (trigger ? /^\s*END;\s*$/i.test(line) : /;\s*$/.test(line)) {
      statements.push(buffer.trim()); buffer = ""; trigger = false;
    }
  }
  if (buffer.trim()) statements.push(buffer.trim());
  return statements;
}
const harness = `import { createSmnV2D1Store } from "./smn-v2-d1-store.js";
export default { async fetch(request, env) {
  const now=Date.now(), at=new Date(now).toISOString(), until=new Date(now+540000).toISOString();
  await env.DB.prepare("INSERT OR IGNORE INTO smn_ingestion_state(id,scan_generation,bootstrap_completed,updated_at) VALUES(1,0,0,?)").bind(at).run();
  if(new URL(request.url).pathname==='/stale') {
    const stale=await env.DB.prepare("SELECT lease_fence FROM smn_ingestion_state WHERE id=1").first();
    const staleStore=createSmnV2D1Store(env.DB,{owner:'v2',fence:Number(stale.lease_fence),until},{sourceUrl:'https://official.test/index.xml'});
    await staleStore.recordFailure({url:'https://official.test/late.xml'},'late_write');
    return Response.json({unexpected:true});
  }
  await env.DB.prepare("UPDATE smn_ingestion_state SET lease_owner='v2',lease_fence=lease_fence+1,lease_until=?,updated_at=? WHERE id=1").bind(until,at).run();
  const state=await env.DB.prepare("SELECT lease_fence FROM smn_ingestion_state WHERE id=1").first();
  const store=createSmnV2D1Store(env.DB,{owner:'v2',fence:Number(state.lease_fence),until},{sourceUrl:'https://official.test/index.xml'});
  if(new URL(request.url).pathname==='/expiration') {
    const old=new Date(now-72*60*60*1000).toISOString(), recent=new Date(now-71*60*60*1000).toISOString();
    for(let i=0;i<35;i++) await env.DB.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,attempts,next_retry_at,last_error,first_seen_at,updated_at,is_quarantined) VALUES(?,'retry',1,?,'unreachable',?,?,0)").bind('https://official.test/expired-'+i+'.xml',new Date(now-1).toISOString(),old,old).run();
    await env.DB.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,attempts,first_seen_at,updated_at,is_quarantined) VALUES(?,'retry',1,?,?,0)").bind('https://official.test/recent.xml',recent,recent).run();
    await env.DB.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,attempts,processed_at,first_seen_at,updated_at,is_quarantined) VALUES(?,'success',1,?,?,?,0)").bind('https://official.test/success.xml',old,old,old).run();
    const first=await store.expireUnverifiableRetries();
    const second=await store.expireUnverifiableRetries();
    const counts=await env.DB.prepare("SELECT discard_reason,COUNT(*) AS n FROM smn_cap_operational_discard GROUP BY discard_reason").all();
    const metrics=await env.DB.prepare("SELECT discarded_expired FROM smn_v2_operational_metrics WHERE id=1").first();
    return Response.json({first,second,counts:counts.results,metrics});
  }
  if(new URL(request.url).pathname==='/policy') {
    const url='https://official.test/transient.xml', identity=url;
    const first=await store.recordFailure({url,identity},'http_429',{retryAfter:'120'},{retryAt:new Date(now+120000).toISOString()});
    const firstRow=await env.DB.prepare('SELECT processing_status,attempts,next_retry_at,last_error FROM smn_cap_items WHERE cap_url=?').bind(url).first();
    const second=await store.recordFailure({url,identity},'http_503',null,{});
    const discard=await env.DB.prepare('SELECT cap_url,attempts,discard_reason FROM smn_cap_operational_discard WHERE cap_url=?').bind(identity).first();
    const reused=await store.isProcessableCandidate({url,identity:url});
    const absent='https://official.test/absent.xml';
    await env.DB.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,priority,attempts,next_retry_at,last_error,first_seen_at,updated_at) VALUES(?,'retry',1,1,?,'timeout',?,?)").bind(absent,new Date(now-1).toISOString(),at,at).run();
    const absentCount=await store.discardMissingRetries([{url:'https://official.test/still-present.xml'}]);
    const absentDiscard=await env.DB.prepare('SELECT discard_reason FROM smn_cap_operational_discard WHERE cap_url=?').bind(absent).first();
    const metrics=await env.DB.prepare('SELECT retry_required,retry_failed,discarded_exhausted,discarded_absent FROM smn_v2_operational_metrics WHERE id=1').first();
    return Response.json({first,firstRow,second,discard,reused,absentCount,absentDiscard,metrics});
  }
  if(new URL(request.url).pathname==='/quarantine') {
    const url='https://official.test/quarantined.xml';
    await env.DB.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'pending',?,?)").bind(url,at,at).run();
    await env.DB.prepare("INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at) VALUES(?,'test',?)").bind(url,at).run();
    const filtered=await store.filterProcessableCandidates([{url},{url:'https://official.test/open.xml'}]);
    const failure=await store.recordFailure({url},'must_not_write');
    const persisted=await store.persistCap({url},{identifier:'blocked',msgType:'Alert',references:[],sent:at,applicable:true,infos:[{event:'blocked'}]});
    const row=await env.DB.prepare('SELECT processing_status,attempts,cap_identifier FROM smn_cap_items WHERE cap_url=?').bind(url).first();
    return Response.json({filtered:filtered.processable.map(x=>x.url),failure,persisted,row});
  }
  await store.rememberIndex('fixture',{complete:false,candidates:[{url:'https://official.test/cap.xml'}]},{etag:'"v1"',lastModified:'Wed, 02 Dec 2026 12:00:00 GMT'});
  const recovered=await store.getLastIndex('fixture');
  await store.persistCap({url:'https://official.test/cap.xml',sent:'version-1',identity:'https://official.test/cap.xml'},{identifier:'urn:oid:local',msgType:'Alert',references:[],sent:at,applicable:true,infos:[{event:'Viento',onset:at,expires:new Date(now+3600000).toISOString()}]},{etag:'"cap-v1"'});
  await store.recordFailure({url:'https://official.test/invalid.xml'},'invalid_xml');
  return Response.json({recovered,cache:await store.getHttpCache('https://official.test/index.xml'),known:[...(await store.knownIdentities(['https://official.test/cap.xml','https://official.test/cap.xml\u0000version-1']))].sort(),relations:await store.relationsComplete()});
} };`;
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [{ name: "smn-v2-store", compatibilityDate: "2026-09-10", modules: [
  { type: "ESModule", path: "harness.mjs", contents: harness },
  { type: "ESModule", path: "smn-v2-d1-store.js", contents: await source("../src/smn-v2-d1-store.js") }
], d1Databases: ["DB"] }] }));
async function responseJson(response, label) {
  const body = await response.text();
  assert.equal(response.status, 200, `${label}: ${body}`);
  return JSON.parse(body);
}
try {
  const db = await mf.getD1Database("DB");
  for (const file of ["../migrations/0006_create_smn_cap_ingestion.sql", "../migrations/0014_smn_recovery_control.sql", "../migrations/0020_add_smn_v2_http_cache.sql"]) {
    const sql = (await source(file)).replace(/^--.*$/gm, "");
    await db.batch(sql.split(";").map((statement) => statement.trim()).filter(Boolean).map((statement) => db.prepare(statement)));
  }
  await db.prepare("ALTER TABLE smn_cap_items ADD COLUMN is_quarantined INTEGER NOT NULL DEFAULT 0 CHECK(is_quarantined IN (0,1))").run();
  await db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'pending',?,?)").bind("https://ssl.smn.gob.ar/CAP/CAP_20261211084534_Tormenta_Llanura_alertas_alertas_32.xml",new Date().toISOString(),new Date().toISOString()).run();
  {
    const sql = (await source("../migrations/0023_simplify_smn_v2_operational_processing.sql")).replace(/^--.*$/gm, "");
    for (const statement of splitMigration(sql)) await db.prepare(statement).run();
  }
  const first = await mf.dispatchFetch("https://harness.test/");
  assert.equal(first.status, 200);
  const result = await responseJson(first, "default");
  assert.equal(result.recovered.candidates.length, 1);
  assert.equal(result.cache.etag, '"v1"');
  assert.deepEqual(result.known, ["https://official.test/cap.xml"]);
  assert.equal(result.relations, true);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_cap_items").first()).n, 3);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_v2_http_cache").first()).n, 2);
  const policy = await responseJson(await mf.dispatchFetch("https://harness.test/policy"), "policy");
  assert.equal(policy.first.terminal,false);
  assert.equal(policy.firstRow.attempts,1);
  assert.ok(policy.firstRow.next_retry_at);
  assert.equal(policy.second.terminal,true);
  assert.equal(policy.discard.discard_reason,"attempts_exhausted");
  assert.equal(policy.discard.attempts,2);
  assert.equal(policy.reused,false,"a discarded URL remains terminal regardless of RSS metadata");
  assert.equal(policy.absentCount,2,"all bounded operational retries absent from a valid index are discarded");
  assert.equal(policy.absentDiscard.discard_reason,"absent_from_fresh_rss");
  assert.deepEqual(policy.metrics,{retry_required:0,retry_failed:0,discarded_exhausted:0,discarded_absent:0},"store primitives do not multiply metric writes; the cycle flushes one aggregate delta");
  const expiration = await responseJson(await mf.dispatchFetch("https://harness.test/expiration"), "expiration");
  assert.equal(expiration.first,32,"expiration is bounded to 32 rows per cycle");
  assert.equal(expiration.second,3,"remaining old retries close on the next bounded cycle");
  assert.equal(expiration.counts.find((row)=>row.discard_reason==='unverifiable_expired').n,35);
  assert.equal(expiration.metrics.discarded_expired,35);
  const quarantined = await responseJson(await mf.dispatchFetch("https://harness.test/quarantine"), "quarantine");
  assert.deepEqual(quarantined.filtered,["https://official.test/open.xml"]);
  assert.equal(quarantined.failure.skipped,"quarantined");
  assert.equal(quarantined.persisted.skipped,"quarantined");
  assert.deepEqual(quarantined.row,{processing_status:"pending",attempts:0,cap_identifier:null});
  await db.prepare("UPDATE smn_ingestion_state SET lease_until='2000-01-01T00:00:00.000Z'").run();
  const second = await mf.dispatchFetch("https://harness.test/stale");
  assert.equal(second.status, 500, "expired ownership rejects late writes");
  console.log("SMN V2 local D1 store, durable validators and stale-fence rejection: PASS");
} finally { await mf.dispose(); }
