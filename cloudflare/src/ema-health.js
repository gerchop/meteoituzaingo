const THRESHOLD_MS = 30 * 60 * 1000;
const REMINDER_MS = 3 * 60 * 60 * 1000;
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const RETRY_MS = [10, 30, 60, 180].map((minutes) => minutes * 60 * 1000);
const ART = "America/Argentina/Buenos_Aires";
const SITE_URL = "https://gerchop.github.io/meteoituzaingo/";
export const EMA_DAILY_SEND_LIMIT = 20;
export const EMA_MONTHLY_SEND_TARGET = 300;
export function emaEmailNotificationsEnabled(env) { return env?.EMA_EMAIL_NOTIFICATIONS_ENABLED === "true"; }

function iso(value) { return new Date(value).toISOString(); }
function validTime(value) { const time = Date.parse(value || ""); return Number.isFinite(time) ? time : null; }
function art(value) { return new Intl.DateTimeFormat("es-AR", { timeZone: ART, dateStyle: "short", timeStyle: "short", hourCycle: "h23" }).format(new Date(value)); }
function duration(ms) { const total = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(total / 60)} h ${total % 60} min`; }
function artDate(value) { return new Intl.DateTimeFormat("en-CA", { timeZone: ART, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)); }
export function emaBudgetWindow(now = iso(Date.now())) {
  const day = artDate(now); const [year, month, date] = day.split("-").map(Number);
  return {
    localDate: day,
    dailyStart: new Date(Date.UTC(year, month - 1, date, 3)).toISOString(),
    dailyEnd: new Date(Date.UTC(year, month - 1, date + 1, 3)).toISOString(),
    monthlyStart: new Date(Date.UTC(year, month - 1, 1, 3)).toISOString(),
    monthlyEnd: new Date(Date.UTC(year, month, 1, 3)).toISOString()
  };
}
export function nextRetryAt(attempts, now) { const delay = RETRY_MS[Math.max(0, attempts - 1)] || 6 * 60 * 60 * 1000; return iso(Date.parse(now) + delay); }
export function evaluateFreshness(latestObservedAt, now) {
  const latest = validTime(latestObservedAt); const current = validTime(now);
  if (latest === null || current === null || latest > current + FUTURE_TOLERANCE_MS) return { value: "UNKNOWN", ageMs: null, latestObservedAt: latestObservedAt || null };
  const ageMs = current - latest;
  return { value: ageMs >= THRESHOLD_MS ? "STALE" : "FRESH", ageMs, latestObservedAt: iso(latest) };
}
function email(eventType, incidentId, latestObservedAt, now, captureHealth) {
  const age = duration(Date.parse(now) - Date.parse(latestObservedAt));
  const diagnosis = captureHealth === "ERROR" ? "La captura informó un error; no se atribuye la causa a la estación física." : "No se determinó una causa específica; no se atribuye la interrupción a la estación física.";
  const footer = `\nIdentificador del incidente: ${incidentId}\nMeteo Ituzaingó: ${SITE_URL}`;
  if (eventType === "STALE") return { subject: "Meteo Ituzaingó — Interrupción de datos meteorológicos", body: `Estado actual: datos desactualizados.\nFecha de detección: ${art(now)} ART\nÚltima observación válida: ${art(latestObservedAt)} ART\nTiempo sin datos: ${age}\nEstado de captura: ${captureHealth}.\n${diagnosis}${footer}` };
  if (eventType === "REMINDER") return { subject: "Meteo Ituzaingó — Interrupción meteorológica persistente", body: `Estado actual: la interrupción continúa.\nFecha del recordatorio: ${art(now)} ART\nÚltima observación válida: ${art(latestObservedAt)} ART\nTiempo sin datos: ${age}\nEstado de captura: ${captureHealth}.\n${diagnosis}${footer}` };
  return { subject: "Meteo Ituzaingó — Servicio meteorológico recuperado", body: `Estado actual: datos actualizados.\nFecha de recuperación: ${art(now)} ART\nNueva observación válida: ${art(latestObservedAt)} ART\nDuración aproximada del incidente: ${duration(Date.parse(now) - Date.parse(incidentId))}.\nEstado de captura: ${captureHealth}.${footer}` };
}
function event(type, incidentId, latestObservedAt, now, captureHealth) { return { incidentId, eventType: type, idempotencyKey: `ema:${incidentId}:${type}`, ...email(type, incidentId, latestObservedAt, now, captureHealth) }; }
export function transitionEmaHealth(previous, latestObservedAt, captureHealth, now) {
  const freshness = evaluateFreshness(latestObservedAt, now); const prior = previous || {};
  const base = { dataFreshness: freshness.value, captureHealth, latestObservedAt: freshness.latestObservedAt, staleSince: null, currentIncidentId: null, lastErrorCode: captureHealth === "ERROR" ? "CAPTURE_ERROR" : null, updatedAt: now };
  if (freshness.value === "UNKNOWN") return { state: { ...base, currentIncidentId: prior.currentIncidentId || null, staleSince: prior.staleSince || null }, events: [] };
  if (freshness.value === "STALE") {
    const staleSince = iso(Date.parse(freshness.latestObservedAt) + THRESHOLD_MS); const incidentId = prior.dataFreshness === "STALE" && prior.currentIncidentId ? prior.currentIncidentId : staleSince;
    const events = []; if (prior.dataFreshness !== "STALE") events.push(event("STALE", incidentId, freshness.latestObservedAt, now, captureHealth));
    if (Date.parse(now) >= Date.parse(staleSince) + REMINDER_MS) events.push(event("REMINDER", incidentId, freshness.latestObservedAt, now, captureHealth));
    return { state: { ...base, staleSince, currentIncidentId: incidentId }, events };
  }
  const recovered = prior.dataFreshness === "STALE" && validTime(freshness.latestObservedAt) > validTime(prior.latestObservedAt);
  return { state: base, events: recovered ? [event("RECOVERY", prior.currentIncidentId, freshness.latestObservedAt, now, captureHealth)] : [] };
}
export function classifyCaptureError(error) { if (["WEATHER_CONFIG","WEATHER_AUTH","WEATHER_TIMEOUT","WEATHER_NETWORK","WEATHER_HTTP","WEATHER_JSON","WEATHER_PAYLOAD","D1_WRITE","CAPTURE_ERROR"].includes(error?.captureCategory)) return error.captureCategory; const message = String(error?.message || ""); if (/respondió 401|respondió 403/.test(message)) return "WEATHER_AUTH"; if (/Weather\.com respondió/.test(message)) return "WEATHER_HTTP"; if (/timestamp|observación|métrica/.test(message)) return "WEATHER_PAYLOAD"; return "CAPTURE_ERROR"; }

export async function monitorEmaHealth(database, { now = iso(Date.now()), captureHealth = "UNKNOWN", captureError = null } = {}) {
  const [current, maximum] = await Promise.all([database.prepare("SELECT * FROM ema_health_state WHERE id = 1").first(), database.prepare("SELECT MAX(observed_at) AS observed_at FROM weather_observations").first()]);
  const previous = current && { dataFreshness: current.data_freshness, latestObservedAt: current.latest_observed_at, staleSince: current.stale_since, currentIncidentId: current.current_incident_id };
  const result = transitionEmaHealth(previous, maximum?.observed_at, captureHealth, now);
  result.state.lastErrorCode = captureError ? classifyCaptureError(captureError) : result.state.lastErrorCode;
  const statements = [database.prepare("INSERT INTO ema_health_state (id, data_freshness, capture_health, latest_observed_at, stale_since, current_incident_id, last_error_code, updated_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data_freshness=excluded.data_freshness, capture_health=excluded.capture_health, latest_observed_at=excluded.latest_observed_at, stale_since=excluded.stale_since, current_incident_id=excluded.current_incident_id, last_error_code=excluded.last_error_code, updated_at=excluded.updated_at").bind(result.state.dataFreshness, result.state.captureHealth, result.state.latestObservedAt, result.state.staleSince, result.state.currentIncidentId, result.state.lastErrorCode, now)];
  result.events.forEach((item) => statements.push(database.prepare("INSERT OR IGNORE INTO ema_health_outbox (incident_id, event_type, idempotency_key, subject, body, status, attempts, next_attempt_at, created_at) VALUES (?, ?, ?, ?, ?, 'PENDING', 0, ?, ?)").bind(item.incidentId, item.eventType, item.idempotencyKey, item.subject, item.body, now, now)));
  await database.batch(statements);
  console.log(JSON.stringify({ event: "ema_health", freshness: result.state.dataFreshness, captureHealth, ageMs: evaluateFreshness(maximum?.observed_at, now).ageMs, incidentId: result.state.currentIncidentId, events: result.events.map((item) => item.eventType) }));
  return result;
}

export async function deliverEmaOutboxEvent(item, sender, now = iso(Date.now())) {
  try { const receipt = await sender({ subject: item.subject, body: item.body, eventType: item.eventType, idempotencyKey: item.idempotencyKey }); return { status: "SENT", attempts: item.attempts + 1, sentAt: now, providerMessageId: receipt?.id || null, nextAttemptAt: null, lastError: null }; }
  catch (error) { return { status: "PENDING", attempts: item.attempts + 1, sentAt: null, providerMessageId: null, nextAttemptAt: nextRetryAt(item.attempts + 1, now), lastError: classifyEmaEmailError(error) }; }
}
export async function processNextEmaOutbox(database, sender, now = iso(Date.now())) {
  const row = await claimNextEmaOutbox(database, now);
  if (!row) return null;
  const delivery = await deliverEmaOutboxEvent({ subject: row.subject, body: row.body, eventType: row.event_type, idempotencyKey: row.idempotency_key, attempts: row.attempts }, sender, now);
  const finalStatus = delivery.status === "PENDING" && isNonRetryableEmailError(delivery.lastError) ? "FAILED" : delivery.status;
  const persisted = await database.prepare("UPDATE ema_health_outbox SET status = ?, attempts = ?, next_attempt_at = ?, sent_at = ?, lease_until = NULL, last_error = ? WHERE id = ? AND status = 'SENDING' AND lease_until = ?").bind(finalStatus, delivery.attempts, finalStatus === "FAILED" ? null : delivery.nextAttemptAt, delivery.sentAt, delivery.lastError, row.id, row.lease_until).run();
  console.log(JSON.stringify({ event: "ema_outbox", type: row.event_type, attempt: delivery.attempts, success: delivery.status === "SENT" }));
  return { ...delivery, persisted: Number(persisted.meta?.changes || 0) === 1 };
}
export const EMA_OUTBOX_LEASE_MS = 10 * 60 * 1000;
export const EMA_RECOVERY_MAX_AGE_MS = 30 * 60 * 1000;
export function outboxEligible(status, leaseUntil, now) { return status === "PENDING" || (status === "SENDING" && (!leaseUntil || Date.parse(leaseUntil) <= Date.parse(now))); }
export function isNonRetryableEmailError(error) { return /EMA_EMAIL_(CONFIGURATION|RESPONSE_INVALID|KEY_MISSING|RECIPIENT_MISSING|IDEMPOTENCY_MISSING|INVALID_JSON|INVALID_RESPONSE)|EMA_EMAIL_HTTP_(400|401|403|404|409|410|422)|invalid_idempotent_request/.test(String(error?.message || error)); }
export function classifyEmaEmailError(error) { const message = String(error?.message || error); if (/EMA_EMAIL_(KEY_MISSING|RECIPIENT_MISSING|IDEMPOTENCY_MISSING)/.test(message)) return "EMA_EMAIL_CONFIGURATION"; const http = /EMA_EMAIL_HTTP_(\d{3})/.exec(message); if (http) return `EMA_EMAIL_HTTP_${http[1]}`; if (/EMA_EMAIL_TIMEOUT/.test(message)) return "EMA_EMAIL_TIMEOUT"; if (/EMA_EMAIL_(INVALID_JSON|INVALID_RESPONSE)/.test(message)) return "EMA_EMAIL_RESPONSE_INVALID"; return "EMA_EMAIL_DELIVERY_ERROR"; }
export function isCurrentEmaOutboxEvent(item, health, now = iso(Date.now())) { if (!item || !health) return false; if (["STALE", "REMINDER"].includes(item.event_type)) return health.data_freshness === "STALE" && health.current_incident_id === item.incident_id; if (item.event_type !== "RECOVERY" || health.data_freshness !== "FRESH") return false; const created = Date.parse(item.created_at || ""); return Number.isFinite(created) && Date.parse(now) - created >= 0 && Date.parse(now) - created <= EMA_RECOVERY_MAX_AGE_MS; }
async function outboxCandidates(database, now) { const [health, rows] = await Promise.all([database.prepare("SELECT data_freshness, current_incident_id FROM ema_health_state WHERE id = 1").first(), database.prepare("SELECT * FROM ema_health_outbox WHERE (status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)) OR (status = 'SENDING' AND lease_until <= ?) ORDER BY created_at ASC LIMIT 16").bind(now, now).all()]); return { health, rows: rows.results || [] }; }
export async function cancelOneObsoleteEmaOutbox(database, now = iso(Date.now())) { const { health, rows } = await outboxCandidates(database, now); const row = rows.find((item) => !isCurrentEmaOutboxEvent(item, health, now)); if (!row) return null; const result = await database.prepare("UPDATE ema_health_outbox SET status = 'CANCELLED', lease_until = NULL, last_error = 'EMA_EVENT_OBSOLETE' WHERE id = ? AND ((status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)) OR (status = 'SENDING' AND lease_until <= ?))").bind(row.id, now, now).run(); return result.meta.changes === 1 ? { id: row.id, eventType: row.event_type } : null; }
export async function claimNextEmaOutbox(database, now = iso(Date.now())) {
  const health = await database.prepare("SELECT data_freshness, current_incident_id FROM ema_health_state WHERE id = 1").first();
  if (!health) return null;
  const eligible = "(status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)) OR (status = 'SENDING' AND lease_until <= ?)";
  let row;
  if (health.data_freshness === "STALE" && health.current_incident_id) row = await database.prepare(`SELECT * FROM ema_health_outbox WHERE (${eligible}) AND event_type IN ('STALE','REMINDER') AND incident_id = ? ORDER BY created_at ASC LIMIT 1`).bind(now, now, health.current_incident_id).first();
  else if (health.data_freshness === "FRESH") row = await database.prepare(`SELECT * FROM ema_health_outbox WHERE (${eligible}) AND event_type = 'RECOVERY' AND created_at >= ? ORDER BY created_at ASC LIMIT 1`).bind(now, now, iso(Date.parse(now) - EMA_RECOVERY_MAX_AGE_MS)).first();
  if (!row) return null;
  const leaseUntil = iso(Date.parse(now) + EMA_OUTBOX_LEASE_MS);
  const budget = emaBudgetWindow(now);
  const result = await database.prepare("UPDATE ema_health_outbox SET status = 'SENDING', lease_until = ? WHERE id = ? AND ((status = 'PENDING' AND (next_attempt_at IS NULL OR next_attempt_at <= ?)) OR (status = 'SENDING' AND lease_until <= ?)) AND (SELECT COUNT(*) FROM ema_health_outbox WHERE (status = 'SENT' AND sent_at >= ? AND sent_at < ?) OR (status = 'SENDING' AND lease_until > ?)) < ? AND (SELECT COUNT(*) FROM ema_health_outbox WHERE (status = 'SENT' AND sent_at >= ? AND sent_at < ?) OR (status = 'SENDING' AND lease_until > ?)) < ?").bind(leaseUntil, row.id, now, now, budget.dailyStart, budget.dailyEnd, now, EMA_DAILY_SEND_LIMIT, budget.monthlyStart, budget.monthlyEnd, now, EMA_MONTHLY_SEND_TARGET).run();
  return result.meta.changes === 1 ? { ...row, status: "SENDING", lease_until: leaseUntil } : null;
}
// Tests inject this interface; production reaches Resend only behind the strict activation guard.
const RESEND_ENDPOINT = "https://api.resend.com/emails";
const RESEND_TEST_FROM = "Meteo Ituzaingó <onboarding@resend.dev>";
const EMAIL_TIMEOUT_MS = 8000;
export async function sendEmaHealthEmail(env, message, fetcher = fetch) {
  if (!env?.RESEND_API_KEY) throw new Error("EMA_EMAIL_KEY_MISSING");
  if (!env?.EMA_ALERT_RECIPIENT) throw new Error("EMA_EMAIL_RECIPIENT_MISSING");
  if (!message?.idempotencyKey) throw new Error("EMA_EMAIL_IDEMPOTENCY_MISSING");
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);
  try {
    const response = await fetcher(RESEND_ENDPOINT, { method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": message.idempotencyKey }, body: JSON.stringify({ from: RESEND_TEST_FROM, to: [env.EMA_ALERT_RECIPIENT], subject: message.subject, text: message.body }), signal: controller.signal });
    let body; try { body = await response.json(); } catch { throw new Error("EMA_EMAIL_INVALID_JSON"); }
    if (!response.ok) throw new Error(`EMA_EMAIL_HTTP_${response.status}`);
    if (!body || typeof body.id !== "string" || !body.id) throw new Error("EMA_EMAIL_INVALID_RESPONSE");
    return { id: body.id, status: response.status };
  } catch (error) { if (error?.name === "AbortError") throw new Error("EMA_EMAIL_TIMEOUT"); throw error; }
  finally { clearTimeout(timer); }
}
export const EMA_EMAIL_CONFIG = { from: RESEND_TEST_FROM, timeoutMs: EMAIL_TIMEOUT_MS };
