import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { selectCandidates } from "../src/smn-v2.js";

function generation(size, prefix = "cap") {
  return Array.from({ length: size }, (_, index) => ({
    url: `https://ssl.smn.gob.ar/${prefix}-${index}.xml`,
    title: index < 153 ? "Viento" : "Tormenta"
  }));
}

const before = process.memoryUsage().heapUsed;
const started = performance.now();
const first = selectCandidates(generation(834), { limit: 8, generation: 0 });
const second = selectCandidates(generation(589, "next"), { limit: 8, generation: 1 });
const backlog = selectCandidates(Array.from({ length: 1658 }, (_, index) => ({
  url: `https://ssl.smn.gob.ar/historical-${index}.xml`,
  expires: "2026-11-01T00:00:00Z"
})), { limit: 8, historicalEnabled: false });
const durationMs = performance.now() - started;
const heapDelta = Math.max(0, process.memoryUsage().heapUsed - before);

assert.equal(first.selected.length, 8);
assert.equal(second.selected.length, 8);
assert.equal(backlog.selected.length, 0);
assert.equal(backlog.historicalDeferred, 1658);
assert.ok(first.selected.some((candidate) => candidate.title === "Viento"));
assert.ok(first.selected.some((candidate) => candidate.url.endsWith("cap-833.xml")));
assert.ok(durationMs < 1000, `candidate selection took ${durationMs.toFixed(2)} ms`);
assert.ok(heapDelta < 32 * 1024 * 1024, `candidate selection used ${heapDelta} heap bytes`);

console.log(JSON.stringify({
  event: "smn_v2_local_performance",
  generations: [834, 589],
  windDocuments: 153,
  historicalBacklog: 1658,
  selectedPerCycle: 8,
  simulatedExternalRequestsPerCycle: 9,
  durationMs: Number(durationMs.toFixed(2)),
  heapDeltaBytes: heapDelta
}));
