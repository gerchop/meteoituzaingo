import ituzaingoFeature from "./assets/ituzaingo-partido.json" with { type: "json" };

export const SMN_V3_POINT = Object.freeze({ lat: -34.655, lon: -58.667 });
export const SMN_V3_BOUNDARY = Object.freeze(ituzaingoFeature);
export const SMN_V3_MAX_INFO_BLOCKS = 8;
export const SMN_V3_MAX_AREAS_PER_INFO = 16;

const REAL = new Set(["Actual"]);
const PUBLIC = new Set(["Public"]);
const MESSAGE_TYPES = new Set(["Alert", "Update", "Cancel"]);

const clean = (value) => typeof value === "string" ? value.trim() : "";

function decodeXml(value) {
  return value.replace(/&#x([0-9a-f]+);|&#(\d+);|&amp;|&lt;|&gt;|&quot;|&apos;/gi, (match, hex, dec) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    if (dec) return String.fromCodePoint(Number(dec));
    return ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'" })[match] || match;
  });
}

function values(source, tag) {
  const pattern = new RegExp(`<(?:(?:[\\w.-]+):)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${tag}>`, "gi");
  return [...source.matchAll(pattern)].map((match) => decodeXml(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim());
}

function blocks(source, tag) {
  const pattern = new RegExp(`<(?:(?:[\\w.-]+):)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:(?:[\\w.-]+):)?${tag}>`, "gi");
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

function first(source, tag) { return clean(values(source, tag)[0]); }

export function parseRssSnapshot(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, reason: "unsafe_xml" };
  if (!/<(?:(?:[\w.-]+):)?rss(?:\s[^>]*)?>/i.test(xml) || !/<(?:(?:[\w.-]+):)?channel(?:\s[^>]*)?>/i.test(xml)) return { ok: false, reason: "invalid_rss" };
  const candidates = blocks(xml, "item").map((item) => ({
    url: first(item, "guid") || first(item, "link"),
    title: first(item, "title") || null,
    publishedAt: first(item, "pubDate") || null,
    messageTypeHint: first(item, "msgType") || null
  })).filter((item) => {
    try { return new URL(item.url).protocol === "https:"; } catch { return false; }
  });
  return { ok: true, candidates, empty: candidates.length === 0, authoritativeInventory: false };
}

function parsePolygon(raw) {
  const points = clean(raw).split(/\s+/).map((pair) => pair.split(",").map(Number))
    .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon)).map(([lat, lon]) => ({ lat, lon }));
  return points.length >= 3 ? points : null;
}

function onSegment(a, b, p) {
  const cross = (p.lon - a.lon) * (b.lat - a.lat) - (p.lat - a.lat) * (b.lon - a.lon);
  return Math.abs(cross) <= 1e-10 && p.lat >= Math.min(a.lat, b.lat) && p.lat <= Math.max(a.lat, b.lat)
    && p.lon >= Math.min(a.lon, b.lon) && p.lon <= Math.max(a.lon, b.lon);
}

export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    if (onSegment(polygon[previous], polygon[index], point)) return true;
    const intersects = (polygon[index].lat > point.lat) !== (polygon[previous].lat > point.lat)
      && point.lon < (polygon[previous].lon - polygon[index].lon) * (point.lat - polygon[index].lat)
        / (polygon[previous].lat - polygon[index].lat) + polygon[index].lon;
    if (intersects) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a, b, c, d) {
  const direction = (p, q, r) => (q.lon - p.lon) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lon - p.lon);
  const left = direction(a, b, c), right = direction(a, b, d), upper = direction(c, d, a), lower = direction(c, d, b);
  if (((left > 0 && right < 0) || (left < 0 && right > 0)) && ((upper > 0 && lower < 0) || (upper < 0 && lower > 0))) return true;
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

export function polygonsIntersect(left, right) {
  if (left.some((point) => pointInPolygon(point, right)) || right.some((point) => pointInPolygon(point, left))) return true;
  for (let i = 0; i < left.length; i++) for (let j = 0; j < right.length; j++) {
    if (segmentsIntersect(left[i], left[(i + 1) % left.length], right[j], right[(j + 1) % right.length])) return true;
  }
  return false;
}

export function boundaryPolygons(feature = SMN_V3_BOUNDARY) {
  const coordinates = feature?.geometry?.type === "Polygon" ? [feature.geometry.coordinates]
    : feature?.geometry?.type === "MultiPolygon" ? feature.geometry.coordinates : [];
  return coordinates.map((polygon) => polygon[0].map(([lon, lat]) => ({ lat, lon })));
}

