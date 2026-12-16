SELECT disposition,COUNT(*) AS count
FROM smn_cap_quarantine_disposition GROUP BY disposition;
SELECT COUNT(*) AS terminal_not_active
FROM smn_cap_quarantine_disposition d JOIN smn_cap_quarantine q USING(cap_url)
WHERE d.disposition='discarded_terminal' AND q.released_at IS NOT NULL;
SELECT COUNT(*) AS terminal_sentinel_mismatch
FROM smn_cap_quarantine_disposition d JOIN smn_cap_quarantine q USING(cap_url)
WHERE d.disposition='discarded_terminal'
  AND q.reconsider_after<>'9999-12-31T23:59:59.999Z';
SELECT processing_status,COUNT(*) AS operational_count
FROM smn_cap_items i
WHERE i.processing_status IN ('pending','retry')
  AND NOT EXISTS (SELECT 1 FROM smn_cap_quarantine q
                  WHERE q.cap_url=i.cap_url AND q.released_at IS NULL)
GROUP BY processing_status;
SELECT * FROM smn_cap_quarantine_cohorts
WHERE cohort_id='rc3-cap-normalization-2026-12-01';
