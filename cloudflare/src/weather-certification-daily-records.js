import { materializeRecords } from './weather-rollups.js';

// Keep this list aligned with materializeRecords, including its deliberate use
// of all finite raw values rather than the range-filtered aggregate extrema.
export const DAILY_RECORD_METRICS = Object.freeze([
  'temperature_max','temperature_min','wind_gust_max','pressure_max',
  'pressure_min','humidity_max','humidity_min','precipitation_daily_max',
]);

export const DAILY_RECORD_COLUMNS = Object.freeze([
  'local_date','relevant_revision','observation_count',
  ...DAILY_RECORD_METRICS.flatMap(metric => metric==='precipitation_daily_max' ? [metric] : [metric,`${metric}_at`]),
  'updated_at','public_precipitation_total','public_precipitation_complete',
]);

export function computeDailyRecordEvidence(rows, day, revision, now=new Date().toISOString()) {
  if (!Array.isArray(rows) || !rows.length || !day || rows.length!==day.observation_count || !Number.isSafeInteger(revision) || revision<0) throw new Error('P1_C71_INVALID_DAY_EVIDENCE');
  const records=materializeRecords(rows,new Map([[day.local_date,day]]));
  return dailyRecordEvidenceFromRecords(records,day,revision,now);
}
export function dailyRecordEvidenceFromRecords(records,day,revision,now=new Date().toISOString(),publicRain=null) {
  if (!(records instanceof Map) || !day || !day.observation_count || !Number.isSafeInteger(revision) || revision<0) throw new Error('P1_C71_INVALID_DAY_EVIDENCE');
  const output={local_date:day.local_date,relevant_revision:revision,observation_count:day.observation_count,updated_at:now,public_precipitation_total:publicRain?.available?publicRain.total:null,public_precipitation_complete:publicRain?1:0};
  for(const metric of DAILY_RECORD_METRICS){
    const record=records.get(metric);
    output[metric]=record?.numeric_value ?? null;
    if(metric!=='precipitation_daily_max')output[`${metric}_at`]=record?.observed_at ?? null;
  }
  return output;
}
