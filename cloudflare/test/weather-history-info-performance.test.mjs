import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFile} from 'node:fs/promises';
import {weatherHistoryInfo} from '../src/weather-history-info.js';
import worker from '../src/index.js';

const migrations=['0001_create_weather_observations.sql','0007_create_weather_rollups.sql','0008_add_weather_rollup_control_state.sql','0009_add_weather_rollup_fencing.sql','0010_add_weather_reconciliation_state.sql','0011_add_auto_certification_control.sql','0012_add_closed_certification_state.sql','0013_add_extraordinary_certification_control.sql','0015_add_incremental_certification_checkpoint.sql','0016_add_daily_record_evidence.sql','0017_add_certification_day_pagination.sql','0018_localize_certification_evidence_loss.sql'];
for(const days of [30,365,730,1095]){
  const sqlite=new DatabaseSync(':memory:');for(const name of migrations)sqlite.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),'utf8'));
  const put=sqlite.prepare('INSERT INTO weather_observations(observed_at,temperature,created_at) VALUES(?,20,?)');
  const evidence=sqlite.prepare('INSERT INTO weather_closed_certification_day_evidence(local_date,canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision,verified_at) VALUES(?,144,?,?,?,?,?)');
  const aggregate=sqlite.prepare('INSERT INTO weather_daily_aggregates(local_date,first_observed_at,last_observed_at,observation_count,temperature_count,temperature_sum,temperature_min,temperature_min_at,temperature_max,temperature_max_at,updated_at) VALUES(?,?,?,144,144,2880,20,?,20,?,?)');
  const records=sqlite.prepare('INSERT INTO weather_certification_daily_records(local_date,relevant_revision,observation_count,updated_at) VALUES(?,0,144,?)');
  const start=Date.parse('2020-01-01T03:00:00.000Z');let first,last,date;
  sqlite.exec('BEGIN');for(let d=0;d<days;d++){
    let dayFirst,dayLast;for(let i=0;i<144;i++){const at=new Date(start+d*86400000+i*600000).toISOString();put.run(at,at);dayFirst??=at;dayLast=at;first??=at;last=at;}
    date=new Date(start+d*86400000).toISOString().slice(0,10);evidence.run(date,dayFirst,dayLast,'fixture',0,dayLast);aggregate.run(date,dayFirst,dayLast,dayFirst,dayFirst,dayLast);records.run(date,dayLast);
  }sqlite.exec('COMMIT');
  sqlite.prepare("INSERT INTO weather_closed_certification_attempts(attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES('measure',?,?,'completed',1,?,?,?)").run(date,date,last,last,date);
  sqlite.prepare("INSERT INTO weather_certification_checkpoint(id,generation,first_local_date,through_local_date,relevant_revision,algorithm_version,attempt_id,status,sealed_at,daily_evidence_ready) VALUES(1,1,'2020-01-01',?,0,1,'measure','sealed',?,1)").run(date,last);
  sqlite.prepare('UPDATE weather_closed_certification_state SET certified_through_local_date=?').run(date);
  let queries=0,returned=0, optimizedSql;
  const db={prepare(q){let args=[];return{bind(...a){args=a;return this},async all(){queries++;optimizedSql=q;const results=sqlite.prepare(q).all(...args);returned+=results.length;return{results}},async first(){queries++;const result=sqlite.prepare(q).get(...args);if(result)returned++;return result}}}};
  const baseline='SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations';
  let t=performance.now();const raw=sqlite.prepare(baseline).get();const rawMs=performance.now()-t;
  t=performance.now();const result=await weatherHistoryInfo(db);const optimizedMs=performance.now()-t;
  assert.deepEqual(result,raw);assert.equal(result.total_observations,days*144);assert.equal(queries,1);
  const plan=sqlite.prepare(`EXPLAIN QUERY PLAN ${optimizedSql}`).all().map(x=>x.detail);
  assert.ok(plan.some(x=>/weather_closed_certification_day_evidence|INDEX.*sqlite_autoindex_weather_closed_certification_day_evidence/i.test(x)));
  console.log(JSON.stringify({days,observations:days*144,rawQueries:1,optimizedQueries:queries,rawMs:+rawMs.toFixed(2),optimizedMs:+optimizedMs.toFixed(2),evidenceDays:days,plan,note:'SQLite timing only; D1 billed rows not measured'}));
  const request=new Request('https://example.org/api/statistics?period=all');queries=0;returned=0;t=performance.now();const fast=await (await worker.fetch(request,{HISTORY_DB:db})).json();const fastStats={queries,returned,ms:+(performance.now()-t).toFixed(2)};
  sqlite.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();queries=0;returned=0;t=performance.now();const canonical=await (await worker.fetch(request,{HISTORY_DB:db})).json();const rawStats={queries,returned,ms:+(performance.now()-t).toFixed(2)};
  assert.deepEqual(fast,canonical,`statistics all ${days} days`);assert.ok(fastStats.returned<rawStats.returned);
  console.log(JSON.stringify({days,scenario:'statistics-all',optimized:fastStats,canonical:rawStats,note:'returned rows are not D1 billed rows'}));
  sqlite.exec('BEGIN');try{
    sqlite.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=1').run();
    sqlite.prepare('UPDATE weather_observations SET temperature=21 WHERE observed_at=?').run(new Date(start+10*86400000).toISOString());
    queries=0;returned=0;const mixed=await (await worker.fetch(request,{HISTORY_DB:db})).json();const mixedReturned=returned;
    sqlite.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();queries=0;returned=0;const correctedRaw=await (await worker.fetch(request,{HISTORY_DB:db})).json();
    assert.deepEqual(mixed,correctedRaw,`dirty-day statistics ${days} days`);assert.ok(mixedReturned<returned);
    console.log(JSON.stringify({days,scenario:'statistics-dirty-day',mixedReturned,rawReturned:returned}));
  }finally{sqlite.exec('ROLLBACK');}
  sqlite.exec('BEGIN');try{
    sqlite.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=1').run();
    const missingDate=new Date(start+10*86400000).toISOString().slice(0,10);sqlite.prepare('DELETE FROM weather_closed_certification_day_evidence WHERE local_date=?').run(missingDate);
    assert.equal(sqlite.prepare('SELECT daily_evidence_ready FROM weather_certification_checkpoint').get().daily_evidence_ready,1);
    queries=0;returned=0;const mixed=await (await worker.fetch(request,{HISTORY_DB:db})).json();const mixedReturned=returned;
    sqlite.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();queries=0;returned=0;const canonicalMissing=await (await worker.fetch(request,{HISTORY_DB:db})).json();
    assert.deepEqual(mixed,canonicalMissing,`missing-evidence statistics ${days} days`);assert.ok(mixedReturned<returned);
    console.log(JSON.stringify({days,scenario:'statistics-missing-evidence',mixedReturned,rawReturned:returned}));
  }finally{sqlite.exec('ROLLBACK');}sqlite.close();
}
