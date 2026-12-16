-- All migration 0016 triggers remain installed.
CREATE TABLE weather_certification_evidence_mutation_context(id INTEGER PRIMARY KEY CHECK(id=1), restore_daily_ready INTEGER NOT NULL DEFAULT 0 CHECK(restore_daily_ready IN (0,1)));
INSERT INTO weather_certification_evidence_mutation_context(id) VALUES(1);
CREATE TRIGGER hito52_restore_daily_ready AFTER UPDATE OF daily_evidence_ready ON weather_certification_checkpoint
WHEN OLD.daily_evidence_ready=1 AND NEW.daily_evidence_ready=0 AND (SELECT restore_daily_ready FROM weather_certification_evidence_mutation_context WHERE id=1)=1
BEGIN
  UPDATE weather_certification_checkpoint SET daily_evidence_ready=1 WHERE id=1;
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=0 WHERE id=1;
END;
CREATE TRIGGER hito52_before_daily_record_insert BEFORE INSERT ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_before_daily_record_update BEFORE UPDATE ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_before_daily_record_delete BEFORE DELETE ON weather_certification_daily_records
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_before_day_evidence_insert BEFORE INSERT ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_before_day_evidence_update BEFORE UPDATE ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_before_day_evidence_delete BEFORE DELETE ON weather_closed_certification_day_evidence
WHEN (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date<=COALESCE((SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1),'0000-01-01') AND (SELECT daily_evidence_ready FROM weather_certification_checkpoint WHERE id=1)=1
BEGIN
  UPDATE weather_certification_evidence_mutation_context SET restore_daily_ready=1 WHERE id=1;
END;
CREATE TRIGGER hito52_daily_record_insert AFTER INSERT ON weather_certification_daily_records
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT NEW.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
CREATE TRIGGER hito52_daily_record_update AFTER UPDATE ON weather_certification_daily_records
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)) OR ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT OLD.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT NEW.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1) AND NEW.local_date<>OLD.local_date
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
CREATE TRIGGER hito52_daily_record_delete AFTER DELETE ON weather_certification_daily_records
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT OLD.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
CREATE TRIGGER hito52_day_evidence_insert AFTER INSERT ON weather_closed_certification_day_evidence
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT NEW.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
CREATE TRIGGER hito52_day_evidence_update AFTER UPDATE ON weather_closed_certification_day_evidence
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)) OR ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT OLD.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT NEW.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT NEW.local_date AND NEW.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1) AND NEW.local_date<>OLD.local_date
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
CREATE TRIGGER hito52_day_evidence_delete AFTER DELETE ON weather_closed_certification_day_evidence
WHEN ((SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1))
BEGIN
  INSERT INTO weather_certification_dirty_days(local_date,generation,pending)
  SELECT OLD.local_date,1,1 WHERE (SELECT local_date FROM weather_certification_write_context WHERE id=1) IS NOT OLD.local_date AND OLD.local_date BETWEEN (SELECT first_local_date FROM weather_certification_checkpoint WHERE id=1) AND (SELECT through_local_date FROM weather_certification_checkpoint WHERE id=1)
  ON CONFLICT(local_date) DO UPDATE SET generation=generation+1,pending=1,updated_at=CURRENT_TIMESTAMP;
  UPDATE weather_closed_certification_state SET relevant_revision=relevant_revision+1,dirty_from_local_date=(CASE WHEN dirty_from_local_date IS NULL OR (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1)<dirty_from_local_date THEN (SELECT MIN(local_date) FROM weather_certification_dirty_days WHERE pending=1) ELSE dirty_from_local_date END),validation_frontier_local_date=NULL,validation_relevant_revision=NULL,validation_passed_at=NULL,status=(CASE WHEN status='certified' THEN 'invalidated' ELSE status END) WHERE id=1;
  UPDATE weather_certification_checkpoint SET status='invalidated' WHERE id=1;
END;
