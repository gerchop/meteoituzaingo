import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { runExtraordinaryClosedCertification, EXTRAORDINARY_CERTIFICATION_FLAG } from "../src/weather-closed-certification-extraordinary.js";
import { CLOSED_CERTIFICATION_FLAG } from "../src/weather-closed-certification.js";
import { acquireBackfillLease, releaseBackfillLease } from "../src/weather-rollup-runner.js";

class Statement { constructor(db, sql, values = []) { this.db=db; this.sql=sql; this.values=values; } bind(...values) { return new Statement(this.db,this.sql,values); } async first() { return this.db.db.prepare(this.sql).get(...this.values) || null; } async all() { const results=this.db.db.prepare(this.sql).all(...this.values); return { results, meta:{rows_read:results.length,rows_written:0} }; } async run() { const result=this.db.db.prepare(this.sql).run(...this.values); return { meta:{changes:Number(result.changes),rows_read:0,rows_written:Number(result.changes)} }; } }
class D1 { constructor(db) { this.db=db; } prepare(sql) { return new Statement(this,sql); } async batch(items) { this.db.exec("BEGIN"); try { const results=[]; for (const item of items) results.push(await item.run()); this.db.exec("COMMIT"); return results; } catch (error) { this.db.exec("ROLLBACK"); throw error; } } }
const sqlite=new DatabaseSync(":memory:");
for (const file of ["0001_create_weather_observations.sql","0007_create_weather_rollups.sql","0008_add_weather_rollup_control_state.sql","0009_add_weather_rollup_fencing.sql","0010_add_weather_reconciliation_state.sql","0011_add_auto_certification_control.sql","0012_add_closed_certification_state.sql","0013_add_extraordinary_certification_control.sql","0015_add_incremental_certification_checkpoint.sql","0016_add_daily_record_evidence.sql","0017_add_certification_day_pagination.sql", "0018_localize_certification_evidence_loss.sql"]) sqlite.exec(await readFile(new URL(`../migrations/${file}`,import.meta.url),"utf8"));
const database=new D1(sqlite);
const env={ [CLOSED_CERTIFICATION_FLAG]:"true", [EXTRAORDINARY_CERTIFICATION_FLAG]:"true" };
const now=Date.parse("2026-10-12T15:00:00.000Z");
const key=(number)=>`extraordinary-key-${String(number).padStart(4,"0")}`;
const execution=(idempotencyKey)=>sqlite.prepare("SELECT * FROM weather_closed_certification_executions WHERE idempotency_key=?").get(idempotencyKey);

assert.equal((await runExtraordinaryClosedCertification(database,{}, { idempotencyKey:key(1),now })).error,"disabled");
assert.equal((await runExtraordinaryClosedCertification(database,env, { idempotencyKey:"short",now })).error,"invalid_idempotency_key");
const first=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(1),now,logger:()=>{}});
assert.equal(first.ok,true); assert.equal(first.status,"completed"); assert.equal(first.result.idle,true);
assert.equal(sqlite.prepare("SELECT used_steps FROM weather_closed_certification_daily_quota").get().used_steps,1);
const replay=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(1),now,logger:()=>{}});
assert.equal(replay.replayed,true); assert.equal(replay.terminal,true); assert.equal(sqlite.prepare("SELECT used_steps FROM weather_closed_certification_daily_quota").get().used_steps,1,"terminal replay does not consume quota");

// A claimed row without an owner simulates a crash between durable claim and lease.
sqlite.prepare("INSERT INTO weather_closed_certification_executions (execution_id,job_id,idempotency_key,local_date,status) VALUES ('claimed-crash','extraordinary-closed-certification',?,'2026-10-13','claimed')").run(key(2));
const recoveredClaim=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(2),now:now+86400000,logger:()=>{}});
assert.equal(recoveredClaim.status,"completed"); assert.equal(execution(key(2)).status,"completed"); assert.equal(execution(key(2)).recovery_count,0);

// A running row whose owner is absent from weather_rollup_state is recoverable,
// preserves its pre-reserved quota, and cannot reserve a second unit.
sqlite.prepare("INSERT INTO weather_closed_certification_executions (execution_id,job_id,idempotency_key,local_date,status,owner_token,owner_fence,owner_lease_until,quota_reserved) VALUES ('running-crash','extraordinary-closed-certification',?,'2026-10-14','running','lost-token',77,'2099-01-01T00:00:00.000Z',1)").run(key(3));
sqlite.prepare("INSERT INTO weather_closed_certification_quota_reservations (execution_id,local_date) VALUES ('running-crash','2026-10-14')").run();
sqlite.prepare("INSERT INTO weather_closed_certification_daily_quota (local_date,used_steps) VALUES ('2026-10-14',1)").run();
const recoveredRunning=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(3),now:now+2*86400000,logger:()=>{}});
assert.equal(recoveredRunning.status,"completed"); assert.equal(execution(key(3)).status,"completed"); assert.equal(execution(key(3)).recovery_count,1); assert.equal(sqlite.prepare("SELECT used_steps FROM weather_closed_certification_daily_quota WHERE local_date='2026-10-14'").get().used_steps,1,"recovery does not reserve quota twice");

