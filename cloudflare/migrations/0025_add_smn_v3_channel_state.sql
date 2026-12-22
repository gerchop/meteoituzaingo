-- Additive per-channel acquisition state for the dual SAT/ACP engine.
-- The migration does not enable SAT and does not alter canonical observations.
CREATE TABLE IF NOT EXISTS smn_v3_channel_state (
  channel TEXT PRIMARY KEY CHECK(channel IN ('sat','acp')),
  source_status TEXT NOT NULL DEFAULT 'never_synchronized'
    CHECK(source_status IN ('never_synchronized','available','stale','unavailable','cooldown')),
  coverage_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK(coverage_status IN ('verified','partial','unknown')),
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
  requests_last_cycle INTEGER NOT NULL DEFAULT 0,
  response_bytes_last_cycle INTEGER NOT NULL DEFAULT 0,
  duration_ms_last_cycle INTEGER NOT NULL DEFAULT 0,
  index_candidates_json TEXT,
  request_budget_date TEXT,
  requests_reserved INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO smn_v3_channel_state(channel,updated_at) VALUES('sat',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
INSERT OR IGNORE INTO smn_v3_channel_state(channel,updated_at) VALUES('acp',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
