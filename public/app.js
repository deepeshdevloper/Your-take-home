const $ = (selector) => document.querySelector(selector);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
let initial = true;
const appBase = new URL('./', location.href);

function shortDate(iso) { return dateFmt.format(new Date(`${iso}T00:00:00`)); }
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function mean(rows, key) {
  const values = rows.map((row) => row[key]).filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function summarizeRows(rows) {
  const requests = rows.reduce((sum, row) => sum + (typeof row.requests === 'number' && row.requests >= 0 ? row.requests : 0), 0);
  const errors = rows.reduce((sum, row) => sum + (typeof row.errors === 'number' && row.errors >= 0 ? row.errors : 0), 0);
  const costs = rows.filter((row) => typeof row.cost_usd === 'number' && Number.isFinite(row.cost_usd) && row.cost_usd >= 0);
  const latency = mean(rows, 'p95_ms');
  return {
    requests, errors, errorRate: requests ? errors / requests * 100 : 0,
    cost: costs.reduce((sum, row) => sum + row.cost_usd, 0), costRowsExcluded: rows.length - costs.length,
    p95Ms: latency, latencyRowsMissing: rows.length - rows.filter((row) => typeof row.p95_ms === 'number' && Number.isFinite(row.p95_ms) && row.p95_ms >= 0).length,
  };
}

function buildStaticDashboard(allRows, meta, filters) {
  const service = filters.service || 'all';
  const query = (filters.search || '').trim().toLowerCase();
  const records = allRows.filter((row) =>
    (service === 'all' || row.service === service.toLowerCase()) &&
    (!filters.from || row.date >= filters.from) && (!filters.to || row.date <= filters.to) &&
    (!query || [row.service, row.region].some((value) => String(value ?? '').toLowerCase().includes(query)))
  ).sort((a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service));
  const byDate = new Map();
  for (const row of records) {
    if (!byDate.has(row.date)) byDate.set(row.date, []);
    byDate.get(row.date).push(row);
  }
  const series = [...byDate].map(([date, daily]) => ({ date, ...summarizeRows(daily) }));
  const dates = [...new Set(records.map((row) => row.date))].sort();
  const alerts = [];
  if (dates.length >= 14) {
    const recentDates = new Set(dates.slice(-7));
    const priorDates = new Set(dates.slice(-14, -7));
    for (const name of new Set(records.map((row) => row.service))) {
      const values = records.filter((row) => row.service === name && typeof row.p95_ms === 'number' && Number.isFinite(row.p95_ms) && row.p95_ms >= 0);
      const recent = values.filter((row) => recentDates.has(row.date)).map((row) => row.p95_ms);
      const prior = values.filter((row) => priorDates.has(row.date)).map((row) => row.p95_ms);
      if (recent.length < 4 || prior.length < 4) continue;
      const current = recent.reduce((a, b) => a + b, 0) / recent.length;
      const previous = prior.reduce((a, b) => a + b, 0) / prior.length;
      if (current > previous * 1.15 && current - previous >= 20) alerts.push({ service: name, metric: 'p95 latency', previous, current, changePct: (current / previous - 1) * 100 });
    }
  }
  return {
    services: [...new Set(allRows.map((row) => row.service))].sort(), records, series, alerts,
    summary: summarizeRows(records), excludedDuplicates: meta.excludedDuplicates || 0,
    missingServiceDays: meta.missingServiceDays || 0,
  };
}

function renderChart(series) {
  const bars = $('#bars'), axis = $('#xAxis'), yAxis = $('#yAxis');
  if (!series.length) { bars.innerHTML = ''; axis.innerHTML = ''; yAxis.innerHTML = ''; return; }
  const max = Math.max(...series.map((day) => day.requests), 1);
  const interval = Math.ceil(series.length / 6);
  bars.innerHTML = series.map((day) => {
    const tip = `${shortDate(day.date)} · ${number.format(day.requests)} requests`;
    return `<div class="bar" style="height:${Math.max(2, day.requests / max * 100)}%" data-tip="${esc(tip)}" aria-label="${esc(tip)}"></div>`;
  }).join('');
  axis.innerHTML = series.map((day, index) => index % interval === 0 || index === series.length - 1 ? `<span>${shortDate(day.date)}</span>` : '<span></span>').join('');
  yAxis.innerHTML = [max, max * .66, max * .33, 0].map((value) => `<span>${number.format(value / 1000)}k</span>`).join('');
}

function renderAlerts(alerts, summary) {
  const box = $('#alerts');
  if (!alerts.length) {
    box.innerHTML = '<div class="all-clear"><span class="all-clear-mark">✓</span><span>No clear latency regressions in this window.<br>Keep an eye on the next refresh.</span></div>';
    $('#healthFooter').textContent = 'No service crossed the trend threshold';
    return;
  }
  box.innerHTML = alerts.sort((a, b) => b.changePct - a.changePct).map((alert) => `<div class="alert-card"><div class="alert-title">${esc(alert.service)} latency is rising</div><div class="alert-body">Recent 7 day mean is ${Math.round(alert.current)} ms, versus ${Math.round(alert.previous)} ms the week before.</div><div class="alert-change">↑ ${Math.round(alert.changePct)}% · worth a look</div></div>`).join('');
  $('#healthFooter').textContent = `${alerts.length} service${alerts.length === 1 ? '' : 's'} crossed the trend threshold`;
}

function renderTable(records, excludedDuplicates, missingServiceDays) {
  const map = new Map();
  for (const row of records) {
    if (!map.has(row.service)) map.set(row.service, []);
    map.get(row.service).push(row);
  }
  const rows = [...map].map(([service, items]) => {
    const requests = items.reduce((sum, item) => sum + (item.requests >= 0 ? item.requests : 0), 0);
    const errors = items.reduce((sum, item) => sum + (item.errors >= 0 ? item.errors : 0), 0);
    const errorRate = requests ? errors / requests * 100 : 0;
    const latency = mean(items, 'p95_ms');
    const spend = items.reduce((sum, item) => sum + (item.cost_usd >= 0 ? item.cost_usd : 0), 0);
    const region = items.find((item) => item.region)?.region || '—';
    return { service, items, requests, errorRate, latency, spend, region };
  }).sort((a, b) => b.requests - a.requests);
  $('#serviceCount').textContent = `${rows.length} service${rows.length === 1 ? '' : 's'}`;
  $('#serviceRows').innerHTML = rows.map((row) => {
    const watch = row.errorRate >= 1.5 || (row.latency != null && row.latency >= 500);
    return `<tr><td data-label="Service">${esc(row.service)}</td><td data-label="Region">${esc(row.region)}</td><td data-label="Requests">${number.format(row.requests)}</td><td data-label="Error rate" class="${watch ? 'error-warn' : 'error-good'}">${row.errorRate.toFixed(2)}%</td><td data-label="Avg p95">${row.latency == null ? '—' : `${Math.round(row.latency)} ms`}</td><td data-label="Spend">${money.format(row.spend)}</td><td data-label="Status"><span class="status ${watch ? 'watch' : ''}"><i></i>${watch ? 'Watch' : 'Healthy'}</span></td></tr>`;
  }).join('') || '<tr><td colspan="7">No services match these filters.</td></tr>';
  const nullLatency = records.filter((row) => !(typeof row.p95_ms === 'number' && Number.isFinite(row.p95_ms))).length;
  const negativeCosts = records.filter((row) => !(typeof row.cost_usd === 'number' && Number.isFinite(row.cost_usd) && row.cost_usd >= 0)).length;
  const duplicateNote = excludedDuplicates ? ` · ${excludedDuplicates} duplicate service/date row${excludedDuplicates === 1 ? '' : 's'} excluded` : '';
  const gapNote = missingServiceDays ? ` · ${missingServiceDays} service/day gap in source` : '';
  $('#tableFooter').textContent = `${records.length} daily records · ${nullLatency} missing latency reading${nullLatency === 1 ? '' : 's'} · ${negativeCosts} invalid cost entr${negativeCosts === 1 ? 'y' : 'ies'} excluded from spend${duplicateNote}${gapNote}`;
}

async function load() {
  const filters = Object.fromEntries(['service', 'from', 'to', 'search'].map((id) => [id, $(`#${id}`).value]));
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  try {
    let response = await fetch(new URL(`api/dashboard?${query}`, appBase));
    let data;
    if (response.ok) data = await response.json();
    else {
      const staticResponse = await fetch(new URL('usage.json', appBase));
      if (!staticResponse.ok) throw new Error('Dashboard data could not be loaded');
      const staticData = await staticResponse.json();
      data = buildStaticDashboard(staticData.records, staticData, filters);
    }
    if (initial) {
      const select = $('#service');
      for (const name of data.services) select.insertAdjacentHTML('beforeend', `<option value="${esc(name)}">${esc(name)}</option>`);
      const dates = data.records.map((row) => row.date).sort();
      $('#from').min = dates[0]; $('#from').max = dates.at(-1);
      $('#to').min = dates[0]; $('#to').max = dates.at(-1);
      $('#dateLabel').textContent = dates.length ? `${shortDate(dates[0])} — ${shortDate(dates.at(-1))}` : 'No data in range';
      $('#topDate').textContent = dates.length ? shortDate(dates.at(-1)) : '';
      initial = false;
    }
    const { summary, records, series } = data;
    $('#requests').textContent = number.format(summary.requests);
    $('#errorRate').textContent = `${summary.errorRate.toFixed(2)}%`;
    $('#errorsNote').textContent = `${number.format(summary.errors)} errors recorded`;
    $('#latency').textContent = summary.p95Ms == null ? '—' : Math.round(summary.p95Ms).toLocaleString('en-US');
    $('#spend').textContent = money.format(summary.cost);
    $('#spendNote').textContent = summary.costRowsExcluded ? `${summary.costRowsExcluded} invalid cost excluded` : 'Valid cost records';
    renderChart(series);
    renderAlerts(data.alerts, summary);
    renderTable(records, data.excludedDuplicates, data.missingServiceDays);
    $('#chartCaption').textContent = $('#service').value === 'all' ? 'Daily request volume across all services' : `Daily request volume for ${$('#service').value}`;
    $('#dateLabel').textContent = series.length ? `${shortDate(series[0].date)} — ${shortDate(series.at(-1).date)}` : 'No data in range';
  } catch (error) {
    $('#serviceRows').innerHTML = `<tr><td colspan="7">Could not load usage data. ${esc(error.message)}</td></tr>`;
  }
}

for (const id of ['service', 'from', 'to']) $(`#${id}`).addEventListener('change', load);
$('#search').addEventListener('input', () => { clearTimeout(window.searchTimer); window.searchTimer = setTimeout(load, 180); });
$('#reset').addEventListener('click', () => { $('#service').value = 'all'; $('#from').value = ''; $('#to').value = ''; $('#search').value = ''; load(); });
load();
