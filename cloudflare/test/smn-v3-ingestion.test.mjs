import assert from "node:assert/strict";
import { ingestSmnV3, smnV3Due, smnV3ScheduledSlot } from "../src/smn-v3-ingestion.js";

const now = Date.parse("2026-12-18T15:00:00Z");
assert.equal(smnV3Due(null, { now }), true);
assert.equal(smnV3Due({ last_attempt_at: new Date(now - 60 * 60 * 1000).toISOString() }, { now }), false);
assert.equal(smnV3Due({ retry_after: new Date(now + 1000).toISOString() }, { now }), false);
assert.equal(smnV3Due({ origin_retry_after: new Date(now + 1000).toISOString() }, { now }), false, "V3 inherits the shared SMN origin cooldown");
assert.equal(smnV3ScheduledSlot("2026-12-18T00:05:00Z"), true);
assert.equal(smnV3ScheduledSlot("2026-12-18T02:05:00Z"), true);
assert.equal(smnV3ScheduledSlot("2026-12-18T01:05:00Z"), false);
assert.equal(smnV3ScheduledSlot("2026-12-18T02:15:00Z"), false);
const noDb = new Proxy({}, { get() { throw new Error("disabled V3 must not access schema 0024"); } });
assert.deepEqual(await ingestSmnV3({ SMN_V3_ENABLED: "false", HISTORY_DB: noDb }), { status: "disabled", processed: 0 });
console.log("SMN V3 ingestion gate: PASS (two-hour due policy, cooldown and disabled schema isolation)");
