const $ = (selector) => document.querySelector(selector);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const dateFmt = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });
let initial = true;

function shortDate(iso) { return dateFmt.format(new Date(`${iso}T00:00:00`)); }
function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); }
function mean(rows, key) {
  const values = rows.map((row) => row[key]).filter((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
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
    return `<tr><td>${esc(row.service)}</td><td>${esc(row.region)}</td><td>${number.format(row.requests)}</td><td class="${watch ? 'error-warn' : 'error-good'}">${row.errorRate.toFixed(2)}%</td><td>${row.latency == null ? '—' : `${Math.round(row.latency)} ms`}</td><td>${money.format(row.spend)}</td><td><span class="status ${watch ? 'watch' : ''}"><i></i>${watch ? 'Watch' : 'Healthy'}</span></td></tr>`;
  }).join('') || '<tr><td colspan="7">No services match these filters.</td></tr>';
  const nullLatency = records.filter((row) => !(typeof row.p95_ms === 'number' && Number.isFinite(row.p95_ms))).length;
  const negativeCosts = records.filter((row) => !(typeof row.cost_usd === 'number' && Number.isFinite(row.cost_usd) && row.cost_usd >= 0)).length;
  const duplicateNote = excludedDuplicates ? ` · ${excludedDuplicates} duplicate service/date row${excludedDuplicates === 1 ? '' : 's'} excluded` : '';
  const gapNote = missingServiceDays ? ` · ${missingServiceDays} service/day gap in source` : '';
  $('#tableFooter').textContent = `${records.length} daily records · ${nullLatency} missing latency reading${nullLatency === 1 ? '' : 's'} · ${negativeCosts} invalid cost entr${negativeCosts === 1 ? 'y' : 'ies'} excluded from spend${duplicateNote}${gapNote}`;
}

async function load() {
  const query = new URLSearchParams();
  for (const id of ['service', 'from', 'to', 'search']) if ($(`#${id}`).value) query.set(id, $(`#${id}`).value);
  try {
    const response = await fetch(`/api/dashboard?${query}`);
    if (!response.ok) throw new Error('Dashboard request failed');
    const data = await response.json();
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
