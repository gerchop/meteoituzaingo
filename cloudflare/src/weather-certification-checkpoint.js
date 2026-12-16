import { localDate } from './weather-rollups.js';

// P1-C7 local safety primitive. This module is not yet wired into the runner:
// a caller must first provide an immutable, transactionally sealed checkpoint.
export const CERTIFIED_RECORD_METRICS = Object.freeze([
  'temperature_max', 'temperature_min', 'wind_gust_max', 'pressure_max',
  'pressure_min', 'humidity_max', 'humidity_min', 'precipitation_daily_max',
]);

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function nextDate(value) {
  return new Date(Date.parse(`${value}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** Conservative, pure eligibility check. Never treats provisional evidence as final. */
export function planCheckpointReuse({ firstDate, frontier, state, checkpoint, days, records }) {
  if (!validDate(firstDate) || !validDate(frontier) || firstDate > frontier) throw new Error('P1_C7_INVALID_RANGE');
  const fallback = (reason) => ({ reuse: false, validationStart: firstDate, reason });
  if (state?.activeFrontier) return fallback('active_attempt_requires_legacy_resume');
  if (!checkpoint || checkpoint.status !== 'sealed' || checkpoint.version !== 1) return fallback('no_sealed_checkpoint');
  if (!validDate(checkpoint.firstDate) || !validDate(checkpoint.through) || checkpoint.firstDate !== firstDate || checkpoint.through >= frontier || state?.certifiedThrough !== checkpoint.through) return fallback('checkpoint_boundary_mismatch');
  if (!Number.isSafeInteger(checkpoint.revision) || checkpoint.revision < 0 || state?.relevantRevision !== checkpoint.revision) return fallback('revision_changed');
  if (state?.dirtyFrom != null && (!validDate(state.dirtyFrom) || state.dirtyFrom <= checkpoint.through)) return fallback('historical_invalidation');
  if (!Array.isArray(days)) return fallback('missing_day_evidence');
  let date = firstDate;
  for (const day of days) {
    if (day?.date !== date || day?.status !== 'sealed' || day?.revision !== checkpoint.revision || typeof day?.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(day.fingerprint)) return fallback('incomplete_day_evidence');
    date = nextDate(date);
  }
  if (date !== nextDate(checkpoint.through)) return fallback('incomplete_day_evidence');
  if (!Array.isArray(records) || records.length !== CERTIFIED_RECORD_METRICS.length) return fallback('incomplete_records');
  const metrics = new Set();
  for (const record of records) {
    if (!CERTIFIED_RECORD_METRICS.includes(record?.metric) || metrics.has(record.metric) || record.status !== 'sealed' || record.revision !== checkpoint.revision || !Number.isFinite(record.value)) return fallback('invalid_records');
    const daily = record.metric === 'precipitation_daily_max';
    if (daily ? (!validDate(record.localDate) || record.localDate < firstDate || record.localDate > checkpoint.through || record.observedAt != null) : (typeof record.observedAt !== 'string' || !Number.isFinite(Date.parse(record.observedAt)) || localDate(record.observedAt) < firstDate || localDate(record.observedAt) > checkpoint.through || record.localDate != null)) return fallback('invalid_records');
    metrics.add(record.metric);
  }
  return { reuse: true, validationStart: nextDate(checkpoint.through), reason: 'sealed_contiguous_checkpoint' };
}
