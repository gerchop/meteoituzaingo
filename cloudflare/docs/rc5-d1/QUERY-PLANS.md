# Query plans

Local SQLite `EXPLAIN QUERY PLAN` establishes query-shape behavior, not D1 billing.

Original cursor query:

```sql
SELECT * FROM weather_observations WHERE (? IS NULL OR observed_at > ?)
ORDER BY observed_at ASC LIMIT ?;
```

Plan: `SCAN weather_observations USING INDEX idx_weather_observations_observed_at`.

Optimized cursor query:

```sql
SELECT observed_at, temperature, humidity, pressure, wind_speed, wind_gust, precip_total
FROM weather_observations WHERE observed_at > ?
ORDER BY observed_at ASC LIMIT ?;
```

Plan: `SEARCH weather_observations USING INDEX idx_weather_observations_observed_at (observed_at>?)`. The initial no-cursor path remains an ordered limited scan. With an aligned cursor, the range search returns zero rows.

The new exact timestamp query filters `temperature = ?` plus the half-open observed-at range and orders only by `observed_at ASC LIMIT 1`. It uses `idx_weather_observations_temperature_observed_at` and preserves the oldest tie.
