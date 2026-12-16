import { acquireBackfillLease, releaseBackfillLease } from "./weather-rollup-runner.js";
import { CLOSED_CERTIFICATION_FLAG, runIndependentClosedCertification } from "./weather-closed-certification.js";

export const EXTRAORDINARY_CERTIFICATION_FLAG = "ROLLUP_EXTRAORDINARY_CERTIFICATION_ENABLED";
export const EXTRAORDINARY_DAILY_STEP_LIMIT = 12;
const JOB_ID = "extraordinary-closed-certification";
const TERMINAL = new Set(["completed", "deferred", "failed"]);

function artDate(value = Date.now()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(value)).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
function validKey(value) { return typeof value === "string" && /^[A-Za-z0-9._-]{16,128}$/.test(value); }
function ownership(lease) { return "EXISTS (SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=? AND backfill_fence=? AND julianday(backfill_lease_until)>julianday('now'))"; }
function parseResult(execution) { try { return execution?.result_json ? JSON.parse(execution.result_json) : null; } catch { return null; } }

async function terminalize(database, execution, lease, status, result) {
  const update = await database.prepare(`UPDATE weather_closed_certification_executions SET status=?,result_json=?,finished_at=CURRENT_TIMESTAMP WHERE execution_id=? AND owner_token=? AND owner_fence=? AND ${ownership(lease)}`).bind(status, JSON.stringify(result), execution.execution_id, lease.token, lease.fence, lease.token, lease.fence).run();
  if (Number(update.meta?.changes || 0) !== 1) throw new Error("EXTRAORDINARY_EXECUTION_OWNERSHIP_LOST");
}

async function acquireExecutionOwnership(database, execution, lease) {
  return database.prepare(`UPDATE weather_closed_certification_executions SET status='running',owner_token=?,owner_fence=?,owner_lease_until=?,recovery_count=recovery_count+CASE WHEN owner_token IS NULL THEN 0 ELSE 1 END WHERE execution_id=? AND status IN ('claimed','running') AND (owner_token IS NULL OR NOT EXISTS (SELECT 1 FROM weather_rollup_state WHERE id=1 AND backfill_lease_token=weather_closed_certification_executions.owner_token AND backfill_fence=weather_closed_certification_executions.owner_fence AND julianday(backfill_lease_until)>julianday('now'))) AND ${ownership(lease)} RETURNING *`).bind(lease.token, lease.fence, lease.leaseUntil, execution.execution_id, lease.token, lease.fence).first();
}

async function reserveQuota(database, execution, localDate, lease) {
  if (Number(execution.quota_reserved) === 1) { const reservation=await database.prepare("SELECT execution_id FROM weather_closed_certification_quota_reservations WHERE execution_id=?").bind(execution.execution_id).first(); if (!reservation) throw new Error("EXTRAORDINARY_QUOTA_STATE_INVALID"); return { reserved: true, reused: true }; }
  const reservation = database.prepare(`INSERT INTO weather_closed_certification_quota_reservations (execution_id,local_date) SELECT ?,? WHERE ${ownership(lease)} AND (SELECT COUNT(*) FROM weather_closed_certification_quota_reservations WHERE local_date=?) < ? ON CONFLICT(execution_id) DO NOTHING`).bind(execution.execution_id, localDate, lease.token, lease.fence, localDate, EXTRAORDINARY_DAILY_STEP_LIMIT);
  const quota = database.prepare(`INSERT INTO weather_closed_certification_daily_quota (local_date,used_steps) SELECT ?,(SELECT COUNT(*) FROM weather_closed_certification_quota_reservations WHERE local_date=?) WHERE EXISTS (SELECT 1 FROM weather_closed_certification_quota_reservations WHERE execution_id=?) AND ${ownership(lease)} ON CONFLICT(local_date) DO UPDATE SET used_steps=excluded.used_steps,updated_at=CURRENT_TIMESTAMP`).bind(localDate, localDate, execution.execution_id, lease.token, lease.fence);
  const mark = database.prepare(`UPDATE weather_closed_certification_executions SET quota_reserved=1 WHERE execution_id=? AND status='running' AND EXISTS (SELECT 1 FROM weather_closed_certification_quota_reservations WHERE execution_id=?) AND ${ownership(lease)}`).bind(execution.execution_id, execution.execution_id, lease.token, lease.fence);
  const results = await database.batch([reservation, quota, mark]);
  return { reserved: Number(results[2]?.meta?.changes || 0) === 1 };
}

export async function runExtraordinaryClosedCertification(database, env, { idempotencyKey, now = Date.now(), logger = console.log } = {}) {
  if (env?.[EXTRAORDINARY_CERTIFICATION_FLAG] !== "true") return { ok: false, error: "disabled" };
  if (!validKey(idempotencyKey)) return { ok: false, error: "invalid_idempotency_key" };

  let execution = await database.prepare("SELECT * FROM weather_closed_certification_executions WHERE idempotency_key=?").bind(idempotencyKey).first();
  if (execution && TERMINAL.has(execution.status)) return { ok: true, replayed: true, terminal: true, execution, result: parseResult(execution) };
  if (!execution) {
    await database.prepare("INSERT OR IGNORE INTO weather_closed_certification_jobs (job_id,status) VALUES (?,'active')").bind(JOB_ID).run();
    const executionId = crypto.randomUUID();
    try {
      execution = await database.prepare("INSERT INTO weather_closed_certification_executions (execution_id,job_id,idempotency_key,local_date,status) VALUES (?,?,?,?, 'claimed') RETURNING *").bind(executionId, JOB_ID, idempotencyKey, artDate(now)).first();
    } catch {
      execution = await database.prepare("SELECT * FROM weather_closed_certification_executions WHERE idempotency_key=?").bind(idempotencyKey).first();
      if (!execution) throw new Error("EXTRAORDINARY_EXECUTION_CLAIM_FAILED");
      if (TERMINAL.has(execution.status)) return { ok: true, replayed: true, terminal: true, execution, result: parseResult(execution) };
    }
  }

  const lease = await acquireBackfillLease(database);
  if (!lease.acquired) return { ok: true, inProgress: true, executionId: execution.execution_id, status: execution.status };
  try {
    execution = await acquireExecutionOwnership(database, execution, lease);
    if (!execution) return { ok: true, inProgress: true, executionId: execution?.execution_id, status: "owned_elsewhere" };
    const quota = await reserveQuota(database, execution, execution.local_date, lease);
    if (!quota.reserved) {
      const result = { ok: false, error: "daily_quota_exhausted", executionId: execution.execution_id };
      await terminalize(database, execution, lease, "deferred", result);
      return result;
    }
    const result = await runIndependentClosedCertification(database, { ...env, [CLOSED_CERTIFICATION_FLAG]: "true" }, { scheduledTime: now, allowSameDay: true, logger, lease, releaseLease: false });
    const status = result.complete ? "completed" : result.deferred ? "deferred" : "failed";
    await terminalize(database, execution, lease, status, result);
    return { ok: true, executionId: execution.execution_id, status, result, quota: quota.reused ? "reused" : "reserved" };
  } catch (error) {
    try { await terminalize(database, execution, lease, "failed", { error: error instanceof Error ? error.message : "failed" }); } catch {}
    throw error;
  } finally {
    await releaseBackfillLease(database, lease);
  }
}