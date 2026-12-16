import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker from '../src/index.js';

const config = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
assert.equal(config.vars.ROLLUP_AUTO_INCREMENTAL_ENABLED, 'true');
for (const key of [
  'ROLLUP_AUTO_CERTIFICATION_ENABLED',
  'ROLLUP_AUTO_CAPTURE_CHAINED_CERTIFICATION_ENABLED',
  'ROLLUP_AUTO_CLOSED_CERTIFICATION_ENABLED',
  'ROLLUP_EXTRAORDINARY_CERTIFICATION_ENABLED',
]) assert.equal(config.vars[key], 'false', key);

let queries = 0;
const env = {
  ...config.vars,
  ADMIN_TOKEN: 'local-test-token',
  HISTORY_DB: { prepare() { queries += 1; throw new Error('certification must remain suspended'); } },
};
const pending = [];
await worker.scheduled({ cron: '27 3 * * *', scheduledTime: Date.parse('2026-11-27T03:27:00Z') }, env, { waitUntil(promise) { pending.push(promise); } });
await Promise.all(pending);
assert.equal(queries, 0);
const response = await worker.fetch(new Request('https://local.invalid/api/admin/weather-rollups/closed-certification/run', {
  method: 'POST',
  headers: { Authorization: 'Bearer local-test-token', 'Idempotency-Key': 'rc2-history-local-disabled-0001', 'Content-Type': 'application/json' },
  body: JSON.stringify({ mode: 'extraordinary' }),
}), env);
assert.equal(response.status, 400);
assert.equal((await response.json()).error, 'disabled');
assert.equal(queries, 0);
console.log('RC2-HISTORY suspension flags, independent cron and extraordinary route: PASS');
