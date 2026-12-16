import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";

const schema = await readFile(new URL("../migrations/0001_create_weather_observations.sql", import.meta.url), "utf8");
const indexMigration = await readFile(new URL("../migrations/0019_add_temperature_extreme_index.sql", import.meta.url), "utf8");
assert.doesNotMatch(indexMigration, /\b(?:DROP|DELETE|UPDATE|ALTER)\b/i);
const projection = "observed_at, temperature, humidity, pressure, wind_speed, wind_gust, precip_total";
const originalCursor = "SELECT * FROM weather_observations WHERE (? IS NULL OR observed_at > ?) ORDER BY observed_at ASC LIMIT ?";
const optimizedCursor = `SELECT ${projection} FROM weather_observations WHERE observed_at > ? ORDER BY observed_at ASC LIMIT ?`;
const initialCursor = `SELECT ${projection} FROM weather_observations ORDER BY observed_at ASC LIMIT ?`;
const originalMinimum = "SELECT temperature AS value, observed_at FROM weather_observations WHERE observed_at >= ? AND observed_at < ? AND temperature BETWEEN ? AND ? ORDER BY temperature ASC, observed_at ASC LIMIT 1";
const originalMaximum = originalMinimum.replace("temperature ASC", "temperature DESC");
const optimizedTimestamp = "SELECT temperature AS value, observed_at FROM weather_observations WHERE temperature = ? AND observed_at >= ? AND observed_at < ? ORDER BY observed_at ASC LIMIT 1";

function plan(db, sql, ...args) { return db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((row) => row.detail); }
function fixture(observations) {
  const db = new DatabaseSync(":memory:"); db.exec(schema); db.exec("BEGIN");
  const insert = db.prepare("INSERT INTO weather_observations(observed_at,temperature,humidity,pressure,wind_speed,wind_gust,precip_total,created_at) VALUES(?,?,?,?,?,?,?,?)");
  const start = Date.parse("2024-01-01T03:00:00.000Z");
  for (let index = 0; index < observations; index += 1) {
    const at = new Date(start + index * 600000).toISOString();
    const temperature = index % 97 === 0 ? -5 : index % 89 === 0 ? 42 : 18 + (index % 21) / 10;
    insert.run(at, temperature, 60, 1010, 10, 20, index % 12, at);
  }
  db.exec("COMMIT");
  const pageSize = db.prepare("PRAGMA page_size").get().page_size; const beforePages = db.prepare("PRAGMA page_count").get().page_count;
  db.exec(indexMigration); const afterPages = db.prepare("PRAGMA page_count").get().page_count;
  db.indexBytes = (afterPages - beforePages) * pageSize;
  assert.deepEqual(db.prepare("PRAGMA index_info(idx_weather_observations_temperature_observed_at)").all().map((row) => row.name), ["temperature", "observed_at"]);
  assert.ok(db.prepare("PRAGMA index_xinfo(idx_weather_observations_temperature_observed_at)").all().some((row) => row.name === "observed_at" && row.key === 1));
  return db;
}

for (const observations of [14_000, 52_560, 105_120, 157_680]) {
  const db = fixture(observations);
  const cursor = db.prepare("SELECT observed_at FROM weather_observations ORDER BY observed_at DESC LIMIT 1 OFFSET 5").get().observed_at;
  const originalPlan = plan(db, originalCursor, cursor, cursor, 250);
  const optimizedPlan = plan(db, optimizedCursor, cursor, 250);
  const initialPlan = plan(db, initialCursor, 250);
  assert.ok(originalPlan.some((detail) => /SCAN weather_observations/i.test(detail)), JSON.stringify(originalPlan));
  assert.ok(optimizedPlan.some((detail) => /SEARCH weather_observations USING INDEX idx_weather_observations_observed_at \(observed_at>\?\)/i.test(detail)), JSON.stringify(optimizedPlan));
  assert.ok(initialPlan.some((detail) => /SCAN weather_observations USING INDEX idx_weather_observations_observed_at/i.test(detail)), JSON.stringify(initialPlan));
  const originalRows = db.prepare(originalCursor).all(cursor, cursor, 250);
  const optimizedRows = db.prepare(optimizedCursor).all(cursor, 250);
  assert.equal(JSON.stringify(optimizedRows), JSON.stringify(originalRows.map(({ observed_at, temperature, humidity, pressure, wind_speed, wind_gust, precip_total }) => ({ observed_at, temperature, humidity, pressure, wind_speed, wind_gust, precip_total }))));
  const aligned = db.prepare("SELECT observed_at FROM weather_observations ORDER BY observed_at DESC LIMIT 1").get().observed_at;
  assert.equal(db.prepare(optimizedCursor).all(aligned, 250).length, 0);

  const start = db.prepare("SELECT observed_at FROM weather_observations ORDER BY observed_at ASC LIMIT 1").get().observed_at;
  const end = new Date(Date.parse(start) + Math.min(observations, 4320) * 600000).toISOString();
  for (const [sql, direction] of [[originalMinimum, "ASC"], [originalMaximum, "DESC"]]) {
    const original = db.prepare(sql).get(start, end, -90, 70);
    const aggregate = db.prepare(`SELECT ${direction === "ASC" ? "MIN" : "MAX"}(CASE WHEN temperature BETWEEN -90 AND 70 THEN temperature END) AS value FROM weather_observations WHERE observed_at>=? AND observed_at<?`).get(start, end);
    const optimized = db.prepare(optimizedTimestamp).get(aggregate.value, start, end);
    assert.equal(JSON.stringify(optimized), JSON.stringify(original), `temperature ${direction} equivalence for ${observations}`);
    const optimizedPlan = plan(db, optimizedTimestamp, aggregate.value, start, end);
    assert.ok(optimizedPlan.some((detail) => /idx_weather_observations_temperature_observed_at.*temperature=\? AND observed_at>\? AND observed_at<\?/i.test(detail)), JSON.stringify(optimizedPlan));
  }
  console.log(JSON.stringify({ observations, cursor: { originalPlan, optimizedPlan, alignedRows: 0 }, temperatureIndex: "idx_weather_observations_temperature_observed_at", localIndexBytes: db.indexBytes, note: "SQLite plans/storage and returned rows; not D1 billing" }));
  db.close();
}

console.log("D1 critical query optimization: PASS (cursor search, no-backlog constant lookup, exact thermal ties, 14k-3y scale)");
