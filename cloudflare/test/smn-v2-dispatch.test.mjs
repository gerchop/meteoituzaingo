import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { selectSmnIngestor } from "../src/smn-v2-dispatch.js";

const legacy = () => "legacy";
const v2 = () => "v2";
assert.equal(selectSmnIngestor({}, { legacy, v2 }), legacy);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "false" }, { legacy, v2 }), legacy);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "TRUE" }, { legacy, v2 }), legacy);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: true }, { legacy, v2 }), legacy);
assert.equal(selectSmnIngestor({ SMN_V2_ENABLED: "true" }, { legacy, v2 }), v2);

const config = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
assert.match(config, /"SMN_V2_ENABLED"\s*:\s*"true"/);
assert.equal((config.match(/5,15,25,35,45,55 \* \* \* \*/g) || []).length, 1);
console.log("SMN V2 strict dispatch and RC11 accredited configuration: PASS");
