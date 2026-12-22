import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { selectSmnIngestor } from "../src/smn-v2-dispatch.js";

const index = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
assert.match(index, /selectSmnIngestor\(env, \{ legacy: ingestSmnAlerts, v2: ingestSmnV2, v3: ingestSmnV3Dual \}\)/);
assert.deepEqual(await selectSmnIngestor({ SMN_V2_ENABLED: "false", SMN_V3_ENABLED: "false" }, { legacy: () => "legacy", v2: () => "v2", v3: () => "v3" })(), { status: "disabled", processed: 0 });
assert.match(index, /env\.SMN_V3_ENABLED === "true" && !smnV3ShouldRun\(event\.scheduledTime, env\)/);
assert.equal((config.match(/"SMN_V3_SOURCE_MODE"\s*:\s*"(?:smn|ifrc)"/g) || []).length, 1, "exactly one V3 source mode is selected");
assert.match(index, /selectSmnAlertsReader\(env,\{v2:alertsResponse,v3:alertsResponseV3\}\)/);
assert.equal((config.match(/"SMN_V3_ENABLED"\s*:\s*"true"/g) || []).length, 1);
assert.equal((config.match(/"SMN_V2_ENABLED"\s*:\s*"false"/g) || []).length, 1);
assert.equal((config.match(/5,15,25,35,45,55 \* \* \* \*/g) || []).length, 1, "existing SMN cron is preserved");
assert.equal((JSON.parse(config.replace(/^\s*\/\/.*$/gm, "")).triggers.crons || []).length, 4, "no cron was added");
console.log("SMN V3 Worker integration: PASS (exclusive V3 final configuration, existing cron and local API reader)");
