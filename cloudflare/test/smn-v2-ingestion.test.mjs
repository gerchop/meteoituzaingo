import assert from "node:assert/strict";
import { ingestSmnV2 } from "../src/smn-v2-ingestion.js";
import { createSourceAdapter, parseRssIndex } from "../src/smn-v2.js";

const now = Date.now();
const adapter = createSourceAdapter({
  id: "fixture-accredited", kind: "rss", url: "https://official.test/index.xml",
  enabled: true, accredited: true, completeIndex: true,
  parseIndex: (xml) => parseRssIndex(xml, { complete: true })
});
const cap = `<alert><identifier>urn:oid:local</identifier><sender>official.test</sender><sent>${new Date(now).toISOString()}</sent><status>Actual</status><msgType>Alert</msgType><scope>Public</scope><info><event>Viento</event><effective>${new Date(now - 60000).toISOString()}</effective><expires>${new Date(now + 3600000).toISOString()}</expires><severity>Moderate</severity><urgency>Immediate</urgency><certainty>Likely</certainty><area><polygon>-34.60,-58.75 -34.72,-58.75 -34.72,-58.60 -34.60,-58.60 -34.60,-58.75</polygon></area></info></alert>`;
const rss = `<rss><channel><item><guid>https://official.test/local.xml</guid></item></channel></rss>`;
const mutations = [];
const db = { prepare(sql) { return { bind(...values) { return { run: async () => { mutations.push({ sql, values }); return { meta: { changes: 1 } }; } }; } }; } };
const state = { caps: [], failures: [] };
const store = {
  getHttpCache: async () => ({}), getLastIndex: async () => null, rememberIndex: async () => {},
  knownIdentities: async () => new Set(), nextGeneration: async () => 1,
  recordFailure: async (...args) => state.failures.push(args),
  persistCap: async (...args) => state.caps.push(args), relationsComplete: async () => true
};
let acquired = 0, released = 0;
const controls = {
  acquireSmnLease: async () => { acquired += 1; return { owner: "owner", fence: 1, until: new Date(now + 540000).toISOString() }; },
  renewSmnLease: async (_db, lease) => lease,
  releaseSmnLease: async () => { released += 1; return true; },
  readOriginControl: async () => ({ blocked: false }),
  recordOriginSuccess: async () => true,
  recordOriginFailure: async () => new Date(now + 300000).toISOString()
};
const outcome = await ingestSmnV2({ HISTORY_DB: db }, {
  adapter, fetcher: async (url) => new Response(url === adapter.url ? rss : cap, { status: 200 }),
  now, testMode: true, controls, storeFactory: () => store,
  boundaryProvider: () => [[{ lat: -34.60, lon: -58.75 }, { lat: -34.72, lon: -58.75 }, { lat: -34.72, lon: -58.60 }, { lat: -34.60, lon: -58.60 }]], logger: () => {}
});
assert.equal(outcome.status, "ok");
assert.equal(state.caps.length, 1);
assert.equal(acquired, 1); assert.equal(released, 1);
assert.ok(mutations.some(({ sql }) => sql.includes("last_success_at")));
const successfulStateWrite = mutations.find(({ sql }) => sql.includes("last_cycle_success_at"));
assert.equal(successfulStateWrite.values[14], 1, "healthy cycle advances last_success_at");

const failureMutations = [];
const failureDb = { prepare(sql) { return { bind(...values) { return { run: async () => { failureMutations.push({ sql, values }); return { meta: { changes: 1 } }; } }; } }; } };
const failureState = { failures: [] };
let originFailures = 0, originSuccesses = 0;
const failureControls = {
  ...controls,
  recordOriginFailure: async () => { originFailures += 1; return new Date(now + 120000).toISOString(); },
  recordOriginSuccess: async () => { originSuccesses += 1; }
};
const failed = await ingestSmnV2({ HISTORY_DB: failureDb }, {
  adapter, now, testMode: true, controls: failureControls,
  fetcher: async (url) => new Response(url === adapter.url ? rss : "", url === adapter.url ? { status: 200 } : { status: 429, headers: { "Retry-After": "120" } }),
  storeFactory: () => ({
    getHttpCache: async () => ({}), getLastIndex: async () => null, rememberIndex: async () => {},
    knownIdentities: async () => new Set(), nextGeneration: async () => 1,
    recordFailure: async (...args) => { failureState.failures.push(args); return { terminal: false, attempts: 1 }; },
    persistCap: async () => {}, relationsComplete: async () => true
  }), boundaryProvider: () => [], logger: () => {}
});
assert.equal(failed.status, "partial");
assert.equal(originFailures, 1); assert.equal(originSuccesses, 0);
const failedStateWrite = failureMutations.find(({ sql }) => sql.includes("last_cycle_success_at"));
assert.equal(failedStateWrite.values[14], 0, "failed cycle does not advance last_success_at");
assert.equal(failedStateWrite.values[16], "partial");

let touched = false;
const disabled = await ingestSmnV2({ HISTORY_DB: { prepare() { touched = true; } } }, { adapter: createSourceAdapter({ id: "pending", kind: "rss", url: "https://official.test" }) });
assert.equal(disabled.status, "source_disabled");
assert.equal(touched, false, "a disabled adapter performs zero D1 work");
const unaccredited = await ingestSmnV2({ HISTORY_DB: { prepare() { touched = true; } } }, {
  adapter: createSourceAdapter({ id: "pending-enabled", kind: "rss", url: "https://official.test", enabled: true })
});
assert.equal(unaccredited.status, "source_not_accredited");
assert.equal(touched, false, "an unaccredited adapter performs zero D1 work");
let disabledTouched = false;
const flagDisabled = await ingestSmnV2({
  SMN_V2_ENABLED: "false",
  SMN_V2_SOURCE_ID: "smn-rss-annual",
  HISTORY_DB: { prepare() { disabledTouched = true; } }
});
assert.equal(flagDisabled.status, "disabled");
assert.equal(disabledTouched, false, "the disabled runtime flag performs zero D1 work");
const runtimeUnaccredited = await ingestSmnV2({
  SMN_V2_ENABLED: "true",
  SMN_V2_SOURCE_ID: "smn-rss-annual",
  SMN_V2_SOURCE_ACCREDITED: "false",
  HISTORY_DB: { prepare() { disabledTouched = true; } }
});
assert.equal(runtimeUnaccredited.status, "source_not_accredited");
assert.equal(disabledTouched, false, "an unaccredited runtime source performs zero D1 work");

let expiredDuringCooldown = 0;
const cooldown = await ingestSmnV2({ HISTORY_DB: db }, {
  adapter, now, testMode: true,
  controls: { ...controls, readOriginControl: async () => ({ blocked: true, retryAfter: new Date(now + 60000).toISOString() }) },
  storeFactory: () => ({ expireUnverifiableRetries: async ({ limit }) => { assert.equal(limit, 32); expiredDuringCooldown += 2; return 2; } })
});
assert.equal(cooldown.status, "cooldown");
assert.equal(cooldown.expiredUnverifiable, 2, "72-hour closure runs during origin cooldown without external requests");
assert.equal(expiredDuringCooldown, 2);
console.log("SMN V2 enabled mock path and disabled/unaccredited zero-work guards: PASS");
