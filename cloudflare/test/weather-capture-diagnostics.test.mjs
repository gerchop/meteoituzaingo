import assert from "node:assert/strict";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { captureAndMonitorEma, captureWeatherObservation } from "../src/index.js";
import { insertObservation } from "../src/database.js";
import { fetchWeatherObservation, WEATHER_TIMEOUT_MS } from "../src/weather.js";

const NOW = Date.parse("2026-12-18T19:20:00.000Z");
const validPayload = { observations: [{ obsTimeUtc: "2026-12-18T19:19:07Z", metric: {
  temp: 30, heatIndex: 31, windChill: 30, humidity: 40, pressure: 1008, windSpeed: 8,
  windGust: 12, winddir: 90, precipRate: 0, precipTotal: 0, dewpt: 15
} }] };
const env = { WEATHER_API_KEY: "test-key", WEATHER_STATION_ID: "test-station" };
const response = (body, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

async function expectFailure(fetcher, category, phase, options = {}) {
  let calls = 0;
  await assert.rejects(fetchWeatherObservation(env, {
    fetcher: async (...args) => { calls += 1; return fetcher(...args); }, now: () => NOW, ...options
  }), error => error.captureCategory === category && error.capturePhase === phase);
  assert.equal(calls, 1, `${category} must not retry`);
}

const valid = await fetchWeatherObservation(env, { fetcher: async () => response(validPayload), now: () => NOW });
assert.equal(valid.observedAt, "2026-12-18T19:19:07.000Z");
assert.deepEqual(valid.acquisition, { phase: "complete", result: "received", httpStatus: 200, durationMs: 0 });
await assert.rejects(fetchWeatherObservation({}, { now: () => NOW }), error => error.captureCategory === "WEATHER_CONFIG" && error.capturePhase === "config");
for (const status of [401, 403]) await expectFailure(async () => response("denied", status), "WEATHER_AUTH", "http");
for (const status of [429, 500, 503]) await expectFailure(async () => response("failed", status), "WEATHER_HTTP", "http");
await expectFailure(async () => { throw new TypeError("network details"); }, "WEATHER_NETWORK", "fetch");
await expectFailure(async () => { throw new Error("unexpected details"); }, "CAPTURE_ERROR", "fetch");
await expectFailure(async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))), "WEATHER_TIMEOUT", "fetch", { timeoutMs: 5 });
await expectFailure(async () => ({ ok: true, status: 200, text: async () => { throw new TypeError("body details"); } }), "WEATHER_NETWORK", "body");
await expectFailure(async (_url, { signal }) => ({ ok: true, status: 200, text: async () => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))) ) }), "WEATHER_TIMEOUT", "body", { timeoutMs: 5 });
await expectFailure(async () => response("not-json"), "WEATHER_JSON", "json");
await expectFailure(async () => response({ observations: [] }), "WEATHER_PAYLOAD", "normalization");
await expectFailure(async () => response({ observations: [{ ...validPayload.observations[0], obsTimeUtc: "invalid" }] }), "WEATHER_PAYLOAD", "validation");
assert.equal(WEATHER_TIMEOUT_MS, 8000);

{
  const miniflare = new Miniflare(convertV4MiniflareOptions({ workers: [{
    name: "capture-diagnostics", compatibilityDate: "2026-09-10",
    modules: [{ type: "ESModule", path: "harness.mjs", contents: "export default {fetch(){return new Response('ok')}}" }],
    d1Databases: ["HISTORY_DB"]
  }] }));
  try {
    const database = await miniflare.getD1Database("HISTORY_DB");
    await database.batch([
      database.prepare("CREATE TABLE weather_observations (observed_at TEXT PRIMARY KEY, temperature REAL, feels_like REAL, humidity REAL, pressure REAL, wind_speed REAL, wind_gust REAL, wind_direction TEXT, wind_direction_degrees REAL, precip_rate REAL, precip_total REAL, dew_point REAL, weather_condition TEXT, created_at TEXT)"),
      database.prepare("CREATE TABLE capture_trigger_probe (id INTEGER PRIMARY KEY, insert_count INTEGER NOT NULL DEFAULT 0)"),
      database.prepare("INSERT INTO capture_trigger_probe (id, insert_count) VALUES (1, 0)"),
      database.prepare("CREATE TRIGGER capture_probe AFTER INSERT ON weather_observations BEGIN UPDATE capture_trigger_probe SET insert_count = insert_count + 1 WHERE id = 1; END")
    ]);
    const first = await insertObservation(database, valid);
    const duplicate = await insertObservation(database, valid);
    assert.equal(first.inserted, true, "RETURNING must identify an insert even when a trigger also writes");
    assert.equal(duplicate.inserted, false, "RETURNING must identify INSERT OR IGNORE duplicates");
    assert.equal((await database.prepare("SELECT insert_count FROM capture_trigger_probe WHERE id = 1").first()).insert_count, 1);
  } finally { await miniflare.dispose(); }
}

