// One SQLite statement gives the metadata and both counts a consistent snapshot.
// A sealed prefix may contain locally invalidated days: count only those days
// from the canonical indexed range, never from stale daily evidence. The
// fixed UTC-3 bounds are only used for prefixes starting in 2010 or later.
export async function weatherHistoryInfo(database) {
  try {
    const started=Date.now();
    const result=await database.prepare(`SELECT
      (SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1) AS first_observation,
      (SELECT observed_at FROM weather_observations ORDER BY observed_at DESC LIMIT 1) AS last_observation,
      COALESCE((SELECT SUM(CASE WHEN dirty.pending=1 THEN
        (SELECT COUNT(*) FROM weather_observations o
          WHERE o.observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',e.local_date,'+3 hours')
            AND o.observed_at<strftime('%Y-%m-%dT%H:%M:%fZ',e.local_date,'+1 day','+3 hours'))
        ELSE e.canonical_observation_count END)
        FROM weather_closed_certification_day_evidence e
        LEFT JOIN weather_certification_dirty_days dirty ON dirty.local_date=e.local_date
        WHERE e.local_date>=c.first_local_date AND e.local_date<=c.through_local_date),0)
      + COALESCE((SELECT SUM((SELECT COUNT(*) FROM weather_observations o
          WHERE o.observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',dirty.local_date,'+3 hours')
            AND o.observed_at<strftime('%Y-%m-%dT%H:%M:%fZ',dirty.local_date,'+1 day','+3 hours')))
        FROM weather_certification_dirty_days dirty LEFT JOIN weather_closed_certification_day_evidence e ON e.local_date=dirty.local_date
        WHERE dirty.pending=1 AND dirty.local_date BETWEEN c.first_local_date AND c.through_local_date AND e.local_date IS NULL),0)
      + (SELECT COUNT(*) FROM weather_observations o WHERE o.observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',c.through_local_date,'+1 day','+3 hours')) AS total_observations
      FROM weather_certification_checkpoint c JOIN weather_closed_certification_state s ON s.id=1
      WHERE c.id=1 AND c.daily_evidence_ready=1 AND c.algorithm_version=1 AND c.status IN ('sealed','invalidated')
        AND c.first_local_date>='2010-01-01'
        AND s.certified_through_local_date>=c.through_local_date
        AND date(datetime((SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1)),'-3 hours')=c.first_local_date`).all();
    if(Math.random()<0.01 && result.meta)console.log('[d1-meter]',JSON.stringify({component:'api',operation:'history-info',mode:result.results?.length?'certified-prefix':'fallback',queries:1,durationMs:Date.now()-started,rowsRead:result.meta.rows_read??null,rowsWritten:result.meta.rows_written??null,sampleRate:0.01}));
    if(result.results?.[0])return result.results[0];
  } catch(error) {
    // Before migration 0016 or on a transient read error, preserve the exact
    // previous public behaviour rather than trusting incomplete metadata.
    if(Math.random()<0.01)console.warn('[history-info] certified prefix unavailable');
  }
  return database.prepare('SELECT MIN(observed_at) AS first_observation, MAX(observed_at) AS last_observation, COUNT(*) AS total_observations FROM weather_observations').first();
}

// Return null when the certified prefix cannot prove completeness. A dirty
// day contributes its month only if its indexed canonical range is nonempty.
export async function weatherHistoryMonths(database) {
  try {
    const result=await database.prepare(`WITH c AS (
      SELECT c.* FROM weather_certification_checkpoint c JOIN weather_closed_certification_state s ON s.id=1
      WHERE c.id=1 AND c.daily_evidence_ready=1 AND c.algorithm_version=1 AND c.status IN ('sealed','invalidated')
        AND c.first_local_date>='2010-01-01' AND s.certified_through_local_date>=c.through_local_date
        AND date(datetime((SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1)),'-3 hours')=c.first_local_date
    ), months AS (
      SELECT substr(e.local_date,1,7) AS month FROM c JOIN weather_closed_certification_day_evidence e ON e.local_date BETWEEN c.first_local_date AND c.through_local_date
        LEFT JOIN weather_certification_dirty_days dirty ON dirty.local_date=e.local_date AND dirty.pending=1
        WHERE dirty.local_date IS NULL AND e.canonical_observation_count>0
      UNION SELECT substr(d.local_date,1,7) FROM c JOIN weather_certification_dirty_days d ON d.pending=1 AND d.local_date BETWEEN c.first_local_date AND c.through_local_date
        WHERE EXISTS(SELECT 1 FROM weather_observations o WHERE o.observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',d.local_date,'+3 hours') AND o.observed_at<strftime('%Y-%m-%dT%H:%M:%fZ',d.local_date,'+1 day','+3 hours'))
      UNION SELECT substr(date(datetime(o.observed_at),'-3 hours'),1,7) FROM c JOIN weather_observations o ON o.observed_at>=strftime('%Y-%m-%dT%H:%M:%fZ',c.through_local_date,'+1 day','+3 hours')
    ) SELECT months.month FROM c LEFT JOIN months ON 1=1 ORDER BY months.month`).all();
    if(result.results?.length)return result.results.map(row=>row.month).filter(Boolean);
  }catch(error){if(Math.random()<0.01)console.warn('[statistics-info] certified prefix unavailable');}
  return null;
}
