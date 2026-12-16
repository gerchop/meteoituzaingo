-- Local P1-C7.1 preparation. No observations are copied or rebuilt here.
ALTER TABLE weather_certification_checkpoint ADD COLUMN daily_evidence_ready INTEGER NOT NULL DEFAULT 0 CHECK(daily_evidence_ready IN (0,1));
ALTER TABLE weather_closed_certification_state ADD COLUMN p1c71_initialization INTEGER NOT NULL DEFAULT 0 CHECK(p1c71_initialization IN (0,1,2));

CREATE TABLE weather_certification_dirty_days (
  local_date TEXT PRIMARY KEY,
  generation INTEGER NOT NULL CHECK(generation>0),
  processed_generation INTEGER NOT NULL DEFAULT 0,
  pending INTEGER NOT NULL DEFAULT 1 CHECK(pending IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK(processed_generation<=generation)
);
CREATE INDEX idx_certification_dirty_pending ON weather_certification_dirty_days(pending,local_date);

-- Context is set and cleared only within the same fenced D1 batch. An
-- assertion at the end of that batch rolls everything back on lease loss.
CREATE TABLE weather_certification_write_context(id INTEGER PRIMARY KEY CHECK(id=1),local_date TEXT);
INSERT INTO weather_certification_write_context(id,local_date) VALUES(1,NULL);
CREATE TABLE weather_certification_write_assert(id INTEGER PRIMARY KEY CHECK(id=1),ok INTEGER NOT NULL CHECK(ok=1));
CREATE TABLE weather_certification_localized_run (
  id INTEGER PRIMARY KEY CHECK(id=1),
  checkpoint_generation INTEGER NOT NULL,
  first_local_date TEXT NOT NULL,
  previous_through TEXT NOT NULL,
  frontier TEXT NOT NULL,
  next_new_date TEXT NOT NULL,
  relevant_revision INTEGER NOT NULL
);

-- Each row is one day, not a copy of canonical observations. The values follow
-- materializeRecords (finite values), not the filtered daily aggregate limits.
CREATE TABLE weather_certification_daily_records (
  local_date TEXT PRIMARY KEY,
  relevant_revision INTEGER NOT NULL,
  observation_count INTEGER NOT NULL CHECK(observation_count>0),
  temperature_max REAL, temperature_max_at TEXT,
  temperature_min REAL, temperature_min_at TEXT,
  wind_gust_max REAL, wind_gust_max_at TEXT,
  pressure_max REAL, pressure_max_at TEXT,
  pressure_min REAL, pressure_min_at TEXT,
  humidity_max REAL, humidity_max_at TEXT,
  humidity_min REAL, humidity_min_at TEXT,
  precipitation_daily_max REAL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_cert_daily_temperature_max ON weather_certification_daily_records(temperature_max DESC,temperature_max_at ASC) WHERE temperature_max IS NOT NULL;
CREATE INDEX idx_cert_daily_temperature_min ON weather_certification_daily_records(temperature_min ASC,temperature_min_at ASC) WHERE temperature_min IS NOT NULL;
CREATE INDEX idx_cert_daily_gust_max ON weather_certification_daily_records(wind_gust_max DESC,wind_gust_max_at ASC) WHERE wind_gust_max IS NOT NULL;
CREATE INDEX idx_cert_daily_pressure_max ON weather_certification_daily_records(pressure_max DESC,pressure_max_at ASC) WHERE pressure_max IS NOT NULL;
CREATE INDEX idx_cert_daily_pressure_min ON weather_certification_daily_records(pressure_min ASC,pressure_min_at ASC) WHERE pressure_min IS NOT NULL;
CREATE INDEX idx_cert_daily_humidity_max ON weather_certification_daily_records(humidity_max DESC,humidity_max_at ASC) WHERE humidity_max IS NOT NULL;
CREATE INDEX idx_cert_daily_humidity_min ON weather_certification_daily_records(humidity_min ASC,humidity_min_at ASC) WHERE humidity_min IS NOT NULL;
CREATE INDEX idx_cert_daily_precip_max ON weather_certification_daily_records(precipitation_daily_max DESC,local_date ASC) WHERE precipitation_daily_max IS NOT NULL;

-- Rows are retained after processing so generation never resets (no ABA).
-- The upper bound excludes today's ordinary capture when no closed run covers it.
CREATE TRIGGER weather_certification_dirty_insert AFTER INSERT ON weather_observations
WHEN date(datetime(NEW.observed_at),'-3 hours')<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(date(datetime(NEW.observed_at),'-3 hours'),1,1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER weather_certification_dirty_update AFTER UPDATE ON weather_observations
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT date(datetime(OLD.observed_at),'-3 hours'),1,1 WHERE date(datetime(OLD.observed_at),'-3 hours')<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT date(datetime(NEW.observed_at),'-3 hours'),1,1 WHERE date(datetime(NEW.observed_at),'-3 hours')!=date(datetime(OLD.observed_at),'-3 hours') AND date(datetime(NEW.observed_at),'-3 hours')<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER weather_certification_dirty_delete AFTER DELETE ON weather_observations
WHEN date(datetime(OLD.observed_at),'-3 hours')<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(date(datetime(OLD.observed_at),'-3 hours'),1,1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER weather_certification_dirty_aggregate_insert AFTER INSERT ON weather_daily_aggregates
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date
 AND NEW.local_date<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(NEW.local_date,1,1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER weather_certification_dirty_aggregate_update AFTER UPDATE ON weather_daily_aggregates
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(OLD.local_date,1,1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) SELECT NEW.local_date,1,1 WHERE NEW.local_date!=OLD.local_date
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

CREATE TRIGGER weather_certification_dirty_aggregate_delete AFTER DELETE ON weather_daily_aggregates
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=max(COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01'),COALESCE((SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1),'0000-01-01'))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending) VALUES(OLD.local_date,1,1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
END;

-- Mutations of trusted daily evidence outside the fenced certification batch
-- invalidate its coverage and require a full bounded reinitialization.
CREATE TRIGGER weather_certification_daily_record_tamper_insert AFTER INSERT ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date
 AND NEW.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR NEW.local_date<dirty_from_local_date THEN NEW.local_date ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated',daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_day_evidence_tamper_insert AFTER INSERT ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date
 AND NEW.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_daily_record_tamper_update AFTER UPDATE ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR OLD.local_date<dirty_from_local_date THEN OLD.local_date ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated',daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_daily_record_tamper_delete AFTER DELETE ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR OLD.local_date<dirty_from_local_date THEN OLD.local_date ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated',daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_day_evidence_tamper_update AFTER UPDATE ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_day_evidence_tamper_delete AFTER DELETE ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date
 AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01')
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_snapshot_tamper_update AFTER UPDATE ON weather_certification_checkpoint_records
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_snapshot_tamper_insert AFTER INSERT ON weather_certification_checkpoint_records
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_snapshot_tamper_delete AFTER DELETE ON weather_certification_checkpoint_records
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_published_record_tamper_update AFTER UPDATE ON weather_closed_certification_record_evidence
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_published_record_tamper_insert AFTER INSERT ON weather_closed_certification_record_evidence
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;

CREATE TRIGGER weather_certification_published_record_tamper_delete AFTER DELETE ON weather_closed_certification_record_evidence
WHEN (SELECT active_frontier_local_date FROM weather_closed_certification_state WHERE id=1) IS NULL
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=0 WHERE id=1;
END;
