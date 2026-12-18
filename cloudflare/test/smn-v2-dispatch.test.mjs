import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { selectSmnAlertsReader, selectSmnIngestor } from "../src/smn-v2-dispatch.js";

const legacy = () => "legacy";
const v2 = () => "v2";
const v3 = () => "v3";
assert.equal(selectSmnIngestor({}, { legacy, v2 }), legacy);
assert.deepEqual(await selectSmnIngestor({ SMN_V2_ENABLED: "false" }, { legacy, v2 })(), { status: "disabled", processed: 0 });
assert.deepEqual(await selectSmnIngestor({ SMN_V2_ENABLED: "TRUE" }, { legacy, v2 })(), { status: "disabled", processed: 0 });
assert.deepEqual(await selectSmnIngestor({ SMN_V2_ENABLED: true }, { legacy, v2 })(), { status: "disabled", processed: 0 });
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "true" }, { legacy, v2 }), v2);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "true", SMN_V3_ENABLED: "false" }, { legacy, v2, v3 }), v2);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "true", SMN_V3_ENABLED: "true" }, { legacy, v2, v3 }), v3, "one selector prevents simultaneous external V2/V3 sync");
assert.equal(selectSmnAlertsReader({ SMN_V3_ENABLED: "false" }, { v2, v3 }), v2);
assert.equal(selectSmnAlertsReader({ SMN_V3_ENABLED: "true" }, { v2, v3 }), v3);

const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
assert.match(config, /"SMN_V2_ENABLED"\s*:\s*"false"/);
assert.match(config, /"SMN_V3_ENABLED"\s*:\s*"true"/);
assert.equal((config.match(/5,15,25,35,45,55 \* \* \* \*/g) || []).length, 1);
console.log("SMN V2 strict dispatch and RC11 accredited configuration: PASS");
