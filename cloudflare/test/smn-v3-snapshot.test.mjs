import assert from "node:assert/strict";
import { parseCapDocument, parseRssSnapshot, pointInPolygon, SMN_V3_POINT } from "../src/smn-v3-cap.js";
import { applyCapDocuments, emptySnapshot, markSourceFailure, projectSnapshot } from "../src/smn-v3-snapshot.js";

const info = ({ event = "Tormentas", severity = "Moderate", onset = "2026-12-18T18:00:00-03:00", expires = "2026-12-19T00:00:00-03:00", area = `<polygon>-35,-59 -34,-59 -34,-58 -35,-58 -35,-59</polygon>` } = {}) => `<info><event>${event}</event><urgency>Future</urgency><severity>${severity}</severity><certainty>Likely</certainty><onset>${onset}</onset><expires>${expires}</expires><headline>${event}</headline><description>Oficial</description><instruction>Precaución</instruction><area><areaDesc>Área de prueba</areaDesc>${area}</area></info>`;
const cap = ({ id = "urn:oid:a", sent = "2026-12-18T12:00:00-03:00", type = "Alert", status = "Actual", scope = "Public", refs = "", infos = [info()] } = {}) => `<alert><identifier>${id}</identifier><sender>smn@smn.gob.ar</sender><sent>${sent}</sent><status>${status}</status><msgType>${type}</msgType><scope>${scope}</scope>${refs ? `<references>${refs}</references>` : ""}${infos.join("")}</alert>`;
const parse = (xml) => parseCapDocument(xml);
const NOW = Date.parse("2026-12-18T19:00:00-03:00");

assert.equal(parseRssSnapshot("<rss><channel></channel></rss>").empty, true);
assert.equal(parseRssSnapshot("<html></html>").ok, false);
assert.equal(parseRssSnapshot("<!DOCTYPE x><rss><channel/></rss>").reason, "unsafe_xml");
assert.equal(pointInPolygon(SMN_V3_POINT, [{lat:-35,lon:-59},{lat:-34,lon:-59},{lat:-34,lon:-58},{lat:-35,lon:-58}]), true);

const yellow = parse(cap({ id: "urn:oid:storm-yellow" }));
assert.equal(yellow.ok, true); assert.equal(yellow.infos[0].coverageStatus, "municipality_full");
const orange = parse(cap({ id: "urn:oid:storm-orange", type: "Update", sent: "2026-12-18T13:00:00-03:00", refs: "smn@smn.gob.ar,urn:oid:storm-yellow,2026-12-18T12:00:00-03:00", infos: [info({ severity: "Severe" })] }));
const wind = parse(cap({ id: "urn:oid:wind", infos: [info({ event: "Viento" })] }));
const outside = parse(cap({ id: "urn:oid:outside", infos: [info({ area: `<polygon>-40,-70 -39,-70 -39,-69 -40,-69 -40,-70</polygon>` })] }));
const unknown = parse(cap({ id: "urn:oid:unknown", infos: [info({ area: "<areaDesc>Buenos Aires</areaDesc>" })] }));
assert.equal(outside.infos[0].coverageStatus, "not_applicable");
assert.equal(unknown.infos[0].coverageStatus, "indeterminate");

let result = applyCapDocuments(emptySnapshot(), [yellow, wind], { synchronizedAt: "2026-12-18T15:10:00Z" });
assert.equal(Object.keys(result.snapshot.alerts).length, 2);
result = applyCapDocuments(result.snapshot, [orange]);
assert.equal(result.snapshot.alerts["urn:oid:storm-yellow"], undefined);
assert.equal(result.snapshot.alerts["urn:oid:storm-orange"].infos[0].severity, "Severe");
assert.equal(result.snapshot.tombstones["urn:oid:storm-yellow"].type, "Update");

const staleYellow = parse(cap({ id: "urn:oid:storm-yellow", sent: "2026-12-18T11:00:00-03:00" }));
result = applyCapDocuments(result.snapshot, [staleYellow]);
assert.equal(result.snapshot.alerts["urn:oid:storm-yellow"], undefined, "out-of-order alert cannot revive replaced identity");

const cancel = parse(cap({ id: "urn:oid:storm-cancel", type: "Cancel", sent: "2026-12-18T14:00:00-03:00", refs: "smn@smn.gob.ar,urn:oid:storm-orange,2026-12-18T13:00:00-03:00", infos: [] }));
result = applyCapDocuments(result.snapshot, [cancel]);
assert.equal(result.snapshot.alerts["urn:oid:storm-orange"], undefined);
assert.equal(result.snapshot.tombstones["urn:oid:storm-orange"].type, "Cancel");
assert.equal(applyCapDocuments(result.snapshot, [orange]).snapshot.alerts["urn:oid:storm-orange"], undefined, "cancel tombstone prevents revival");

