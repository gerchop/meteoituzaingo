export async function readSmnQueueMetrics(db) {
  const row = await db.prepare(`SELECT
    SUM(CASE WHEN i.processing_status IN ('pending','retry') THEN 1 ELSE 0 END) AS unresolved_raw,
    SUM(CASE WHEN q.released_at IS NULL THEN 1 ELSE 0 END) AS quarantined_active,
    SUM(CASE WHEN q.released_at IS NULL AND d.disposition='discarded_terminal' THEN 1 ELSE 0 END) AS discarded_terminal,
    SUM(CASE WHEN i.processing_status='pending' AND (q.cap_url IS NULL OR q.released_at IS NOT NULL) THEN 1 ELSE 0 END) AS operational_pending,
    SUM(CASE WHEN i.processing_status='retry' AND (q.cap_url IS NULL OR q.released_at IS NOT NULL) THEN 1 ELSE 0 END) AS operational_retry,
    SUM(CASE WHEN q.released_at IS NOT NULL THEN 1 ELSE 0 END) AS released_historical
  FROM smn_cap_items i
  LEFT JOIN smn_cap_quarantine q ON q.cap_url=i.cap_url
  LEFT JOIN smn_cap_quarantine_disposition d ON d.cap_url=i.cap_url`).first();
  return Object.fromEntries(Object.entries(row || {}).map(([key, value]) => [key, Number(value || 0)]));
}