const degreesToRadians = (degrees) => degrees * Math.PI / 180;
function distanceKm(left, right) {
  const dLat = degreesToRadians(right.lat - left.lat);
  const dLon = degreesToRadians(right.lon - left.lon);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(degreesToRadians(left.lat))
    * Math.cos(degreesToRadians(right.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseCircle(raw) {
  const [center, radiusRaw] = clean(raw).split(/\s+/, 2);
  const [lat, lon] = (center || "").split(",").map(Number);
  const radiusKm = Number(radiusRaw);
  return Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(radiusKm) && radiusKm >= 0
    ? { center: { lat, lon }, radiusKm } : null;
}

function parseGeocodes(area) {
  return blocks(area, "geocode").map((block) => ({
    name: first(block, "valueName"), value: first(block, "value")
  })).filter((entry) => entry.name && entry.value);
}

export function evaluateArea(area, { point = SMN_V3_POINT, municipalityCode = "6410", provinceCode = "06", municipality = boundaryPolygons() } = {}) {
  const polygons = values(area, "polygon").map(parsePolygon).filter(Boolean);
  const circles = values(area, "circle").map(parseCircle).filter(Boolean);
  const geocodes = parseGeocodes(area);
  const emaInPolygon = polygons.some((polygon) => pointInPolygon(point, polygon));
  const emaInCircle = circles.some((circle) => distanceKm(point, circle.center) <= circle.radiusKm);
  const municipalityFullPolygon = municipality.length > 0 && municipality.every((ring) => ring.every((vertex) => polygons.some((polygon) => pointInPolygon(vertex, polygon))));
  const municipalityFullCircle = municipality.length > 0 && municipality.every((ring) => ring.every((vertex) => circles.some((circle) => distanceKm(vertex, circle.center) <= circle.radiusKm)));
  const municipalityPartialPolygon = municipality.some((ring) => polygons.some((polygon) => polygonsIntersect(ring, polygon)));
  const municipalityPartialCircle = municipality.some((ring) => ring.some((vertex) => circles.some((circle) => distanceKm(vertex, circle.center) <= circle.radiusKm)));
  if (municipalityFullPolygon || municipalityFullCircle) return { status: "municipality_full", evidence: municipalityFullPolygon ? "municipality_contained_by_polygon" : "municipality_contained_by_circle", emaCovered: emaInPolygon || emaInCircle };
  if (emaInPolygon || emaInCircle) return { status: "ema_confirmed", evidence: emaInPolygon ? "ema_point_in_polygon" : "ema_point_in_circle", emaCovered: true };
  if (municipalityPartialPolygon || municipalityPartialCircle) return { status: "municipality_partial", evidence: municipalityPartialPolygon ? "municipality_polygon_intersection" : "municipality_circle_intersection", emaCovered: false };
  const municipalityMatch = geocodes.some((entry) => entry.value.trim() === String(municipalityCode));
  if (municipalityMatch) return { status: "municipality_full", evidence: "official_municipality_code", emaCovered: true };
  const provinceMatch = geocodes.some((entry) => entry.value.trim().padStart(2, "0") === String(provinceCode).padStart(2, "0"));
  if (provinceMatch) return { status: "indeterminate", evidence: "province_only", emaCovered: false };
  if (polygons.length || circles.length || geocodes.length) return { status: "not_applicable", evidence: "geometry_excludes_municipality", emaCovered: false };
  return { status: "indeterminate", evidence: "no_machine_readable_geography" };
}

function references(value) {
  const result = [];
  for (const chunk of clean(value).split(/\s+/)) {
    const fields = chunk.split(",");
    if (fields.length >= 2 && fields[1]) result.push(fields[1].trim());
  }
  return [...new Set(result)];
}

export function parseCapDocument(xml, options = {}) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return { ok: false, reason: "unsafe_xml" };
  const alert = blocks(xml, "alert")[0] || xml;
  const identifier = first(alert, "identifier");
  const sender = first(alert, "sender");
  const sent = first(alert, "sent");
  const status = first(alert, "status");
  const scope = first(alert, "scope");
  const msgType = first(alert, "msgType");
  if (!identifier || !sender || !Number.isFinite(Date.parse(sent)) || !MESSAGE_TYPES.has(msgType)) return { ok: false, reason: "invalid_identity" };
  if (!REAL.has(status) || !PUBLIC.has(scope)) return { ok: false, reason: "non_public_message" };
  const referencedIdentifiers = references(first(alert, "references"));
  if ((msgType === "Update" || msgType === "Cancel") && !referencedIdentifiers.length) return { ok: false, reason: "missing_references" };
  const infos = blocks(alert, "info").slice(0, SMN_V3_MAX_INFO_BLOCKS).map((info, infoIndex) => {
    const areas = blocks(info, "area").slice(0, SMN_V3_MAX_AREAS_PER_INFO);
    const coverage = areas.map((area) => evaluateArea(area, options));
    const applicable = coverage.some((entry) => ["ema_confirmed", "municipality_partial", "municipality_full"].includes(entry.status));
    const indeterminate = !applicable && coverage.some((entry) => entry.status === "indeterminate");
    const effective = first(info, "effective") || null;
    const onset = first(info, "onset") || effective || sent;
    const expires = first(info, "expires") || null;
    return {
      infoIndex, event: first(info, "event") || "Alerta meteorológica", severity: first(info, "severity") || null,
      urgency: first(info, "urgency") || null, certainty: first(info, "certainty") || null,
      headline: first(info, "headline") || null, description: first(info, "description") || null,
      instruction: first(info, "instruction") || null, effective, onset, expires,
      areaDescriptions: areas.map((area) => first(area, "areaDesc")).filter(Boolean), coverage,
      coverageStatus: applicable
        ? coverage.some((entry) => entry.status === "ema_confirmed") ? "ema_confirmed"
          : coverage.some((entry) => entry.status === "municipality_full") ? "municipality_full" : "municipality_partial"
        : indeterminate || !areas.length ? "indeterminate" : "not_applicable"
    };
  });
  return { ok: true, identifier, sender, sent, status, scope, msgType, references: referencedIdentifiers, infos };
}
