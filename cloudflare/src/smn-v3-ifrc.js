import { evaluateArea } from "./smn-v3-cap.js";
import { projectSmnProduct } from "./smn-v3-product.js";

export const IFRC_GRAPHQL_URL = "https://alerthub-api.ifrc.org/graphql/";
export const IFRC_ARGENTINA_ID = "8";
export const IFRC_BUENOS_AIRES_ADMIN1_ID = "2567";
export const IFRC_PAGE_LIMIT = 100;

export const IFRC_ACTIVE_ALERTS_QUERY = `query MeteoItuzaingoSmnAlerts($country: ID!, $admin1: ID!, $limit: Int!) {
  public {
    alerts(filters: {country: {pk: $country}, admin1: $admin1, DISTINCT: true}, order: {sent: DESC}, pagination: {limit: $limit, offset: 0}) {
      count
      items {
        id identifier sender sent status statusDisplay msgType msgTypeDisplay scope references url
        infos {
          language event urgency urgencyDisplay severity severityDisplay certainty certaintyDisplay
          effective onset expires headline description instruction web category
          eventCode
          parameters { valueName value }
          areas { areaDesc polygons { value } circles { value } geocodes { valueName value } }
        }
      }
    }
  }
}`;

const DISPLAY = Object.freeze({
  ACTUAL: "Actual", ALERT: "Alert", UPDATE: "Update", CANCEL: "Cancel", PUBLIC: "Public",
  IMMEDIATE: "Immediate", EXPECTED: "Expected", FUTURE: "Future", PAST: "Past", UNKNOWN: "Unknown",
  EXTREME: "Extreme", SEVERE: "Severe", MODERATE: "Moderate", MINOR: "Minor",
  OBSERVED: "Observed", LIKELY: "Likely", POSSIBLE: "Possible", UNLIKELY: "Unlikely"
});

const text = (value) => typeof value === "string" ? value.trim() : "";
const capValue = (raw, display) => text(display) || DISPLAY[text(raw).toUpperCase()] || text(raw);
const officialSender = (sender) => ["smn@smn.gob.ar", "smn@smn.gov.ar"].includes(text(sender).toLowerCase());

function officialUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "ssl.smn.gob.ar" && url.pathname.startsWith("/feeds/CAP/");
  } catch { return false; }
}

function referenceIdentifiers(value) {
  if (Array.isArray(value)) return [...new Set(value.map((entry) => text(entry?.identifier || entry)).filter(Boolean))];
  const refs = [];
  for (const chunk of text(value).split(/\s+/)) {
    const fields = chunk.split(",");
    if (fields.length >= 2 && text(fields[1])) refs.push(text(fields[1]));
  }
  return [...new Set(refs)];
}

