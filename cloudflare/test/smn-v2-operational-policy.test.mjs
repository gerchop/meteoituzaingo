import assert from "node:assert/strict";
import { indexFreshness, parseRetryAfter, requestOfficialResource, runSmnV2Cycle } from "../src/smn-v2.js";

const NOW = Date.parse("2026-12-13T18:00:00.000Z");
const candidate = { url: "https://ssl.smn.gob.ar/feeds/CAP/new.xml", sent: "2026-12-13T17:55:00.000Z" };
const identity = candidate.url;
const adapter = {
  id: "test-rss", url: "https://ssl.smn.gob.ar/feeds/CAP/index.xml", enabled: true,
  completeIndex: false, parseIndex: () => ({ complete: false, candidates: [candidate] })
};

function storeFixture({ state = null, index = [candidate], contentUpdatedAt = null } = {}) {
  const data = {
    state, failures: [], successes: [], discardedMissing: 0, scheduled: 0,
    metrics: {}, discarded: new Set(), index
  };
  return {
    data,
    getHttpCache: async () => contentUpdatedAt ? { etag: '"v1"', contentUpdatedAt } : ({}),
    getLastIndex: async () => ({ complete: false, candidates: data.index }),
    rememberIndex: async () => {},
    knownIdentities: async () => new Set(data.discarded),
    nextGeneration: async () => 1,
    filterProcessableCandidates: async (items) => ({ processable: items.filter((item) => !data.discarded.has(item.identity)), quarantined: [] }),
    isProcessableCandidate: async (item) => !data.discarded.has(item.identity),
    candidateStates: async () => new Map(data.state ? [[candidate.url, data.state]] : []),
    scheduleLegacyRetry: async () => { data.scheduled += 1; return new Date(NOW + 300000).toISOString(); },
    discardMissingRetries: async (present) => { data.discardedMissing += present.length ? 0 : 1; return present.length ? 0 : 1; },
    recordFailure: async (item, error, metadata, options) => {
      const attempts = Number(data.state?.attempts || 0) + 1;
      const terminal = options.permanent || attempts >= 2;
      data.failures.push({ item, error, metadata, options, attempts, terminal });
      data.state = { processing_status: "retry", attempts, next_retry_at: options.retryAt || new Date(NOW + 300000).toISOString() };
      if (terminal) data.discarded.add(item.identity);
      return { terminal, attempts, nextRetryAt: data.state.next_retry_at };
    },
    persistCap: async (item) => { data.successes.push(item); data.state = { processing_status: "success", attempts: Number(data.state?.attempts || 0) + 1 }; },
    incrementMetrics: async (delta) => { for (const [key, value] of Object.entries(delta)) data.metrics[key] = (data.metrics[key] || 0) + value; },
    operationalPendingCount: async () => data.state?.processing_status === "retry" && !data.discarded.has(identity) ? 1 : 0,
    relationsComplete: async () => true
  };
}

const rss = "<rss><channel><item><guid>https://ssl.smn.gob.ar/feeds/CAP/new.xml</guid><pubDate>2026-12-13T17:55:00.000Z</pubDate></item></channel></rss>";
const transientStore = storeFixture();
let cycle = await runSmnV2Cycle({
  adapter, store: transientStore, now: NOW,
  fetcher: async (url) => new Response(url === adapter.url ? rss : "", url === adapter.url ? { status: 200 } : { status: 503 })
});
assert.equal(cycle.status, "partial");
assert.equal(transientStore.data.failures[0].attempts, 1);
assert.ok(transientStore.data.state.next_retry_at, "first transient failure receives a durable retry time");
assert.equal(transientStore.data.metrics.new_discovered, 1);
assert.equal(transientStore.data.metrics.retry_required, 1);

const beforeDue = storeFixture({ state: { processing_status: "retry", attempts: 1, next_retry_at: new Date(NOW + 60000).toISOString() } });
let capRequests = 0;
cycle = await runSmnV2Cycle({ adapter, store: beforeDue, now: NOW, fetcher: async (url) => { if (url !== adapter.url) capRequests += 1; return new Response(url === adapter.url ? rss : "", { status: 200 }); } });
assert.equal(capRequests, 0, "retry is blocked before next_retry_at");
assert.equal(cycle.retryDeferred, 1);

const legacy = storeFixture({ state: { processing_status: "retry", attempts: 1, next_retry_at: null } });
await runSmnV2Cycle({ adapter, store: legacy, now: NOW, fetcher: async () => new Response(rss, { status: 200 }) });
assert.equal(legacy.data.scheduled, 1, "legacy NULL retry is scheduled, not requested immediately");

const retryStore = storeFixture({ state: { processing_status: "retry", attempts: 1, next_retry_at: new Date(NOW - 1).toISOString() } });
cycle = await runSmnV2Cycle({ adapter, store: retryStore, now: NOW, fetcher: async (url) => new Response(url === adapter.url ? rss : "", url === adapter.url ? { status: 200 } : { status: 503 }) });
assert.equal(retryStore.data.failures[0].attempts, 2);
assert.equal(retryStore.data.failures[0].terminal, true, "second failure is terminal");
assert.equal(retryStore.data.discarded.has(identity), true);
assert.equal(retryStore.data.metrics.retry_failed, 1);
assert.equal(retryStore.data.metrics.discarded_exhausted, 1);

const absentStore = storeFixture({ state: { processing_status: "retry", attempts: 1, next_retry_at: new Date(NOW - 1).toISOString() }, index: [] });
const emptyAdapter = { ...adapter, parseIndex: () => ({ complete: false, candidates: [] }) };
await runSmnV2Cycle({ adapter: emptyAdapter, store: absentStore, now: NOW, fetcher: async () => new Response("<rss><channel></channel></rss>", { status: 200 }) });
assert.equal(absentStore.data.discardedMissing, 0, "empty RSS without coverage does not prove absence");

assert.equal(indexFreshness({ revalidatedAt: new Date(NOW - 60000).toISOString(), now: NOW }), true);
assert.equal(indexFreshness({ revalidatedAt: new Date(NOW - 31 * 60000).toISOString(), now: NOW }), false);
const oldCache = storeFixture({ index: [], contentUpdatedAt: new Date(NOW - 48 * 60 * 60 * 1000).toISOString() });
const old304 = await runSmnV2Cycle({ adapter, store: oldCache, now: NOW, fetcher: async () => new Response(null, { status: 304 }) });
assert.equal(old304.indexContentOld, true, "304 revalidates connectivity but retains old-content diagnostics");
assert.equal(old304.coverage.status, "partial", "old cached content does not claim complete coverage");
assert.equal(parseRetryAfter("120", NOW), 120000);
assert.equal(parseRetryAfter(new Date(NOW + 120000).toUTCString(), NOW), 120000);
assert.equal(parseRetryAfter("invalid", NOW), null);
const rateLimited = await requestOfficialResource({ url: candidate.url, class: "cap-document" }, {
  now: NOW, fetcher: async () => new Response("", { status: 429 })
});
assert.equal(rateLimited.metadata.retryAt, new Date(NOW + 300000).toISOString(), "missing Retry-After uses conservative five-minute cooldown");

console.log("SMN V2 bounded retry, operational discard, freshness and 429 policy: PASS");
