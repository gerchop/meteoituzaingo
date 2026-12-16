import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { aggregateRows } from "../src/weather-rollups.js";
import { certifiedDailySummary } from "../src/certified-daily-summary.js";
import { weatherHistoryInfo, weatherHistoryMonths } from "../src/weather-history-info.js";
import worker from "../src/index.js";
const sql = new DatabaseSync(":memory:");
for (const name of ["0001_create_weather_observations.sql", "0007_create_weather_rollups.sql", "0008_add_weather_rollup_control_state.sql", "0009_add_weather_rollup_fencing.sql", "0010_add_weather_reconciliation_state.sql", "0011_add_auto_certification_control.sql", "0012_add_closed_certification_state.sql", "0013_add_extraordinary_certification_control.sql", "0015_add_incremental_certification_checkpoint.sql", "0016_add_daily_record_evidence.sql", "0017_add_certification_day_pagination.sql", "0018_localize_certification_evidence_loss.sql"]) sql.exec(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
let queries=0;
const db={prepare(q){let args=[];return {bind(...v){args=v;return this},async all(){queries++;return {results:sql.prepare(q).all(...args)}},async first(){queries++;return sql.prepare(q).get(...args)||null}}}};
const date="2026-10-01", start="2026-10-01T03:00:00.000Z", end="2026-10-02T03:00:00.000Z";
const rows=[{observed_at:"2026-10-01T03:10:00.000Z",temperature:10,humidity:60,pressure:1000,wind_speed:4,wind_gust:8,precip_total:2},{observed_at:"2026-10-01T03:20:00.000Z",temperature:15,humidity:70,pressure:1002,wind_speed:5,wind_gust:9,precip_total:3},{observed_at:"2026-10-02T02:50:00.000Z",temperature:10,humidity:65,pressure:1001,wind_speed:5,wind_gust:9,precip_total:1}];
for (const r of rows) sql.prepare("INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,?,?,?,?,?,?)").run(r.observed_at,r.temperature,r.humidity,r.pressure,r.wind_speed,r.wind_gust,r.precip_total,end);
const day=aggregateRows(rows).get(date);const columns=new Set(sql.prepare("PRAGMA table_info(weather_daily_aggregates)").all().map(x=>x.name));const keys=Object.keys(day).filter(k=>columns.has(k));const vals=keys.map(k=>day[k]);
sql.prepare(`INSERT INTO weather_daily_aggregates (${keys.join(",")},updated_at) VALUES (${keys.map(()=>"?").join(",")},?)`).run(...vals,end);
sql.prepare("INSERT INTO weather_closed_certification_day_evidence VALUES(?,?,?,?,?,?,?)").run(date,3,rows[0].observed_at,rows[2].observed_at,"fixture",0,end);
sql.prepare("INSERT INTO weather_certification_daily_records(local_date,relevant_revision,observation_count,updated_at) VALUES(?,0,3,?)").run(date,end);
sql.prepare("INSERT INTO weather_closed_certification_attempts(attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES('test',?,?,'completed',1,?,?,?)").run(date,date,end,end,date);
sql.prepare("INSERT INTO weather_certification_checkpoint(id,generation,first_local_date,through_local_date,relevant_revision,algorithm_version,attempt_id,status,sealed_at,daily_evidence_ready) VALUES(1,1,?,?,0,1,'test','sealed',?,1)").run(date,date,end);
sql.prepare("UPDATE weather_closed_certification_state SET certified_through_local_date=?,relevant_revision=0").run(date);
const summary=await certifiedDailySummary(db,date,start,end);
const rawInfo=()=>sql.prepare('SELECT MIN(observed_at) AS first_observation,MAX(observed_at) AS last_observation,COUNT(*) AS total_observations FROM weather_observations').get();
assert.deepEqual(await weatherHistoryInfo(db),rawInfo());
assert.deepEqual(await weatherHistoryMonths(db),['2026-10']);
const statisticsRequest=new Request('https://example.org/api/statistics/info');
const statisticsOptimized=await (await worker.fetch(statisticsRequest,{HISTORY_DB:db})).json();
sql.exec('BEGIN');try{sql.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();assert.deepEqual(await (await worker.fetch(statisticsRequest,{HISTORY_DB:db})).json(),statisticsOptimized,'statistics-info JSON equals canonical fallback');}finally{sql.exec('ROLLBACK');}
const monthRequest=new Request('https://example.org/api/statistics?period=month&value=2026-10');
const monthOptimized=await (await worker.fetch(monthRequest,{HISTORY_DB:db})).json();
sql.exec('BEGIN');try{sql.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();assert.deepEqual(await (await worker.fetch(monthRequest,{HISTORY_DB:db})).json(),monthOptimized,'mixed monthly statistics equal canonical fallback');}finally{sql.exec('ROLLBACK');}
sql.exec('BEGIN');try{sql.prepare('DELETE FROM weather_closed_certification_day_evidence WHERE local_date=?').run(date);assert.equal(await certifiedDailySummary(db,date,start,end),null,'missing evidence cannot be served as certified');assert.deepEqual(await(await worker.fetch(monthRequest,{HISTORY_DB:db})).json(),monthOptimized,'missing evidence uses the canonical fallback');}finally{sql.exec('ROLLBACK');}
sql.exec('BEGIN');try{
  const fields=sql.prepare('PRAGMA table_info(weather_daily_aggregates)').all().map(row=>row.name);
  sql.exec(`INSERT INTO weather_daily_aggregates(${fields.join(',')}) SELECT ${fields.map(name=>name==='local_date'?"'2026-09-30'":name).join(',')} FROM weather_daily_aggregates WHERE local_date='2026-10-01'`);
  sql.prepare("INSERT INTO weather_closed_certification_day_evidence SELECT '2026-09-30',canonical_observation_count,first_observed_at,last_observed_at,aggregate_fingerprint,verified_relevant_revision,verified_at FROM weather_closed_certification_day_evidence WHERE local_date=?").run(date);
  sql.prepare("INSERT INTO weather_certification_daily_records(local_date,relevant_revision,observation_count,updated_at) VALUES('2026-09-30',0,3,?)").run(end);
  sql.exec("DELETE FROM weather_certification_dirty_days; UPDATE weather_certification_checkpoint SET status='sealed',daily_evidence_ready=1; UPDATE weather_closed_certification_state SET relevant_revision=0,dirty_from_local_date=NULL;");
  const yearRequest=new Request('https://example.org/api/statistics?period=year&value=2026');const optimizedYear=await(await worker.fetch(yearRequest,{HISTORY_DB:db})).json();
  sql.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();const rawYear=await(await worker.fetch(yearRequest,{HISTORY_DB:db})).json();assert.deepEqual(rawYear.data.daily,optimizedYear.data.daily,'stale evidence before the certified first day is never served');
}finally{sql.exec('ROLLBACK');}
sql.exec('BEGIN');try {sql.prepare('UPDATE weather_certification_checkpoint SET daily_evidence_ready=0').run();assert.deepEqual(await weatherHistoryInfo(db),rawInfo(),'incomplete evidence falls back to canonical metadata');}finally {sql.exec('ROLLBACK');}
sql.exec('BEGIN');try {
  sql.prepare('INSERT INTO weather_observations(observed_at,temperature,created_at) VALUES(?,?,?)').run('2026-10-02T03:10:00.000Z',20,end);
  sql.prepare('INSERT INTO weather_observations(observed_at,temperature,created_at) VALUES(?,?,?)').run('2027-01-01T03:10:00.000Z',20,end);
  assert.deepEqual(await weatherHistoryMonths(db),['2026-10','2027-01']);
  assert.deepEqual(await weatherHistoryInfo(db),rawInfo(),'uncertified tail is counted');
  sql.prepare('DELETE FROM weather_observations WHERE observed_at=?').run(rows[0].observed_at);
  assert.deepEqual(await weatherHistoryInfo(db),rawInfo(),'invalidated day is counted from canonical rows');
  sql.prepare('UPDATE weather_observations SET observed_at=? WHERE observed_at=?').run('2026-10-02T03:20:00.000Z',rows[1].observed_at);
  assert.deepEqual(await weatherHistoryInfo(db),rawInfo(),'moving a row across the frontier is counted exactly');
}finally {sql.exec('ROLLBACK');}
assert.equal(summary.observations,3);assert.equal(summary.temperature.min,10);assert.equal(summary.temperature.minAt,rows[0].observed_at);assert.equal(summary.gust.maxAt,rows[1].observed_at);assert.equal(summary.precipitation.total,4);assert.equal(summary.coverage.expectedObservations,144);
const req=new Request("https://example.org/api/daily-summary?date=2026-10-01"); const env={HISTORY_DB:db};
queries=0;const optimized=await (await worker.fetch(req,env)).json();const optimizedQueries=queries;
sql.exec('BEGIN');try {
  sql.prepare("INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES('2026-09-30',1,1)").run();
  sql.prepare("UPDATE weather_certification_checkpoint SET status='invalidated'").run();
  sql.prepare('UPDATE weather_closed_certification_state SET relevant_revision=1,dirty_from_local_date=?').run('2026-09-30');
  assert.deepEqual(await certifiedDailySummary(db,date,start,end),summary,'unrelated dirty day does not invalidate certified day');
  assert.deepEqual(await (await worker.fetch(req,env)).json(),optimized,'mixed coverage preserves the public API');
  sql.prepare("INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(?,1,1)").run(date);
  assert.equal(await certifiedDailySummary(db,date,start,end),null,'a dirty day must use canonical fallback');
}finally {sql.exec('ROLLBACK');}
sql.exec('BEGIN');try {
  sql.prepare('UPDATE weather_daily_aggregates SET observation_count=301 WHERE local_date=?').run(date);
  sql.prepare('UPDATE weather_closed_certification_day_evidence SET canonical_observation_count=301 WHERE local_date=?').run(date);
  sql.prepare('UPDATE weather_certification_daily_records SET observation_count=301 WHERE local_date=?').run(date);
  sql.prepare('DELETE FROM weather_certification_dirty_days').run();
  sql.prepare("UPDATE weather_certification_checkpoint SET status='sealed',daily_evidence_ready=1").run();
  assert.equal(await certifiedDailySummary(db,date,start,end),null,'the raw 300-sample precipitation contract requires fallback');
}finally {sql.exec('ROLLBACK');}
sql.prepare("UPDATE weather_closed_certification_state SET relevant_revision=1").run();
queries=0;const raw=await (await worker.fetch(req,env)).json();const rawQueries=queries;assert.deepEqual(optimized,raw,"certified API response equals raw fallback");assert.ok(optimizedQueries<rawQueries,`optimized ${optimizedQueries} vs raw ${rawQueries}`);console.log(`daily-summary mixed coverage queries: optimized=${optimizedQueries}, fallback=${rawQueries}`);
sql.prepare("UPDATE weather_closed_certification_state SET relevant_revision=1").run();assert.equal(await certifiedDailySummary(db,date,start,end),null);
sql.prepare("UPDATE weather_closed_certification_state SET relevant_revision=0,dirty_from_local_date=?").run(date);sql.prepare("INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(?,1,1)").run(date);assert.equal(await certifiedDailySummary(db,date,start,end),null);
sql.prepare("UPDATE weather_closed_certification_state SET dirty_from_local_date=NULL,certified_through_local_date='2026-09-30'").run();assert.equal(await certifiedDailySummary(db,date,start,end),null);
assert.equal(await certifiedDailySummary(db,"2026-09-30",start,end),null);
sql.close();console.log("certified daily summary gating and extrema: OK");
