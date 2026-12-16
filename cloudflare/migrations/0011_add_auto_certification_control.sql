-- P1-C6G: durable once-per-ART-day claim and outcome for automatic certification.
ALTER TABLE weather_rollup_state ADD COLUMN auto_certification_attempt_local_date TEXT;
ALTER TABLE weather_rollup_state ADD COLUMN auto_certification_attempted_at TEXT;
ALTER TABLE weather_rollup_state ADD COLUMN auto_certification_last_outcome TEXT;
