-- Additive SMN V2 operational state. Historical quarantine from 0022 is untouched.
ALTER TABLE smn_ingestion_state ADD COLUMN last_http_success_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN last_index_revalidated_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN last_index_changed_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN last_cap_discovered_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN last_cap_processed_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN last_cycle_success_at TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN coverage_status TEXT;
CREATE TABLE IF NOT EXISTS smn_cap_operational_discard (
  cap_url TEXT PRIMARY KEY,
  first_seen_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  last_error TEXT,
  discarded_at TEXT NOT NULL,
  discard_reason TEXT NOT NULL CHECK(discard_reason IN (
    'absent_from_fresh_rss',
    'attempts_exhausted',
    'permanent_error',
    'legacy_retry_without_schedule',
    'unverifiable_expired',
    'owner_directive'
  ))
);
CREATE INDEX IF NOT EXISTS idx_smn_cap_operational_discard_url
  ON smn_cap_operational_discard(cap_url, discarded_at);

-- Compatibility barrier for the currently deployed 0022 writer. Every new
-- operational discard is also projected into the legacy quarantine selector,
-- so a rollback that does not know the 0023 table still cannot download it.
CREATE TRIGGER smn_operational_discard_project_quarantine
AFTER INSERT ON smn_cap_operational_discard
BEGIN
  INSERT INTO smn_cap_quarantine(cap_url,reason,quarantined_at,reconsider_after,released_at)
  VALUES(NEW.cap_url,'operational-discard:'||NEW.discard_reason,NEW.discarded_at,'9999-12-31T23:59:59.999Z',NULL)
  ON CONFLICT(cap_url) DO NOTHING;
END;

-- Enforce the two-attempt ceiling even while the old Worker is still active
-- between schema application and traffic reassignment.
CREATE TRIGGER smn_cap_retry_attempt_ceiling_insert
AFTER INSERT ON smn_cap_items
WHEN NEW.processing_status='retry' AND NEW.attempts>=2
BEGIN
  INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
  VALUES(NEW.cap_url,NEW.first_seen_at,MIN(NEW.attempts,2),NEW.last_error,NEW.updated_at,'attempts_exhausted')
  ON CONFLICT(cap_url) DO NOTHING;
END;

CREATE TRIGGER smn_cap_retry_attempt_ceiling_update
AFTER UPDATE OF processing_status,attempts ON smn_cap_items
WHEN NEW.processing_status='retry' AND NEW.attempts>=2
BEGIN
  INSERT INTO smn_cap_operational_discard(cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason)
  VALUES(NEW.cap_url,NEW.first_seen_at,MIN(NEW.attempts,2),NEW.last_error,NEW.updated_at,'attempts_exhausted')
  ON CONFLICT(cap_url) DO NOTHING;
END;

CREATE INDEX IF NOT EXISTS idx_smn_cap_retry_expiration
  ON smn_cap_items(first_seen_at, cap_url)
  WHERE processing_status='retry' AND is_quarantined=0;

-- The owner explicitly discarded this exact audited document. Resolve its
-- canonical URL from the durable row, never from a later RSS snapshot, and
-- abort 0023 if that identity is absent or ambiguous.
CREATE TABLE _smn_owner_discard_guard(count INTEGER NOT NULL CHECK(count=1));
INSERT INTO _smn_owner_discard_guard(count)
SELECT COUNT(*) FROM smn_cap_items
WHERE substr(cap_url,-59)='/CAP_20261211084534_Tormenta_Llanura_alertas_alertas_32.xml';
INSERT INTO smn_cap_operational_discard(
  cap_url,first_seen_at,attempts,last_error,discarded_at,discard_reason
)
SELECT cap_url,first_seen_at,attempts,last_error,
       '2026-12-14T00:00:00.000Z','owner_directive'
FROM smn_cap_items
WHERE substr(cap_url,-59)='/CAP_20261211084534_Tormenta_Llanura_alertas_alertas_32.xml'
ON CONFLICT(cap_url) DO NOTHING;
DROP TABLE _smn_owner_discard_guard;

CREATE TABLE IF NOT EXISTS smn_v2_operational_metrics (
  id INTEGER PRIMARY KEY CHECK(id=1),
  new_discovered INTEGER NOT NULL DEFAULT 0,
  first_attempt_success INTEGER NOT NULL DEFAULT 0,
  retry_required INTEGER NOT NULL DEFAULT 0,
  retry_success INTEGER NOT NULL DEFAULT 0,
  retry_failed INTEGER NOT NULL DEFAULT 0,
  discarded_absent INTEGER NOT NULL DEFAULT 0,
  discarded_permanent INTEGER NOT NULL DEFAULT 0,
  discarded_exhausted INTEGER NOT NULL DEFAULT 0,
  discarded_expired INTEGER NOT NULL DEFAULT 0,
  http_429 INTEGER NOT NULL DEFAULT 0,
  cooldowns_activated INTEGER NOT NULL DEFAULT 0,
  cooldown_ms_total INTEGER NOT NULL DEFAULT 0,
  cycle_errors INTEGER NOT NULL DEFAULT 0,
  operational_pending INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO smn_v2_operational_metrics(id,updated_at)
VALUES(1,'1970-01-01T00:00:00.000Z');
