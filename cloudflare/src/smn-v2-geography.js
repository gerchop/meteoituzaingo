import ituzaingoFeature from "./assets/ituzaingo-partido.json" with { type: "json" };

export const ITUZAINGO_ADMIN_CODE = 6410;
export const BUENOS_AIRES_PROVINCE_CODE = "06";
export const ITUZAINGO_BOUNDARY = Object.freeze(ituzaingoFeature);

function normalizeCode(value) {
  return String(value ?? "").trim().replace(/^AR[-_:]?/i, "").padStart(2, "0");
}

export function polygonRings(feature = ITUZAINGO_BOUNDARY) {
  if (feature?.geometry?.type === "Polygon") return [feature.geometry.coordinates];
  if (feature?.geometry?.type === "MultiPolygon") return feature.geometry.coordinates;
  return [];
}

export function capBoundaryPolygons(feature = ITUZAINGO_BOUNDARY) {
  return polygonRings(feature).map((polygon) => polygon[0].map(([lon, lat]) => ({ lat, lon })));
}

export function classifyGeographicCandidate(candidate, {
  knownLocalIdentifiers = new Set(), catalog = new Map()
} = {}) {
  const references = candidate.references || [];
  if (["Update", "Cancel"].includes(candidate.msgType) && references.some((id) => knownLocalIdentifiers.has(id))) {
    return { class: "local_accredited", evidence: "known_local_reference", exclude: false };
  }
  const catalogEntry = candidate.areaId ? catalog.get(candidate.areaId) : null;
  if (catalogEntry?.evidence === "official" && catalogEntry.ituzaingo === true) {
    return { class: "local_accredited", evidence: `catalog:${candidate.areaId}`, exclude: false };
  }
  const municipalityCodes = (candidate.municipalityCodes || []).map(Number);
  if (municipalityCodes.includes(ITUZAINGO_ADMIN_CODE)) {
    return { class: "local_accredited", evidence: "official_municipality_code_6410", exclude: false };
  }
  if (municipalityCodes.length && candidate.municipalityCoverageComplete === true && !candidate.interprovincial) {
    return { class: "non_applicable", evidence: "other_complete_official_municipality_set", exclude: true };
  }
  const provinces = (candidate.provinceCodes || []).map(normalizeCode).filter(Boolean);
  if (provinces.includes(BUENOS_AIRES_PROVINCE_CODE)) {
    return { class: "local_probable", evidence: "official_province_code_06", exclude: false };
  }
  if (provinces.length && !candidate.interprovincial && !provinces.includes(BUENOS_AIRES_PROVINCE_CODE)) {
    return { class: "non_applicable", evidence: "other_official_province", exclude: true };
  }
  return { class: "unknown", evidence: "insufficient_index_geography", exclude: false };
}

export function attachGeographicClassification(candidates, options) {
  return (candidates || []).map((candidate) => ({
    ...candidate,
    geographic: classifyGeographicCandidate(candidate, options)
  }));
}
