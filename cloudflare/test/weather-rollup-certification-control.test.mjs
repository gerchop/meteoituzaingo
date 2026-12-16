import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { argentinaLocalDate, claimDailyCertificationAttempt, isDailyCertificationCapture, recordDailyCertificationOutcome, runCaptureChainedDailyCertification } from "../src/weather-rollup-certification-control.js";

class Statement {
  constructor(database, sql, values = []) { this.database = database; this.sql = sql; this.values = values; }
  bind(...values) { return new Statement(this.database, this.sql, values); }
  async first() { return this.database.db.prepare(this.sql).get(...this.values) || null; }
  async run() { const result = this.database.db.prepare(this.sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; }
}
class D1 {
  constructor(db) { this.db = db; }
  prepare(sql) { return new Statement(this, sql); }
}

const sqlite = new DatabaseSync(":memory:");
for (const name of ["0001_create_weather_observations.sql", "0007_create_weather_rollups.sql", "0008_add_weather_rollup_control_state.sql", "0009_add_weather_rollup_fencing.sql", "0010_add_weather_reconciliation_state.sql", "0011_add_auto_certification_control.sql"]) sqlite.exec(await readFile(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
const indexSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const workerConfig = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
assert.match(indexSource, /ctx\.waitUntil\(maintainCaptureRollups\(event, env\)\);/, "capture chain owns daily certification");
assert.match(indexSource, /scheduledTime:\s*event\.scheduledTime/, "scheduled handler forwards the numeric scheduledTime to the certification gate");
const socialBlock = indexSource.split("if (event.cron === SOCIAL_CRON)")[1].split("console.error(\"Cron no reconocido\")")[0];
assert.doesNotMatch(socialBlock, /runCaptureChainedDailyCertification|runDailyRollupCertification/, "social forecast remains isolated from certification");
assert.deepEqual(workerConfig.triggers.crons, ["*/10 * * * *", "5,15,25,35,45,55 * * * *", "11 3 * * *", "27 3 * * *"], "the four cron triggers include independent certification at minute 27");
const database = new D1(sqlite);
const state = () => sqlite.prepare("SELECT * FROM weather_rollup_state WHERE id=1").get();
const reset = () => sqlite.exec("UPDATE weather_rollup_state SET auto_certification_attempt_local_date=NULL,auto_certification_attempted_at=NULL,auto_certification_last_outcome=NULL,backfill_lease_until=NULL,backfill_lease_token=NULL");
const env = { ROLLUP_AUTO_CERTIFICATION_ENABLED: "true", ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED: "true" };
const healthyIncremental = { enabled: true, complete: true };
const slot = "2026-10-10T03:10:00.000Z";

assert.equal(argentinaLocalDate(slot), "2026-10-10");
assert.equal(isDailyCertificationCapture(slot), true);
assert.equal(isDailyCertificationCapture("2026-10-10T03:00:00.000Z"), false);
assert.equal(isDailyCertificationCapture("2026-10-10T03:20:00.000Z"), false);
assert.equal(argentinaLocalDate("2026-10-11T02:59:59.000Z"), "2026-10-10");
assert.equal(argentinaLocalDate("2026-10-11T03:00:00.000Z"), "2026-10-11");

reset();
const claims = await Promise.all([claimDailyCertificationAttempt(database, "2026-10-10"), claimDailyCertificationAttempt(database, "2026-10-10")]);
assert.equal(claims.filter((claim) => claim.claimed).length, 1, "concurrent claim has exactly one winner");
const winner = claims.find((claim) => claim.claimed);
assert.equal(state().auto_certification_last_outcome, "claimed");
assert.equal(await recordDailyCertificationOutcome(database, winner, "completed"), true);
assert.equal(state().auto_certification_last_outcome, "completed");
assert.equal((await claimDailyCertificationAttempt(new D1(sqlite), "2026-10-10")).claimed, false, "restart cannot reclaim the same ART day");

reset();
const chainedDisabled = await runCaptureChainedDailyCertification(database, { ...env, ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED: "true" }, { scheduledTime: slot, captureOutcome: { inserted: true }, incremental: healthyIncremental });
assert.equal(chainedDisabled.skipped, "independent_certification_enabled", "both certification orchestrators cannot be active together");

let calls = 0;
let result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: slot, captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => { calls += 1; return { complete: true, phase: "finalize" }; } });
assert.equal(calls, 1);
assert.equal(result.outcome, "completed");
assert.equal(state().auto_certification_attempt_local_date, "2026-10-10");
assert.equal(state().auto_certification_last_outcome, "completed");
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: slot, captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => { calls += 1; return { complete: true }; } });
assert.equal(result.deferred, "already_claimed_or_lease_active");
assert.equal(calls, 1, "duplicate cron cannot execute certification twice");

