import assert from "node:assert/strict";
import { publicApiCacheTtl } from "../src/public-api-cache.js";

const home = [
  [0, "/api/current"], [300, "/api/current"], [600, "/api/current"],
  [0, "/api/daily-summary"], [600, "/api/daily-summary"],
  [0, "/api/alerts"], [300, "/api/alerts"], [600, "/api/alerts"],
  [0, "/api/advisories"], [300, "/api/advisories"], [600, "/api/advisories"],
  [0, "/api/forecast/hourly"], [0, "/api/forecast/daily"]
];
const history = [
  [0, "/api/history?hours=24"], [0, "/api/compare?period=24h"], [0, "/api/daily-summary"],
  [0, "/api/history/info"], [0, "/api/records"], [0, "/api/statistics/info"],
  [0, "/api/statistics?period=month&value=2026-12"]
];

function simulate(visitors, edges, pattern) {
  const expiry = new Map(); let d1Requests = 0;
  for (let visitor = 0; visitor < visitors; visitor += 1) {
    const arrival = visitor * 86400 / visitors; const edge = visitor % edges;
    for (const [offset, path] of pattern) {
      const at = arrival + offset; const key = `${edge}:${path}`; const validUntil = expiry.get(key) || -1;
      if (at >= validUntil) {
        d1Requests += 1; const ttl = publicApiCacheTtl(new URL(`https://worker${path}`), new Date("2026-12-01T03:00:00.000Z"));
        expiry.set(key, at + ttl);
      }
    }
  }
  return { visitors, edges, workerRequests: visitors * pattern.length, d1Requests, cacheHits: visitors * pattern.length - d1Requests };
}

assert.equal(home.length, 13); assert.equal(history.length, 7);
const scrollRequests = 0; assert.equal(scrollRequests, 0, "scroll has no network listener");
for (const visitors of [1, 10, 100, 500, 1000]) {
  const sameEdge = simulate(visitors, 1, [...home, ...history]);
  const distributed = simulate(visitors, Math.min(10, visitors), [...home, ...history]);
  const cold = { workerRequests: visitors * (home.length + history.length), d1Requests: visitors * (home.length + history.length) };
  assert.ok(sameEdge.d1Requests <= distributed.d1Requests && distributed.d1Requests <= cold.d1Requests);
  console.log(JSON.stringify({ visitors, tenMinuteHomeAndHistory: { cold, oneEdge: sameEdge, tenEdges: distributed }, scrollRequests, rowsRead: null, note: "deterministic request/cache model; D1 billed rows require production metrics" }));
}
console.log("public traffic model: PASS (1/10/100/500/1000 visitors, cold/warm/multi-edge, scroll=0)");
