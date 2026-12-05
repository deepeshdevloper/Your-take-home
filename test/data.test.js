const test = require('node:test');
const assert = require('node:assert/strict');
const { loadRecords, summarize, buildDashboard } = require('../data');

test('normalizes service casing and preserves rows with missing latency', () => {
  const rows = loadRecords();
  assert.equal(rows.length, 239);
  assert.equal(rows.excludedDuplicates, 2);
  assert.ok(rows.some((row) => row.service === 'payments-api'));
  assert.equal(rows.filter((row) => row.service === 'payments-api').length, 30);
  assert.equal(rows.filter((row) => row.p95_ms == null).length, 2);
  assert.equal(buildDashboard(rows).missingServiceDays, 1);
});

test('ignores invalid negative spend and does not invent missing latency', () => {
  const result = summarize([
    { requests: 100, errors: 2, p95_ms: 50, cost_usd: 10 },
    { requests: 100, errors: 3, p95_ms: null, cost_usd: -130 },
  ]);
  assert.equal(result.requests, 200);
  assert.equal(result.errorRate, 2.5);
  assert.equal(result.cost, 10);
  assert.equal(result.costRowsExcluded, 1);
  assert.equal(result.p95Ms, 50);
  assert.equal(result.latencyRowsMissing, 1);
});

test('dashboard filters by service and inclusive date range', () => {
  const data = buildDashboard([
    { date: '2026-10-01', service: 'A', region: 'x', requests: 100, errors: 0, p95_ms: 10, cost_usd: 1 },
    { date: '2026-10-02', service: 'B', region: 'y', requests: 200, errors: 2, p95_ms: 20, cost_usd: 2 },
  ], { service: 'a', from: '2026-10-01', to: '2026-10-01' });
  assert.equal(data.records.length, 1);
  assert.equal(data.summary.requests, 100);
});
