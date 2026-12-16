import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFile } from "node:fs/promises";
import { cancelOneObsoleteEmaOutbox, claimNextEmaOutbox, EMA_DAILY_SEND_LIMIT, EMA_MONTHLY_SEND_TARGET, emaBudgetWindow, emaEmailNotificationsEnabled, processNextEmaOutbox, transitionEmaHealth } from "../src/ema-health.js";

class Statement {
  constructor(db, sql, args = []) { Object.assign(this, { db, sql, args }); }
  bind(...args) { return new Statement(this.db, this.sql, args); }
  async first() { return this.db.prepare(this.sql).get(...this.args) || null; }
  async all() { return { results: this.db.prepare(this.sql).all(...this.args) }; }
  async run() { const result = this.db.prepare(this.sql).run(...this.args); return { meta: { changes: Number(result.changes), rows_read: 0, rows_written: Number(result.changes) } }; }
}
class D1 { constructor(db) { this.db = db; } prepare(sql) { return new Statement(this.db, sql); } }
class CountingStatement {
  constructor(owner, sql, args = []) { Object.assign(this, { owner, sql, args }); }
  bind(...args) { return new CountingStatement(this.owner, this.sql, args); }
  async first() { this.owner.counts.reads += 1; return this.owner.db.prepare(this.sql).get(...this.args) || null; }
  async all() { this.owner.counts.reads += 1; return { results: this.owner.db.prepare(this.sql).all(...this.args) }; }
  async run() { this.owner.counts.writes += 1; const result = this.owner.db.prepare(this.sql).run(...this.args); return { meta: { changes: Number(result.changes), rows_read: 0, rows_written: Number(result.changes) } }; }
}
class CountingD1 extends D1 {
  constructor(db) { super(db); this.counts = { reads: 0, writes: 0 }; }
  prepare(sql) { return new CountingStatement(this, sql); }
}

const schema = await readFile(new URL("../migrations/0004_create_ema_health_monitor.sql", import.meta.url), "utf8");
function fixture() {
  const sqlite = new DatabaseSync(":memory:"); sqlite.exec(schema);
  sqlite.prepare("INSERT INTO ema_health_state(id,data_freshness,capture_health,latest_observed_at,stale_since,current_incident_id,updated_at) VALUES(1,'STALE','OK',?,?,?,?)").run("2026-12-01T10:00:00.000Z", "2026-12-01T10:30:00.000Z", "incident-current", "2026-12-01T14:00:00.000Z");
  return { sqlite, db: new D1(sqlite) };
}
function add(sqlite, { incident = "incident-current", type = "STALE", key, status = "PENDING", sentAt = null, createdAt = "2026-12-01T14:00:00.000Z" }) {
  sqlite.prepare("INSERT INTO ema_health_outbox(incident_id,event_type,idempotency_key,subject,body,status,attempts,next_attempt_at,lease_until,sent_at,created_at) VALUES(?,?,?,?,?,?,0,?,NULL,?,?)").run(incident, type, key, type, "body", status, createdAt, sentAt, createdAt);
}

const now = "2026-12-01T15:00:00.000Z";
assert.equal(emaEmailNotificationsEnabled({}), false); assert.equal(emaEmailNotificationsEnabled({ EMA_EMAIL_NOTIFICATIONS_ENABLED: "false" }), false); assert.equal(emaEmailNotificationsEnabled({ EMA_EMAIL_NOTIFICATIONS_ENABLED: "TRUE" }), false); assert.equal(emaEmailNotificationsEnabled({ EMA_EMAIL_NOTIFICATIONS_ENABLED: true }), false); assert.equal(emaEmailNotificationsEnabled({ EMA_EMAIL_NOTIFICATIONS_ENABLED: "true" }), true);
const window = emaBudgetWindow(now);
assert.deepEqual(window, { localDate: "2026-12-01", dailyStart: "2026-12-01T03:00:00.000Z", dailyEnd: "2026-12-02T03:00:00.000Z", monthlyStart: "2026-12-01T03:00:00.000Z", monthlyEnd: "2027-01-01T03:00:00.000Z" });
assert.equal(EMA_DAILY_SEND_LIMIT, 20); assert.equal(EMA_MONTHLY_SEND_TARGET, 300);

