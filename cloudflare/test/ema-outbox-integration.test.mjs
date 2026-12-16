import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cancelOneObsoleteEmaOutbox, classifyEmaEmailError, isNonRetryableEmailError, processNextEmaOutbox } from "../src/ema-health.js";

const indexSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
assert.match(indexSource, /const capture = await captureAndMonitorEma\(env\)/);
assert.match(indexSource, /await maintainEmaOutbox\(env\)/);
assert.match(indexSource, /!emaEmailNotificationsEnabled\(env\)/);
const now = "2026-11-24T18:00:00.000Z";
assert.equal(classifyEmaEmailError(new Error("EMA_EMAIL_KEY_MISSING")), "EMA_EMAIL_CONFIGURATION");
assert.equal(isNonRetryableEmailError("EMA_EMAIL_CONFIGURATION"), true);
assert.equal(isNonRetryableEmailError("EMA_EMAIL_HTTP_429"), false);

class OutboxDb {
  constructor() {
    this.health = { data_freshness: "STALE", current_incident_id: "incident-current" };
    this.rows = [
      { id: 1, incident_id: "incident-old", event_type: "STALE", idempotency_key: "old", subject: "old", body: "old", status: "PENDING", attempts: 0, next_attempt_at: null, created_at: "2026-11-24T16:00:00.000Z", lease_until: null },
      { id: 2, incident_id: "incident-current", event_type: "STALE", idempotency_key: "current", subject: "current", body: "current", status: "PENDING", attempts: 0, next_attempt_at: null, created_at: now, lease_until: null }
    ];
  }
  prepare(sql) {
    const db = this;
    if (sql.includes("ema_health_state")) return { first: async () => db.health };    return { bind(...args) { return {
      async first() { if (sql.includes("ema_health_state")) return db.health; if (sql.includes("event_type IN")) return db.rows.find((row) => row.status === "PENDING" && row.incident_id === "incident-current") || null; if (sql.includes("event_type = 'RECOVERY'")) return null; throw new Error(`unexpected first: ${sql}`); },
      async all() { if (sql.includes("SELECT * FROM ema_health_outbox")) return { results: db.rows.filter((row) => row.status === "PENDING" || (row.status === "SENDING" && row.lease_until <= args[1])) }; throw new Error(`unexpected all: ${sql}`); },
      async run() {
        if (sql.includes("SET status = 'CANCELLED'")) { const row = db.rows.find((item) => item.id === args[0] && item.status === "PENDING"); if (!row) return { meta: { changes: 0 } }; row.status = "CANCELLED"; row.lease_until = null; row.last_error = "EMA_EVENT_OBSOLETE"; return { meta: { changes: 1 } }; }
        if (sql.includes("SET status = 'SENDING'")) { const row = db.rows.find((item) => item.id === args[1] && item.status === "PENDING"); if (!row) return { meta: { changes: 0 } }; row.status = "SENDING"; row.lease_until = args[0]; return { meta: { changes: 1 } }; }
        if (sql.includes("SET status = ?")) { const row = db.rows.find((item) => item.id === args[5] && item.status === "SENDING"); if (!row) return { meta: { changes: 0 } }; [row.status, row.attempts, row.next_attempt_at, row.sent_at, row.lease_until, row.last_error] = [args[0], args[1], args[2], args[3], null, args[4]]; return { meta: { changes: 1 } }; }
        throw new Error(`unexpected run: ${sql}`);
      }
    }; } };
  }
}

const db = new OutboxDb();
const cancelled = await cancelOneObsoleteEmaOutbox(db, now);
assert.deepEqual(cancelled, { id: 1, eventType: "STALE" });
assert.equal(db.rows[0].status, "CANCELLED");
let sent = 0;
const delivered = await processNextEmaOutbox(db, async (message) => { sent += 1; assert.equal(message.idempotencyKey, "current"); return { id: "provider-1" }; }, now);
assert.equal(sent, 1);
assert.equal(delivered.status, "SENT");
assert.equal(db.rows[1].status, "SENT");
assert.equal(db.rows[1].lease_until, null);
assert.equal(await processNextEmaOutbox(db, async () => { throw new Error("must not send obsolete event"); }, now), null);

db.rows[1] = { ...db.rows[1], status: "PENDING", attempts: 0, next_attempt_at: null, sent_at: null, last_error: null };
const transient = await processNextEmaOutbox(db, async () => { throw new Error("EMA_EMAIL_HTTP_429"); }, now);
assert.equal(transient.status, "PENDING");
assert.equal(db.rows[1].status, "PENDING");
assert.equal(db.rows[1].last_error, "EMA_EMAIL_HTTP_429");
console.log("ema outbox integration tests: OK (obsolete cancellation, one eligible delivery, transient failure)");
