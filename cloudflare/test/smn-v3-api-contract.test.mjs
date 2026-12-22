import assert from "node:assert/strict";
import { alertsResponseV3 } from "../src/smn-v3-api.js";

const now = Date.parse("2026-12-18T18:00:00Z");
const rows = [{ identifier: "urn:oid:test", event: "Tormentas", severity: "Moderate", urgency: "Future", certainty: "Likely", effective: null, onset: "2026-12-18T20:00:00Z", expires: "2026-12-19T00:00:00Z", headline: "Tormentas", description: "Oficial", instruction: "Precaución", geographicEvidence: "municipality_partial", sent: "2026-12-18T17:00:00Z" }];
const state = { source_status: "available", coverage_status: "partial", last_revalidated_at: "2026-12-18T17:30:00Z", last_success_at: "2026-12-18T17:30:00Z", last_useful_sync_at: "2026-12-18T17:30:00Z", current_pending_count: 2 };
const database = { prepare(sql) { return { bind() { return { all: async () => ({ results: rows }), first: async () => state }; }, first: async () => state }; } };
const response = await alertsResponseV3(database, now); const body = await response.json();
assert.equal(response.status, 200); assert.equal(body.ok, true); assert.equal(body.sourceStatus, "available");
assert.equal(body.coverage.status, "partial"); assert.equal(body.alerts.length, 1); assert.equal(body.alerts[0].future, true);
assert.equal(body.alerts[0].instructions, "Precaución"); assert.equal(body.alerts[0].officialUrl, "https://www.smn.gob.ar/alertas");
for (const key of ["updatedAt", "sourceStatus", "coverage", "location", "alerts", "source", "feed"]) assert.ok(key in body, `legacy public contract retains ${key}`);
assert.equal(body.source.operationalPending, 2);
const ifrc = await (await alertsResponseV3(database, now, { sourceMode: "ifrc" })).json();
assert.equal(ifrc.source.distributor.name, "IFRC Alert Hub");
const staleDb = { prepare(sql) { return { bind() { return { all: async () => ({ results: rows }), first: async () => ({ ...state, last_revalidated_at: "2026-12-18T10:00:00Z", retry_after: "2026-12-18T19:00:00Z" }) }; }, first: async () => ({ ...state, last_revalidated_at: "2026-12-18T10:00:00Z", retry_after: "2026-12-18T19:00:00Z" }) }; } };
const stale = await (await alertsResponseV3(staleDb, now)).json();
assert.equal(stale.sourceStatus, "stale"); assert.equal(stale.alerts.length, 1, "known unexpired alert survives provider cooldown");
console.log("SMN V3 /api/alerts contract: PASS (legacy keys, future alert and stale preservation)");