{
  const { sqlite, db } = fixture(); add(sqlite, { key: "current" });
  const first = await claimNextEmaOutbox(db, now); assert.ok(first?.lease_until);
  assert.equal(await claimNextEmaOutbox(db, now), null, "a concurrent claimant cannot take an active lease");
  sqlite.close();
}
{
  const { sqlite, db } = fixture(); add(sqlite, { key: "stale-owner" });
  const delivery = await processNextEmaOutbox(db, async () => {
    sqlite.prepare("UPDATE ema_health_outbox SET lease_until='2099-01-01T00:00:00.000Z' WHERE id=1").run();
    return { id: "accepted-before-ownership-loss" };
  }, now);
  assert.equal(delivery.status, "SENT"); assert.equal(delivery.persisted, false, "an expired owner cannot persist over a recovered lease");
  assert.equal(sqlite.prepare("SELECT status FROM ema_health_outbox WHERE id=1").get().status, "SENDING");
  sqlite.close();
}
{
  const { sqlite, db } = fixture();
  for (let index = 0; index < EMA_DAILY_SEND_LIMIT; index += 1) add(sqlite, { key: `sent-${index}`, status: "SENT", sentAt: `2026-12-01T${String(4 + Math.floor(index / 4)).padStart(2, "0")}:00:00.000Z` });
  add(sqlite, { key: "budget-pending", createdAt: now });
  assert.equal(await claimNextEmaOutbox(db, now), null, "daily budget leaves the event durable and pending");
  assert.equal(sqlite.prepare("SELECT status FROM ema_health_outbox WHERE idempotency_key='budget-pending'").get().status, "PENDING");
  sqlite.close();
}
{
  const { sqlite, db } = fixture();
  for (let index = 0; index < EMA_MONTHLY_SEND_TARGET; index += 1) add(sqlite, { key: `month-${index}`, status: "SENT", sentAt: new Date(Date.parse("2026-11-01T04:00:00.000Z") + index * 3600000).toISOString() });
  add(sqlite, { key: "month-pending", createdAt: "2026-11-20T15:00:00.000Z" });
  assert.equal(await claimNextEmaOutbox(db, "2026-11-20T15:00:00.000Z"), null, "monthly target prevents another claim");
  sqlite.close();
}

const stale = transitionEmaHealth(null, "2026-12-01T10:00:00.000Z", "ERROR", "2026-12-01T11:00:00.000Z").events[0];
assert.match(stale.subject, /Interrupción de datos meteorológicos/); assert.match(stale.body, /Identificador del incidente/); assert.match(stale.body, /no se atribuye la causa a la estación física/);
const reminder = transitionEmaHealth({ dataFreshness: "STALE", currentIncidentId: stale.incidentId, latestObservedAt: "2026-12-01T10:00:00.000Z" }, "2026-12-01T10:00:00.000Z", "OK", "2026-12-01T14:00:00.000Z").events[0];
assert.match(reminder.subject, /Interrupción meteorológica persistente/);
const recovery = transitionEmaHealth({ dataFreshness: "STALE", currentIncidentId: stale.incidentId, latestObservedAt: "2026-12-01T10:00:00.000Z" }, "2026-12-01T14:00:00.000Z", "OK", "2026-12-01T14:01:00.000Z").events[0];
assert.match(recovery.subject, /Servicio meteorológico recuperado/);

{
  const { sqlite } = fixture();
  const plan = sqlite.prepare("EXPLAIN QUERY PLAN SELECT * FROM ema_health_outbox WHERE (status='PENDING' AND (next_attempt_at IS NULL OR next_attempt_at<=?)) OR (status='SENDING' AND lease_until<=?) ORDER BY created_at ASC LIMIT 16").all(now, now);
  assert.ok(plan.some((row) => /idx_ema_health_outbox_pending/.test(row.detail)), "candidate lookup uses the existing pending index");
  sqlite.close();
}
{
  const { sqlite } = fixture(); const db = new CountingD1(sqlite);
  await cancelOneObsoleteEmaOutbox(db, now);
  assert.equal(await processNextEmaOutbox(db, async () => { throw new Error("provider must not be called"); }, now), null);
  assert.deepEqual(db.counts, { reads: 4, writes: 0 }, "an empty eligible cycle performs four bounded reads and no writes");
  sqlite.close();
}
{
  const { sqlite } = fixture(); add(sqlite, { key: "count-delivery" }); const db = new CountingD1(sqlite);
  await cancelOneObsoleteEmaOutbox(db, now);
  const result = await processNextEmaOutbox(db, async () => ({ id: "local-provider-id" }), now);
  assert.equal(result.status, "SENT");
  assert.deepEqual(db.counts, { reads: 4, writes: 2 }, "a current delivery adds one atomic claim and one fenced terminal write");
  sqlite.close();
}
console.log("ema notification safety: PASS (budget, ownership, concurrency, templates, query plan, bounded query counts)");
