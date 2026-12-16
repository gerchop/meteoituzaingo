// LOCAL ONLY: exercise the recovered production Worker against the expanded
// schema using a real Miniflare D1 binding. This is not a complete A–N test.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readdir, readFile } from 'node:fs/promises';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { aggregateRows } from '../src/weather-rollups.js';
import oldWorker from '../src/production-reference.js';
import safeRollback from '../src/p02-rollback-experimental.js';
import candidate from '../src/index.js';

const sqlite = new DatabaseSync(':memory:');
for (const name of (await readdir(new URL('../migrations/',import.meta.url))).filter(x=>/^00(0[1-9]|1[0-8])_.*\.sql$/.test(x)).sort()) sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
const schema=sqlite.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND type IN ('table','index','trigger') ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END,rowid").all();
const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:'p02-local',modules:true,script:'export default {fetch(){return new Response("local")}}',compatibilityDate:'2026-08-18',d1Databases:['DB']}]}));
try {
  const db=await mf.getD1Database('DB');
  for (const item of schema) await db.prepare(item.sql).run();
  await db.batch([db.prepare("INSERT INTO weather_rollup_state(id,status,updated_at) VALUES(1,'backfilling','2026-11-27')"),db.prepare('INSERT INTO weather_closed_certification_state(id) VALUES(1)'),db.prepare('INSERT INTO weather_certification_write_context(id,local_date) VALUES(1,NULL)'),db.prepare('INSERT INTO weather_certification_evidence_mutation_context(id) VALUES(1)')]);
  const rows=[];const start=Date.parse('2026-08-19T03:10:00Z');
  for(let i=0;i<100;i++){const at=new Date(start+i*86400000).toISOString();rows.push({observed_at:at,temperature:20,humidity:50,pressure:1000,wind_speed:10,wind_gust:20,precip_total:0,created_at:at});}
  for(let i=0;i<rows.length;i+=50) await db.batch(rows.slice(i,i+50).map(r=>db.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(...Object.values(r))));
  const stored=(await db.prepare('SELECT * FROM weather_observations ORDER BY observed_at').all()).results;
  const days=aggregateRows(stored); const keys=['local_date','first_observed_at','last_observed_at','observation_count','temperature_count','temperature_sum','temperature_min','temperature_min_at','temperature_max','temperature_max_at','humidity_count','humidity_sum','humidity_min','humidity_min_at','humidity_max','humidity_max_at','pressure_count','pressure_sum','pressure_min','pressure_min_at','pressure_max','pressure_max_at','wind_count','wind_sum','wind_max','wind_max_at','gust_max','gust_max_at','precipitation_total','precipitation_sample_count','last_precip_total','last_precip_observed_at'];
  const aggregates=[...days.values()];
  for(let i=0;i<aggregates.length;i+=40) await db.batch(aggregates.slice(i,i+40).map(d=>db.prepare(`INSERT INTO weather_daily_aggregates(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')})`).bind(...keys.map(k=>d[k]??null))));
  for(let i=0;i<65;i++){const d=aggregates[i];const fingerprint=createHash('sha256').update(keys.map(k=>`${k}:${d[k]??''}`).join('|')).digest('hex');await db.prepare("INSERT INTO weather_closed_certification_day_evidence(local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision,verified_at) VALUES(?,?,?,?,?,0,'2026-11-11')").bind(d.local_date,d.observation_count,d.first_observed_at,d.last_observed_at,fingerprint).run();}
  const metrics=[['temperature_max',20],['temperature_min',20],['wind_gust_max',20],['pressure_max',1000],['pressure_min',1000],['humidity_max',50],['humidity_min',50],['precipitation_daily_max',0]];
  for(const [metric,value] of metrics){const isRain=metric==='precipitation_daily_max';await db.prepare('INSERT INTO weather_certification_checkpoint_records(metric,numeric_value,observed_at,local_date,generation) VALUES(?,?,?,?,1)').bind(metric,value,isRain?null:rows[0].observed_at,isRain?'2026-08-19':null).run();await db.prepare("INSERT INTO weather_closed_certification_record_evidence(metric,numeric_value,observed_at,local_date,certified_through_local_date,certified_relevant_revision,certified_at) VALUES(?,?,?,?, '2026-11-11',0,'2026-11-11')").bind(metric,value,isRain?null:rows[0].observed_at,isRain?'2026-08-19':null).run();}
  await db.batch([
    db.prepare("INSERT INTO weather_closed_certification_attempts(attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date,last_phase) VALUES('fixture','2026-11-12','2026-11-11','deferred',16,'2026-11-12','2026-11-26','2026-11-26','validate')"),
    db.prepare("INSERT INTO weather_certification_checkpoint(id,generation,first_local_date,through_local_date,relevant_revision,algorithm_version,attempt_id,status,sealed_at,daily_evidence_ready) VALUES(1,1,'2026-08-19','2026-10-22',0,1,'fixture','sealed','2026-11-11',1)"),
    db.prepare("UPDATE weather_closed_certification_state SET status='running',certified_through_local_date='2026-10-22',active_frontier_local_date='2026-11-11',active_frontier_end_observed_at='2026-11-12T03:00:00.000Z',active_attempt_id='fixture',relevant_revision=0,active_relevant_revision=0,dirty_from_local_date='2026-10-23',reconciliation_cursor_local_date='2026-11-12',validation_cursor_local_date='2026-09-28' WHERE id=1")
  ]);
  const event={cron:'27 3 * * *',scheduledTime:Date.parse('2026-11-27T03:27:00Z')};
  const env={HISTORY_DB:db,WEATHER_API_KEY:'local-fixture',WEATHER_STATION_ID:'local-fixture',ROLLUP_AUTO_INCREMENTAL_ENABLED:'true',ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED:'true',ROLLUP_EXTRAORDINARY_CERTIFICATION_ENABLED:'true'};
  await db.prepare("UPDATE weather_rollup_state SET observation_count=100,rollup_cursor_observed_at=?,last_observed_at=? WHERE id=1").bind(rows.at(-1).observed_at,rows.at(-1).observed_at).run();
  const previousFetch=globalThis.fetch;const fresh=new Date().toISOString();
  try {
    globalThis.fetch=async input=>String(input).startsWith('https://api.weather.com/')?Response.json({observations:[{obsTimeUtc:fresh,humidity:50,metric:{temp:20,pressure:1000,windSpeed:10,windGust:20,precipTotal:0}}]}):new Response('',{status:503});
    const tasks=[];await safeRollback.scheduled({cron:'*/10 * * * *',scheduledTime:Date.now()},env,{waitUntil(p){tasks.push(p)}});await Promise.all(tasks);
  } finally {globalThis.fetch=previousFetch;}
  const rollup=await db.prepare('SELECT observation_count,rollup_cursor_observed_at FROM weather_rollup_state WHERE id=1').first();
  const ema=await db.prepare('SELECT data_freshness,capture_health FROM ema_health_state WHERE id=1').first();
  assert.equal(rollup.observation_count,101);assert.equal(rollup.rollup_cursor_observed_at,fresh);assert.equal(ema.capture_health,'OK');assert.equal(ema.data_freshness,'FRESH');
  console.log('Experimental rollback natural capture, EMA and incremental using mocked upstream: PASS');
  const safePending=[];await safeRollback.scheduled(event,env,{waitUntil(p){safePending.push(p)}});await Promise.all(safePending);
  const unchanged=await db.prepare('SELECT status,daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1').first();
  assert.equal(unchanged.status,'sealed');assert.equal(unchanged.daily_evidence_ready,1);
  const blocked=await safeRollback.fetch(new Request('https://example.invalid/api/admin/weather-rollups/closed-certification/run',{method:'POST'}),env,{});
  assert.equal(blocked.status,503);
  console.log('Experimental rollback: closed cron suppressed and manual historical mutation refused: PASS');
  const pending=[];await oldWorker.scheduled(event,env,{waitUntil(p){pending.push(p)}});await Promise.all(pending);
  const state=await db.prepare('SELECT relevant_revision,active_relevant_revision,dirty_from_local_date,validation_cursor_local_date FROM weather_closed_certification_state WHERE id=1').first();
  const checkpoint=await db.prepare('SELECT status,daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1').first();
  const attempt=await db.prepare("SELECT status,last_phase FROM weather_closed_certification_attempts WHERE attempt_id='fixture'").first();
  console.log('Recovered Worker after P1-C7 checkpoint:',JSON.stringify({state,checkpoint,attempt}));
  assert.equal(state.validation_cursor_local_date,'2026-09-28');
  assert.notEqual(checkpoint.status,'sealed','old Worker modifies sealed P1-C7 evidence');
  assert.ok(state.relevant_revision>state.active_relevant_revision,'old validation invalidates its active revision');
  console.log('P0.2 actual old-Worker rollback interleaving: UNSAFE for continued certification, detected');
  const resumed=[];await candidate.scheduled({cron:'27 3 * * *',scheduledTime:Date.parse('2026-11-28T03:27:00Z')},env,{waitUntil(p){resumed.push(p)}});await Promise.all(resumed);
  const recovered=await db.prepare('SELECT relevant_revision,active_relevant_revision,reconciliation_cursor_local_date,validation_cursor_local_date FROM weather_closed_certification_state WHERE id=1').first();
  console.log('Candidate reactivation after old-Worker invalidation:',JSON.stringify(recovered));
  assert.equal(recovered.active_relevant_revision,recovered.relevant_revision,'new runner must fence against the updated revision');
  assert.ok(recovered.reconciliation_cursor_local_date>'2026-09-28','new runner must advance repair after the invalidated day');
  console.log('Experimental reactivation resumes repair: PASS');
  let finalState=null;let iterations=0;
  while(iterations<55){
    const scheduledTime=Date.parse('2026-11-29T03:27:00Z')+iterations*86400000;
    const work=[];await candidate.scheduled({cron:'27 3 * * *',scheduledTime},env,{waitUntil(p){work.push(p)}});await Promise.all(work);
    finalState=await db.prepare('SELECT status,certified_through_local_date,active_frontier_local_date,reconciliation_cursor_local_date,validation_cursor_local_date FROM weather_closed_certification_state WHERE id=1').first();
    iterations++;
    if(finalState.status==='certified'&&finalState.certified_through_local_date==='2026-11-11')break;
  }
  console.log('Simulated daily continuation:',JSON.stringify({iterations,finalState}));
  assert.equal(finalState?.status,'certified','the interrupted synthetic frontier must eventually certify');
  assert.equal(finalState?.certified_through_local_date,'2026-11-11');
  assert.equal((await db.prepare('SELECT count(*) AS n FROM weather_observations').first()).n,101);
  console.log('Synthetic active frontier completed after reactivation: PASS');
  const next=[];await candidate.scheduled({cron:'27 3 * * *',scheduledTime:Date.parse('2026-11-13T03:27:00Z')},env,{waitUntil(p){next.push(p)}});await Promise.all(next);
  const nextState=await db.prepare('SELECT status,certified_through_local_date,active_frontier_local_date FROM weather_closed_certification_state WHERE id=1').first();
  assert.equal(nextState.status,'certified');assert.equal(nextState.certified_through_local_date,'2026-11-12');
  console.log('Synthetic next closed frontier certified: PASS');
  await db.prepare('INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,21,50,1000,10,20,0,?)').bind('2026-09-28T03:11:00.000Z','2026-09-28T03:11:00.000Z').run();
  const dirty=await db.prepare('SELECT local_date,pending FROM weather_certification_dirty_days WHERE local_date=?').bind('2026-09-28').first();assert.equal(dirty?.pending,1);
  const repair=[];await candidate.scheduled({cron:'27 3 * * *',scheduledTime:Date.parse('2026-11-14T03:27:00Z')},env,{waitUntil(p){repair.push(p)}});await Promise.all(repair);
  const repaired=await db.prepare('SELECT status,certified_through_local_date FROM weather_closed_certification_state WHERE id=1').first();
  assert.equal(repaired.status,'certified');assert.equal(repaired.certified_through_local_date,'2026-11-13');
  assert.equal((await db.prepare('SELECT pending FROM weather_certification_dirty_days WHERE local_date=?').bind('2026-09-28').first()).pending,0);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM weather_observations').first()).n,102);
  console.log('Synthetic localized late-insertion repair: PASS');
} finally { await mf.dispose(); sqlite.close(); }
