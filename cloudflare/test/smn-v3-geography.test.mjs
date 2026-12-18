import assert from "node:assert/strict";
import { boundaryPolygons, evaluateArea, pointInPolygon, SMN_V3_POINT } from "../src/smn-v3-cap.js";

const municipality = boundaryPolygons();
assert.ok(municipality.length > 0 && municipality[0].length > 100, "versioned ARBA municipal boundary is loaded");
assert.equal(municipality.some((ring) => pointInPolygon(SMN_V3_POINT, ring)), true, "accredited EMA point belongs to versioned municipality");
const vertices = municipality.flat();
const minLat = Math.min(...vertices.map((point) => point.lat)), maxLat = Math.max(...vertices.map((point) => point.lat));
const minLon = Math.min(...vertices.map((point) => point.lon)), maxLon = Math.max(...vertices.map((point) => point.lon));
const polygon = (points) => `<polygon>${points.map((point) => `${point.lat},${point.lon}`).join(" ")}</polygon>`;
const rectangle = (a, b, c, d) => polygon([{lat:a,lon:b},{lat:a,lon:d},{lat:c,lon:d},{lat:c,lon:b},{lat:a,lon:b}]);

const full = evaluateArea(rectangle(minLat - .01, minLon - .01, maxLat + .01, maxLon + .01));
assert.equal(full.status, "municipality_full"); assert.equal(full.emaCovered, true);
const emaOnly = evaluateArea(rectangle(SMN_V3_POINT.lat - .001, SMN_V3_POINT.lon - .001, SMN_V3_POINT.lat + .001, SMN_V3_POINT.lon + .001));
assert.equal(emaOnly.status, "ema_confirmed");
const edge = vertices[0];
const partial = evaluateArea(rectangle(edge.lat - .002, edge.lon - .002, edge.lat + .002, edge.lon + .002));
assert.equal(partial.status, "municipality_partial"); assert.equal(partial.emaCovered, false);
assert.equal(evaluateArea(rectangle(-40, -70, -39, -69)).status, "not_applicable");
assert.equal(evaluateArea("<areaDesc>Buenos Aires</areaDesc>").status, "indeterminate");
assert.equal(evaluateArea(`<geocode><valueName>municipio_id</valueName><value>6410</value></geocode>`).status, "municipality_full");
assert.equal(evaluateArea(`<circle>${SMN_V3_POINT.lat},${SMN_V3_POINT.lon} 1</circle>`).status, "ema_confirmed");

console.log("SMN V3 accredited municipal geography: PASS (EMA, partial/full municipality, edge, circle and unknown)");
