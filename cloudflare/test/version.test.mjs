import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { versionResponse } from "../src/version.js";

const request = new Request("https://worker.example/api/version", { headers: { Origin: "https://gerchop.github.io" } });
const env = { ALLOWED_ORIGINS: "https://gerchop.github.io", CF_VERSION_METADATA: { id: "version-id" } };
const response = versionResponse(request, env);
const body = await response.json();
assert.equal(response.status, 200);
assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://gerchop.github.io");
assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
assert.deepEqual(body, { ok: true, productVersion: "1.19.0", backendVersion: "1.21.0", release: "RC15-SMN-IFRC", buildId: "version-id", releaseDate: "2026-12-21", apiContractVersion: "1", schemaCompatibility: "0001-0024" });
assert.equal((await versionResponse(request, {}).json()).buildId, null);
assert.doesNotMatch(JSON.stringify(body), /account|database|token|secret/i);
const indexSource = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
assert.match(indexSource, /url\.pathname === "\/api\/version"\) return versionResponse\(request, env\)/);
console.log("public version endpoint: PASS");
