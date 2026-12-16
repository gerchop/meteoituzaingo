-- Local preparation: quarantined URLs remain in smn_cap_items for deduplication.
ALTER TABLE smn_ingestion_state ADD COLUMN lease_owner TEXT;
ALTER TABLE smn_ingestion_state ADD COLUMN lease_fence INTEGER NOT NULL DEFAULT 0;
-- Null until completeness of the source and processing has been demonstrated.
ALTER TABLE smn_ingestion_state ADD COLUMN coverage_verified_at TEXT;

CREATE TABLE smn_cap_quarantine (
  cap_url TEXT PRIMARY KEY REFERENCES smn_cap_items(cap_url),
  reason TEXT NOT NULL,
  quarantined_at TEXT NOT NULL,
  reconsider_after TEXT,
  released_at TEXT
);
CREATE INDEX idx_smn_cap_quarantine_reconsider ON smn_cap_quarantine(released_at, reconsider_after);
CREATE INDEX idx_smn_cap_queue_generation ON smn_cap_items(processing_status, first_seen_at, cap_url);
CREATE TABLE smn_origin_control (
  origin TEXT PRIMARY KEY,
  consecutive_failures INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  retry_after TEXT,
  updated_at TEXT NOT NULL
);
