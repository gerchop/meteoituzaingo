import { aggregateRows } from "./weather-rollups.js";

const DAY_MS = 86_400_000;
const SAMPLE_MS = 600_000;
const iso = (value) => new Date(value).toISOString();
const localDate = (value) => iso(Date.parse(value) - 3 * 60 * 60 * 1000).slice(0, 10);
const startOfArtDay = (date) => `${date}T03:00:00.000Z`;
const nextDate = (date) => iso(Date.parse(startOfArtDay(date)) + DAY_MS).slice(0, 10);
const finite = Number.isFinite;

function earlier(left, right) { return !left || right < left ? right : left; }
function later(left, right) { return !left || right > left ? right : left; }
function extreme(days, valueKey, atKey, direction) {
  let value = null, at = null;
  for (const day of days) {
    const candidate = day[valueKey], candidateAt = day[atKey];
    if (!finite(candidate) || !candidateAt) continue;
    if (value === null || (direction === "min" ? candidate < value : candidate > value) || candidate === value && candidateAt < at) { value = candidate; at = candidateAt; }
  }
  return { value, at };
}
function weighted(days, name) {
  const count = days.reduce((sum, day) => sum + Number(day[`${name}_count`] || 0), 0);
  const sum = days.reduce((total, day) => total + Number(day[`${name}_sum`] || 0), 0);
  return { count, average: count ? sum / count : null };
}
function publicDay(day) {
  return { date: day.local_date, temperatureMin: day.temperature_min, temperatureMax: day.temperature_max,
    temperatureAvg: day.temperature_count ? day.temperature_sum / day.temperature_count : null,
    precipitation: finite(day.precipitation_total) ? day.precipitation_total : null, observations: day.observation_count };
}

export function statisticsFromExactDays(daysInput, start, end) {
  const days = [...daysInput].sort((a, b) => a.local_date.localeCompare(b.local_date));
  if (!days.length) return null;
  const observations = days.reduce((sum, day) => sum + Number(day.observation_count || 0), 0);
  if (!observations) return null;
  const temperature = weighted(days, "temperature"), humidity = weighted(days, "humidity"), pressure = weighted(days, "pressure");
  const temperatureMin = extreme(days, "temperature_min", "temperature_min_at", "min");
  const temperatureMax = extreme(days, "temperature_max", "temperature_max_at", "max");
  const humidityMin = extreme(days, "humidity_min", "humidity_min_at", "min");
  const humidityMax = extreme(days, "humidity_max", "humidity_max_at", "max");
  const pressureMin = extreme(days, "pressure_min", "pressure_min_at", "min");
  const pressureMax = extreme(days, "pressure_max", "pressure_max_at", "max");
  const gustMax = extreme(days, "gust_max", "gust_max_at", "max");
  const daily = days.map(publicDay); const rainy = daily.filter((day) => finite(day.precipitation) && day.precipitation > 0);
  const wettest = rainy.reduce((best, day) => !best || day.precipitation > best.precipitation ? day : best, null);
  const precipitation = daily.some((day) => finite(day.precipitation)) ? daily.reduce((sum, day) => sum + (finite(day.precipitation) ? day.precipitation : 0), 0) : null;
  const expected = Math.max(1, Math.ceil((Date.parse(end) - Date.parse(start)) / SAMPLE_MS));
  return { firstObservation: days.reduce((value, day) => earlier(value, day.first_observed_at), null), lastObservation: days.reduce((value, day) => later(value, day.last_observed_at), null), observations,
    coverage: { expectedObservations: expected, percentage: Math.min(100, Math.round(observations / expected * 100)), level: Math.round(observations / expected * 100) >= 90 ? "good" : Math.round(observations / expected * 100) >= 60 ? "partial" : "insufficient" },
    temperature: { min: temperatureMin.value, minAt: temperatureMin.at, max: temperatureMax.value, maxAt: temperatureMax.at, average: temperature.average },
    humidity: { min: humidityMin.value, max: humidityMax.value, average: humidity.average },
    pressure: { min: pressureMin.value, max: pressureMax.value, average: pressure.average },
    gust: { max: gustMax.value, maxAt: gustMax.at },
    precipitation: { total: precipitation, rainyDays: rainy.length, wettestDay: wettest ? { date: wettest.date, total: wettest.precipitation } : null }, daily };
}

