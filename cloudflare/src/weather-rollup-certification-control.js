import { ROLLUP_AUTO_CERTIFICATION_FLAG, rollupAutomationEnabled, runDailyRollupCertification } from "./weather-rollup-maintenance.js";

const ARGENTINA_TIME_ZONE = "America/Argentina/Buenos_Aires";
const ELIGIBLE_HOUR = "00";
const ELIGIBLE_MINUTE = "10";

function localParts(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: ARGENTINA_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}

function decisionContext(scheduledTime, env, captureOutcome, incremental) {
  const parts = localParts(scheduledTime);
  const scheduled = new Date(scheduledTime);
  return {
    scheduledTimeUtc: Number.isFinite(scheduled.getTime()) ? scheduled.toISOString() : null,
    artDate: parts ? `${parts.year}-${parts.month}-${parts.day}` : null,
    artTime: parts ? `${parts.hour}:${parts.minute}` : null,
    certificationEnabled: rollupAutomationEnabled(env, ROLLUP_AUTO_CERTIFICATION_FLAG),
    eligible: Boolean(parts && parts.hour === ELIGIBLE_HOUR && parts.minute === ELIGIBLE_MINUTE),
    captureInserted: captureOutcome?.inserted ?? null,
    incrementalEnabled: incremental?.enabled ?? null,
    incrementalComplete: incremental?.complete ?? null
  };
}

function logDecision(logger, context, reason, claimAttempted = false) {
  logger("[rollup-certification-gate]", JSON.stringify({ event: "rollup_certification_gate", ...context, reason, claimAttempted }));
}

export function argentinaLocalDate(value) {
  const parts = localParts(value);
  return parts ? `${parts.year}-${parts.month}-${parts.day}` : null;
}

export function isDailyCertificationCapture(value) {
  const parts = localParts(value);
  return Boolean(parts && parts.hour === ELIGIBLE_HOUR && parts.minute === ELIGIBLE_MINUTE);
}

export async function claimDailyCertificationAttempt(database, localDate) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate || "")) throw new Error("AUTO_CERTIFICATION_INVALID_LOCAL_DATE");
  const claim = await database.prepare(`UPDATE weather_rollup_state
    SET auto_certification_attempt_local_date=?,
        auto_certification_attempted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'),
        auto_certification_last_outcome='claimed',
        updated_at=CURRENT_TIMESTAMP
    WHERE id=1
      AND (auto_certification_attempt_local_date IS NULL OR auto_certification_attempt_local_date < ?)
      AND (backfill_lease_until IS NULL OR julianday(backfill_lease_until) <= julianday('now'))
    RETURNING auto_certification_attempt_local_date, auto_certification_attempted_at, auto_certification_last_outcome`).bind(localDate, localDate).first();
  return claim ? { claimed: true, localDate: claim.auto_certification_attempt_local_date, attemptedAt: claim.auto_certification_attempted_at } : { claimed: false, localDate };
}

export async function recordDailyCertificationOutcome(database, claim, outcome) {
  if (!claim?.claimed || !["completed", "deferred", "failed"].includes(outcome)) return false;
  const result = await database.prepare(`UPDATE weather_rollup_state
    SET auto_certification_last_outcome=?, updated_at=CURRENT_TIMESTAMP
    WHERE id=1 AND auto_certification_attempt_local_date=? AND auto_certification_attempted_at=?`).bind(outcome, claim.localDate, claim.attemptedAt).run();
  return Number(result.meta?.changes || 0) === 1;
}

export const CAPTURE_CHAINED_CERTIFICATION_FLAG = "ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED";

export async function runCaptureChainedDailyCertification(database, env, {
  scheduledTime,
  captureOutcome,
  incremental,
  certify = runDailyRollupCertification,
  logger = console.log
} = {}) {
  const context = decisionContext(scheduledTime, env, captureOutcome, incremental);
  if (env?.[CAPTURE_CHAINED_CERTIFICATION_FLAG] !== "true") return { enabled: false, skipped: "capture_chain_disabled" };
  if (env?.ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED === "true") return { enabled: false, skipped: "independent_certification_enabled" };


  if (!context.certificationEnabled) {
    if (context.eligible) logDecision(logger, context, "certification_disabled");
    return { enabled: false, skipped: "disabled" };
  }
  if (!context.eligible) return { enabled: true, skipped: "outside_daily_capture_window" };
  const localDate = argentinaLocalDate(scheduledTime);
  if (!captureOutcome?.inserted) {
    logDecision(logger, context, "capture_not_inserted");
    return { enabled: true, deferred: "capture_not_inserted", localDate };
  }
  if (!incremental?.enabled || !incremental.complete) {
    logDecision(logger, context, !incremental?.enabled ? "incremental_disabled" : "incremental_incomplete");
    return { enabled: true, deferred: "incremental_incomplete", localDate };
  }
  let claim;
  try { claim = await claimDailyCertificationAttempt(database, localDate); } catch (error) {
    logDecision(logger, context, "pre_claim_error", true);
    throw error;
  }
  if (!claim.claimed) {
    logDecision(logger, context, "claim_rejected_lease_or_prior_date", true);
    return { enabled: true, deferred: "already_claimed_or_lease_active", localDate };
  }
  logDecision(logger, context, "claim_acquired", true);
  try {
    const certification = await certify(database, env);
    const outcome = certification?.complete ? "completed" : "deferred";
    const recorded = await recordDailyCertificationOutcome(database, claim, outcome);
    logDecision(logger, context, `certification_${outcome}`, true);
    return { enabled: true, localDate, claim, certification, outcome, recorded };
  } catch (error) {
    await recordDailyCertificationOutcome(database, claim, "failed");
    logDecision(logger, context, "certification_failed", true);
    throw error;
  }
}