function fakeDatabase({ inserted = true, latest = "2026-12-18T19:19:07.000Z", failInsert = false } = {}) {
  return {
    prepare(sql) { return {
      bind() { return this; },
      async run() {
        if (failInsert && /INSERT OR IGNORE INTO weather_observations/.test(sql)) throw new Error("private d1 detail");
        return { success: true, meta: { changes: inserted ? 1 : 0, rows_read: 0, rows_written: inserted ? 1 : 0 } };
      },
      async first() {
        if (/MAX\(observed_at\)/.test(sql)) return { observed_at: latest };
        if (/ema_health_state/.test(sql)) return null;
        return null;
      },
      async all() {
        if (failInsert && /INSERT OR IGNORE INTO weather_observations/.test(sql)) throw new Error("private d1 detail");
        if (/INSERT OR IGNORE INTO weather_observations/.test(sql)) return { results: inserted ? [{ observed_at: "2026-12-18T19:19:07.000Z" }] : [], meta: { rows_read: 0, rows_written: inserted ? 1 : 0 } };
        return { results: [], meta: { rows_read: 0, rows_written: 0 } };
      }
    }; },
    async batch(statements) { return Promise.all(statements.map(statement => statement.run())); }
  };
}

await assert.rejects(captureWeatherObservation({ ...env, HISTORY_DB: fakeDatabase({ failInsert: true }) }, {
  fetcher: async () => response(validPayload), now: () => NOW
}), error => error.captureCategory === "D1_WRITE" && error.capturePhase === "persistence" && !String(error.message).includes("private"));

for (const scenario of [
  { inserted: true, latest: "2026-12-18T19:19:07.000Z", result: "inserted", persistence: "inserted", duplicate: false, older: false },
  { inserted: false, latest: "2026-12-18T19:19:07.000Z", result: "duplicate", persistence: "duplicate", duplicate: true, older: false },
  { inserted: true, latest: "2026-12-18T19:19:20.000Z", result: "older_than_latest", persistence: "inserted", duplicate: false, older: true }
]) {
  const logs = [];
  const result = await captureAndMonitorEma({ ...env, HISTORY_DB: fakeDatabase(scenario), CF_VERSION_METADATA: { id: "version-id" } }, {
    fetcher: async () => response(validPayload), now: () => NOW, logger: (...parts) => logs.push(parts)
  });
  assert.equal(result.captureHealth, "OK");
  assert.equal(logs.length, 1);
  const event = JSON.parse(logs[0][1]);
  assert.equal(event.result, scenario.result);
  assert.equal(event.persistence, scenario.persistence);
  assert.equal(event.duplicate, scenario.duplicate);
  assert.equal(event.olderThanLatest, scenario.older);
  assert.deepEqual(event.d1, { rowsRead: 0, rowsWritten: scenario.inserted ? 1 : 0 });
  assert.doesNotMatch(JSON.stringify(event), /test-key|test-station|private/i);
}

{
  const logs = [];
  const result = await captureAndMonitorEma({ ...env, HISTORY_DB: fakeDatabase() }, {
    fetcher: async () => { throw new Error("sensitive unexpected detail"); }, now: () => NOW, logger: (...parts) => logs.push(parts)
  });
  assert.equal(result.captureHealth, "ERROR");
  assert.equal(logs.length, 1);
  const event = JSON.parse(logs[0][1]);
  assert.equal(event.result, "failed");
  assert.equal(event.category, "CAPTURE_ERROR");
  assert.equal(event.phase, "fetch");
  assert.doesNotMatch(JSON.stringify(event), /sensitive|test-key|test-station/i);
}

console.log("weather capture diagnostics tests passed");
