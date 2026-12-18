import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import worker from "../src/index.js";
import { aggregateRows } from "../src/weather-rollups.js";
import { exactCertifiedStatistics, statisticsFromExactDays } from "../src/certified-statistics.js";

const migrations=["0001_create_weather_observations.sql","0007_create_weather_rollups.sql","0008_add_weather_rollup_control_state.sql","0009_add_weather_rollup_fencing.sql","0010_add_weather_reconciliation_state.sql","0011_add_auto_certification_control.sql","0012_add_closed_certification_state.sql","0013_add_extraordinary_certification_control.sql","0015_add_incremental_certification_checkpoint.sql","0016_add_daily_record_evidence.sql","0017_add_certification_day_pagination.sql","0018_localize_certification_evidence_loss.sql"];
const sql=new DatabaseSync(":memory:"); for(const name of migrations)sql.exec(await readFile(new URL(`../migrations/${name}`,import.meta.url),"utf8"));
const rows=[]; const origin=Date.parse("2026-01-01T03:00:00.000Z");
sql.exec("BEGIN");
for(let day=0;day<45;day++)for(let sample=0;sample<144;sample++){
  const observed_at=new Date(origin+day*86400000+sample*600000).toISOString();
  const row={observed_at,temperature:10+day/10+sample/100,humidity:sample%17===0?null:50+sample%30,pressure:sample%23===0?null:990+sample%20,wind_speed:sample%13,wind_gust:sample%29,precip_total:sample%31}; rows.push(row);
  sql.prepare("INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,?,?,?,?,?,?)").run(...Object.values(row),observed_at);
}
const days=[...aggregateRows(rows).values()]; const tableColumns=new Set(sql.prepare("PRAGMA table_info(weather_daily_aggregates)").all().map(row=>row.name));const columns=Object.keys(days[0]).filter(name=>tableColumns.has(name));
const insertDay=sql.prepare(`INSERT INTO weather_daily_aggregates(${columns.join(",")},updated_at) VALUES(${columns.map(()=>"?").join(",")},?)`);
for(const day of days){insertDay.run(...columns.map(k=>day[k]),day.last_observed_at);sql.prepare("INSERT INTO weather_closed_certification_day_evidence VALUES(?,?,?,?,?,?,?)").run(day.local_date,day.observation_count,day.first_observed_at,day.last_observed_at,"fixture",0,day.last_observed_at);sql.prepare("INSERT INTO weather_certification_daily_records(local_date,relevant_revision,observation_count,updated_at) VALUES(?,0,?,?)").run(day.local_date,day.observation_count,day.last_observed_at);}
const last=days.at(-1).local_date;sql.prepare("INSERT INTO weather_closed_certification_attempts(attempt_id,local_date,frontier_local_date,status,run_count,started_at,last_run_at,last_run_local_date) VALUES('eco04',?,?,'completed',1,?,?,?)").run(last,last,rows.at(-1).observed_at,rows.at(-1).observed_at,last);
sql.prepare("INSERT INTO weather_certification_checkpoint(id,generation,first_local_date,through_local_date,relevant_revision,algorithm_version,attempt_id,status,sealed_at,daily_evidence_ready) VALUES(1,1,?,?,0,1,'eco04','sealed',?,1)").run(days[0].local_date,last,rows.at(-1).observed_at);
sql.prepare("UPDATE weather_closed_certification_state SET certified_through_local_date=?,relevant_revision=0").run(last);sql.exec("COMMIT");
let queries=0,returned=0;const db={prepare(q){let args=[];return{bind(...v){args=v;return this},async all(){queries++;const results=sql.prepare(q).all(...args);returned+=results.length;return{results}},async first(){queries++;const row=sql.prepare(q).get(...args)||null;if(row)returned++;return row}}}};

