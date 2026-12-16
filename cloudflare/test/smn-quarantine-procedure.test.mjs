import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { preflightQuarantine, quarantineBatch, releaseQuarantineBatch } from "../scripts/smn-quarantine-plan.mjs";
import { saveSnapshotFile, readSnapshotFile } from "../scripts/smn-snapshot-store.mjs";

const sqlite=new DatabaseSync(":memory:");
for(const file of ["0006_create_smn_cap_ingestion.sql","0014_smn_recovery_control.sql"]) sqlite.exec(await readFile(new URL(`../migrations/${file}`,import.meta.url),"utf8"));
let interrupt=false;
const db={
  prepare(query){let args=[];return {bind(...values){args=values;return this},async first(){return sqlite.prepare(query).get(...args)||null},async all(){return {results:sqlite.prepare(query).all(...args)}},async run(){const r=sqlite.prepare(query).run(...args);return {meta:{changes:Number(r.changes)}}}}},
  async batch(statements){sqlite.exec("BEGIN");try {const result=[];for(const statement of statements){result.push(await statement.run());if(interrupt && result.length===1)throw Error("simulated interruption")}sqlite.exec("COMMIT");return result}catch(error){sqlite.exec("ROLLBACK");throw error}}
};
const now=new Date().toISOString(), before="2030-01-01T00:00:00.000Z";
sqlite.prepare("INSERT INTO smn_ingestion_state(id,updated_at) VALUES(1,?)").run(now);
for(const suffix of ["a","b"]) sqlite.prepare("INSERT INTO smn_cap_items(cap_url,processing_status,first_seen_at,updated_at) VALUES(?,'pending',?,?)").run("https://ssl.smn.gob.ar/"+suffix,now,now);
const directory=await mkdtemp(path.join(tmpdir(),"meteo-smn-snapshot-test-"));
const snapshotPath=path.join(directory,"snapshot.json");
const beforeState=sqlite.prepare("SELECT * FROM smn_ingestion_state WHERE id=1").get();
const preflight=await preflightQuarantine(db,{before,limit:2});
assert.equal(preflight.candidateCount,2);
assert.deepEqual(sqlite.prepare("SELECT * FROM smn_ingestion_state WHERE id=1").get(),beforeState,"dry run does not acquire a lease");
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM smn_cap_quarantine").get().n,0);
await assert.rejects(quarantineBatch(db,{before,limit:2,oldWorkerDrained:true,saveSnapshot:async()=>{throw Error("snapshot write failed")}}),/snapshot write failed/);
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM smn_cap_quarantine").get().n,0);
const applied=await quarantineBatch(db,{before,limit:2,oldWorkerDrained:true,saveSnapshot:s=>saveSnapshotFile(snapshotPath,s)});
assert.equal(applied.quarantined,2);
const snapshot=await readSnapshotFile(snapshotPath);
assert.equal(snapshot.batchId,applied.batchId);
assert.equal(snapshot.rows.length,2);
const repeatPath=path.join(directory,"repeat.json");
assert.equal((await quarantineBatch(db,{before,limit:2,oldWorkerDrained:true,saveSnapshot:s=>saveSnapshotFile(repeatPath,s)})).quarantined,0);
await assert.rejects(saveSnapshotFile(snapshotPath,snapshot),/EEXIST/);
await assert.rejects(saveSnapshotFile(fileURLToPath(new URL("../snapshot-forbidden.json",import.meta.url)),snapshot),/OUTSIDE_REPOSITORY/);
const envelope=JSON.parse(await readFile(snapshotPath,"utf8"));envelope.snapshot.rows[0].cap_url+="tampered";
const tamperedPath=path.join(directory,"tampered.json");await writeFile(tamperedPath,JSON.stringify(envelope));
await assert.rejects(readSnapshotFile(tamperedPath),/INTEGRITY_FAILED/);
assert.equal((await releaseQuarantineBatch(db,snapshot,{oldWorkerDrained:true})).released,2);
assert.equal((await releaseQuarantineBatch(db,snapshot,{oldWorkerDrained:true})).released,0);
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM smn_cap_items WHERE processing_status='pending'").get().n,2);
const interruptedPath=path.join(directory,"interrupted.json");
interrupt=true;
await assert.rejects(quarantineBatch(db,{before,limit:2,oldWorkerDrained:true,saveSnapshot:s=>saveSnapshotFile(interruptedPath,s)}),/simulated interruption/);
interrupt=false;
assert.equal((await readSnapshotFile(interruptedPath)).rows.length,2,"snapshot remains available after interruption");
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM smn_cap_quarantine WHERE released_at IS NULL").get().n,0,"interrupted D1 batch is rolled back");
assert.equal(sqlite.prepare("SELECT lease_owner FROM smn_ingestion_state WHERE id=1").get().lease_owner,null);
const lostPath=path.join(directory,"lost-lease.json");
await assert.rejects(quarantineBatch(db,{before,limit:2,oldWorkerDrained:true,saveSnapshot:async snapshot=>{
  await saveSnapshotFile(lostPath,snapshot);
  sqlite.prepare("UPDATE smn_ingestion_state SET lease_owner='new-owner',lease_fence=lease_fence+1 WHERE id=1").run();
}}));
assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM smn_cap_quarantine WHERE released_at IS NULL").get().n,0);
assert.equal(sqlite.prepare("SELECT lease_owner FROM smn_ingestion_state WHERE id=1").get().lease_owner,"new-owner","old owner cannot release its successor");
sqlite.close();
console.log("SMN quarantine procedure and snapshots: OK");
