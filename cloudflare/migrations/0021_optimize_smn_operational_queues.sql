-- 0020 is reserved for the optional SMN V2 HTTP cache. This migration is
-- independent: it only uses tables created by 0006 and 0014.
ALTER TABLE smn_cap_items ADD COLUMN is_quarantined INTEGER NOT NULL DEFAULT 0
  CHECK(is_quarantined IN (0,1));

UPDATE smn_cap_items
SET is_quarantined=1
WHERE EXISTS (
  SELECT 1 FROM smn_cap_quarantine q
  WHERE q.cap_url=smn_cap_items.cap_url AND q.released_at IS NULL
);

CREATE TRIGGER smn_cap_quarantine_project_insert_active
AFTER INSERT ON smn_cap_quarantine
WHEN NEW.released_at IS NULL
BEGIN
  UPDATE smn_cap_items SET is_quarantined=1
  WHERE cap_url=NEW.cap_url AND is_quarantined=0;
END;

CREATE TRIGGER smn_cap_quarantine_project_insert_released
AFTER INSERT ON smn_cap_quarantine
WHEN NEW.released_at IS NOT NULL
BEGIN
  UPDATE smn_cap_items SET is_quarantined=0
  WHERE cap_url=NEW.cap_url AND is_quarantined=1;
END;

CREATE TRIGGER smn_cap_quarantine_project_update_active
AFTER UPDATE OF released_at ON smn_cap_quarantine
WHEN OLD.released_at IS NOT NEW.released_at AND NEW.released_at IS NULL
BEGIN
  UPDATE smn_cap_items SET is_quarantined=1
  WHERE cap_url=NEW.cap_url AND is_quarantined=0;
END;

CREATE TRIGGER smn_cap_quarantine_project_update_released
AFTER UPDATE OF released_at ON smn_cap_quarantine
WHEN OLD.released_at IS NOT NEW.released_at AND NEW.released_at IS NOT NULL
BEGIN
  UPDATE smn_cap_items SET is_quarantined=0
  WHERE cap_url=NEW.cap_url AND is_quarantined=1;
END;

CREATE TRIGGER smn_cap_quarantine_project_delete
AFTER DELETE ON smn_cap_quarantine
BEGIN
  UPDATE smn_cap_items SET is_quarantined=0
  WHERE cap_url=OLD.cap_url AND is_quarantined<>0;
END;

CREATE INDEX IF NOT EXISTS idx_smn_cap_queue_recent_eligible
  ON smn_cap_items(first_seen_at DESC, cap_url ASC, next_retry_at)
  WHERE processing_status IN ('pending', 'retry') AND is_quarantined=0;

CREATE INDEX IF NOT EXISTS idx_smn_cap_queue_oldest_eligible
  ON smn_cap_items(first_seen_at ASC, cap_url ASC, next_retry_at)
  WHERE processing_status IN ('pending', 'retry') AND is_quarantined=0;

CREATE INDEX IF NOT EXISTS idx_smn_cap_quarantine_operational
  ON smn_cap_quarantine(quarantined_at ASC, cap_url ASC, reconsider_after)
  WHERE released_at IS NULL;
