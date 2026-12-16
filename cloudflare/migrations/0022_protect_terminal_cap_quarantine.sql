-- Permanently preserve the active 2026-12-01 CAP normalization cohort.
CREATE TABLE IF NOT EXISTS smn_cap_quarantine_disposition (
  cap_url TEXT PRIMARY KEY REFERENCES smn_cap_quarantine(cap_url),
  disposition TEXT NOT NULL CHECK(disposition IN ('quarantined_reconsiderable','discarded_terminal')),
  cohort_id TEXT,
  assigned_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_smn_cap_quarantine_disposition
  ON smn_cap_quarantine_disposition(disposition, cap_url);

CREATE TABLE IF NOT EXISTS smn_cap_quarantine_cohorts (
  cohort_id TEXT PRIMARY KEY,
  expected_active_count INTEGER NOT NULL,
  expected_active_url_sha256 TEXT NOT NULL,
  original_total_count INTEGER NOT NULL,
  original_url_sha256 TEXT NOT NULL,
  recorded_at TEXT NOT NULL
);
INSERT INTO smn_cap_quarantine_cohorts VALUES(
  'rc3-cap-normalization-2026-12-01',1481,
  'd0674d65d942c46bb22b9d36673eb7ddee4085d41594523e35f405621d9d7b20',
  1658,'962c06338186141c9e6fbc79782390a6ed34fcad68553c73bf9aa234ab76a89b',
  '2026-12-08T00:00:00.000Z'
) ON CONFLICT(cohort_id) DO NOTHING;

-- Abort atomically unless the exact active batch-backed cohort still has the
-- audited cardinality.  The URLs are the canonical identifiers; released rows
-- are deliberately outside this set.
CREATE TABLE IF NOT EXISTS _smn_terminal_cohort_guard (
  count INTEGER NOT NULL CHECK(count=1481)
);
DELETE FROM _smn_terminal_cohort_guard;
INSERT INTO _smn_terminal_cohort_guard(count)
SELECT COUNT(*)
FROM smn_cap_quarantine q
JOIN smn_cap_items i ON i.cap_url=q.cap_url
WHERE q.released_at IS NULL
  AND q.reason LIKE 'batch:%'
  AND i.is_quarantined=1
  AND i.processing_status IN ('pending','retry');

INSERT INTO smn_cap_quarantine_disposition(cap_url,disposition,cohort_id,assigned_at)
SELECT q.cap_url,'discarded_terminal','rc3-cap-normalization-2026-12-01','2026-12-08T00:00:00.000Z'
FROM smn_cap_quarantine q
JOIN smn_cap_items i ON i.cap_url=q.cap_url
WHERE q.released_at IS NULL
  AND q.reason LIKE 'batch:%'
  AND i.is_quarantined=1
  AND i.processing_status IN ('pending','retry')
ON CONFLICT(cap_url) DO NOTHING;

-- Compatibility barrier for the deployed legacy selector during rollback.
UPDATE smn_cap_quarantine
SET reconsider_after='9999-12-31T23:59:59.999Z'
WHERE cap_url IN (
  SELECT cap_url FROM smn_cap_quarantine_disposition
  WHERE disposition='discarded_terminal'
);

CREATE TRIGGER IF NOT EXISTS smn_terminal_quarantine_prevent_release
BEFORE UPDATE OF released_at ON smn_cap_quarantine
WHEN OLD.released_at IS NULL AND NEW.released_at IS NOT NULL
 AND EXISTS (SELECT 1 FROM smn_cap_quarantine_disposition d
             WHERE d.cap_url=OLD.cap_url AND d.disposition='discarded_terminal')
BEGIN
  SELECT RAISE(ABORT,'SMN_TERMINAL_QUARANTINE_RELEASE_FORBIDDEN');
END;

CREATE TRIGGER IF NOT EXISTS smn_terminal_quarantine_prevent_delete
BEFORE DELETE ON smn_cap_quarantine
WHEN EXISTS (SELECT 1 FROM smn_cap_quarantine_disposition d
             WHERE d.cap_url=OLD.cap_url AND d.disposition='discarded_terminal')
BEGIN
  SELECT RAISE(ABORT,'SMN_TERMINAL_QUARANTINE_DELETE_FORBIDDEN');
END;

DROP TABLE _smn_terminal_cohort_guard;