function areaMarkup(area) {
  const esc = (value) => text(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<area><areaDesc>${esc(area?.areaDesc)}</areaDesc>${(area?.polygons || []).map((v) => `<polygon>${esc(v?.value)}</polygon>`).join("")}${(area?.circles || []).map((v) => `<circle>${esc(v?.value)}</circle>`).join("")}${(area?.geocodes || []).map((v) => `<geocode><valueName>${esc(v?.valueName)}</valueName><value>${esc(v?.value)}</value></geocode>`).join("")}</area>`;
}

function explicitOfficialLevel(headline) {
  const match = text(headline).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().match(/\b(AMARILL[AO]|NARANJA|ROJ[AO])\b/);
  return match ? ({ AMARILLA: "amarillo", AMARILLO: "amarillo", NARANJA: "naranja", ROJA: "rojo", ROJO: "rojo" })[match[1]] : null;
}

export function normalizeIfrcAlert(item, options = {}) {
  const status = capValue(item?.status, item?.statusDisplay);
  const msgType = capValue(item?.msgType, item?.msgTypeDisplay);
  const scope = capValue(item?.scope, item?.scopeDisplay || "Public");
  if (!text(item?.identifier) || !officialSender(item?.sender) || !officialUrl(item?.url)) return { ok: false, reason: "unverified_provenance" };
  if (status !== "Actual" || scope !== "Public" || !["Alert", "Update", "Cancel"].includes(msgType)) return { ok: false, reason: "non_public_message" };
  const references = referenceIdentifiers(item?.references);
  if (["Update", "Cancel"].includes(msgType) && references.length === 0) return { ok: false, reason: "missing_references" };
  const infos = (item?.infos || []).slice(0, 8).map((info, infoIndex) => {
    const areas = (info?.areas || []).slice(0, 16);
    const coverage = areas.map((area) => evaluateArea(areaMarkup(area), options));
    const applicable = coverage.some((entry) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(entry.status));
    const indeterminate = !applicable && coverage.some((entry) => entry.status === "indeterminate");
    const product = projectSmnProduct({ sourceUrl: item?.url, severity: capValue(info?.severity, info?.severityDisplay), urgency: capValue(info?.urgency, info?.urgencyDisplay), certainty: capValue(info?.certainty, info?.certaintyDisplay) });
    return {
      infoIndex, event: text(info?.event) || "Alerta meteorológica",
      severity: capValue(info?.severity, info?.severityDisplay) || null,
      urgency: capValue(info?.urgency, info?.urgencyDisplay) || null,
      certainty: capValue(info?.certainty, info?.certaintyDisplay) || null,
      headline: text(info?.headline) || null, description: text(info?.description) || null,
      instruction: text(info?.instruction) || null, effective: text(info?.effective) || null,
      onset: text(info?.onset) || text(info?.effective) || text(item?.sent), expires: text(info?.expires) || null,
      productType: product.productType,
      officialLevel: product.productType === "acp" ? null : product.officialLevel || explicitOfficialLevel(info?.headline),
      category: Array.isArray(info?.category) ? info.category.map(text).filter(Boolean) : [],
      eventCodes: text(info?.eventCode) ? [{ name: null, value: text(info.eventCode) }] : [],
      parameters: (info?.parameters || []).map((entry) => ({ name: text(entry?.valueName), value: text(entry?.value) })).filter((entry) => entry.name || entry.value),
      web: text(info?.web) || null,
      areaDescriptions: areas.map((area) => text(area?.areaDesc)).filter(Boolean), coverage,
      coverageStatus: applicable ? coverage.some((entry) => entry.status === "ema_confirmed") ? "ema_confirmed"
        : coverage.some((entry) => entry.status === "municipality_full") ? "municipality_full" : "municipality_partial"
        : indeterminate || areas.length === 0 ? "indeterminate" : "not_applicable"
    };
  });
  return { ok: true, identifier: text(item.identifier), sender: text(item.sender), sent: text(item.sent), status, scope, msgType, references, infos, sourceUrl: text(item.url), provider: "ifrc_alert_hub" };
}

export function parseIfrcResponse(payload, options = {}) {
  if (payload?.errors?.length) return { status: "error", reason: payload?.data ? "graphql_partial_error" : "graphql_error", documents: [], coverageStatus: "unknown", graphqlStatus: "error" };
  const result = payload?.data?.public?.alerts;
  if (!result || !Array.isArray(result.items) || !Number.isInteger(result.count)) return { status: "error", reason: "invalid_response", documents: [], coverageStatus: "unknown" };
  const normalized = result.items.map((item) => normalizeIfrcAlert(item, options));
  const documents = normalized.filter((item) => item.ok);
  const rejected = normalized.length - documents.length;
  const complete = result.count <= result.items.length && result.items.length <= IFRC_PAGE_LIMIT;
  // A complete IFRC page only proves completeness of that provider filter. It does not yet
  // certify that IFRC's admin1 tagging contains every SMN alert applicable to Ituzaingó.
  return { status: rejected ? "partial" : "ok", documents, rejected, count: result.count,
    coverageStatus: "partial", inventoryStatus: complete ? "complete" : "partial", authoritativeInventory: false, graphqlStatus: "ok" };
}

const retryAt = (value, now) => {
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return now + Math.min(seconds, 21600) * 1000;
  const date = Date.parse(value || "");
  return Number.isFinite(date) && date > now ? Math.min(date, now + 21600000) : now + 900000;
};

async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function acquireIfrcSmnAlerts({ fetcher = fetch, endpoint = IFRC_GRAPHQL_URL, signal, options = {}, timeoutMs = 15000, now = Date.now() } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort(); else signal?.addEventListener?.("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error("IFRC_TIMEOUT")), timeoutMs);
  const started = Date.now();
  try {
    const response = await fetcher(endpoint, {
      method: "POST", headers: { "content-type": "application/json", "user-agent": "MeteoItuzaingo-SMN/1.0 (+https://meteoituzaingo.com.ar)" }, signal: controller.signal,
      body: JSON.stringify({ query: IFRC_ACTIVE_ALERTS_QUERY, variables: { country: IFRC_ARGENTINA_ID, admin1: IFRC_BUENOS_AIRES_ADMIN1_ID, limit: IFRC_PAGE_LIMIT } })
    });
    if (!response.ok) return { status: response.status === 429 ? "cooldown" : "unavailable", httpStatus: response.status, graphqlStatus: "not_parsed", documents: [], coverageStatus: "unknown", retryAt: response.status === 429 ? retryAt(response.headers.get("retry-after"), now) : null, durationMs: Date.now() - started, responseBytes: 0 };
    const raw = await response.text();
    if (raw.length > 2_000_000) return { status: "error", reason: "response_too_large", httpStatus: response.status, graphqlStatus: "not_parsed", documents: [], coverageStatus: "unknown", durationMs: Date.now() - started, responseBytes: raw.length };
    let payload;
    try { payload = JSON.parse(raw); } catch { return { status: "error", reason: "invalid_json", httpStatus: response.status, graphqlStatus: "invalid", documents: [], coverageStatus: "unknown", durationMs: Date.now() - started, responseBytes: raw.length }; }
    const parsed = parseIfrcResponse(payload, options);
    const documentResults = await Promise.all((parsed.documents || []).map(async (document) => ({
      sourceUrl: document.sourceUrl, rssSignature: await sha256(JSON.stringify(payload.data.public.alerts.items.find((item) => item.identifier === document.identifier))),
      identifier: document.identifier, sent: document.sent, outcome: "applied", reason: null
    })));
    return { ...parsed, documentResults, httpStatus: response.status, durationMs: Date.now() - started, responseBytes: raw.length, requests: 1, provider: "ifrc_alert_hub", endpoint };
  } catch (error) {
    return { status: controller.signal.aborted ? "timeout" : "unavailable", reason: controller.signal.aborted ? "timeout" : "network_error", httpStatus: null, graphqlStatus: "not_parsed", documents: [], coverageStatus: "unknown", durationMs: Date.now() - started, responseBytes: 0, requests: 1 };
  } finally {
    clearTimeout(timer); signal?.removeEventListener?.("abort", abort);
  }
}