function account(result,execution){execution.queries++;const meta=result?.meta;if(Number.isFinite(meta?.rows_read))execution.rowsRead+=meta.rows_read;else execution.complete=false;if(Number.isFinite(meta?.rows_written))execution.rowsWritten+=meta.rows_written;else execution.complete=false;}
async function canonicalDays(database, start, end, execution) {
  const rows = []; let cursor = "";
  for (;;) {
    const result = await database.prepare(`SELECT observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total
      FROM weather_observations WHERE observed_at>=? AND observed_at<? AND observed_at>? ORDER BY observed_at LIMIT 5000`).bind(start, end, cursor).all();
    account(result,execution);rows.push(...result.results); if (result.results.length < 5000) break; cursor = result.results.at(-1).observed_at;
  }
  return [...aggregateRows(rows).values()];
}

export async function exactCertifiedStatistics(database, start, end, {execution={}}={}) {
  Object.assign(execution,{mode:'canonical',certifiedDays:0,canonicalSegments:0,queries:0,rowsRead:0,rowsWritten:0,complete:true,fallbackReason:null});
  const firstDate = localDate(start), lastDate = localDate(iso(Date.parse(end) - 1));
  let result;
  try {
    result = await database.prepare(`SELECT s.relevant_revision AS certification_state_revision,d.* FROM weather_certification_checkpoint c
      JOIN weather_closed_certification_state s ON s.id=1
      JOIN weather_daily_aggregates d ON d.local_date>=? AND d.local_date<=? AND d.local_date>=c.first_local_date AND d.local_date<=c.through_local_date
      WHERE c.id=1 AND c.daily_evidence_ready=1 AND c.algorithm_version=1 AND c.status IN ('sealed','invalidated')
      AND s.certified_through_local_date>=c.through_local_date
      AND EXISTS(SELECT 1 FROM weather_closed_certification_day_evidence e WHERE e.local_date=d.local_date AND e.canonical_observation_count=d.observation_count AND e.first_observed_at=d.first_observed_at AND e.last_observed_at=d.last_observed_at AND e.verified_relevant_revision<=c.relevant_revision)
      AND EXISTS(SELECT 1 FROM weather_certification_daily_records r WHERE r.local_date=d.local_date AND r.observation_count=d.observation_count AND r.relevant_revision<=c.relevant_revision)
      AND NOT EXISTS(SELECT 1 FROM weather_certification_dirty_days dirty WHERE dirty.local_date=d.local_date AND dirty.pending=1)
      AND (s.relevant_revision=c.relevant_revision OR (c.status='invalidated' AND EXISTS(SELECT 1 FROM weather_certification_dirty_days dirty WHERE dirty.pending=1 AND dirty.local_date<=c.through_local_date)))
      ORDER BY d.local_date`).bind(firstDate, lastDate).all();
    account(result,execution);
  } catch { execution.complete=false;execution.measurement='unknown';execution.fallbackReason='certified_query_failed';return null; }
  const certified = new Map((result.results || []).map((day) => [day.local_date, day]));
  const selectedRevision=result.results?.[0]?.certification_state_revision;
  const days = []; const fallback = [];let certifiedDays=0;
  for (let date = firstDate;; date = nextDate(date)) {
    const dayStart = startOfArtDay(date), dayEnd = startOfArtDay(nextDate(date));
    const segmentStart = iso(Math.max(Date.parse(start), Date.parse(dayStart))), segmentEnd = iso(Math.min(Date.parse(end), Date.parse(dayEnd)));
    const whole = segmentStart === dayStart && segmentEnd === dayEnd;
    if (whole && certified.has(date)){days.push(certified.get(date));certifiedDays++;} else if (segmentStart < segmentEnd) {
      const prior=fallback.at(-1); if(prior&&prior[1]===segmentStart)prior[1]=segmentEnd;else fallback.push([segmentStart,segmentEnd]);
    }
    if (Date.parse(dayEnd) >= Date.parse(end)) break;
  }
  for (const [segmentStart, segmentEnd] of fallback) days.push(...await canonicalDays(database, segmentStart, segmentEnd,execution));
  if(fallback.length&&selectedRevision!==undefined){const revision=await database.prepare("SELECT relevant_revision FROM weather_closed_certification_state WHERE id=1").all();account(revision,execution);if(revision.results?.[0]?.relevant_revision!==selectedRevision){execution.fallbackReason='revision_changed';execution.mode='canonical';return null;}}
  execution.certifiedDays=certifiedDays;
  execution.canonicalSegments=fallback.length;execution.mode=execution.certifiedDays>0?(fallback.length?'mixed':'rollup'):'canonical';if(execution.mode==='canonical'&&fallback.length)execution.fallbackReason='no_valid_certified_days';execution.measurement=execution.complete?'reported':'partial';execution.rowsRead=execution.complete?execution.rowsRead:null;execution.rowsWritten=execution.complete?execution.rowsWritten:null;
  return statisticsFromExactDays(days, start, end);
}
