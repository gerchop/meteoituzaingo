-- P1-C6I: closed ART-period certification state. Canonical observations are never changed.
CREATE TABLE weather_closed_certification_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle','running','deferred','certified','invalidated','failed')),
  certified_through_local_date TEXT,
  active_frontier_local_date TEXT,
  active_frontier_end_observed_at TEXT,
  active_attempt_id TEXT,
  relevant_revision INTEGER NOT NULL DEFAULT 0,
  active_relevant_revision INTEGER,
  dirty_from_local_date TEXT,
  reconciliation_cursor_local_date TEXT,
  validation_frontier_local_date TEXT,
  validation_cursor_local_date TEXT,
  validation_relevant_revision INTEGER,
  validation_passed_at TEXT,
  first_observed_at TEXT,
  last_observed_at TEXT,
  observation_count INTEGER NOT NULL DEFAULT 0,
  last_outcome TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO weather_closed_certification_state (id) VALUES (1);

CREATE TABLE weather_closed_certification_day_evidence (
  local_date TEXT PRIMARY KEY CHECK (local_date GLOB '????-??-??'),
  canonical_observation_count INTEGER NOT NULL,
  first_observed_at TEXT,
  last_observed_at TEXT,
  aggregate_fingerprint TEXT NOT NULL,
  verified_relevant_revision INTEGER NOT NULL,
  verified_at TEXT NOT NULL
);

CREATE TABLE weather_closed_certification_record_evidence (
  metric TEXT PRIMARY KEY,
  numeric_value REAL,
  observed_at TEXT,
  local_date TEXT,
  certified_through_local_date TEXT NOT NULL,
  certified_relevant_revision INTEGER NOT NULL,
  certified_at TEXT NOT NULL,
  CHECK ((observed_at IS NULL) <> (local_date IS NULL))
);

CREATE TABLE weather_closed_certification_attempts (
  attempt_id TEXT PRIMARY KEY,
  local_date TEXT NOT NULL UNIQUE CHECK (local_date GLOB '????-??-??'),
  frontier_local_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('claimed','running','deferred','completed','failed','exhausted')),
  run_count INTEGER NOT NULL DEFAULT 0 CHECK (run_count >= 0),
  started_at TEXT NOT NULL,
  last_run_at TEXT NOT NULL,
  last_run_local_date TEXT NOT NULL,
  finished_at TEXT,
  last_phase TEXT,
  detail TEXT
);
CREATE INDEX idx_closed_certification_attempts_frontier ON weather_closed_certification_attempts(frontier_local_date);

-- Only observations at or before an active or already-certified frontier are
-- relevant to closed-period evidence. The project presently stores ART as UTC-03
-- in SQLite triggers; application-level range calculations retain the IANA zone.
CREATE TRIGGER weather_observations_closed_certification_dirty
AFTER INSERT ON weather_observations
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision = relevant_revision + 1,
      dirty_from_local_date = CASE
        WHEN dirty_from_local_date IS NULL THEN date(datetime(NEW.observed_at), '-3 hours')
        WHEN date(datetime(NEW.observed_at), '-3 hours') < dirty_from_local_date THEN date(datetime(NEW.observed_at), '-3 hours')
        ELSE dirty_from_local_date
      END,
      validation_frontier_local_date = NULL,
      validation_relevant_revision = NULL,
      validation_passed_at = NULL,
      status = CASE WHEN status = 'certified' THEN 'invalidated' ELSE status END,
      updated_at = CURRENT_TIMESTAMP
  WHERE id = 1
    AND date(datetime(NEW.observed_at), '-3 hours') <= COALESCE(active_frontier_local_date, certified_through_local_date, '0000-01-01');
END;