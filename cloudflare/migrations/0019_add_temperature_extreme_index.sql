-- Supports exact minimum/maximum timestamp lookup after the bounded aggregate
-- has established the value. The observed_at suffix preserves the oldest-tie
-- contract and lets SQLite constrain the requested UTC range.
CREATE INDEX IF NOT EXISTS idx_weather_observations_temperature_observed_at
  ON weather_observations(temperature, observed_at);
