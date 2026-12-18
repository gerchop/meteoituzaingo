-- Additive SMN V3 schema. It neither enables V3 nor modifies SMN V2 data.
CREATE TABLE IF NOT EXISTS smn_v3_source_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  generation INTEGER NOT NULL DEFAULT 0,
  lease_owner TEXT,
  lease_until TEXT,
  lease_fence INTEGER NOT NULL DEFAULT 0,
  source_status TEXT NOT NULL DEFAULT 'never_synchronized'
    CHECK (source_status IN ('never_synchronized','available','stale','unavailable','cooldown')),
  coverage_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (coverage_status IN ('verified','partial','unknown')),
  etag TEXT,
  last_modified TEXT,
  retry_after TEXT,
  last_attempt_at TEXT,
  last_revalidated_at TEXT,
  last_success_at TEXT,
  last_useful_sync_at TEXT,
  last_error_code TEXT,
  current_candidate_count INTEGER NOT NULL DEFAULT 0,
  current_pending_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS smn_v3_alert_snapshot (
  identifier TEXT NOT NULL,
  info_index INTEGER NOT NULL,
  sender TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  msg_type TEXT NOT NULL CHECK (msg_type IN ('Alert','Update')),
  event TEXT NOT NULL,
  severity TEXT,
  urgency TEXT,
  certainty TEXT,
  effective_at TEXT,
  onset_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  headline TEXT,
  description TEXT,
  instruction TEXT,
  coverage_status TEXT NOT NULL
    CHECK (coverage_status IN ('ema_confirmed','municipality_partial','municipality_full')),
  coverage_json TEXT NOT NULL CHECK (json_valid(coverage_json)),
  references_json TEXT NOT NULL CHECK (json_valid(references_json)),
  source_url TEXT NOT NULL,
  generation INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(identifier, info_index)
);

CREATE INDEX IF NOT EXISTS idx_smn_v3_alert_snapshot_active
  ON smn_v3_alert_snapshot(expires_at, onset_at, identifier, info_index);

CREATE TABLE IF NOT EXISTS smn_v3_alert_tombstone (
  identifier TEXT PRIMARY KEY,
  successor_identifier TEXT NOT NULL,
  relation_type TEXT NOT NULL CHECK (relation_type IN ('Update','Cancel')),
  sent_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- One bounded state row per RSS URL. A changed RSS signature makes the URL
-- eligible again without constructing a historical queue.
CREATE TABLE IF NOT EXISTS smn_v3_document_version (
  source_url TEXT PRIMARY KEY,
  rss_signature TEXT NOT NULL,
  etag TEXT,
  last_modified TEXT,
  content_hash TEXT,
  identifier TEXT,
  sent_at TEXT,
  outcome TEXT NOT NULL
    CHECK (outcome IN ('applied','not_applicable','indeterminate','rejected','retry')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at TEXT,
  last_seen_generation INTEGER NOT NULL,
  processed_at TEXT NOT NULL,
  reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_smn_v3_document_retry
  ON smn_v3_document_version(next_retry_at, source_url)
  WHERE outcome = 'retry';
