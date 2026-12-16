import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { closedFrontierLocalDate, finalizeClosedCertification, recordClosedCertificationOutcome, rolloverClosedCertificationAttempt, runIndependentClosedCertification, CLOSED_CERTIFICATION_FLAG, CLOSED_CERTIFICATION_CRON, CLOSED_CERTIFICATION_MAX_RUNS } from "../src/weather-closed-certification.js";
import { acquireBackfillLease, releaseBackfillLease } from "../src/weather-rollup-runner.js";

class Statement { constructor(db,sql,values=[]){this.db=db;this.sql=sql;this.values=values;} bind(...values){return new Statement(this.db,this.sql,values);} async first(){return this.db.db.prepare(this.sql).get(...this.values)||null;} async all(){const result=this.db.db.prepare(this.sql).all(...this.values);return {results:result,meta:{rows_read:result.length,rows_written:0}};} async run(){const result=this.db.db.prepare(this.sql).run(...this.values);return {meta:{changes:Number(result.changes),rows_read:0,rows_written:Number(result.changes)}};} }
class D1 { constructor(db){this.db=db;} prepare(sql){return new Statement(this,sql);} async batch(statements){this.db.exec("BEGIN");try{const output=[];for(const statement of statements)output.push(await statement.run());this.db.exec("COMMIT");return output;}catch(error){this.db.exec("ROLLBACK");throw error;}} }
const sqlite=new DatabaseSync(":memory:");
for(const name of ["0001_create_weather_observations.sql","0007_create_weather_rollups.sql","0008_add_weather_rollup_control_state.sql","0009_add_weather_rollup_fencing.sql","0010_add_weather_reconciliation_state.sql","0011_add_auto_certification_control.sql","0012_add_closed_certification_state.sql","0013_add_extraordinary_certification_control.sql","0015_add_incremental_certification_checkpoint.sql","0016_add_daily_record_evidence.sql","0017_add_certification_day_pagination.sql", "0018_localize_certification_evidence_loss.sql"]) sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),"utf8"));
const workerConfig=JSON.parse(await readFile(new URL("../wrangler.jsonc",import.meta.url),"utf8"));
const indexSource=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
const configuredCrons=workerConfig.triggers.crons;
assert.equal(configuredCrons.filter((cron)=>cron===CLOSED_CERTIFICATION_CRON).length,1,"the handler cron is configured exactly once");
assert.deepEqual(configuredCrons.filter((cron)=>cron!==CLOSED_CERTIFICATION_CRON),["*/10 * * * *","5,15,25,35,45,55 * * * *","11 3 * * *"],"capture, SMN/CAP, and social crons remain intact");
assert.notEqual(CLOSED_CERTIFICATION_CRON,"5,15,25,35,45,55 * * * *","closed certification never shares the SMN/CAP cron");
const scheduledClosedBlock=indexSource.split("if (event.cron === CLOSED_CERTIFICATION_CRON)")[1].split("if (event.cron === SMN_CRON)")[0];
assert.match(scheduledClosedBlock,/runIndependentClosedCertification/,"scheduled dispatch recognizes the configured closed-certification cron");
const scheduledSmnBlock=indexSource.split("if (event.cron === SMN_CRON)")[1].split("if (event.cron === SOCIAL_CRON)")[0];
assert.match(scheduledSmnBlock,/ingestSmnAlerts/,"the SMN/CAP dispatch remains isolated from independent certification");
await assert.doesNotReject(() => runIndependentClosedCertification({ prepare() { throw new Error("pending schema must not be accessed"); } }, {}, { scheduledTime:Date.parse("2026-10-12T03:27:00.000Z"),logger:()=>{} }),"disabled independent certification exits before schema access");
const database=new D1(sqlite);
const insert=(at,temp=20)=>sqlite.prepare("INSERT INTO weather_observations (observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES (?, ?, 50, 1000, 10, 20, 0, ?)").run(at,temp,at);
const closed=()=>sqlite.prepare("SELECT * FROM weather_closed_certification_state WHERE id=1").get();
assert.equal(closed().status,"idle");
insert("2026-10-10T03:00:00.000Z");
assert.equal(closed().relevant_revision,0,"no frontier does not invent invalidation");
sqlite.prepare("UPDATE weather_closed_certification_state SET active_frontier_local_date='2026-10-10',status='running'").run();
insert("2026-10-10T03:10:00.000Z",21);
assert.equal(closed().relevant_revision,1); assert.equal(closed().dirty_from_local_date,"2026-10-10");
insert("2026-10-11T03:10:00.000Z",22);
assert.equal(closed().relevant_revision,1,"current day does not invalidate active closed frontier");
sqlite.prepare("UPDATE weather_closed_certification_state SET certified_through_local_date='2026-10-10',active_frontier_local_date=NULL,status='certified',dirty_from_local_date=NULL").run();
insert("2026-10-09T03:10:00.000Z",5);
assert.equal(closed().status,"invalidated"); assert.equal(closed().dirty_from_local_date,"2026-10-09","late history preserves minimum dirty date");
assert.equal(closedFrontierLocalDate(Date.parse("2026-10-12T03:27:00.000Z")),"2026-10-11");
// A local isolated run: independent cron needs no capture outcome and leaves global ready untouched.
insert("2026-10-08T03:10:00.000Z",19);
sqlite.prepare("UPDATE weather_closed_certification_state SET status='idle',certified_through_local_date=NULL,active_frontier_local_date=NULL,dirty_from_local_date=NULL,relevant_revision=0,active_relevant_revision=NULL,reconciliation_cursor_local_date=NULL,active_attempt_id=NULL").run();
sqlite.prepare("UPDATE weather_rollup_state SET backfill_lease_until=NULL,backfill_lease_token=NULL,backfill_fence=0,status='ready'").run();
const result=await runIndependentClosedCertification(database,{[CLOSED_CERTIFICATION_FLAG]:"true"},{scheduledTime:Date.parse("2026-10-12T03:27:00.000Z"),logger:()=>{}});
assert.equal(result.enabled,true); assert.equal(result.deferred,"reconcile","three-day bounded reconciliation defers initial historical range");
assert.equal(sqlite.prepare("SELECT status FROM weather_rollup_state WHERE id=1").get().status,"ready","closed certification never forces global status");
assert.equal(sqlite.prepare("SELECT run_count FROM weather_closed_certification_attempts").get().run_count,1);
const duplicate=await runIndependentClosedCertification(database,{[CLOSED_CERTIFICATION_FLAG]:"true"},{scheduledTime:Date.parse("2026-10-12T03:27:00.000Z"),logger:()=>{}});
assert.equal(duplicate.deferred,"claim_rejected","same local-date cron retry cannot re-enter the active attempt"); assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM weather_closed_certification_attempts").get().count,1,"duplicate cron does not create another attempt"); assert.equal(sqlite.prepare("SELECT run_count FROM weather_closed_certification_attempts").get().run_count,1,"duplicate cron does not consume another run");
const resumed=await runIndependentClosedCertification(database,{[CLOSED_CERTIFICATION_FLAG]:"true"},{scheduledTime:Date.parse("2026-10-13T03:25:00.000Z"),logger:()=>{}});
assert.equal(resumed.complete,true,"next ART day resumes bounded reconciliation and validation"); assert.equal(closed().status,"certified"); assert.equal(closed().certified_through_local_date,"2026-10-11"); assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM weather_closed_certification_record_evidence").get().count,8,"all eight closed-frontier record evidences are persisted");
// A late closed-period insert between validation and finalize invalidates the
// active revision, so finalize is fenced out. A current-day insert does not.
sqlite.prepare("UPDATE weather_closed_certification_state SET status='running',active_frontier_local_date='2026-10-11',active_relevant_revision=relevant_revision,validation_frontier_local_date='2026-10-11',validation_relevant_revision=relevant_revision,active_attempt_id=NULL,p1c7_validation_start=NULL,p1c7_checkpoint_generation=NULL").run();
let lease=await acquireBackfillLease(database);
assert.equal(lease.acquired,true);
insert("2026-10-12T03:10:00.000Z",23);
assert.equal((await finalizeClosedCertification(database,lease)).ok,true,"current ART day does not invalidate a closed frontier");
await releaseBackfillLease(database,lease);
sqlite.prepare("UPDATE weather_closed_certification_state SET status='running',active_frontier_local_date='2026-10-11',active_relevant_revision=relevant_revision,validation_frontier_local_date='2026-10-11',validation_relevant_revision=relevant_revision,active_attempt_id='failed-attempt'").run();
sqlite.prepare("INSERT INTO weather_closed_certification_attempts (attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES ('failed-attempt','2026-10-14','2026-10-11','running',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'2026-10-14')").run();
lease=await acquireBackfillLease(database);
insert("2026-10-10T04:10:00.000Z",24);
assert.equal((await finalizeClosedCertification(database,lease)).ok,false,"late historical insert rejects stale finalization");
assert.equal(closed().dirty_from_local_date,"2026-10-10");
await recordClosedCertificationOutcome(database,lease,{attempt_id:"failed-attempt",local_date:"2026-10-14"},"failed","test");
assert.equal(closed().active_attempt_id,null,"failed attempt releases its active link for next-day recovery");
assert.equal(closed().status,"deferred");
await releaseBackfillLease(database,lease);
const disabled=await runIndependentClosedCertification(database,{}, {scheduledTime:Date.now(),logger:()=>{}}); assert.equal(disabled.skipped,"disabled");
// Exhausted attempts roll over atomically: they preserve the active frontier
// and revision, detach only their own link, and leave evidence untouched.
sqlite.prepare("UPDATE weather_closed_certification_state SET status='running',active_frontier_local_date='2026-10-11',active_relevant_revision=7,relevant_revision=7,active_attempt_id='exhausted-attempt',p1c7_validation_start='2026-10-10',p1c7_checkpoint_generation=7").run();
sqlite.prepare("INSERT INTO weather_closed_certification_attempts (attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES ('exhausted-attempt','2026-10-15','2026-10-11','deferred',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'2026-10-15')").run(CLOSED_CERTIFICATION_MAX_RUNS);
lease=await acquireBackfillLease(database); assert.equal(await rolloverClosedCertificationAttempt(database,lease,{attempt_id:"exhausted-attempt",frontier_local_date:"2026-10-11"}),true);
assert.equal(sqlite.prepare("SELECT status FROM weather_closed_certification_attempts WHERE attempt_id='exhausted-attempt'").get().status,"exhausted");
assert.equal(closed().active_attempt_id,null); assert.equal(closed().active_frontier_local_date,"2026-10-11");
assert.equal(closed().p1c7_validation_start,"2026-10-10"); assert.equal(closed().p1c7_checkpoint_generation,7,"rollover preserves incremental checkpoint context");
assert.equal(sqlite.prepare("SELECT relevant_revision FROM weather_closed_certification_rollovers WHERE previous_attempt_id='exhausted-attempt'").get().relevant_revision,7);
await releaseBackfillLease(database,lease);
// Synthetic representative local load: 7,500 ten-minute observations over 53 ART days.
sqlite.exec("DELETE FROM weather_certification_checkpoint; DELETE FROM weather_certification_checkpoint_records; DELETE FROM weather_observations; DELETE FROM weather_daily_aggregates; DELETE FROM weather_closed_certification_day_evidence; DELETE FROM weather_closed_certification_record_evidence; DELETE FROM weather_closed_certification_attempts;");
sqlite.prepare("UPDATE weather_closed_certification_state SET status='idle',certified_through_local_date=NULL,active_frontier_local_date=NULL,active_attempt_id=NULL,relevant_revision=0,active_relevant_revision=NULL,dirty_from_local_date=NULL,reconciliation_cursor_local_date=NULL,validation_frontier_local_date=NULL,validation_cursor_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL").run();
sqlite.prepare("UPDATE weather_rollup_state SET backfill_lease_until=NULL,backfill_lease_token=NULL,backfill_fence=0,status='ready'").run();
const bulk=sqlite.prepare("INSERT INTO weather_observations (observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES (?, ?, 50, 1000, 10, 20, 0, ?)");
sqlite.exec("BEGIN"); for(let index=0; index<7500; index+=1){ const at=new Date(Date.parse("2026-01-01T03:00:00.000Z")+index*600000).toISOString(); bulk.run(at,20+(index%15),at); } sqlite.exec("COMMIT");
const loadRuns=[]; for(let day=0; day<31; day+=1){ const scheduled=Date.parse("2026-02-23T03:25:00.000Z")+day*86400000; const run=await runIndependentClosedCertification(database,{[CLOSED_CERTIFICATION_FLAG]:"true"},{scheduledTime:scheduled,logger:()=>{}}); loadRuns.push(run); if(run.complete) break; }
assert.equal(loadRuns.at(-1).complete,true,"representative load reaches closed certification before the 31-run ceiling"); assert.equal(closed().status,"certified"); assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM weather_closed_certification_day_evidence").get().count,53); assert.equal(sqlite.prepare("SELECT COUNT(*) AS count FROM weather_closed_certification_record_evidence").get().count,8); assert.ok(loadRuns.every((run)=>run.meter.rowsRead<=20000),"each local execution remains inside its reserved operational budget"); assert.ok(loadRuns.length<=31); console.log(`weather closed certification load: observations=7500 runs=${loadRuns.length} maxRowsRead=${Math.max(...loadRuns.map((run)=>run.meter.rowsRead))}`);
// Rollover capacity: the same bounded engine reaches representative longer
// histories by using a new ART-date attempt only after a terminal run-limit.
async function certifyHistoricalDays(days) {
  sqlite.exec("DELETE FROM weather_certification_checkpoint; DELETE FROM weather_certification_checkpoint_records; DELETE FROM weather_observations; DELETE FROM weather_daily_aggregates; DELETE FROM weather_closed_certification_day_evidence; DELETE FROM weather_closed_certification_record_evidence; DELETE FROM weather_closed_certification_rollovers; DELETE FROM weather_closed_certification_attempts;");
  sqlite.prepare("UPDATE weather_closed_certification_state SET status='idle',certified_through_local_date=NULL,active_frontier_local_date=NULL,active_attempt_id=NULL,relevant_revision=0,active_relevant_revision=NULL,dirty_from_local_date=NULL,reconciliation_cursor_local_date=NULL,validation_frontier_local_date=NULL,validation_cursor_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL").run();
  sqlite.prepare("UPDATE weather_rollup_state SET backfill_lease_until=NULL,backfill_lease_token=NULL,backfill_fence=0,status='ready'").run();
  const statement=sqlite.prepare("INSERT INTO weather_observations (observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES (?,20,50,1000,10,20,0,?)");
  const start=Date.parse("2025-01-01T03:00:00.000Z"); sqlite.exec("BEGIN"); for(let day=0;day<days;day+=1){const at=new Date(start+day*86400000).toISOString();statement.run(at,at);} sqlite.exec("COMMIT");
  let scheduled=start+days*86400000+27*60000; let runs=0; let rollovers=0;
  while(runs<300){const result=await runIndependentClosedCertification(database,{[CLOSED_CERTIFICATION_FLAG]:"true"},{scheduledTime:scheduled,allowSameDay:true,logger:()=>{}});runs+=1;if(result.complete)break;if(result.deferred==="run_limit_rollover"){rollovers+=1;scheduled+=86400000;}}
  assert.equal(closed().status,"certified",`${days} ART days certify through bounded rollovers`); assert.ok(runs<=300); return {runs,rollovers};
}
const capacity125=await certifyHistoricalDays(125); const capacity365=await certifyHistoricalDays(365);
assert.ok(capacity125.rollovers>=2,"125 days require safe rollover"); assert.ok(capacity365.rollovers>=6,"365 days require repeated safe rollover");
console.log(`weather closed certification rollover capacity: 125d=${capacity125.runs} runs/${capacity125.rollovers} rollovers; 365d=${capacity365.runs} runs/${capacity365.rollovers} rollovers`);
console.log("weather closed certification tests: OK (migration, bounded reconciliation/validation, late invalidation, recovery and representative load)");
