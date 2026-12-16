import assert from "node:assert/strict";
import { pointInPolygon, selectCandidates } from "../src/smn-v2.js";
import {
  ITUZAINGO_ADMIN_CODE, ITUZAINGO_BOUNDARY, attachGeographicClassification,
  capBoundaryPolygons, classifyGeographicCandidate
} from "../src/smn-v2-geography.js";

assert.equal(ITUZAINGO_BOUNDARY.properties.municipio_id, 6410);
assert.equal(ITUZAINGO_BOUNDARY.properties.municipio_nombre, "Ituzaingó");
assert.equal(ITUZAINGO_BOUNDARY.geometry.type, "MultiPolygon");
const boundaries = capBoundaryPolygons();
assert.ok(boundaries.length >= 1);
assert.equal(boundaries.some((polygon) => pointInPolygon({ lat: -34.655, lon: -58.667 }, polygon)), true);

assert.equal(classifyGeographicCandidate({ municipalityCodes: [ITUZAINGO_ADMIN_CODE] }).class, "local_accredited");
assert.equal(classifyGeographicCandidate({ provinceCodes: ["06"] }).class, "local_probable");
assert.equal(classifyGeographicCandidate({ provinceCodes: ["18"] }).class, "non_applicable");
assert.equal(classifyGeographicCandidate({ provinceCodes: ["18", "06"], interprovincial: true }).exclude, false);
assert.equal(classifyGeographicCandidate({ municipalityCodes: [2000], municipalityCoverageComplete: true }).exclude, true);
assert.equal(classifyGeographicCandidate({ title: "Tormentas Patagonia" }).class, "unknown", "phenomenon labels cannot exclude geography");
assert.equal(classifyGeographicCandidate({ title: "Ituzaingó" }).class, "unknown", "ambiguous text cannot prove Buenos Aires geography");
assert.equal(classifyGeographicCandidate({ msgType: "Update", references: ["urn:oid:local"] }, { knownLocalIdentifiers: new Set(["urn:oid:local"]) }).class, "local_accredited");

const simulated = Array.from({ length: 834 }, (_, index) => {
  const candidate = { url: `https://official.test/${index}.xml` };
  if (index < 389) return { ...candidate, provinceCodes: ["18"] };
  if (index < 789) return { ...candidate, provinceCodes: ["06"], municipalityCodes: [2000 + index], municipalityCoverageComplete: true };
  if (index < 809) return { ...candidate, provinceCodes: ["06"], municipalityCodes: [6410], municipalityCoverageComplete: true };
  return candidate;
});
const classified = attachGeographicClassification(simulated);
const selected = selectCandidates(classified, { limit: 8 });
assert.equal(selected.geographicallyExcluded, 789);
assert.equal(selected.geographicallyUnknown, 25);
assert.equal(selected.selected.filter((candidate) => candidate.geographic.class === "local_accredited").length, 8);
assert.equal(Math.ceil((834 - selected.geographicallyExcluded) / 8), 6);
console.log(JSON.stringify({
  event: "smn_v2_geographic_simulation",
  evidence: "synthetic_metadata_only",
  discovered: 834,
  excludedOtherProvince: 389,
  excludedOtherMunicipality: 400,
  localAccredited: 20,
  unknown: 25,
  candidateCyclesAtEight: 6,
  falseNegativesInConstructedFixture: 0,
  generalFalseNegativeGuarantee: false
}));