reset();
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: slot, captureOutcome: null, incremental: healthyIncremental, certify: async () => { throw new Error("must not run"); } });
assert.equal(result.deferred, "capture_not_inserted");
assert.equal(state().auto_certification_attempt_local_date, null, "failed capture does not consume the ART-day attempt");
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: slot, captureOutcome: { inserted: true }, incremental: { enabled: true, complete: false }, certify: async () => { throw new Error("must not run"); } });
assert.equal(result.deferred, "incremental_incomplete");
assert.equal(state().auto_certification_attempt_local_date, null, "incomplete incremental does not consume the attempt");

reset();
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: "2026-10-11T03:10:00.000Z", captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => ({ complete: false, phase: "reconcile" }) });
assert.equal(result.outcome, "deferred");
assert.equal(state().auto_certification_last_outcome, "deferred", "three-day reconciliation progress is recorded as a bounded deferral");

reset();
await assert.rejects(() => runCaptureChainedDailyCertification(database, env, { scheduledTime: "2026-10-12T03:10:00.000Z", captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => { throw new Error("canonical_revision_changed"); } }), /canonical_revision_changed/);
assert.equal(state().auto_certification_last_outcome, "failed", "thrown validation/fence failures are durable");

reset();
const stale = await claimDailyCertificationAttempt(database, "2026-10-13");
const current = await claimDailyCertificationAttempt(database, "2026-10-14");
assert.equal(current.claimed, true);
assert.equal(await recordDailyCertificationOutcome(database, stale, "completed"), false, "old instance cannot overwrite a later ART-day outcome");
assert.equal(state().auto_certification_attempt_local_date, "2026-10-14");
assert.equal(state().auto_certification_last_outcome, "claimed");

reset();
sqlite.prepare("UPDATE weather_rollup_state SET backfill_lease_until='2030-01-01T00:00:00.000Z',backfill_lease_token='other'").run();
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: "2026-10-15T03:10:00.000Z", captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => ({ complete: true }) });
assert.equal(result.deferred, "already_claimed_or_lease_active");
assert.equal(state().auto_certification_attempt_local_date, null, "active lease prevents claim without consuming the day");

const numericSlot = Date.parse("2026-10-12T03:10:00.000Z");
assert.equal(isDailyCertificationCapture(numericSlot), true, "numeric scheduledTime is eligible at 00:10 ART");
assert.equal(argentinaLocalDate(numericSlot), "2026-10-12");

const events = [];
const logger = (...parts) => events.push(JSON.parse(parts[1]));
reset();
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: numericSlot, captureOutcome: { inserted: true }, incremental: healthyIncremental, certify: async () => ({ complete: true }), logger });
assert.equal(result.outcome, "completed");
assert.deepEqual(events.map((event) => event.reason), ["claim_acquired", "certification_completed"]);
assert.equal(events[0].scheduledTimeUtc, "2026-10-12T03:10:00.000Z");
assert.equal(events[0].artDate, "2026-10-12");
assert.equal(events[0].artTime, "00:10");
assert.equal(events[0].captureInserted, true);
assert.equal(events[0].incrementalComplete, true);
assert.equal(events[0].claimAttempted, true);

reset();
events.length = 0;
result = await runCaptureChainedDailyCertification(database, { ROLLUP_AUTO_CERTIFICATION_ENABLED: "false", ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED: "true" }, { scheduledTime: numericSlot, captureOutcome: { inserted: true }, incremental: healthyIncremental, logger });
assert.equal(result.skipped, "disabled");
assert.equal(events.at(-1).reason, "certification_disabled");

reset();
events.length = 0;
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: numericSlot, captureOutcome: { inserted: false }, incremental: healthyIncremental, logger });
assert.equal(result.deferred, "capture_not_inserted");
assert.equal(events.at(-1).reason, "capture_not_inserted");
assert.equal(events.at(-1).captureInserted, false);

reset();
events.length = 0;
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: numericSlot, captureOutcome: { inserted: true }, incremental: { enabled: false, complete: false }, logger });
assert.equal(result.deferred, "incremental_incomplete");
assert.equal(events.at(-1).reason, "incremental_disabled");

reset();
events.length = 0;
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: numericSlot, captureOutcome: { inserted: true }, incremental: { enabled: true, complete: false }, logger });
assert.equal(result.deferred, "incremental_incomplete");
assert.equal(events.at(-1).reason, "incremental_incomplete");

events.length = 0;
result = await runCaptureChainedDailyCertification(database, env, { scheduledTime: Date.parse("2026-10-12T03:20:00.000Z"), captureOutcome: { inserted: true }, incremental: healthyIncremental, logger });
assert.equal(result.skipped, "outside_daily_capture_window");
assert.equal(events.length, 0, "non-eligible cycles remain silent");

reset();
events.length = 0;
await assert.rejects(() => runCaptureChainedDailyCertification({ prepare() { throw new Error("D1 unavailable"); } }, env, { scheduledTime: numericSlot, captureOutcome: { inserted: true }, incremental: healthyIncremental, logger }), /D1 unavailable/);
assert.equal(events.at(-1).reason, "pre_claim_error");
assert.equal(events.at(-1).claimAttempted, true);

console.log("weather rollup certification control tests: OK (ART slot, durable claim, duplicate/restart, failures, fences, stale outcomes and pre-claim observability)");