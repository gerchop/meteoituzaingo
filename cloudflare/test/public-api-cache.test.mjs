import assert from "node:assert/strict";
import { publicApiCacheTtl, withPublicApiCache } from "../src/public-api-cache.js";

class MemoryCache {
  constructor({ failMatch = false, failPut = false } = {}) { this.rows = new Map(); this.puts = 0; this.failMatch = failMatch; this.failPut = failPut; }
  async match(request) { if (this.failMatch) throw new Error("match unavailable"); return this.rows.get(request.url)?.clone(); }
  async put(request, response) { this.puts += 1; if (this.failPut) throw new Error("put unavailable"); this.rows.set(request.url, response.clone()); }
}
const storage = { default: new MemoryCache() }; const now = new Date("2026-12-01T15:00:00.000Z");
assert.equal(publicApiCacheTtl(new URL("https://worker/api/current"), now), 30);
assert.equal(publicApiCacheTtl(new URL("https://worker/api/daily-summary"), now), 120);
assert.equal(publicApiCacheTtl(new URL("https://worker/api/daily-summary?date=2026-11-30"), now), 3600);
assert.equal(publicApiCacheTtl(new URL("https://worker/api/history?hours=24"), now), 120);
assert.equal(publicApiCacheTtl(new URL("https://worker/api/admin/session"), now), 0);
let executions = 0;
const handler = async () => new Response(JSON.stringify({ ok: true, executions: ++executions }), { headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "https://gerchop.github.io" } });
const request = new Request("https://worker/api/current", { headers: { Origin: "https://gerchop.github.io" } });
const first = await withPublicApiCache(request, null, handler, storage, now); assert.equal(first.headers.get("X-Meteo-Cache"), "MISS"); assert.equal((await first.json()).executions, 1);
const second = await withPublicApiCache(request, null, handler, storage, now); assert.equal(second.headers.get("X-Meteo-Cache"), "HIT"); assert.equal((await second.json()).executions, 1); assert.equal(executions, 1);
await withPublicApiCache(new Request("https://worker/api/current", { headers: { Origin: "https://example.test" } }), null, handler, storage, now); assert.equal(executions, 2);
await withPublicApiCache(new Request("https://worker/api/current", { headers: { Authorization: "Bearer local" } }), null, handler, storage, now); assert.equal(executions, 3);
await withPublicApiCache(new Request("https://worker/api/current", { headers: { Cookie: "session=local" } }), null, handler, storage, now); assert.equal(executions, 4);
const unavailableStorage = { default: new MemoryCache({ failMatch: true, failPut: true }) }; let unavailableExecutions = 0;
const unavailable = await withPublicApiCache(request, null, async () => Response.json({ ok: true, execution: ++unavailableExecutions }), unavailableStorage, now);
assert.equal(unavailable.status, 200); assert.equal(unavailableExecutions, 1);
let privateExecutions = 0; const privateHandler = async () => new Response(JSON.stringify({ ok: true, execution: ++privateExecutions }), { headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" } });
assert.equal((await withPublicApiCache(new Request("https://worker/api/history?hours=24"), null, privateHandler, { default: new MemoryCache() }, now)).headers.get("X-Meteo-Cache"), "BYPASS");
const repeatedStorage = { default: new MemoryCache() }; let repeatedExecutions = 0; const repeatedHandler = async () => Response.json({ execution: ++repeatedExecutions });
await withPublicApiCache(new Request("https://worker/api/history?tag=b&tag=a&hours=24"), null, repeatedHandler, repeatedStorage, now);
await withPublicApiCache(new Request("https://worker/api/history?hours=24&tag=b&tag=a"), null, repeatedHandler, repeatedStorage, now); assert.equal(repeatedExecutions, 1, "normaliza claves sin reordenar valores repetidos ambiguos");
await withPublicApiCache(new Request("https://worker/api/history?hours=24&tag=a&tag=b"), null, repeatedHandler, repeatedStorage, now); assert.equal(repeatedExecutions, 1, "descarta parámetros no consumidos para impedir cache-busting");
await withPublicApiCache(new Request("https://worker/api/history?hours=024&ignored=1"), null, repeatedHandler, repeatedStorage, now); assert.equal(repeatedExecutions, 1, "normaliza valores numéricos funcionalmente equivalentes");
await withPublicApiCache(new Request("https://worker/api/history?hours=7&hours=24"), null, repeatedHandler, repeatedStorage, now); assert.equal(repeatedExecutions, 2, "el primer valor repetido conserva la semántica de URLSearchParams.get");
let errors = 0; const failed = async () => { errors += 1; return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "Content-Type": "application/json" } }); };
const forecast = new Request("https://worker/api/forecast/hourly");
assert.equal((await withPublicApiCache(forecast, null, failed, storage, now)).headers.get("X-Meteo-Cache"), "BYPASS");
await withPublicApiCache(forecast, null, failed, storage, now); assert.equal(errors, 2); assert.equal(storage.default.puts, 2);
const concurrentStorage = { default: new MemoryCache() }; let concurrentExecutions = 0;
const slow = async () => { concurrentExecutions += 1; await new Promise((resolve) => setTimeout(resolve, 10)); return Response.json({ ok: true }); };
const concurrent = await Promise.all([withPublicApiCache(request, null, slow, concurrentStorage, now), withPublicApiCache(request, null, slow, concurrentStorage, now)]);
assert.equal(concurrentExecutions, 1); assert.deepEqual(concurrent.map((response) => response.headers.get("X-Meteo-Cache")).sort(), ["COALESCED", "MISS"]);
const freshnessStorage = { default: new MemoryCache() }; const observedAt = "2026-12-01T14:30:10.000Z";
const currentHandler = async () => Response.json({ ok: true, sourceStatus: "available", observation: { observedAt } });
await withPublicApiCache(request, null, currentHandler, freshnessStorage, new Date("2026-12-01T14:59:59.000Z"));
const crossed = await withPublicApiCache(request, null, currentHandler, freshnessStorage, new Date("2026-12-01T15:00:11.000Z")); assert.equal((await crossed.json()).sourceStatus, "stale", "un hit no conserva FRESH al cruzar 30 minutos");
const alertStorage = { default: new MemoryCache() }; const alertRequest = new Request("https://worker/api/alerts");
const alertHandler = async () => Response.json({ ok: true, updatedAt: "2026-12-01T14:40:00.000Z", sourceStatus: "available", source: { status: "available", lastSuccessAt: "2026-12-01T14:40:00.000Z" }, alerts: [{ id: "expired", expires: "2026-12-01T14:59:59.000Z" }, { id: "active", expires: "2026-12-01T16:00:00.000Z" }] });
const alertResponse = await withPublicApiCache(alertRequest, null, alertHandler, alertStorage, now); const alertBody = await alertResponse.json(); assert.deepEqual(alertBody.alerts.map((item) => item.id), ["active"]); assert.equal(alertBody.sourceStatus, "available");
console.log("public API cache: PASS (TTL, temporal safety, normalized variants, auth/private/error bypass, cache failures and coalescing)");
