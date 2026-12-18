import assert from "node:assert/strict";
import { rssSignature, selectProgressiveCandidates } from "../src/smn-v3-selection.js";

function candidates(count) {
  return Array.from({ length: count }, (_, index) => ({
    url: `https://official.test/cap-${String(index).padStart(3, "0")}.xml`,
    publishedAt: new Date(Date.UTC(2026, 11, 18, 0, count - index)).toISOString(),
    title: index === count - 1 ? "Tormentas Ituzaingó" : `Documento ${index}`,
    geographicPriority: index === count - 1 ? "confirmed" : "unknown"
  }));
}

for (const count of [5, 20, 100]) {
  const current = candidates(count);
  const states = new Map();
  const seen = new Set();
  let cycles = 0;
  while (seen.size < count && cycles < 30) {
    const selection = selectProgressiveCandidates(current, states, { limit: 4 });
    assert.ok(selection.selected.length <= 4);
    for (const item of selection.selected) {
      seen.add(item.url);
      states.set(item.url, { rss_signature: rssSignature(item), outcome: "applied" });
    }
    cycles++;
  }
  assert.equal(seen.size, count, `${count} current RSS documents progress without starvation`);
  assert.ok(seen.has(current.at(-1).url), "applicable document outside the first source group is evaluated");
}

const disappearing = candidates(5);
const first = selectProgressiveCandidates(disappearing, new Map(), { limit: 4 });
assert.equal(first.coverage, "partial");
const vanished = disappearing.filter((candidate) => candidate.url !== first.selected.at(-1).url);
const states = new Map(first.selected.slice(0, 3).map((item) => [item.url, { rss_signature: rssSignature(item), outcome: "applied" }]));
const next = selectProgressiveCandidates(vanished, states, { limit: 4 });
assert.equal(next.selected.some((item) => item.url === first.selected.at(-1).url), false, "V3 never downloads a URL absent from current RSS");

const changed = candidates(1)[0];
const changedState = new Map([[changed.url, { rss_signature: rssSignature(changed), outcome: "applied" }]]);
assert.equal(selectProgressiveCandidates([changed], changedState).selected.length, 0);
const republished = { ...changed, publishedAt: "2026-12-18T23:59:00Z" };
assert.equal(selectProgressiveCandidates([republished], changedState).selected[0].attemptKind, "changed", "known URL with changed RSS signature is revalidated");
const oldState = new Map([[changed.url, { rss_signature: rssSignature(changed), outcome: "applied", processed_at: "2026-12-16T00:00:00Z" }]]);
assert.equal(selectProgressiveCandidates([changed], oldState, { now: Date.parse("2026-12-18T00:00:00Z") }).selected[0].attemptKind, "revalidate", "known URL is conditionally revalidated on a bounded cadence");

console.log("SMN V3 progressive selection: PASS (5/20/100, no starvation, disappearance and changed URL)");
