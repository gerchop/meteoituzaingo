-- Durable bounded progress; contains only derived daily accumulators, never
-- copies of canonical observations. Stale generations are replaced on resume.
CREATE TABLE weather_certification_day_pages (
  phase TEXT NOT NULL CHECK(phase IN ('reconcile','validate','localized')),
  local_date TEXT NOT NULL,
  frontier TEXT NOT NULL,
  generation INTEGER NOT NULL,
  cursor_observed_at TEXT NOT NULL,
  daily_json TEXT NOT NULL,
  records_json TEXT NOT NULL,
  public_rain_json TEXT NOT NULL,
  complete INTEGER NOT NULL CHECK(complete IN (0,1)),
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(phase,local_date)
);
ALTER TABLE weather_certification_daily_records ADD COLUMN public_precipitation_total REAL;
ALTER TABLE weather_certification_daily_records ADD COLUMN public_precipitation_complete INTEGER NOT NULL DEFAULT 0 CHECK(public_precipitation_complete IN (0,1));
