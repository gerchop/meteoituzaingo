SELECT COUNT(*) AS active_batch_candidates
FROM smn_cap_quarantine q JOIN smn_cap_items i USING(cap_url)
WHERE q.released_at IS NULL AND q.reason LIKE 'batch:%'
  AND i.is_quarantined=1 AND i.processing_status IN ('pending','retry');
SELECT COUNT(*) AS released_historical
FROM smn_cap_quarantine WHERE released_at IS NOT NULL;
SELECT COUNT(*) AS projection_mismatches
FROM smn_cap_quarantine q JOIN smn_cap_items i USING(cap_url)
WHERE (q.released_at IS NULL) <> (i.is_quarantined=1);
