// Regression documenting the remaining certification blocker; do not treat
// a deferred large day as successful certification.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {CLOSED_CERTIFICATION_FLAG,runIndependentClosedCertification} from '../src/weather-closed-certification.js';
import {aggregateRows,materializeRecords} from '../src/weather-rollups.js';
import worker from '../src/index.js';
import {certifiedDailySummary} from '../src/certified-daily-summary.js';
class Statement{constructor(db,sql,args=[]){Object.assign(this,{db,sql,args});}bind(...args){return new Statement(this.db,this.sql,args);}async first(){return this.db.prepare(this.sql).get(...this.args)||null;}async all(){const results=this.db.prepare(this.sql).all(...this.args);return{results,meta:{rows_read:results.length}};}async run(){if(this.db.beforeRun)this.db.beforeRun(this.sql);const result=this.db.prepare(this.sql).run(...this.args);return{meta:{changes:Number(result.changes),rows_written:Number(result.changes)}};}}
class D1{constructor(db){this.db=db;}prepare(sql){return new Statement(this.db,sql);}async batch(items){this.db.exec('BEGIN');try{const out=[];for(const item of items)out.push(await item.run());this.db.exec('COMMIT');return out;}catch(error){this.db.exec('ROLLBACK');throw error;}}}
const migrations=['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql'];
for(const count of [144,250,251,1440]){
  const sqlite=new DatabaseSync(':memory:');for(const name of migrations)sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
  const put=sqlite.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,?,?)');
  const start=Date.parse('2026-01-01T03:00:00.000Z');for(let i=0;i<count;i++){const at=new Date(start+i*60000).toISOString();put.run(at,i%37===0?null:i%43===0?3000:i%23,at);}
  const db=new D1(sqlite);let result,runs=0,scheduled=Date.parse('2026-01-02T03:27:00Z');
  if(count===251){
    sqlite.beforeRun=sql=>{if(sql.includes('INSERT INTO weather_certification_day_pages')){sqlite.beforeRun=null;sqlite.exec("UPDATE weather_rollup_state SET backfill_lease_token='successor',backfill_fence=backfill_fence+1,backfill_lease_until='2099-01-01T00:00:00.000Z' WHERE id=1");}};
    await assert.rejects(runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:scheduled,allowSameDay:true,logger:()=>{}}),/LEASE_EXPIRED/);
    assert.equal(sqlite.prepare('SELECT backfill_lease_token FROM weather_rollup_state WHERE id=1').get().backfill_lease_token,'successor');
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_day_pages').get().n,0);
    sqlite.exec("UPDATE weather_rollup_state SET backfill_lease_until='2000-01-01T00:00:00.000Z' WHERE id=1");
  }
  do{result=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:scheduled,allowSameDay:true,logger:()=>{}});runs++;if(!result.complete)assert.notEqual(sqlite.prepare('SELECT status FROM weather_closed_certification_state').get().status,'certified');
    if(runs===1&&count>250){sqlite.prepare('UPDATE weather_observations SET temperature=100 WHERE observed_at=?').run(new Date(start+60000).toISOString());sqlite.prepare('DELETE FROM weather_observations WHERE observed_at=?').run(new Date(start+120000).toISOString());const inserted=new Date(start+30000).toISOString();put.run(inserted,7,inserted);if(count===251)sqlite.prepare('UPDATE weather_observations SET observed_at=? WHERE observed_at=?').run(new Date(start+86400000+5000).toISOString(),new Date(start+180000).toISOString());}
    if(runs===1&&count===1440)sqlite.exec("UPDATE weather_rollup_state SET backfill_lease_token='expired-owner',backfill_lease_until='2000-01-01T00:00:00.000Z',backfill_fence=backfill_fence+1 WHERE id=1");
    if(runs===1&&count===251)sqlite.prepare('UPDATE weather_closed_certification_attempts SET run_count=31').run();
    if(result.deferred==='run_limit_rollover')scheduled+=86400000;
  }while(!result.complete&&runs<30);
  assert.equal(result.complete,true,`${count} rows`);
  const rows=sqlite.prepare('SELECT * FROM weather_observations WHERE observed_at<? ORDER BY observed_at').all('2026-01-02T03:00:00.000Z');const expected=aggregateRows(rows).get('2026-01-01');const actual=sqlite.prepare('SELECT * FROM weather_daily_aggregates WHERE local_date=?').get('2026-01-01');
  if(count===1440)assert.equal(actual.observation_count,1440);
  for(const [key,value] of Object.entries(expected))if(Object.hasOwn(actual,key))assert.equal(actual[key],value,`${count} ${key}`);
  for(const [metric,value] of materializeRecords(rows,new Map([['2026-01-01',expected]])))assert.equal(sqlite.prepare('SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric=?').get(metric)?.numeric_value,value.numeric_value);
  const api=await (await worker.fetch(new Request('https://example.org/api/daily-summary?date=2026-01-01'),{HISTORY_DB:db})).json();
  assert.ok(await certifiedDailySummary(db,'2026-01-01','2026-01-01T03:00:00.000Z','2026-01-02T03:00:00.000Z'),'certified daily path is available');
  let rain=0,previous=null;for(const row of rows.filter(row=>row.precip_total!==null).slice(0,300)){const value=row.precip_total;if(!Number.isFinite(value)||value<0||value>2000)continue;rain+=previous===null?value:value>=previous?value-previous:value;previous=value;}
  assert.equal(api.data.precipitation.total,rain,'public precipitation retains the first-300-nonnull contract');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM weather_certification_day_pages').get().n,0);
  if(count===1440){
    const from=new Date(start+60000).toISOString(),to=new Date(start+86400000+30000).toISOString();
    sqlite.prepare('UPDATE weather_observations SET observed_at=? WHERE observed_at=?').run(to,from);
    const at=new Date(start+86400000).toISOString();put.run(at,1,at);
    let repaired,attempts=0;do{repaired=await runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-03T03:27:00Z'),allowSameDay:true,logger:()=>{}});attempts++;}while(!repaired.complete&&attempts<30);
    assert.equal(repaired.complete,true,'localized historical repair resumes all pages');
    const repairedRows=sqlite.prepare('SELECT * FROM weather_observations WHERE observed_at<? ORDER BY observed_at').all('2026-01-02T03:00:00.000Z');
    const repairedExpected=aggregateRows(repairedRows).get('2026-01-01'),repairedActual=sqlite.prepare('SELECT * FROM weather_daily_aggregates WHERE local_date=?').get('2026-01-01');
    for(const [key,value] of Object.entries(repairedExpected))if(Object.hasOwn(repairedActual,key))assert.equal(repairedActual[key],value,`repair ${key}`);
    const allRows=sqlite.prepare('SELECT * FROM weather_observations ORDER BY observed_at').all();
    for(const [metric,value] of materializeRecords(allRows,aggregateRows(allRows))){const actual=sqlite.prepare('SELECT numeric_value,observed_at,local_date FROM weather_certification_checkpoint_records WHERE metric=?').get(metric);assert.deepEqual({...actual},{numeric_value:value.numeric_value,observed_at:value.observed_at,local_date:value.local_date},`localized record ${metric}`);}
    console.log(JSON.stringify({localizedHistoricalDay:count,runs:attempts,complete:true}));
  }
  console.log(JSON.stringify({observations:count,complete:true,runs}));sqlite.close();
}
