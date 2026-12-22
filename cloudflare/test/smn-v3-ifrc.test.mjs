import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { acquireIfrcSmnAlerts, IFRC_GRAPHQL_URL, normalizeIfrcAlert, parseIfrcResponse } from "../src/smn-v3-ifrc.js";

const fixture = JSON.parse(await readFile(new URL("./fixtures/smn-v3/ifrc-buenos-aires-active-2026-12-21.json", import.meta.url)));
const parsed = parseIfrcResponse(fixture);
assert.equal(parsed.status, "ok");
assert.equal(parsed.coverageStatus, "partial");
assert.equal(parsed.inventoryStatus, "complete");
assert.equal(parsed.documents.length, 1);
assert.equal(parsed.documents[0].infos[0].coverageStatus, "ema_confirmed");
assert.equal(parsed.documents[0].infos[0].productType, "acp");
assert.equal(parsed.documents[0].infos[0].officialLevel, null, "ACP wording must not become a SAT color");
assert.equal(parsed.documents[0].infos[0].event, "TORMENTAS FUERTES");

const base = fixture.data.public.alerts.items[0];
const future = normalizeIfrcAlert({ ...base, identifier: "future", infos: [{ ...base.infos[0], onset: "2026-12-22T21:00:00Z", expires: "2026-12-23T03:00:00Z" }] });
assert.equal(future.ok, true);
assert.equal(future.infos[0].onset, "2026-12-22T21:00:00Z");
const update = normalizeIfrcAlert({ ...base, identifier: "update", msgType: "UPDATE", references: "smn@smn.gob.ar,original,2026-12-21T10:00:00Z" });
assert.deepEqual(update.references, ["original"]);
const cancel = normalizeIfrcAlert({ ...base, identifier: "cancel", msgType: "CANCEL", references: "smn@smn.gob.ar,update,2026-12-21T12:00:00Z", infos: [] });
assert.equal(cancel.ok, true);
assert.deepEqual(cancel.references, ["update"]);
assert.equal(normalizeIfrcAlert({ ...base, sender: "attacker@example.test" }).reason, "unverified_provenance");
assert.equal(parseIfrcResponse({ data: { public: { alerts: { count: 101, items: [base] } } } }).inventoryStatus, "partial");

let request;
const fetched = await acquireIfrcSmnAlerts({ fetcher: async (url, init) => {
  request = { url, init };
  return new Response(JSON.stringify(fixture), { status: 200, headers: { "content-type": "application/json" } });
} });
assert.equal(request.url, IFRC_GRAPHQL_URL);
assert.equal(request.init.method, "POST");
assert.equal(JSON.parse(request.init.body).variables.limit, 100);
assert.equal(fetched.documents.length, 1);
assert.match(fetched.documentResults[0].rssSignature, /^[a-f0-9]{64}$/);
const throttled = await acquireIfrcSmnAlerts({ now: 1_000_000, fetcher: async () => new Response("", { status: 429, headers: { "retry-after": "600" } }) });
assert.equal(throttled.status, "cooldown");
assert.equal(throttled.retryAt, 1_600_000);
assert.equal((await acquireIfrcSmnAlerts({ fetcher: async () => new Response("not-json", { status: 200 }) })).reason, "invalid_json");
assert.equal((await acquireIfrcSmnAlerts({ fetcher: async () => new Response(JSON.stringify({ data: { public: { alerts: { count: 1, items: [base] } } }, errors: [{ message: "partial" }] }), { status: 200 }) })).reason, "graphql_partial_error");
const timedOut = await acquireIfrcSmnAlerts({ timeoutMs: 5, fetcher: async (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted")))) });
assert.equal(timedOut.status, "timeout");
console.log("SMN V3 IFRC adapter: PASS (real evidence, provenance, geography, future, update/cancel, bounds and 429)");
