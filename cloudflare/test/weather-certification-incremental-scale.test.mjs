import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {acquireBackfillLease,releaseBackfillLease} from '../src/weather-rollup-runner.js';
import {beginClosedCertificationRun,claimClosedCertificationAttempt,reconcileClosedCertificationBatch,validateClosedCertificationFrontier,finalizeClosedCertification,recordClosedCertificationOutcome,runIndependentClosedCertification,CLOSED_CERTIFICATION_FLAG} from '../src/weather-closed-certification.js';

class Statement {
  constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;}
  bind(...values){return new Statement(this.db,this.sql,values);}
  async first(){this.db.queries++;return this.db.sqlite.prepare(this.sql).get(...this.values)||null;}
  async all(){this.db.queries++;const results=this.db.sqlite.prepare(this.sql).all(...this.values);this.db.returned+=results.length;return {results,meta:{rows_read:results.length,rows_written:0}};}
  async run(){this.db.queries++;const result=this.db.sqlite.prepare(this.sql).run(...this.values);this.db.written+=Number(result.changes);if(this.sql.startsWith('INSERT INTO weather_daily_aggregates '))this.db.reconciled+=Number(result.changes);if(this.sql.startsWith('INSERT INTO weather_closed_certification_day_evidence '))this.db.validated+=Number(result.changes);return {meta:{changes:Number(result.changes),rows_written:Number(result.changes)}};}
}
class D1 {
  constructor(sqlite){this.sqlite=sqlite;this.queries=0;this.returned=0;this.written=0;this.reconciled=0;this.validated=0;}
  prepare(sql){return new Statement(this,sql);}
  async batch(items){this.sqlite.exec('BEGIN');try{const result=[];for(const item of items)result.push(await item.run());this.sqlite.exec('COMMIT');return result;}catch(error){this.sqlite.exec('ROLLBACK');throw error;}}
}
const migrations=['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql'].map(name=>readFileSync(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
const dateOf=ms=>new Date(ms).toISOString().slice(0,10);
const rawStart=Date.parse('2020-01-01T03:00:00Z');
const observationsPerDay=144;
const metricRows=sqlite=>sqlite.prepare('SELECT metric,numeric_value,observed_at,local_date FROM weather_certification_checkpoint_records ORDER BY metric').all();
async function certify(db,frontier){
  const initial={queries:db.queries,returned:db.returned,written:db.written};let reconciled=0,validated=0;const start=performance.now();
  const lease=await acquireBackfillLease(db);assert.equal(lease.acquired,true);
  try{
    const begun=await beginClosedCertificationRun(db,lease,frontier);assert.equal(begun.started,true);
    const claimDate=dateOf(Date.parse(`${frontier}T00:00:00Z`)+86400000);
    const claim=await claimClosedCertificationAttempt(db,lease,claimDate,frontier,{allowSameDay:true});assert.equal(claim.claimed,true);
    let r;do{r=await reconcileClosedCertificationBatch(db,lease,{rowsRead:0,reservedRead:0,rowsWritten:0,limit:20000});assert.ok(!r.deferred);reconciled+=r.processedDays||0;}while(!r.complete);
    let v;do{v=await validateClosedCertificationFrontier(db,lease,{rowsRead:0,reservedRead:0,rowsWritten:0,limit:20000});assert.equal(v.ok,true);validated+=v.processedDays||0;}while(!v.complete);
    const final=await finalizeClosedCertification(db,lease);assert.equal(final.ok,true);assert.equal(final.checkpointSealed,true);
    assert.equal(await recordClosedCertificationOutcome(db,lease,claim.attempt,'completed','finalize'),true);
  }finally{await releaseBackfillLease(db,lease);}
  return {reconciled,validated,queries:db.queries-initial.queries,rowsReturned:db.returned-initial.returned,rowsWritten:db.written-initial.written,ms:Math.round(performance.now()-start)};
}
async function runRunner(db,frontier){
  const initial={queries:db.queries,returned:db.returned,written:db.written,reconciled:db.reconciled,validated:db.validated};let scheduled=Date.parse(`${frontier}T03:27:00Z`)+86400000;let invocations=0;const start=performance.now();
  while(invocations<1000){
    const result=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:scheduled,allowSameDay:true,logger:()=>{}});invocations++;
    if(result.complete){assert.equal(result.finalized?.checkpointSealed,true);break;}
    assert.ok(['reconcile','validate','localized_repair','run_limit_rollover'].includes(result.deferred),`unexpected deferred ${result.deferred}`);
    if(result.deferred==='run_limit_rollover')scheduled+=86400000;
  }
  assert.ok(invocations<1000,'runner did not finish');
  return {invocations,reconciled:db.reconciled-initial.reconciled,validated:db.validated-initial.validated,queries:db.queries-initial.queries,rowsReturned:db.returned-initial.returned,rowsWritten:db.written-initial.written,ms:Math.round(performance.now()-start)};
}
const temporary=mkdtempSync(path.join(tmpdir(),'p1c7-scale-'));
const requested=process.env.P1C7_SCALE_YEARS;
if(requested && !['1','2','3'].includes(requested))throw new Error('Invalid P1C7_SCALE_YEARS');
const scenarios=requested ? [Number(requested)*365] : [365,730,1095];
for(const count of scenarios){
  const source=new DatabaseSync(':memory:');for(const sql of migrations)source.exec(sql);
  const insert=source.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,50,1000,10,20,0,?)');
  source.exec('BEGIN');for(let i=0;i<count;i++)for(let slot=0;slot<observationsPerDay;slot++){const at=new Date(rawStart+i*86400000+slot*600000).toISOString();insert.run(at,20+(i+slot)%10,at);}source.exec('COMMIT');
  const first=new D1(source);const initialization=await certify(first,dateOf(rawStart+(count-1)*86400000));
  source.exec('BEGIN');for(let slot=0;slot<observationsPerDay;slot++){const at=new Date(rawStart+count*86400000+slot*600000).toISOString();insert.run(at,slot===0?100:33,at);}source.exec('COMMIT');
  const clonePath=path.join(temporary,`baseline-${count}.sqlite`).replaceAll("'","''");source.exec(`VACUUM INTO '${clonePath}'`);
  const baselineSqlite=new DatabaseSync(clonePath);baselineSqlite.exec("UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1");
  const baseline=new D1(baselineSqlite);const frontier=dateOf(rawStart+count*86400000);
  const old=await runRunner(baseline,frontier);const optimized=await runRunner(first,frontier);
  assert.equal(optimized.reconciled,1);assert.equal(optimized.validated,1);assert.equal(old.validated,count+1);
  assert.deepEqual(JSON.parse(JSON.stringify(metricRows(source))),JSON.parse(JSON.stringify(metricRows(baselineSqlite))));
  const dayColumns=source.prepare('PRAGMA table_info(weather_daily_aggregates)').all().map(column=>column.name).filter(name=>name!=='updated_at').join(',');
  const compare=(sqlite,sql)=>JSON.parse(JSON.stringify(sqlite.prepare(sql).all()));
  assert.deepEqual(compare(source,`SELECT ${dayColumns} FROM weather_daily_aggregates ORDER BY local_date`),compare(baselineSqlite,`SELECT ${dayColumns} FROM weather_daily_aggregates ORDER BY local_date`),'all daily aggregates match full validation');
  assert.deepEqual(compare(source,'SELECT local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision FROM weather_closed_certification_day_evidence ORDER BY local_date'),compare(baselineSqlite,'SELECT local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision FROM weather_closed_certification_day_evidence ORDER BY local_date'),'daily evidence matches full validation');
  const plan=source.prepare('EXPLAIN QUERY PLAN SELECT * FROM weather_observations WHERE observed_at>=? AND observed_at<? ORDER BY observed_at ASC LIMIT 251').all('2020-01-01','2020-01-02').map(row=>row.detail);
  assert.ok(plan.some(detail=>/SEARCH .*observed_at/i.test(detail)),`date range must use an index: ${plan.join('; ')}`);
  console.log(`indexed range plan (${count} days): ${plan.join('; ')}`);
  console.log(JSON.stringify({years:count/365,observationsPerDay,baseline:old,p1c7:optimized,note:'rowsReturned are SQLite adapter results, not D1 billed rows or rows examined'}));
  console.log(JSON.stringify({years:count/365,scenario:'initialization',...initialization}));
  const newFrontier=dateOf(rawStart+(count+1)*86400000);
  source.exec('BEGIN');for(let slot=0;slot<observationsPerDay;slot++){const at=new Date(rawStart+(count+1)*86400000+slot*600000).toISOString();insert.run(at,25,at);}source.exec('COMMIT');
  const scenarioBase=path.join(temporary,`scenarios-${count}.sqlite`).replaceAll("'","''");source.exec(`VACUUM INTO '${scenarioBase}'`);
  for(const scenario of ['one_correction','three_corrections','delete_max']){
    const localPath=path.join(temporary,`${scenario}-${count}.sqlite`).replaceAll("'","''");
    const localBase=new DatabaseSync(scenarioBase);localBase.exec(`VACUUM INTO '${localPath}'`);localBase.close();
    const local=new DatabaseSync(localPath);const update=local.prepare('UPDATE weather_observations SET temperature=? WHERE observed_at=?');
    if(scenario==='delete_max')local.prepare('DELETE FROM weather_observations WHERE observed_at=?').run(new Date(rawStart+count*86400000).toISOString());
    else for(const [i,day] of (scenario==='one_correction'?[10]:[10,Math.floor(count/2),count-2]).entries())update.run(70+i,new Date(rawStart+day*86400000).toISOString());
    const fullPath=path.join(temporary,`${scenario}-full-${count}.sqlite`).replaceAll("'","''");local.exec(`VACUUM INTO '${fullPath}'`);
    const full=new DatabaseSync(fullPath);full.exec('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1');
    const localized=await runRunner(new D1(local),newFrontier);const fullResult=await runRunner(new D1(full),newFrontier);
    assert.deepEqual(compare(local,'SELECT metric,numeric_value,observed_at,local_date FROM weather_certification_checkpoint_records ORDER BY metric'),compare(full,'SELECT metric,numeric_value,observed_at,local_date FROM weather_certification_checkpoint_records ORDER BY metric'));
    assert.deepEqual(compare(local,`SELECT ${dayColumns} FROM weather_daily_aggregates ORDER BY local_date`),compare(full,`SELECT ${dayColumns} FROM weather_daily_aggregates ORDER BY local_date`));
    assert.deepEqual(compare(local,'SELECT local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint FROM weather_closed_certification_day_evidence ORDER BY local_date'),compare(full,'SELECT local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint FROM weather_closed_certification_day_evidence ORDER BY local_date'));
    assert.equal(localized.validated,scenario==='three_corrections'?4:2);
    const extremePlan=local.prepare('EXPLAIN QUERY PLAN SELECT temperature_max FROM weather_certification_daily_records WHERE temperature_max IS NOT NULL ORDER BY temperature_max DESC,temperature_max_at ASC LIMIT 1').all().map(row=>row.detail);
    assert.ok(extremePlan.some(detail=>/idx_cert_daily_temperature_max/i.test(detail)));
    console.log(JSON.stringify({years:count/365,scenario,localized,full:fullResult,extremePlan}));local.close();full.close();
  }
  source.close();baselineSqlite.close();
}
