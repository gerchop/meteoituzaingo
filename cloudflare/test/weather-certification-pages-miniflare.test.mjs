import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const source=async file=>readFile(new URL(`../src/${file}`,import.meta.url),'utf8');
const files=['weather-closed-certification.js','weather-closed-certification-extraordinary.js','weather-certification-daily-records.js','weather-certification-budget.js','weather-rollup-runner.js','weather-rollup-reconciliation.js','weather-rollup-computation.js','weather-rollups.js','d1-metrics.js'];
const modules=[{type:'ESModule',path:'harness.mjs',contents:`import {runIndependentClosedCertification,CLOSED_CERTIFICATION_FLAG} from './weather-closed-certification.js'; import {runExtraordinaryClosedCertification,EXTRAORDINARY_CERTIFICATION_FLAG} from './weather-closed-certification-extraordinary.js'; import {withSampledD1} from './d1-metrics.js'; export default {async fetch(request,env){let measured;const path=new URL(request.url).pathname;const extra=path.startsWith('/extra');const result=await withSampledD1(env.DB,'certification','test',db=>extra?runExtraordinaryClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true',[EXTRAORDINARY_CERTIFICATION_FLAG]:'true'},{idempotencyKey:path==='/extra2'?'local-extraordinary-budget-02':'local-extraordinary-budget-01',now:Date.parse('2026-01-03T15:00:00Z'),logger:()=>{}}):runIndependentClosedCertification(db,{[CLOSED_CERTIFICATION_FLAG]:'true'},{scheduledTime:Date.parse('2026-01-02T03:27:00Z'),allowSameDay:true,logger:()=>{}}),{rate:1,logger:(_tag,json)=>measured=JSON.parse(json)});return Response.json({result,measured})}};`}];
for(const file of files)modules.push({type:'ESModule',path:file,contents:await source(file)});
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'certification-pages',compatibilityDate:'2026-09-10',modules,d1Databases:['DB']}]}));
try{
  const sqlite=new DatabaseSync(':memory:');
  for(const name of ['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql'])sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
  const schema=sqlite.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND type IN ('table','index','trigger') ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END,rowid").all();
  const db=await mf.getD1Database('DB');for(const item of schema)await db.prepare(item.sql).run();
  await db.batch([db.prepare("INSERT INTO weather_rollup_state(id,updated_at) VALUES(1,'2026-01-01')"),db.prepare('INSERT INTO weather_closed_certification_state(id) VALUES(1)'),db.prepare('INSERT INTO weather_certification_write_context(id,local_date) VALUES(1,NULL)'),db.prepare('INSERT INTO weather_certification_evidence_mutation_context(id) VALUES(1)')]);
  const start=Date.parse('2026-01-01T03:00:00.000Z');
  for(let offset=0;offset<251;offset+=100){const items=[];for(let i=offset;i<Math.min(offset+100,251);i++){const at=new Date(start+i*60000).toISOString();items.push(db.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,?,?)').bind(at,i%23,at));}await db.batch(items);}
  let response=await mf.dispatchFetch('https://harness.test/'),body=await response.json(),result=body.result;assert.equal(result.deferred,'day_page_pending');
  const partial=await db.prepare('SELECT cursor_observed_at,complete FROM weather_certification_day_pages').first();assert.equal(partial.complete,0);
  await db.prepare('UPDATE weather_observations SET temperature=100 WHERE observed_at=?').bind(new Date(start+60000).toISOString()).run();
  let runs=1;do{response=await mf.dispatchFetch('https://harness.test/');assert.equal(response.status,200);body=await response.json();result=body.result;runs++;}while(!result.complete&&runs<12);
  assert.equal(result.complete,true);const count=await db.prepare('SELECT observation_count,temperature_max FROM weather_daily_aggregates WHERE local_date=?').bind('2026-01-01').first();assert.deepEqual(count,{observation_count:251,temperature_max:20});
  assert.equal((await db.prepare("SELECT numeric_value FROM weather_certification_checkpoint_records WHERE metric='temperature_max'").first()).numeric_value,100);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM weather_certification_day_pages').first()).n,0);
  assert.equal(result.meter.operational.measuredRowsRead,body.measured.rowsRead,'same-scope runner and D1 telemetry read counts must agree');
  assert.equal(result.meter.operational.rowsWritten,body.measured.rowsWritten,'same-scope runner and D1 telemetry write counts must agree');
  console.log('Miniflare D1 durable pages: PASS',JSON.stringify({runs,legacyRunnerCounter:result.meter?.rowsRead,operational:result.meter.operational,measured:body.measured}));
  await db.prepare('DELETE FROM weather_closed_certification_day_evidence WHERE local_date=?').bind('2026-01-01').run();
  assert.equal((await db.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1').first()).daily_evidence_ready,1);
  assert.equal((await db.prepare('SELECT pending FROM weather_certification_dirty_days WHERE local_date=?').bind('2026-01-01').first()).pending,1);
  await db.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,20,50,1000,10,20,0,?)').bind('2026-01-02T03:10:00.000Z','2026-01-02T03:10:00.000Z').run();
  let extraResponse=await mf.dispatchFetch('https://harness.test/extra');assert.equal(extraResponse.status,200);let extra=await extraResponse.json();assert.equal(extra.result.status,'deferred','repair of the 251-observation day is paginated');
  // A distinct local test key resumes the same durable attempt without a loop
  // in the Worker; these requests are exclusively against the Miniflare binding.
  assert.equal(extra.result.result.localized.deferred,'day_page_pending');
  extraResponse=await mf.dispatchFetch('https://harness.test/extra2');assert.equal(extraResponse.status,200);extra=await extraResponse.json();assert.equal(extra.result.status,'completed');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM weather_certification_dirty_days WHERE pending=1').first()).n,0);
  const internal=extra.result.result.meter.operational,externalKnown=extra.measured.reportedRowsRead-internal.measuredRowsRead;
  assert.equal(internal.externalReservedRead,2048);assert.ok(externalKnown>=0 && externalKnown<=internal.externalReservedRead);
  console.log('Miniflare extraordinary budget:',JSON.stringify({wholeRequestRowsRead:extra.measured.rowsRead,wholeRequestReportedRowsRead:extra.measured.reportedRowsRead,runnerRowsRead:internal.measuredRowsRead,externalKnownLowerBound:externalKnown,externalReserve:internal.externalReservedRead}));sqlite.close();
}finally{await mf.dispose();}
