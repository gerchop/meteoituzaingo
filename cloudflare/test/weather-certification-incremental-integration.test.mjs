import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {runIndependentClosedCertification,CLOSED_CERTIFICATION_FLAG,beginClosedCertificationRun,claimClosedCertificationAttempt,reconcileClosedCertificationBatch,validateClosedCertificationFrontier,finalizeClosedCertification} from '../src/weather-closed-certification.js';
import {acquireBackfillLease,releaseBackfillLease} from '../src/weather-rollup-runner.js';
import {weatherHistoryInfo} from '../src/weather-history-info.js';
import {certifiedDailySummary} from '../src/certified-daily-summary.js';

class Statement {
  constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}
  bind(...values){return new Statement(this.db,this.sql,values);}
  async first(){this.db.queries++;return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}
  async all(){this.db.queries++;const results=this.db.sqlite.prepare(this.sql).all(...this.values);this.db.returned+=results.length;return {results,meta:{rows_read:results.length,rows_written:0}};}
  async run(){this.db.queries++;const result=this.db.sqlite.prepare(this.sql).run(...this.values);this.db.written+=Number(result.changes);return {meta:{changes:Number(result.changes),rows_written:Number(result.changes)}};}
}
class D1 {
  constructor(sqlite){this.sqlite=sqlite;this.queries=0;this.returned=0;this.written=0;}
  prepare(sql){return new Statement(this,sql);}
  async batch(items){if(this.beforeBatch)this.beforeBatch(items);this.sqlite.exec('BEGIN');try{const result=[];for(const item of items){if(this.failOn && item.sql.includes(this.failOn))throw new Error('injected failure');result.push(await item.run());}this.sqlite.exec('COMMIT');return result;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}
}
const sqlite=new DatabaseSync(':memory:');
for(const name of ['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql']) sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
const db=new D1(sqlite);
const insert=sqlite.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,50,1000,10,20,0,?)');
function addDay(day,temp=20){const at=`${day}T03:10:00.000Z`;insert.run(at,temp,at);}
for(const date of ['2026-01-01','2026-01-02','2026-01-03'])addDay(date);
let run;
for(let i=0;i<6;i++){run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-04T03:27:00Z'),allowSameDay:true,logger:()=>{}});if(run.complete)break;}
assert.equal(run.complete,true);
assert.equal(run.finalized.checkpointSealed,true);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_checkpoint_records').get().n,8);
assert.equal(sqlite.prepare('SELECT algorithm_version FROM weather_certification_checkpoint').get().algorithm_version,1);
sqlite.exec('BEGIN');try{
  sqlite.exec("DELETE FROM weather_closed_certification_day_evidence WHERE local_date='2026-01-01'");
  assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint').get().daily_evidence_ready,1);
  sqlite.exec("DELETE FROM weather_certification_checkpoint_records WHERE metric='temperature_max'");
  assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint').get().daily_evidence_ready,0);
  sqlite.exec("DELETE FROM weather_closed_certification_day_evidence WHERE local_date='2026-01-02'");
  assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint').get().daily_evidence_ready,0,'a later identifiable loss must not restore structurally damaged trust');
  assert.equal(sqlite.prepare('SELECT restore_daily_ready FROM weather_certification_evidence_mutation_context').get().restore_daily_ready,0);
}finally{sqlite.exec('ROLLBACK');}
sqlite.exec('BEGIN');try{
  const before=sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days').get().n;
  addDay('2026-01-04');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days').get().n,before,'ordinary capture outside the closed frontier adds no dirty-day row');
}finally{sqlite.exec('ROLLBACK');}
sqlite.exec('BEGIN');try{
  sqlite.exec('UPDATE weather_certification_checkpoint SET algorithm_version=2 WHERE id=1');
  addDay('2026-01-04');const incompatibleLease=await acquireBackfillLease(db);
  assert.equal((await beginClosedCertificationRun(db,incompatibleLease,'2026-01-04')).started,true);
  assert.equal(sqlite.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state WHERE id=1').get().p1c7_validation_start,'2026-01-01','an incompatible algorithm version cannot reuse the prefix');
}finally{sqlite.exec('ROLLBACK');}
sqlite.exec('BEGIN');try{
  sqlite.exec("DELETE FROM weather_certification_checkpoint_records WHERE metric='temperature_max'");
  assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1').get().daily_evidence_ready,0,'structural snapshot damage disables localized trust');
  addDay('2026-01-04');const incompleteLease=await acquireBackfillLease(db);
  assert.equal((await beginClosedCertificationRun(db,incompleteLease,'2026-01-04')).started,true);
  assert.equal(sqlite.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state WHERE id=1').get().p1c7_validation_start,'2026-01-01','an incomplete snapshot cannot reuse the prefix');
}finally{sqlite.exec('ROLLBACK');}
addDay('2026-01-04',22);
run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-05T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(run.complete,true,'one new day completes in one invocation');
assert.equal(sqlite.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state WHERE id=1').get().p1c7_validation_start,'2026-01-04','validation reuses the finalized prefix');
assert.equal(run.finalized.checkpointSealed,true);
assert.equal(sqlite.prepare('SELECT through_local_date FROM weather_certification_checkpoint').get().through_local_date,'2026-01-04');
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get().numeric_value,22);
for(const sql of ["DELETE FROM weather_closed_certification_day_evidence WHERE local_date='2026-01-02'","UPDATE weather_daily_aggregates SET temperature_max=999 WHERE local_date='2026-01-02'","UPDATE weather_certification_checkpoint_records SET numeric_value=999 WHERE metric='temperature_max'","UPDATE weather_closed_certification_record_evidence SET numeric_value=999 WHERE metric='temperature_max'"]){sqlite.exec('BEGIN');try{sqlite.exec(sql);assert.equal(sqlite.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'invalidated',sql);}finally{sqlite.exec('ROLLBACK');}}
assert.equal(sqlite.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'sealed','rolled-back mutations preserve the seal');
insert.run('2026-01-02T03:20:00.000Z',50,'2026-01-02T03:20:00.000Z');
assert.equal(sqlite.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'invalidated');
addDay('2026-01-05');
run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-06T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(run.complete,true,'late historical insert and new day are repaired before sealing');
assert.equal(run.localized.processedDays,2,'only the dirty historical day and the new day are rebuilt');
async function finish(scheduled){let result;for(let i=0;i<12;i++){result=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse(scheduled),allowSameDay:true,logger:()=>{}});if(result.complete)return result;}throw new Error('certification did not finish');}
assert.equal(run.finalized.checkpointSealed,true);
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get().numeric_value,50);
sqlite.prepare('UPDATE weather_rollup_state SET dirty_from_local_date=NULL,reconciliation_dirty_from_local_date=NULL WHERE id=1').run();
const canonicalRevision=sqlite.prepare('SELECT canonical_revision FROM weather_rollup_state WHERE id=1').get().canonical_revision;
sqlite.prepare('UPDATE weather_observations SET temperature=10 WHERE observed_at=?').run('2026-01-02T03:20:00.000Z');
assert.equal(sqlite.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'invalidated','updating old maximum invalidates seal');
const correctedState=sqlite.prepare('SELECT canonical_revision,dirty_from_local_date,reconciliation_dirty_from_local_date FROM weather_rollup_state WHERE id=1').get();
assert.equal(correctedState.canonical_revision,canonicalRevision+1);
assert.equal(correctedState.dirty_from_local_date,'2026-01-02');
assert.equal(correctedState.reconciliation_dirty_from_local_date,'2026-01-02');
addDay('2026-01-06');
run=await finish('2026-01-07T03:27:00Z');
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get().numeric_value,22,'full repair discovers the next valid maximum');
sqlite.prepare('DELETE FROM weather_observations WHERE observed_at=?').run('2026-01-04T03:10:00.000Z');
assert.equal(sqlite.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'invalidated','deleting old maximum invalidates seal');
addDay('2026-01-07');
run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-08T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(run.deferred,'day_without_observations','missing historical day prevents sealing instead of being skipped');
insert.run('2026-01-04T03:20:00.000Z',20,'2026-01-04T03:20:00.000Z');
await finish('2026-01-08T03:27:00Z');
const nextMaximum=sqlite.prepare("SELECT numeric_value,observed_at FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get();
assert.equal(nextMaximum.numeric_value,20,'deleting the previous maximum recovers the next valid maximum');
assert.equal(nextMaximum.observed_at,'2026-01-01T03:10:00.000Z','ties preserve the earliest observation');
// Nonadjacent corrections are consumed by generation and extremes are computed
// from canonical observations, even when aggregate validation filters a value.
for(const [at,value] of [['2026-01-01T03:10:00.000Z',100],['2026-01-03T03:10:00.000Z',30],['2026-01-05T03:10:00.000Z',30]]) sqlite.prepare('UPDATE weather_observations SET temperature=? WHERE observed_at=?').run(value,at);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days WHERE pending=1').get().n,3);
addDay('2026-01-08');
run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-09T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(run.localized.processedDays,3);assert.notEqual(run.complete,true);
run=await finish('2026-01-09T03:27:00Z');assert.equal(run.complete,true);
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").get().numeric_value,100);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days WHERE pending=1').get().n,0);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days WHERE generation<>processed_generation').get().n,0);
// A new canonical correction after the read but before its write batch must
// abort that entire batch and retain the newer dirty generation.
addDay('2026-01-09');
sqlite.prepare('UPDATE weather_observations SET temperature=35 WHERE observed_at=?').run('2026-01-03T03:10:00.000Z');
const oldEvidence=sqlite.prepare("SELECT temperature_max FROM weather_certification_daily_records WHERE local_date='2026-01-03'").get().temperature_max;
db.beforeBatch=items=>{if(items.some(item=>item.sql.includes('SET processed_generation='))){db.beforeBatch=null;sqlite.prepare('UPDATE weather_observations SET temperature=36 WHERE observed_at=?').run('2026-01-03T03:10:00.000Z');}};
await assert.rejects(runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-10T03:27:00Z'),allowSameDay:true,logger:()=>{}}),/CHECK constraint failed/);
assert.equal(sqlite.prepare("SELECT temperature_max FROM weather_certification_daily_records WHERE local_date='2026-01-03'").get().temperature_max,oldEvidence);
const raced=sqlite.prepare("SELECT generation,processed_generation,pending FROM weather_certification_dirty_days WHERE local_date='2026-01-03'").get();
assert.equal(raced.pending,1);assert.ok(raced.generation>raced.processed_generation);
addDay('2026-01-10');await finish('2026-01-11T03:27:00Z');
assert.equal(sqlite.prepare("SELECT temperature_max FROM weather_certification_daily_records WHERE local_date='2026-01-03'").get().temperature_max,36);
sqlite.prepare('UPDATE weather_observations SET observed_at=?,temperature=? WHERE observed_at=?').run('2026-01-02T04:10:00.000Z',-100,'2026-01-03T03:10:00.000Z');
assert.deepEqual(sqlite.prepare('SELECT local_date FROM weather_certification_dirty_days WHERE pending=1 ORDER BY local_date').all().map(row=>row.local_date),['2026-01-02','2026-01-03']);
// Reinsert a remaining observation on the source day to avoid certifying a gap.
insert.run('2026-01-03T04:10:00.000Z',20,'2026-01-03T04:10:00.000Z');addDay('2026-01-11');
run=await finish('2026-01-12T03:27:00Z');assert.equal(run.complete,true);
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_min'").get().numeric_value,-100);
addDay('2026-01-12');sqlite.prepare('UPDATE weather_observations SET temperature=40 WHERE observed_at=?').run('2026-01-05T03:10:00.000Z');
sqlite.prepare('UPDATE weather_observations SET temperature=0 WHERE observed_at=?').run('2026-01-02T04:10:00.000Z');
db.beforeBatch=items=>{if(items.some(item=>item.sql.includes('SET processed_generation='))){db.beforeBatch=null;sqlite.exec("UPDATE weather_rollup_state SET backfill_lease_token='new-owner',backfill_fence=backfill_fence+1,backfill_lease_until=datetime('now','+1 minute') WHERE id=1");}};
await assert.rejects(runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-13T03:27:00Z'),allowSameDay:true,logger:()=>{}}),/CHECK constraint failed/);
assert.equal(sqlite.prepare('SELECT backfill_lease_token FROM weather_rollup_state WHERE id=1').get().backfill_lease_token,'new-owner','old owner cannot release the successor lease');
assert.equal(sqlite.prepare("SELECT pending FROM weather_certification_dirty_days WHERE local_date='2026-01-05'").get().pending,1);
sqlite.exec('UPDATE weather_rollup_state SET backfill_lease_token=NULL,backfill_lease_until=NULL WHERE id=1');addDay('2026-01-13');
await finish('2026-01-14T03:27:00Z');assert.equal(sqlite.prepare("SELECT temperature_max FROM weather_certification_daily_records WHERE local_date='2026-01-05'").get().temperature_max,40);
assert.equal(sqlite.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_min'").get().numeric_value,0,'correcting the minimum recomputes the next valid extreme');
sqlite.prepare('DELETE FROM weather_closed_certification_day_evidence WHERE local_date IN (?,?)').run('2026-01-02','2026-01-05');
const proof=sqlite.prepare('SELECT status,daily_evidence_ready FROM weather_certification_checkpoint').get();assert.equal(proof.status,'invalidated');assert.equal(proof.daily_evidence_ready,1);
assert.deepEqual(sqlite.prepare('SELECT local_date FROM weather_certification_dirty_days WHERE pending=1 ORDER BY local_date').all().map(row=>row.local_date),['2026-01-02','2026-01-05']);
const expectedInfo=sqlite.prepare('SELECT MIN(observed_at) AS first_observation,MAX(observed_at) AS last_observation,COUNT(*) AS total_observations FROM weather_observations').get();assert.deepEqual(await weatherHistoryInfo(db),expectedInfo,'missing day evidence is counted from its canonical range');
assert.ok(await certifiedDailySummary(db,'2026-01-06','2026-01-06T03:00:00.000Z','2026-01-07T03:00:00.000Z'),'unaffected evidence remains usable');
assert.equal(await certifiedDailySummary(db,'2026-01-02','2026-01-02T03:00:00.000Z','2026-01-03T03:00:00.000Z'),null);
addDay('2026-01-14');run=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-15T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(run.localized.processedDays,3,'repair is bounded to three days per invocation');
if(!run.complete)run=await finish('2026-01-15T03:27:00Z');assert.equal(run.complete,true);
assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days WHERE pending=1').get().n,0);
sqlite.prepare('DELETE FROM weather_closed_certification_day_evidence WHERE local_date=?').run('2026-01-03');addDay('2026-01-15');
db.beforeBatch=items=>{if(items.some(item=>item.sql.includes('SET processed_generation='))){db.beforeBatch=null;sqlite.prepare('UPDATE weather_observations SET temperature=44 WHERE observed_at=?').run('2026-01-03T04:10:00.000Z');}};
await assert.rejects(runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-16T03:27:00Z'),allowSameDay:true,logger:()=>{}}),/CHECK constraint failed/);
assert.equal(sqlite.prepare("SELECT pending FROM weather_certification_dirty_days WHERE local_date='2026-01-03'").get().pending,1,'concurrent correction does not clear the missing-evidence marker');
run=await finish('2026-01-17T03:27:00Z');assert.equal(run.complete,true);assert.equal(sqlite.prepare("SELECT temperature_max FROM weather_certification_daily_records WHERE local_date='2026-01-03'").get().temperature_max,44);
sqlite.prepare('DELETE FROM weather_certification_daily_records WHERE local_date=?').run('2026-01-06');
assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint').get().daily_evidence_ready,1);
assert.equal(sqlite.prepare("SELECT pending FROM weather_certification_dirty_days WHERE local_date='2026-01-06'").get().pending,1);
addDay('2026-01-16');addDay('2026-01-17');run=await finish('2026-01-18T03:27:00Z');assert.equal(run.complete,true);
assert.ok(sqlite.prepare("SELECT local_date FROM weather_certification_daily_records WHERE local_date='2026-01-06'").get(),'missing daily record is rebuilt');
for(const [metric,tie,direction] of [['temperature_max','temperature_max_at','DESC'],['temperature_min','temperature_min_at','ASC'],['wind_gust_max','wind_gust_max_at','DESC'],['pressure_max','pressure_max_at','DESC'],['pressure_min','pressure_min_at','ASC'],['humidity_max','humidity_max_at','DESC'],['humidity_min','humidity_min_at','ASC'],['precipitation_daily_max','local_date','DESC']]){
  const plan=sqlite.prepare(`EXPLAIN QUERY PLAN SELECT ${metric} FROM weather_certification_daily_records WHERE ${metric} IS NOT NULL ORDER BY ${metric} ${direction},${tie} ASC LIMIT 1`).all().map(row=>row.detail).join(' ');
  assert.match(plan,/USING COVERING INDEX idx_cert_daily_/i,metric);
}
console.log(`P1-C7 runner integration: initial seal, append reuse, late fallback PASS; queries=${db.queries}; rows returned=${db.returned}; writes=${db.written}`);
// An interruption during the sealing batch must roll back both status and
// record snapshot; retry with the same valid lease is safe and idempotent.
const faultDb=new DatabaseSync(':memory:');
for(const name of ['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql'])faultDb.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
faultDb.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,0,?)').run('2026-01-01T03:10:00Z','2026-01-01T03:10:00Z');
const fault=new D1(faultDb), lease=await acquireBackfillLease(fault),meter=()=>({rowsRead:0,reservedRead:0,rowsWritten:0,limit:20000});
assert.equal((await beginClosedCertificationRun(fault,lease,'2026-01-01')).started,true);
assert.equal((await claimClosedCertificationAttempt(fault,lease,'2026-01-02','2026-01-01',{allowSameDay:true})).claimed,true);
assert.equal((await reconcileClosedCertificationBatch(fault,lease,meter())).complete,true);
assert.equal((await validateClosedCertificationFrontier(fault,lease,meter())).complete,true);
faultDb.exec('BEGIN');try{faultDb.exec('UPDATE weather_closed_certification_state SET active_attempt_id=NULL WHERE id=1');const unclaimed=await finalizeClosedCertification(fault,lease);assert.equal(unclaimed.ok,false);assert.equal(unclaimed.reason,'checkpoint_evidence_incomplete');}finally{faultDb.exec('ROLLBACK');}
faultDb.exec('BEGIN');try{faultDb.exec("DELETE FROM weather_closed_certification_record_evidence WHERE metric='temperature_max'");const incomplete=await finalizeClosedCertification(fault,lease);assert.equal(incomplete.ok,false);assert.equal(incomplete.reason,'checkpoint_evidence_incomplete');}finally{faultDb.exec('ROLLBACK');}
for(const sql of ["UPDATE weather_daily_aggregates SET temperature_max=999 WHERE local_date='2026-01-01'","UPDATE weather_closed_certification_day_evidence SET aggregate_fingerprint='tampered' WHERE local_date='2026-01-01'","DELETE FROM weather_closed_certification_day_evidence WHERE local_date='2026-01-01'"]){faultDb.exec('BEGIN');try{faultDb.exec(sql);const revision=faultDb.prepare('SELECT relevant_revision,active_relevant_revision FROM weather_closed_certification_state WHERE id=1').get();assert.notEqual(revision.relevant_revision,revision.active_relevant_revision,sql);}finally{faultDb.exec('ROLLBACK');}}
await assert.rejects(finalizeClosedCertification(fault,lease,{rowsRead:0,reservedRead:0,rowsWritten:0,limit:17}),error=>error.code==='read_budget_prevented');
assert.notEqual(faultDb.prepare('SELECT status FROM weather_closed_certification_state').get().status,'certified','budget exhaustion cannot finalize');
await assert.rejects(finalizeClosedCertification(fault,{...lease,fence:lease.fence+1}),/LEASE_EXPIRED/);
assert.notEqual(faultDb.prepare('SELECT status FROM weather_closed_certification_state').get().status,'certified');
fault.failOn='INSERT INTO weather_certification_checkpoint(id';
await assert.rejects(finalizeClosedCertification(fault,lease),/injected failure/);
assert.notEqual(faultDb.prepare('SELECT status FROM weather_closed_certification_state').get().status,'certified');
assert.equal(faultDb.prepare('SELECT COUNT(*) AS n FROM weather_certification_checkpoint_records').get().n,0);
fault.failOn=null;assert.equal((await finalizeClosedCertification(fault,lease)).checkpointSealed,true);
assert.equal((await finalizeClosedCertification(fault,lease)).ok,false);
const faultInsert=faultDb.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,0,?)');
for(const at of ['2026-01-02T03:10:00Z','2026-01-03T03:10:00Z'])faultInsert.run(at,at);
assert.equal((await beginClosedCertificationRun(fault,lease,'2026-01-03')).started,true);
faultInsert.run('2026-01-02T03:20:00Z','2026-01-02T03:20:00Z');
assert.equal((await beginClosedCertificationRun(fault,lease,'2026-01-03')).restartedAfterRevision,true);
assert.equal(faultDb.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state').get().p1c7_validation_start,'2026-01-01');
assert.equal(faultDb.prepare('SELECT status FROM weather_certification_checkpoint').get().status,'invalidated','full restart cannot leave an older seal eligible');
await releaseBackfillLease(fault,lease);faultDb.close();
console.log('P1-C7 seal interruption, stale fence and revision recovery: PASS');
// 0015 must not treat evidence from an in-flight P1-C6 attempt as a seal.
const legacySqlite=new DatabaseSync(':memory:');
for(const name of ['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql'])legacySqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
const legacyInsert=legacySqlite.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,0,?)');
for(const at of ['2026-01-01T03:10:00Z','2026-01-02T03:10:00Z'])legacyInsert.run(at,at);
legacySqlite.exec("INSERT INTO weather_closed_certification_attempts(attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES('legacy','2026-01-02','2026-01-02','deferred',1,'2026-01-02','2026-01-02','2026-01-02'); UPDATE weather_closed_certification_state SET status='running',active_attempt_id='legacy',active_frontier_local_date='2026-01-02',active_relevant_revision=relevant_revision,reconciliation_cursor_local_date='2026-01-01',validation_cursor_local_date='2026-01-01',dirty_from_local_date='2026-01-01' WHERE id=1;");
legacySqlite.exec(await readFile(new URL('../migrations/0015_add_incremental_certification_checkpoint.sql',import.meta.url),'utf8'));
legacySqlite.exec(await readFile(new URL('../migrations/0016_add_daily_record_evidence.sql',import.meta.url),'utf8'));
legacySqlite.exec(await readFile(new URL('../migrations/0017_add_certification_day_pagination.sql',import.meta.url),'utf8'));
legacySqlite.exec(await readFile(new URL('../migrations/0018_localize_certification_evidence_loss.sql',import.meta.url),'utf8'));
const legacyDb=new D1(legacySqlite);
let legacyRun=await runIndependentClosedCertification(legacyDb,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-03T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(legacyRun.complete,true);assert.equal(legacyRun.finalized.checkpointSealed,false,'legacy attempt is completed without inventing a seal');
assert.equal(legacySqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_checkpoint').get().n,0);
legacySqlite.exec("UPDATE weather_daily_aggregates SET temperature_max=999 WHERE local_date='2026-01-01'");
legacyInsert.run('2026-01-03T03:10:00Z','2026-01-03T03:10:00Z');
legacyRun=await runIndependentClosedCertification(legacyDb,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-04T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(legacyRun.deferred,'daily_mismatch','mismatch is recorded as a repairable invalidation');
assert.equal(legacySqlite.prepare('SELECT dirty_from_local_date FROM weather_closed_certification_state').get().dirty_from_local_date,'2026-01-01');
legacyRun=await runIndependentClosedCertification(legacyDb,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-04T03:27:00Z'),allowSameDay:true,logger:()=>{}});
assert.equal(legacyRun.complete,true);assert.equal(legacyRun.finalized.checkpointSealed,true);
assert.equal(legacySqlite.prepare('SELECT p1c7_validation_start FROM weather_closed_certification_state').get().p1c7_validation_start,'2026-01-01','first new seal rebuilds unverified legacy prefix');
legacySqlite.close();console.log('P1-C6 active attempt transition: PASS');
sqlite.close();