// A live owner blocks a duplicate without reserving quota or starting work.
const liveLease=await acquireBackfillLease(database); assert.equal(liveLease.acquired,true);
sqlite.prepare("INSERT INTO weather_closed_certification_executions (execution_id,job_id,idempotency_key,local_date,status,owner_token,owner_fence,owner_lease_until) VALUES ('live-owner','extraordinary-closed-certification',?,'2026-10-15','running',?,?,?)").run(key(4),liveLease.token,liveLease.fence,liveLease.leaseUntil);
const live=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(4),now:now+3*86400000,logger:()=>{}});
assert.equal(live.inProgress,true); assert.equal(execution(key(4)).status,"running"); await releaseBackfillLease(database,liveLease);

// Fill the durable reservation table to its precise ART limit, then reject 13.
for(let index=5;index<=15;index+=1){const result=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(index),now,logger:()=>{}});assert.equal(result.ok,true);}
assert.equal(sqlite.prepare("SELECT used_steps FROM weather_closed_certification_daily_quota WHERE local_date='2026-10-12'").get().used_steps,12);
const quota=await runExtraordinaryClosedCertification(database,env,{idempotencyKey:key(16),now,logger:()=>{}});
assert.equal(quota.error,"daily_quota_exhausted"); assert.equal(execution(key(16)).status,"deferred");
assert.equal(sqlite.prepare("SELECT backfill_lease_token FROM weather_rollup_state WHERE id=1").get().backfill_lease_token,null,"quota rejection releases its lease");
// Real extraordinary runs can seal and then reuse the finalized prefix.
const incrementalSqlite=new DatabaseSync(':memory:');
for (const file of ["0001_create_weather_observations.sql","0007_create_weather_rollups.sql","0008_add_weather_rollup_control_state.sql","0009_add_weather_rollup_fencing.sql","0010_add_weather_reconciliation_state.sql","0011_add_auto_certification_control.sql","0012_add_closed_certification_state.sql","0013_add_extraordinary_certification_control.sql","0015_add_incremental_certification_checkpoint.sql","0016_add_daily_record_evidence.sql","0017_add_certification_day_pagination.sql", "0018_localize_certification_evidence_loss.sql"]) incrementalSqlite.exec(await readFile(new URL(`../migrations/${file}`,import.meta.url),'utf8'));
const incrementalDb=new D1(incrementalSqlite), add=incrementalSqlite.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,0,?)');
for(const day of ['08','09','10','11']){const at=`2026-10-${day}T03:10:00.000Z`;add.run(at,at);}
const initial=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(101),now,logger:()=>{}});assert.equal(initial.status,'deferred');
const finish=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(102),now,logger:()=>{}});assert.equal(finish.status,'completed');assert.equal(finish.result.finalized.checkpointSealed,true);
add.run('2026-10-12T03:10:00.000Z','2026-10-12T03:10:00.000Z');
const next=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(103),now:now+86400000,logger:()=>{}});assert.equal(next.status,'completed');
assert.equal(incrementalSqlite.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state WHERE id=1').get().p1c7_validation_start,'2026-10-12');
const replayIncremental=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(103),now:now+86400000,logger:()=>{}});assert.equal(replayIncremental.replayed,true);
assert.equal(incrementalSqlite.prepare("SELECT used_steps FROM weather_closed_certification_daily_quota WHERE local_date='2026-10-13'").get().used_steps,1);
incrementalSqlite.prepare('UPDATE weather_observations SET temperature=100 WHERE observed_at=?').run('2026-10-09T03:10:00.000Z');
add.run('2026-10-13T03:10:00.000Z','2026-10-13T03:10:00.000Z');
const localized=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(104),now:now+2*86400000,logger:()=>{}});
assert.equal(localized.status,'completed');assert.equal(localized.result.localized.processedDays,2);
assert.equal(incrementalSqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get().numeric_value,100);
const dayStart=Date.parse('2026-10-14T03:00:00.000Z');for(let i=0;i<251;i++){const at=new Date(dayStart+i*60000).toISOString();add.run(at,at);}
let paged,step=105;do{paged=await runExtraordinaryClosedCertification(incrementalDb,env,{idempotencyKey:key(step++),now:now+3*86400000,logger:()=>{}});assert.ok(['deferred','completed'].includes(paged.status));}while(paged.status!=='completed'&&step<115);
assert.equal(paged.status,'completed','extraordinary requests resume a multi-page day');
assert.equal(incrementalSqlite.prepare("SELECT observation_count FROM weather_daily_aggregates WHERE local_date='2026-10-14'").get().observation_count,251);
incrementalSqlite.close();
console.log("weather closed extraordinary certification tests: OK (durable claim/running recovery, terminal replay, live ownership, quota and lease release)");