const initialLocal = parse(cap({ id: "urn:oid:moving" }));
const movedOutside = parse(cap({ id: "urn:oid:moving-update", type: "Update", sent: "2026-12-18T15:00:00-03:00", refs: "smn@smn.gob.ar,urn:oid:moving,2026-12-18T12:00:00-03:00", infos: [info({ area: `<polygon>-40,-70 -39,-70 -39,-69 -40,-69 -40,-70</polygon>` })] }));
const moved = applyCapDocuments(applyCapDocuments(emptySnapshot(), [initialLocal]).snapshot, [movedOutside]).snapshot;
assert.equal(moved.alerts["urn:oid:moving"], undefined, "update excluding Ituzaingó removes referenced local alert");
assert.equal(moved.alerts["urn:oid:moving-update"], undefined);
assert.equal(moved.tombstones["urn:oid:moving-update"], undefined, "non-applicable Alert/Update identity is not stored as an invalid tombstone type");

const earlyCancel = parse(cap({ id: "urn:oid:early-cancel", type: "Cancel", sent: "2026-12-18T16:00:00-03:00", refs: "smn@smn.gob.ar,urn:oid:late-original,2026-12-18T12:00:00-03:00", infos: [] }));
const lateOriginal = parse(cap({ id: "urn:oid:late-original", sent: "2026-12-18T12:00:00-03:00" }));
const cancelledBeforeOriginal = applyCapDocuments(applyCapDocuments(emptySnapshot(), [earlyCancel]).snapshot, [lateOriginal]).snapshot;
assert.equal(cancelledBeforeOriginal.alerts["urn:oid:late-original"], undefined, "cancel received first blocks older original");
const zonal = parse(cap({ id: "urn:oid:zonal.10" }));
const baseCancel = parse(cap({ id: "urn:oid:zonal-cancel", type: "Cancel", sent: "2026-12-18T17:00:00-03:00", refs: "smn@smn.gob.ar,urn:oid:zonal,2026-12-18T12:00:00-03:00", infos: [] }));
const zonalCancelled = applyCapDocuments(applyCapDocuments(emptySnapshot(), [zonal]).snapshot, [baseCancel]).snapshot;
assert.equal(zonalCancelled.alerts["urn:oid:zonal.10"], undefined, "base CAP reference cancels zonal identifier suffix");

const testMessage = parse(cap({ id: "urn:oid:test", status: "Test" }));
assert.equal(testMessage.ok, false);
const future = projectSnapshot(applyCapDocuments(emptySnapshot(), [yellow]).snapshot, { now: Date.parse("2026-12-18T16:00:00-03:00") });
assert.equal(future.alerts[0].state, "upcoming");
const active = projectSnapshot(applyCapDocuments(emptySnapshot(), [yellow]).snapshot, { now: NOW });
assert.equal(active.alerts[0].state, "active");
const expired = projectSnapshot(applyCapDocuments(emptySnapshot(), [yellow]).snapshot, { now: Date.parse("2026-12-19T00:01:00-03:00") });
assert.equal(expired.alerts.length, 0);

const durable = applyCapDocuments(emptySnapshot(), [yellow], { synchronizedAt: "2026-12-18T15:10:00Z" }).snapshot;
for (const reason of ["http_429", "empty_rss", "partial_rss", "network_error"]) {
  const unavailable = markSourceFailure(durable, { attemptedAt: "2026-12-18T18:00:00Z", reason });
  assert.equal(Object.keys(unavailable.alerts).length, 1, `${reason} preserves known alert`);
  assert.equal(projectSnapshot(unavailable, { now: NOW }).alerts.length, 1);
}
const restarted = structuredClone(durable);
assert.equal(projectSnapshot(restarted, { now: NOW }).alerts.length, 1, "snapshot survives process restart");
const noKnowledge = projectSnapshot(markSourceFailure(emptySnapshot(), { reason: "network_error" }), { now: NOW });
assert.equal(noKnowledge.verification, "unknown"); assert.equal(noKnowledge.alerts.length, 0);

const circle = parse(cap({ id: "urn:oid:circle", infos: [info({ area: `<circle>${SMN_V3_POINT.lat},${SMN_V3_POINT.lon} 1</circle>` })] }));
assert.equal(circle.infos[0].coverageStatus, "ema_confirmed");
const multipleInfo = parse(cap({ id: "urn:oid:multi", infos: [info(), info({ event: "Lluvias" })] }));
assert.equal(multipleInfo.infos.length, 2);

console.log("SMN V3 snapshot prototype: PASS (RSS/CAP, geography, ordering, persistence and degraded-source semantics)");
