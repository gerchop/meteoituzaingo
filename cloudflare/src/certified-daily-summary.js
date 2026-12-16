// Returns null unless the entire closed ART day has valid certification evidence.
// Database errors propagate: the caller decides whether to use the raw path.
export async function certifiedDailySummary(database, date, start, end) {
  const started = Date.now();
  const result = await database.prepare(`SELECT d.*,r.public_precipitation_total,r.public_precipitation_complete FROM weather_daily_aggregates d
    JOIN weather_closed_certification_day_evidence e ON e.local_date=d.local_date
    JOIN weather_closed_certification_state s ON s.id=1
    JOIN weather_certification_checkpoint c ON c.id=1
    JOIN weather_certification_daily_records r ON r.local_date=d.local_date
    LEFT JOIN weather_certification_dirty_days dirty ON dirty.local_date=d.local_date AND dirty.pending=1
    WHERE d.local_date=? AND s.certified_through_local_date>=d.local_date
      AND c.first_local_date<=d.local_date AND c.through_local_date>=d.local_date AND c.daily_evidence_ready=1
      AND c.first_local_date>='2010-01-01'
      AND c.status IN ('sealed','invalidated') AND c.algorithm_version=1
      AND (s.relevant_revision=c.relevant_revision OR (c.status='invalidated' AND EXISTS(SELECT 1 FROM weather_certification_dirty_days changed WHERE changed.pending=1 AND changed.local_date<=c.through_local_date)))
      AND dirty.local_date IS NULL AND r.observation_count=d.observation_count
      AND e.verified_relevant_revision<=c.relevant_revision AND r.relevant_revision<=c.relevant_revision
      AND (d.observation_count<=300 OR r.public_precipitation_complete=1)
      AND e.canonical_observation_count=d.observation_count
      AND e.first_observed_at=d.first_observed_at AND e.last_observed_at=d.last_observed_at`).bind(date).all();
  if (Math.random() < 0.01 && result.meta) console.log("[d1-meter]", JSON.stringify({ component: "api", operation: "daily-summary", queries: 1, mode: result.results?.length ? "rollup" : "fallback", durationMs: Date.now()-started, rowsRead: result.meta.rows_read ?? null, rowsWritten: result.meta.rows_written ?? null, sampleRate: 0.01 }));
  const day = result.results?.[0];
  if (!day || !day.observation_count || day.first_observed_at < start || day.last_observed_at >= end) return null;
  const interval = 600000;
  const expectedObservations = Math.max(1, Math.ceil((Date.parse(end)-Date.parse(start))/interval));
  const firstGap=Date.parse(day.first_observed_at)-Date.parse(start), lastGap=Date.parse(end)-Date.parse(day.last_observed_at);
  return {
    observations: day.observation_count, firstObservation: day.first_observed_at, lastObservation: day.last_observed_at,
    coverage: { expectedObservations, percentage: Math.min(100, Math.round(day.observation_count/expectedObservations*100)), partial: firstGap>interval*2 || lastGap>interval*2 },
    temperature: { min: day.temperature_min, minAt: day.temperature_min_at, max: day.temperature_max, maxAt: day.temperature_max_at },
    humidity: { min: day.humidity_min, max: day.humidity_max }, pressure: { min: day.pressure_min, max: day.pressure_max },
    wind: { max: day.wind_max, maxAt: day.wind_max_at }, gust: { max: day.gust_max, maxAt: day.gust_max_at },
    precipitation: { total: day.public_precipitation_complete ? day.public_precipitation_total : day.precipitation_total }
  };
}
