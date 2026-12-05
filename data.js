const fs = require('node:fs');
const path = require('node:path');

const DATA_PATH = path.join(__dirname, 'service-usage.json');

function loadRecords(file = DATA_PATH) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(raw)) throw new Error('Usage data must be a JSON array');
  const normalized = raw
    .filter((row) => row && typeof row === 'object')
    .map((row) => {
      const sourceService = String(row.service ?? 'unknown').trim();
      return { ...row, service: sourceService.toLowerCase(), _canonicalService: sourceService === sourceService.toLowerCase() };
    })
    .filter((row) => /^\d{4}-\d{2}-\d{2}$/.test(row.date) && row.service);
  const byKey = new Map();
  let excludedDuplicates = 0;
  for (const row of normalized) {
    const key = `${row.date}|${row.service}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, row);
      continue;
    }
    // Prefer a row whose source service was already canonical over a casing variant.
    if (row._canonicalService && !existing._canonicalService) byKey.set(key, row);
    excludedDuplicates++;
  }
  const result = [...byKey.values()].map(({ _canonicalService, ...row }) => row);
  result.excludedDuplicates = excludedDuplicates;
  return result;
}

function validNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function summarize(rows) {
  const requests = rows.reduce((sum, row) => sum + (validNumber(row.requests) ? row.requests : 0), 0);
  const errors = rows.reduce((sum, row) => sum + (validNumber(row.errors) ? row.errors : 0), 0);
  const validCosts = rows.filter((row) => validNumber(row.cost_usd));
  const cost = validCosts.reduce((sum, row) => sum + row.cost_usd, 0);
  const latencies = rows.filter((row) => validNumber(row.p95_ms)).map((row) => row.p95_ms);
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests * 100 : 0,
    cost,
    costRowsExcluded: rows.length - validCosts.length,
    p95Ms: latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : null,
    latencyRowsMissing: rows.length - latencies.length,
  };
}

function filterRecords(rows, { service = 'all', from = '', to = '', search = '' } = {}) {
  const query = search.trim().toLowerCase();
  return rows.filter((row) =>
    (service === 'all' || String(row.service).toLowerCase() === service.toLowerCase()) &&
    (!from || row.date >= from) && (!to || row.date <= to) &&
    (!query || [row.service, row.region].some((value) => String(value ?? '').toLowerCase().includes(query)))
  );
}

function buildDashboard(rows, filters = {}) {
  const excludedDuplicates = rows.excludedDuplicates || 0;
  const sourceDates = new Set(rows.map((row) => row.date));
  const sourceServices = new Set(rows.map((row) => row.service));
  const sourceKeys = new Set(rows.map((row) => `${row.date}|${row.service}`));
  const missingServiceDays = Math.max(0, sourceDates.size * sourceServices.size - sourceKeys.size);
  const filtered = filterRecords(rows, filters).sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  const byDate = new Map();
  for (const row of filtered) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const series = [...byDate].map(([date, daily]) => ({ date, ...summarize(daily) }));
  const services = [...new Set(rows.map((row) => row.service))].sort();

  const range = [...new Set(filtered.map((row) => row.date))].sort();
  const alerts = [];
  if (range.length >= 14) {
    const recentDates = new Set(range.slice(-7));
    const priorDates = new Set(range.slice(-14, -7));
    for (const serviceName of new Set(filtered.map((row) => row.service))) {
      const serviceRows = filtered.filter((row) => row.service === serviceName && validNumber(row.p95_ms));
      const recent = serviceRows.filter((row) => recentDates.has(row.date)).map((row) => row.p95_ms);
      const prior = serviceRows.filter((row) => priorDates.has(row.date)).map((row) => row.p95_ms);
      if (recent.length < 4 || prior.length < 4) continue;
      const avgRecent = recent.reduce((a, b) => a + b, 0) / recent.length;
      const avgPrior = prior.reduce((a, b) => a + b, 0) / prior.length;
      if (avgRecent > avgPrior * 1.15 && avgRecent - avgPrior >= 20) {
        alerts.push({ service: serviceName, metric: 'p95 latency', previous: avgPrior, current: avgRecent, changePct: (avgRecent / avgPrior - 1) * 100 });
      }
    }
  }
  return { filters, services, summary: summarize(filtered), series, records: filtered, alerts, excludedDuplicates, missingServiceDays };
}

module.exports = { loadRecords, validNumber, summarize, filterRecords, buildDashboard };
