-- P1-C6L/C6M.1: durable extraordinary closed-certification control.
CREATE TABLE weather_closed_certification_rollovers (
  rollover_id TEXT PRIMARY KEY,
  previous_attempt_id TEXT NOT NULL UNIQUE,
  frontier_local_date TEXT NOT NULL,
  relevant_revision INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason='run_limit'),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE weather_closed_certification_jobs (
  job_id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK(status IN ('active','paused','completed','failed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error TEXT
);
CREATE TABLE weather_closed_certification_executions (
  execution_id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES weather_closed_certification_jobs(job_id),
  idempotency_key TEXT NOT NULL UNIQUE,
  local_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('claimed','running','deferred','completed','failed')),
  owner_token TEXT,
  owner_fence INTEGER,
  owner_lease_until TEXT,
  quota_reserved INTEGER NOT NULL DEFAULT 0 CHECK(quota_reserved IN (0,1)),
  recovery_count INTEGER NOT NULL DEFAULT 0 CHECK(recovery_count >= 0),
  result_json TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TEXT
);
CREATE TABLE weather_closed_certification_quota_reservations (
  execution_id TEXT PRIMARY KEY REFERENCES weather_closed_certification_executions(execution_id),
  local_date TEXT NOT NULL,
  reserved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_closed_certification_quota_reservations_date ON weather_closed_certification_quota_reservations(local_date);
CREATE TABLE weather_closed_certification_daily_quota (
  local_date TEXT PRIMARY KEY,
  used_steps INTEGER NOT NULL DEFAULT 0 CHECK(used_steps BETWEEN 0 AND 12),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_closed_certification_executions_job ON weather_closed_certification_executions(job_id, created_at);