-- Local P1-C7 preparation. Existing in-flight P1-C6 attempts remain unmodified.
ALTER TABLE weather_closed_certification_state ADD COLUMN p1c7_validation_start TEXT;
ALTER TABLE weather_closed_certification_state ADD COLUMN p1c7_checkpoint_generation INTEGER;

CREATE TABLE weather_certification_checkpoint (
  id INTEGER PRIMARY KEY CHECK(id=1),
  generation INTEGER NOT NULL CHECK(generation>0),
  first_local_date TEXT NOT NULL,
  through_local_date TEXT NOT NULL,
  relevant_revision INTEGER NOT NULL,
  algorithm_version INTEGER NOT NULL CHECK(algorithm_version>0),
  attempt_id TEXT NOT NULL REFERENCES weather_closed_certification_attempts(attempt_id),
  status TEXT NOT NULL CHECK(status IN ('sealed','invalidated')),
  sealed_at TEXT NOT NULL
);

CREATE TABLE weather_certification_checkpoint_records (
  metric TEXT PRIMARY KEY,
  numeric_value REAL NOT NULL,
  observed_at TEXT,
  local_date TEXT,
  generation INTEGER NOT NULL,
  CHECK ((observed_at IS NULL) <> (local_date IS NULL))
);

-- Any late canonical insertion invalidates a previously sealed prefix. The
-- existing 0012 trigger independently advances the active relevant revision.
CREATE TRIGGER weather_certification_checkpoint_late_insert
AFTER INSERT ON weather_observations
BEGIN
  UPDATE weather_certification_checkpoint SET status='invalidated'
  WHERE id=1 AND status='sealed'
    AND date(datetime(NEW.observed_at),'-3 hours')<=through_local_date;
END;

-- Canonical corrections and removals were not covered by migration 0012.
-- Invalidate the earliest affected closed date and fence any in-flight run.
CREATE TRIGGER weather_certification_checkpoint_canonical_update
AFTER UPDATE ON weather_observations
BEGIN
  SELECT (CASE WHEN julianday(NEW.observed_at) IS NULL OR julianday(OLD.observed_at) IS NULL THEN RAISE(ABORT,'invalid observed_at for certification') END);
  UPDATE weather_rollup_state SET canonical_revision=canonical_revision+1,
    dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours'))<dirty_from_local_date THEN min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours')) ELSE dirty_from_local_date END),
    reconciliation_dirty_from_local_date=(CASE WHEN reconciliation_dirty_from_local_date IS NULL OR min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours'))<reconciliation_dirty_from_local_date THEN min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours')) ELSE reconciliation_dirty_from_local_date END),
    validation_cursor_observed_at=NULL,validation_passed_at=NULL,validation_canonical_revision=NULL,
    status=(CASE WHEN status='ready' THEN 'repairing' ELSE status END) WHERE id=1;
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours'))<dirty_from_local_date THEN min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours')) ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours'))<=max(COALESCE(active_frontier_local_date,'0000-01-01'),COALESCE(certified_through_local_date,'0000-01-01'));
  UPDATE weather_certification_checkpoint SET status='invalidated'
  WHERE id=1 AND status='sealed' AND min(date(datetime(OLD.observed_at),'-3 hours'),date(datetime(NEW.observed_at),'-3 hours'))<=through_local_date;
END;

CREATE TRIGGER weather_certification_checkpoint_canonical_delete
AFTER DELETE ON weather_observations
BEGIN
  SELECT (CASE WHEN julianday(OLD.observed_at) IS NULL THEN RAISE(ABORT,'invalid observed_at for certification') END);
  UPDATE weather_rollup_state SET canonical_revision=canonical_revision+1,
    dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR date(datetime(OLD.observed_at),'-3 hours')<dirty_from_local_date THEN date(datetime(OLD.observed_at),'-3 hours') ELSE dirty_from_local_date END),
    reconciliation_dirty_from_local_date=(CASE WHEN reconciliation_dirty_from_local_date IS NULL OR date(datetime(OLD.observed_at),'-3 hours')<reconciliation_dirty_from_local_date THEN date(datetime(OLD.observed_at),'-3 hours') ELSE reconciliation_dirty_from_local_date END),
    validation_cursor_observed_at=NULL,validation_passed_at=NULL,validation_canonical_revision=NULL,
    status=(CASE WHEN status='ready' THEN 'repairing' ELSE status END) WHERE id=1;
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR date(datetime(OLD.observed_at),'-3 hours')<dirty_from_local_date THEN date(datetime(OLD.observed_at),'-3 hours') ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND date(datetime(OLD.observed_at),'-3 hours')<=max(COALESCE(active_frontier_local_date,'0000-01-01'),COALESCE(certified_through_local_date,'0000-01-01'));
  UPDATE weather_certification_checkpoint SET status='invalidated'
  WHERE id=1 AND status='sealed' AND date(datetime(OLD.observed_at),'-3 hours')<=through_local_date;