for(const url of ["https://local/api/statistics?period=month&value=2026-01","https://local/api/statistics?period=all"]){
  queries=0;returned=0;const optimized=await(await worker.fetch(new Request(url),{HISTORY_DB:db})).json();const optimizedCost={queries,returned};
  sql.prepare("UPDATE weather_certification_checkpoint SET daily_evidence_ready=0").run();queries=0;returned=0;const canonical=await(await worker.fetch(new Request(url),{HISTORY_DB:db})).json();const canonicalCost={queries,returned};
  assert.deepEqual(optimized,canonical,url);assert.ok(optimizedCost.returned<canonicalCost.returned,JSON.stringify({optimizedCost,canonicalCost}));
  console.log(JSON.stringify({scenario:new URL(url).search,optimized:optimizedCost,canonical:canonicalCost}));sql.prepare("UPDATE weather_certification_checkpoint SET daily_evidence_ready=1").run();
}
const partialStart="2026-01-05T12:10:00.000Z",partialEnd="2026-01-12T17:20:00.000Z";queries=0;returned=0;
const partialExecution={};const partial=await exactCertifiedStatistics(db,partialStart,partialEnd,{execution:partialExecution});const rawRows=rows.filter(row=>row.observed_at>=partialStart&&row.observed_at<partialEnd);const expected=statisticsFromExactDays([...aggregateRows(rawRows).values()],partialStart,partialEnd);
assert.deepEqual(partial,expected,"partial boundaries remain canonical and exact");assert.equal(partialExecution.mode,'mixed');assert.equal(partialExecution.canonicalSegments,2);console.log(JSON.stringify({scenario:"custom-partial",queries,returned,canonicalRows:rawRows.length,outputDays:partial.daily.length}));
let changed=false;const racingDb={prepare(q){const statement=db.prepare(q);return{bind(...values){statement.bind(...values);return this},async all(){if(!changed&&q==="SELECT relevant_revision FROM weather_closed_certification_state WHERE id=1"){changed=true;sql.prepare("UPDATE weather_closed_certification_state SET relevant_revision=1").run();}return statement.all()},async first(){return statement.first()}}}};const racingExecution={};assert.equal(await exactCertifiedStatistics(racingDb,partialStart,partialEnd,{execution:racingExecution}),null);assert.equal(racingExecution.fallbackReason,'revision_changed');sql.prepare("UPDATE weather_closed_certification_state SET relevant_revision=0").run();
for(const [scenario,start,end] of [["closed-day","2026-01-10T03:00:00.000Z","2026-01-11T03:00:00.000Z"],["closed-week","2026-01-10T03:00:00.000Z","2026-01-17T03:00:00.000Z"]]){queries=0;returned=0;const execution={};const result=await exactCertifiedStatistics(db,start,end,{execution});const canonicalRows=rows.filter(row=>row.observed_at>=start&&row.observed_at<end);assert.deepEqual(result,statisticsFromExactDays([...aggregateRows(canonicalRows).values()],start,end));assert.equal(execution.mode,'rollup');assert.equal(execution.canonicalSegments,0);console.log(JSON.stringify({scenario,queries,returned,canonicalRows:canonicalRows.length,outputDays:result.daily.length}));}
const telemetry=[];const originalLog=console.log,originalRandom=Math.random;try{Math.random=()=>0;console.log=(...values)=>telemetry.push(values);await worker.fetch(new Request("https://local/api/statistics?period=month&value=2026-01"),{HISTORY_DB:db});}finally{Math.random=originalRandom;console.log=originalLog;}const event=telemetry.map(values=>values[0]==='[d1-meter]'?JSON.parse(values[1]):null).find(item=>item?.operation==='statistics-certified');assert.equal(event.endpoint,'/api/statistics');assert.equal(event.period,'month');assert.equal(event.mode,'rollup');assert.equal(event.sampleRate,0.01);assert.equal(Object.hasOwn(event,'temporaryFullSampling'),false);
sql.close();console.log("ECO-04 exact certified statistics prototype: PASS");
