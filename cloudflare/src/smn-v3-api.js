import { projectSmnProduct } from "./smn-v3-product.js";

const FRESH_MS = 4 * 60 * 60 * 1000;
const iso = (value = Date.now()) => new Date(value).toISOString();

export async function alertsResponseV3(database, now = Date.now(), { sourceMode = "smn", satEnabled = false } = {}) {
  const stamp = iso(now);
  const origin = sourceMode === "ifrc" ? "alerthub-api.ifrc.org" : "ssl.smn.gob.ar";
  const [rows, state] = await Promise.all([
    database.prepare(`SELECT identifier,event,severity,urgency,certainty,effective_at AS effective,onset_at AS onset,
      expires_at AS expires,headline,description,instruction,coverage_status AS geographicEvidence,sent_at AS sent,source_url AS sourceUrl
      FROM smn_v3_alert_snapshot WHERE expires_at>? ORDER BY onset_at,expires_at,identifier,info_index`).bind(stamp).all(),
    database.prepare(`SELECT state.*,
      (SELECT retry_after FROM smn_origin_control WHERE origin=?) AS origin_retry_after
      FROM (SELECT 1 AS id) seed LEFT JOIN smn_v3_source_state state ON state.id=seed.id`).bind(origin).first()
  ]);
  const satState = satEnabled ? await database.prepare("SELECT * FROM smn_v3_channel_state WHERE channel='sat'").first() : null;
  const lastRevalidated = Date.parse(state?.last_revalidated_at || "");
  const retryAfterValue = [state?.retry_after, state?.origin_retry_after]
    .filter((value) => Number.isFinite(Date.parse(value || "")))
    .sort((left, right) => Date.parse(right) - Date.parse(left))[0] || null;
  const retryAfter = Date.parse(retryAfterValue || "");
  const sourceStatus = Number.isFinite(lastRevalidated)
    ? now - lastRevalidated <= FRESH_MS && !(Number.isFinite(retryAfter) && retryAfter > now) ? "available" : "stale"
    : "unavailable";
  const alerts = (rows.results || []).map((row) => {
    const product = projectSmnProduct(row);
    return ({
    identifier: row.identifier, event: row.event, productType: product.productType, officialLevel: product.officialLevel,
    severity: row.severity, urgency: row.urgency,
    certainty: row.certainty, effective: row.effective, onset: row.onset, expires: row.expires,
    headline: row.headline, description: row.description, instruction: row.instruction, instructions: row.instruction,
    geographicEvidence: row.geographicEvidence, sent: row.sent, future: Date.parse(row.onset) > now,
    officialUrl: "https://www.smn.gob.ar/alertas"
  }); });
  const coverageStatus = state?.coverage_status === "verified" ? "verified" : sourceStatus === "available" ? "partial" : sourceStatus;
  const body = {
    ok: true,
    updatedAt: state?.last_useful_sync_at || state?.last_success_at || null,
    sourceStatus,
    coverage: { status: coverageStatus, verifiedAt: coverageStatus === "verified" ? state?.last_revalidated_at || null : null },
    location: "Ituzaingó, Buenos Aires",
    alerts,
    source: {
      name: "Servicio Meteorológico Nacional (SMN)", url: "https://www.smn.gob.ar/alertas",
      status: sourceStatus, connectivity: sourceStatus,
      distributor: sourceMode === "ifrc" ? { name: "IFRC Alert Hub", url: "https://alerthub.ifrc.org/" } : null,
      freshness: sourceStatus === "available" ? "fresh" : "stale",
      ingestionStatus: retryAfterValue && Date.parse(retryAfterValue) > now ? "cooldown" : state?.last_error_code ? "degraded" : "healthy",
      lastSuccessAt: state?.last_success_at || null,
      lastHttpSuccessAt: state?.last_success_at || null,
      lastIndexRevalidatedAt: state?.last_revalidated_at || null,
      lastIndexChangedAt: state?.last_useful_sync_at || null,
      indexContentAgeMs: Number.isFinite(Date.parse(state?.last_useful_sync_at || "")) ? Math.max(0, now - Date.parse(state.last_useful_sync_at)) : null,
      indexContentStatus: state?.last_useful_sync_at ? "recent" : "unknown",
      lastCapDiscoveredAt: state?.last_useful_sync_at || null,
      lastCapProcessedAt: state?.last_useful_sync_at || null,
      lastErrorCode: state?.last_error_code || null,
      operationalPending: Number(state?.current_pending_count || 0),
      coverage: coverageStatus === "verified" ? "verified" : "unverified",
      cooldownUntil: retryAfterValue
    },
    feed: null
  };
  body.channels = {
    acp: { enabled: sourceMode === "ifrc", status: sourceStatus, coverage: coverageStatus, lastSuccessAt: state?.last_success_at || null, lastErrorCode: state?.last_error_code || null },
    sat: { enabled: satEnabled, status: satEnabled ? satState?.source_status || "unavailable" : "disabled", coverage: satEnabled ? satState?.coverage_status || "unknown" : "unknown", lastSuccessAt: satState?.last_success_at || null, lastErrorCode: satState?.last_error_code || null,
      pending: Number(satState?.current_pending_count || 0) }
  };
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=60" } });
}
