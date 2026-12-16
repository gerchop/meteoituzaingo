import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preflightQuarantine, quarantineBatch, releaseQuarantineBatch } from "../scripts/smn-quarantine-plan.mjs";

process.env.XDG_CONFIG_HOME=await mkdtemp(path.join(tmpdir(),"meteo-wrangler-test-"));
const { getPlatformProxy }=await import("wrangler");
const configPath=fileURLToPath(new URL("../scripts/wrangler.smn-quarantine.jsonc",import.meta.url));
// Never connect to production from a test, regardless of remote:true in config.
const proxy=await getPlatformProxy({configPath,persist:false,remoteBindings:false});
try {
  const db=proxy.env.HISTORY_DB;
  for(const name of ["0006_create_smn_cap_ingestion.sql","0014_smn_recovery_control.sql"]) {
    const content=(await readFile(new URL(`../migrations/${name}`,import.meta.url),"utf8")).replace(/^--.*$/gm,"");
    await db.batch(content.split(";").map(s=>s.trim()).filter(Boolean).map(sql=>db.prepare(sql)));
  }
  const now=new Date().toISOString();
  await db.prepare("INSERT INTO smn_ingestion_state(id,updated_at) VALUES(1,?)").bind(now).run();
  await db.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'pending',?,?)").bind("https://ssl.smn.gob.ar/test",now,now).run();
  const before="2099-01-01T00:00:00.000Z";
  assert.equal((await preflightQuarantine(db,{before})).candidateCount,1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM smn_cap_quarantine").first()).n,0);
  let snapshot;
  assert.equal((await quarantineBatch(db,{before,oldWorkerDrained:true,saveSnapshot:async value=>{snapshot=structuredClone(value)}})).quarantined,1);
  assert.equal((await releaseQuarantineBatch(db,snapshot,{oldWorkerDrained:true})).released,1);
  assert.equal((await db.prepare("SELECT processing_status FROM smn_cap_items").first()).processing_status,"pending");
  console.log("SMN quarantine Wrangler local D1 adapter: OK");
} finally { await proxy.dispose(); }