END;

-- Aggregate changes within the sealed prefix must not leave a reusable seal.
CREATE TRIGGER weather_certification_checkpoint_aggregate_update
AFTER UPDATE ON weather_daily_aggregates
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR min(OLD.local_date,NEW.local_date)<dirty_from_local_date THEN min(OLD.local_date,NEW.local_date) ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND ((active_frontier_local_date IS NOT NULL AND min(OLD.local_date,NEW.local_date)<validation_cursor_local_date) OR EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed' AND min(OLD.local_date,NEW.local_date)<=through_local_date));
  UPDATE weather_certification_checkpoint SET status='invalidated'
  WHERE id=1 AND status='sealed' AND min(OLD.local_date,NEW.local_date)<=through_local_date;
END;

CREATE TRIGGER weather_certification_checkpoint_aggregate_delete
AFTER DELETE ON weather_daily_aggregates
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR OLD.local_date<dirty_from_local_date THEN OLD.local_date ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND (OLD.local_date<=COALESCE(active_frontier_local_date,'0000-01-01') OR EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed' AND OLD.local_date<=through_local_date));
  UPDATE weather_certification_checkpoint SET status='invalidated'
  WHERE id=1 AND status='sealed' AND OLD.local_date<=through_local_date;
END;

CREATE TRIGGER weather_certification_checkpoint_aggregate_insert
AFTER INSERT ON weather_daily_aggregates
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR NEW.local_date<dirty_from_local_date THEN NEW.local_date ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND ((active_frontier_local_date IS NOT NULL AND NEW.local_date<validation_cursor_local_date) OR EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed' AND NEW.local_date<=through_local_date));
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1 AND status='sealed' AND NEW.local_date<=through_local_date;
END;

CREATE TRIGGER weather_certification_checkpoint_evidence_update
AFTER UPDATE ON weather_closed_certification_day_evidence
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR min(OLD.local_date,NEW.local_date)<dirty_from_local_date THEN min(OLD.local_date,NEW.local_date) ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND ((active_frontier_local_date IS NOT NULL AND min(OLD.local_date,NEW.local_date)<validation_cursor_local_date) OR EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed' AND min(OLD.local_date,NEW.local_date)<=through_local_date));
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1 AND status='sealed' AND min(OLD.local_date,NEW.local_date)<=through_local_date;
END;

CREATE TRIGGER weather_certification_checkpoint_evidence_delete
AFTER DELETE ON weather_closed_certification_day_evidence
BEGIN
  UPDATE weather_closed_certification_state
  SET relevant_revision=relevant_revision+1,
      dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR OLD.local_date<dirty_from_local_date THEN OLD.local_date ELSE dirty_from_local_date END),
      validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,
      status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END)
  WHERE id=1 AND (OLD.local_date<=COALESCE(active_frontier_local_date,'0000-01-01') OR EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed' AND OLD.local_date<=through_local_date));
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1 AND status='sealed' AND OLD.local_date<=through_local_date;
END;

-- Snapshot mutation is only legitimate inside a seal transaction after its
-- old generation has first been marked invalidated.
CREATE TRIGGER weather_certification_checkpoint_record_update
AFTER UPDATE ON weather_certification_checkpoint_records
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;

CREATE TRIGGER weather_certification_checkpoint_record_delete
AFTER DELETE ON weather_certification_checkpoint_records
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;

CREATE TRIGGER weather_certification_checkpoint_record_insert
AFTER INSERT ON weather_certification_checkpoint_records
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint WHERE id=1 AND status='sealed')
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;

-- Outside an active validation, mutations to the published record evidence
-- invalidate the sealed prefix. Active validation replaces these provisional
-- rows under its fenced transaction; its finalized snapshot is separate.
CREATE TRIGGER weather_certification_checkpoint_published_record_update
AFTER UPDATE ON weather_closed_certification_record_evidence
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint c JOIN weather_closed_certification_state s ON s.id=c.id WHERE c.id=1 AND c.status='sealed' AND s.active_frontier_local_date IS NULL)
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;

CREATE TRIGGER weather_certification_checkpoint_published_record_delete
AFTER DELETE ON weather_closed_certification_record_evidence
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint c JOIN weather_closed_certification_state s ON s.id=c.id WHERE c.id=1 AND c.status='sealed' AND s.active_frontier_local_date IS NULL)
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;

CREATE TRIGGER weather_certification_checkpoint_published_record_insert
AFTER INSERT ON weather_closed_certification_record_evidence
WHEN EXISTS(SELECT 1 FROM weather_certification_checkpoint c JOIN weather_closed_certification_state s ON s.id=c.id WHERE c.id=1 AND c.status='sealed' AND s.active_frontier_local_date IS NULL)
BEGIN
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
