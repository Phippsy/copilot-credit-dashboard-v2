import {
  aggregate,
  budgetStatus,
  currentMonthUtc,
  cumulativeSeries,
  daysInMonth,
  forecastCrossingDay,
  forecastUsage,
  isCurrentMonth,
  isFutureMonth,
  oldestSupportedMonthUtc,
  parseMonth,
  trailingAverage,
  visibleDays,
} from './logic.mjs';

const API_ROOT = 'https://api.github.com';
const API_VERSION = '2026-03-10';
const SETTINGS_KEY = 'copilot-credit-dashboard-settings-v2';
const LEGACY_SETTINGS_KEY = 'copilot-credit-dashboard-settings-v1';
const MAX_CONCURRENCY = 5;
const TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504]);

const state = {
  token: '',
  user: null,
  rateLimit: null,
  apiCalls: 0,
  lastData: null,
  dataContextKey: '',
  controller: null,
  demo: false,
  chartView: 'daily',
};

const el = (id) => document.getElementById(id);
const connectPanel = el('connectPanel');
const dashboard = el('dashboard');
const connectForm = el('connectForm');
const tokenInput = el('tokenInput');
const toggleTokenButton = el('toggleTokenButton');
const demoButton = el('demoButton');
const connectMessage = el('connectMessage');
const identity = el('identity');
const avatar = el('avatar');
const loginName = el('loginName');
const disconnectButton = el('disconnectButton');
const themeButton = el('themeButton');
const scopeSelect = el('scopeSelect');
const orgField = el('orgField');
const orgInput = el('orgInput');
const monthInput = el('monthInput');
const budgetInput = el('budgetInput');
const presetSelect = el('presetSelect');
const presetField = el('presetField');
const refreshButton = el('refreshButton');
const exportButton = el('exportButton');
const message = el('message');
const dirtyIndicator = el('dirtyIndicator');
const demoBadge = el('demoBadge');
const dailyViewButton = el('dailyViewButton');
const cumulativeViewButton = el('cumulativeViewButton');

function readSettings() {
  try {
    const current = localStorage.getItem(SETTINGS_KEY);
    if (current) return JSON.parse(current);
    const legacy = localStorage.getItem(LEGACY_SETTINGS_KEY);
    return legacy ? JSON.parse(legacy) : {};
  } catch (_) {
    return {};
  }
}

function writeSettings(patch = {}) {
  const current = readSettings();
  const settings = {
    ...current,
    scope: scopeSelect.value,
    org: orgInput.value.trim(),
    month: monthInput.value,
    budget: Math.max(0, Number(budgetInput.value) || 0),
    chartView: state.chartView,
    theme: document.documentElement.dataset.theme || 'dark',
    ...patch,
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch (_) {
    // Storage can be unavailable in hardened/private browser contexts. The app still works.
  }
}

function loadSettings() {
  const settings = readSettings();
  scopeSelect.value = settings.scope === 'organization' ? 'organization' : 'personal';
  orgInput.value = settings.org || '';
  monthInput.value = settings.month || currentMonthUtc();
  monthInput.max = currentMonthUtc();
  monthInput.min = oldestSupportedMonthUtc();
  const savedBudget = Number(settings.budget);
  budgetInput.value = Number.isFinite(savedBudget) && savedBudget >= 0 ? String(savedBudget) : '1500';
  state.chartView = settings.chartView === 'cumulative' ? 'cumulative' : 'daily';

  const preferredTheme = settings.theme || (window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  setTheme(preferredTheme, false);
  syncScopeUi();
  syncPreset();
  syncChartButtons();
}

function setTheme(theme, persist = true) {
  const value = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = value;
  themeButton.textContent = value === 'dark' ? 'Light' : 'Dark';
  themeButton.setAttribute('aria-label', `Switch to ${value === 'dark' ? 'light' : 'dark'} theme`);
  if (persist) writeSettings({ theme: value });
}

function showMessage(target, text, type = '') {
  target.textContent = text;
  target.className = `message${type ? ` ${type}` : ''}`;
}

function hideMessage(target) {
  target.textContent = '';
  target.className = 'message hidden';
}

function syncScopeUi() {
  const isOrg = scopeSelect.value === 'organization';
  orgField.classList.toggle('hidden', !isOrg);
  presetField.classList.toggle('hidden', isOrg);
}

function syncPreset() {
  const budget = String(Math.max(0, Number(budgetInput.value) || 0));
  const option = [...presetSelect.options].find((item) => item.value === budget && item.value !== 'custom');
  presetSelect.value = option ? budget : 'custom';
}

function syncChartButtons() {
  const cumulative = state.chartView === 'cumulative';
  dailyViewButton.classList.toggle('active', !cumulative);
  cumulativeViewButton.classList.toggle('active', cumulative);
  dailyViewButton.setAttribute('aria-pressed', String(!cumulative));
  cumulativeViewButton.setAttribute('aria-pressed', String(cumulative));
}

function currentContextKey() {
  return [scopeSelect.value, orgInput.value.trim().toLowerCase(), monthInput.value].join('|');
}

function markDataDirty() {
  if (!state.lastData) return;
  const dirty = currentContextKey() !== state.dataContextKey;
  dirtyIndicator.classList.toggle('dirty', dirty);
  dirtyIndicator.textContent = dirty
    ? 'Source or month changed — refresh to load this selection.'
    : 'Target changes recalculate instantly. Source or month changes require refresh.';
}

function setIdentity(user, isDemo = false) {
  loginName.textContent = isDemo ? 'demo-user' : user.login;
  if (user.avatar_url && !isDemo) {
    avatar.src = user.avatar_url;
    avatar.alt = `${user.login} avatar`;
    avatar.classList.remove('hidden');
  } else {
    avatar.removeAttribute('src');
    avatar.alt = '';
    avatar.classList.add('hidden');
  }
  identity.classList.remove('hidden');
  demoBadge.classList.toggle('hidden', !isDemo);
}

function showDashboard() {
  connectPanel.classList.add('hidden');
  dashboard.classList.remove('hidden');
}

function disconnect() {
  state.controller?.abort();
  state.controller = null;
  state.token = '';
  state.user = null;
  state.lastData = null;
  state.dataContextKey = '';
  state.demo = false;
  identity.classList.add('hidden');
  dashboard.classList.add('hidden');
  connectPanel.classList.remove('hidden');
  exportButton.disabled = true;
  hideMessage(message);
  hideMessage(connectMessage);
  tokenInput.value = '';
  tokenInput.type = 'password';
  toggleTokenButton.textContent = 'Show';
  demoBadge.classList.add('hidden');
  tokenInput.focus();
}

function setBusy(busy, text = '') {
  refreshButton.disabled = busy;
  refreshButton.textContent = busy ? (text || 'Loading…') : (state.demo ? 'Regenerate demo' : 'Refresh usage');
}

function formatNumber(value, maxFractionDigits = 1) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: maxFractionDigits }).format(Number(value) || 0);
}

function formatUsd(value) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(Number(value) || 0);
}

function monthLabel(year, month) {
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function dateLabel(year, month, day, options = {}) {
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC', ...options })
    .format(new Date(Date.UTC(year, month - 1, day)));
}

function calendarElapsedFraction(year, month) {
  if (!isCurrentMonth(year, month)) return 1;
  const now = new Date();
  const elapsedToday = (now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()) / 86400;
  return Math.min(1, ((now.getUTCDate() - 1) + elapsedToday) / daysInMonth(year, month));
}

function billingPath({ scope, org, username }) {
  if (scope === 'organization') {
    return `/organizations/${encodeURIComponent(org)}/settings/billing/ai_credit/usage`;
  }
  return `/users/${encodeURIComponent(username)}/settings/billing/ai_credit/usage`;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
  });
}

async function api(path, { signal, retries = 1 } = {}) {
  let attempt = 0;
  while (true) {
    state.apiCalls += 1;
    const response = await fetch(`${API_ROOT}${path}`, {
      signal,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${state.token}`,
        'X-GitHub-Api-Version': API_VERSION,
      },
    });

    const remaining = response.headers.get('x-ratelimit-remaining');
    const limit = response.headers.get('x-ratelimit-limit');
    if (remaining !== null && limit !== null) {
      state.rateLimit = { remaining: Number(remaining), limit: Number(limit) };
    }

    if (response.ok) {
      if (response.status === 204) return { usageItems: [] };
      return response.json();
    }

    if (TRANSIENT_STATUSES.has(response.status) && attempt < retries) {
      const retryAfter = Number(response.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 350 * (attempt + 1);
      attempt += 1;
      await sleep(waitMs, signal);
      continue;
    }

    let detail = '';
    try {
      const body = await response.json();
      detail = body.message ? ` ${body.message}` : '';
    } catch (_) {
      // Ignore malformed error bodies.
    }
    const error = new Error(`GitHub API returned ${response.status}.${detail}`);
    error.status = response.status;
    throw error;
  }
}

async function connect(token) {
  state.token = token.trim();
  if (!state.token) throw new Error('Enter a GitHub token.');
  state.demo = false;
  state.apiCalls = 0;
  const user = await api('/user', { retries: 0 });
  state.user = user;
  setIdentity(user, false);
  showDashboard();
  tokenInput.value = '';
}

async function mapConcurrent(values, limit, worker) {
  const result = new Array(values.length);
  let nextIndex = 0;
  async function runner() {
    while (nextIndex < values.length) {
      const i = nextIndex++;
      result[i] = await worker(values[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, () => runner()));
  return result;
}

function validateSelection() {
  const { year, month } = parseMonth(monthInput.value);
  if (isFutureMonth(year, month)) throw new Error('Usage is only available for the current or a past month.');
  if (monthInput.value < oldestSupportedMonthUtc()) throw new Error('GitHub exposes AI-credit usage for the past 24 months only. Choose a more recent month.');
  const scope = scopeSelect.value;
  const org = orgInput.value.trim();
  if (scope === 'organization' && !org) throw new Error('Enter an organisation slug.');
  return { year, month, scope, org };
}

async function fetchUsage() {
  if (!state.user || (!state.demo && !state.token)) throw new Error('Connect to GitHub first.');
  const { year, month, scope, org } = validateSelection();
  const budget = Math.max(0, Number(budgetInput.value) || 0);
  const username = state.user.login;
  const base = billingPath({ scope, org, username });
  const userFilter = scope === 'organization' ? `&user=${encodeURIComponent(username)}` : '';
  const common = `year=${year}&month=${month}${userFilter}`;
  const dayCount = visibleDays(year, month);
  const dayNumbers = Array.from({ length: dayCount }, (_, i) => i + 1);

  state.controller?.abort();
  state.controller = new AbortController();
  state.apiCalls = 0;
  state.rateLimit = null;

  const monthly = await api(`${base}?${common}`, { signal: state.controller.signal });
  let completed = 0;
  const dailyFailures = [];
  const daily = await mapConcurrent(dayNumbers, MAX_CONCURRENCY, async (day) => {
    try {
      const response = await api(`${base}?${common}&day=${day}`, { signal: state.controller.signal });
      return { day, ...aggregate(response.usageItems), failed: false };
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      dailyFailures.push({ day, status: error.status || 0 });
      return { day, ...aggregate([]), failed: true };
    } finally {
      completed += 1;
      setBusy(true, `Loading ${completed}/${dayCount} days…`);
    }
  });

  return { year, month, budget, scope, org, monthly, daily, dailyFailures };
}

function seededValue(day) {
  const x = Math.sin(day * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

function generateDemoData() {
  const { year, month, scope, org } = validateSelection();
  const budget = Math.max(0, Number(budgetInput.value) || 0);
  const count = visibleDays(year, month);
  const daily = Array.from({ length: count }, (_, i) => {
    const day = i + 1;
    const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const weekdayFactor = weekday === 0 || weekday === 6 ? 0.35 : 1;
    const trend = 58 + day * 3.4;
    const spike = day % 9 === 2 ? 82 : 0;
    const credits = Math.max(4, (trend + spike + seededValue(day) * 46) * weekdayFactor);
    return {
      day,
      credits,
      grossAmount: credits * 0.01,
      netCredits: credits * 0.18,
      netAmount: credits * 0.0018,
      discountCredits: credits * 0.82,
      discountAmount: credits * 0.0082,
      failed: false,
    };
  });

  const total = daily.reduce((sum, d) => sum + d.credits, 0);
  const models = [
    ['GPT-5', 0.48],
    ['Claude Sonnet 5', 0.31],
    ['GPT-5 mini', 0.21],
  ];
  const usageItems = models.map(([model, share], i) => {
    const credits = total * share;
    const netShare = i === 0 ? 0.22 : 0.15;
    return {
      product: i === 2 ? 'Copilot CLI' : 'Copilot',
      sku: 'Copilot AI Credits',
      model,
      unitType: 'credits',
      pricePerUnit: 0.01,
      grossQuantity: credits,
      grossAmount: credits * 0.01,
      discountQuantity: credits * (1 - netShare),
      discountAmount: credits * 0.01 * (1 - netShare),
      netQuantity: credits * netShare,
      netAmount: credits * 0.01 * netShare,
    };
  });

  state.apiCalls = 0;
  state.rateLimit = null;
  return {
    year,
    month,
    budget,
    scope,
    org,
    monthly: { timePeriod: { year, month }, user: state.user.login, usageItems },
    daily,
    dailyFailures: [],
  };
}

function statusClass(key) {
  if (key === 'good') return 'status-good';
  if (key === 'warn') return 'status-warn';
  if (key === 'bad') return 'status-bad';
  return '';
}

function renderDailyChart(daily, budget, year, month) {
  const container = el('dailyChart');
  container.textContent = '';
  const totalDays = daysInMonth(year, month);
  const dailyBudget = budget > 0 ? budget / totalDays : 0;
  const values = daily.map((d) => d.credits);
  const maxValue = Math.max(1, dailyBudget, ...values) * 1.16;
  const width = Math.max(650, daily.length * 28 + 72);
  const height = 300;
  const margin = { top: 18, right: 18, bottom: 34, left: 54 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Daily AI credit usage for ${monthLabel(year, month)}`);

  drawGrid(svg, width, height, margin, innerH, maxValue, ns);
  const slot = innerW / Math.max(daily.length, 1);
  const barWidth = Math.max(5, Math.min(18, slot * .62));
  daily.forEach((d, i) => {
    const h = Math.max(0, (d.credits / maxValue) * innerH);
    const x = margin.left + i * slot + (slot - barWidth) / 2;
    const y = margin.top + innerH - h;
    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', x);
    rect.setAttribute('y', y);
    rect.setAttribute('width', barWidth);
    rect.setAttribute('height', h);
    rect.setAttribute('rx', 3);
    rect.setAttribute('class', `chart-bar${isCurrentMonth(year, month) && d.day === new Date().getUTCDate() ? ' today' : ''}`);
    rect.setAttribute('opacity', d.failed ? '.2' : '1');
    const title = document.createElementNS(ns, 'title');
    title.textContent = d.failed
      ? `Day ${d.day}: daily detail unavailable`
      : `${dateLabel(year, month, d.day)}: ${formatNumber(d.credits)} credits (${formatUsd(d.grossAmount)} gross)`;
    rect.appendChild(title);
    svg.appendChild(rect);
    addXAxisLabel(svg, d.day, i, daily.length, x + barWidth / 2, height, ns);
  });

  if (dailyBudget > 0) {
    const y = margin.top + innerH - (dailyBudget / maxValue) * innerH;
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', margin.left);
    line.setAttribute('x2', width - margin.right);
    line.setAttribute('y1', y);
    line.setAttribute('y2', y);
    line.setAttribute('class', 'chart-budget');
    const title = document.createElementNS(ns, 'title');
    title.textContent = `Average daily target: ${formatNumber(dailyBudget)} credits`;
    line.appendChild(title);
    svg.appendChild(line);
  }
  container.appendChild(svg);
  appendChartLegend(container, [
    ['Actual', 'actual'],
    ['Average daily target', 'budget'],
  ]);
  el('chartSubtitle').textContent = 'Daily usage versus the average daily pace implied by your target.';
}

function renderCumulativeChart(daily, budget, forecast, year, month) {
  const container = el('dailyChart');
  container.textContent = '';
  const totalDays = daysInMonth(year, month);
  const observedDays = daily.length;
  const observed = cumulativeSeries(daily, observedDays);
  const maxValue = Math.max(1, budget, forecast.high, observed.at(-1)?.credits || 0) * 1.1;
  const width = 720;
  const height = 300;
  const margin = { top: 18, right: 22, bottom: 34, left: 58 };
  const innerW = width - margin.left - margin.right;
  const innerH = height - margin.top - margin.bottom;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Cumulative AI credit usage for ${monthLabel(year, month)}`);
  drawGrid(svg, width, height, margin, innerH, maxValue, ns);

  const xFor = (day) => margin.left + ((Math.max(1, day) - 1) / Math.max(totalDays - 1, 1)) * innerW;
  const yFor = (value) => margin.top + innerH - (value / maxValue) * innerH;
  const pathFor = (points) => points.map((p, i) => `${i ? 'L' : 'M'} ${xFor(p.day)} ${yFor(p.credits)}`).join(' ');

  if (budget > 0) {
    const budgetPoints = [{ day: 1, credits: budget / totalDays }, { day: totalDays, credits: budget }];
    const budgetPath = document.createElementNS(ns, 'path');
    budgetPath.setAttribute('d', pathFor(budgetPoints));
    budgetPath.setAttribute('class', 'chart-budget-line');
    svg.appendChild(budgetPath);
  }

  if (observed.length) {
    const area = document.createElementNS(ns, 'path');
    const actualPath = pathFor(observed);
    area.setAttribute('d', `${actualPath} L ${xFor(observed.at(-1).day)} ${yFor(0)} L ${xFor(1)} ${yFor(0)} Z`);
    area.setAttribute('class', 'chart-area');
    svg.appendChild(area);

    const actualLine = document.createElementNS(ns, 'path');
    actualLine.setAttribute('d', actualPath);
    actualLine.setAttribute('class', 'chart-actual-line');
    svg.appendChild(actualLine);

    if (isCurrentMonth(year, month) && observedDays < totalDays) {
      const forecastLine = document.createElementNS(ns, 'path');
      forecastLine.setAttribute('d', pathFor([
        { day: observedDays, credits: observed.at(-1).credits },
        { day: totalDays, credits: forecast.base },
      ]));
      forecastLine.setAttribute('class', 'chart-forecast-line');
      svg.appendChild(forecastLine);
    }
  }

  for (const day of [1, 5, 10, 15, 20, 25, totalDays]) {
    if (day > totalDays) continue;
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', xFor(day));
    label.setAttribute('y', height - 12);
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'chart-label');
    label.textContent = String(day);
    svg.appendChild(label);
  }

  container.appendChild(svg);
  const legend = [['Cumulative actual', 'actual']];
  if (budget > 0) legend.push(['Target pace', 'budget']);
  if (isCurrentMonth(year, month)) legend.push(['Base forecast', 'forecast']);
  appendChartLegend(container, legend);
  el('chartSubtitle').textContent = 'Cumulative usage against a straight-line target pace, with the base forecast extended to month end.';
}

function drawGrid(svg, width, height, margin, innerH, maxValue, ns) {
  for (let i = 0; i <= 4; i += 1) {
    const y = margin.top + innerH * (i / 4);
    const value = maxValue * (1 - i / 4);
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', margin.left);
    line.setAttribute('x2', width - margin.right);
    line.setAttribute('y1', y);
    line.setAttribute('y2', y);
    line.setAttribute('class', 'chart-grid');
    svg.appendChild(line);
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', margin.left - 8);
    label.setAttribute('y', y + 4);
    label.setAttribute('text-anchor', 'end');
    label.setAttribute('class', 'chart-label');
    label.textContent = formatNumber(value, 0);
    svg.appendChild(label);
  }
}

function addXAxisLabel(svg, day, index, count, x, height, ns) {
  if (count > 16 && day !== 1 && day % 5 !== 0 && index !== count - 1) return;
  const label = document.createElementNS(ns, 'text');
  label.setAttribute('x', x);
  label.setAttribute('y', height - 12);
  label.setAttribute('text-anchor', 'middle');
  label.setAttribute('class', 'chart-label');
  label.textContent = String(day);
  svg.appendChild(label);
}

function appendChartLegend(container, items) {
  const legend = document.createElement('div');
  legend.className = 'chart-legend';
  for (const [label, type] of items) {
    const span = document.createElement('span');
    const swatch = document.createElement('i');
    if (type === 'budget') swatch.className = 'budget';
    if (type === 'forecast') swatch.className = 'forecast';
    span.appendChild(swatch);
    span.append(document.createTextNode(label));
    legend.appendChild(span);
  }
  container.appendChild(legend);
}

function renderModelBreakdown(items) {
  const container = el('modelBreakdown');
  container.textContent = '';
  const map = new Map();
  for (const item of items || []) {
    const key = item.model || 'Unspecified model';
    const current = map.get(key) || { credits: 0, gross: 0 };
    current.credits += Number(item.grossQuantity) || 0;
    current.gross += Number(item.grossAmount) || 0;
    map.set(key, current);
  }
  const rows = [...map.entries()].sort((a, b) => b[1].credits - a[1].credits);
  const total = rows.reduce((sum, row) => sum + row[1].credits, 0);
  if (!rows.length || total === 0) {
    container.innerHTML = '<div class="empty-state">No model usage was returned for this month.</div>';
    return;
  }
  for (const [model, values] of rows) {
    const pct = values.credits / total * 100;
    const row = document.createElement('div');
    row.className = 'breakdown-row';
    const heading = document.createElement('div');
    heading.className = 'breakdown-heading';
    const strong = document.createElement('strong');
    strong.textContent = model;
    strong.title = model;
    const meta = document.createElement('span');
    meta.textContent = `${formatNumber(values.credits)} · ${formatNumber(pct, 0)}% · ${formatUsd(values.gross)}`;
    heading.append(strong, meta);
    const track = document.createElement('div');
    track.className = 'breakdown-track';
    const fill = document.createElement('div');
    fill.className = 'breakdown-fill';
    fill.style.width = `${Math.min(100, pct)}%`;
    track.appendChild(fill);
    row.append(heading, track);
    container.appendChild(row);
  }
}

function renderSkuTable(items) {
  const body = el('skuTableBody');
  body.textContent = '';
  const rows = [...(items || [])].sort((a, b) => (Number(b.grossQuantity) || 0) - (Number(a.grossQuantity) || 0));
  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 6;
    td.className = 'empty-state';
    td.textContent = 'No usage rows returned.';
    tr.appendChild(td);
    body.appendChild(tr);
    return;
  }
  for (const item of rows) {
    const tr = document.createElement('tr');
    const cells = [
      item.product || '—',
      item.sku || '—',
      item.model || '—',
      formatNumber(item.grossQuantity),
      formatUsd(item.grossAmount),
      formatUsd(item.netAmount),
    ];
    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.appendChild(td);
    }
    body.appendChild(tr);
  }
}

function modelSummary(items) {
  const map = new Map();
  for (const item of items || []) {
    const model = item.model || 'Unspecified model';
    map.set(model, (map.get(model) || 0) + (Number(item.grossQuantity) || 0));
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

function addInsight(container, text, tone = '') {
  const row = document.createElement('div');
  row.className = `insight${tone ? ` ${tone}` : ''}`;
  const dot = document.createElement('span');
  dot.className = 'insight-dot';
  const content = document.createElement('span');
  content.textContent = text;
  row.append(dot, content);
  container.appendChild(row);
}

function renderInsights({ total, forecast, budget, sevenAvg, daily, monthlyTotals, items, year, month, scope, org }) {
  const container = el('insightsList');
  container.textContent = '';
  const elapsed = calendarElapsedFraction(year, month);
  const usagePct = budget > 0 ? total / budget : 0;

  if (budget > 0) {
    const pacePoints = (usagePct - elapsed) * 100;
    if (pacePoints > 5) addInsight(container, `Usage is ${formatNumber(pacePoints, 0)} percentage points ahead of your target's calendar pace.`, 'warn');
    else if (pacePoints < -5) addInsight(container, `Usage is ${formatNumber(Math.abs(pacePoints), 0)} percentage points behind your target's calendar pace, leaving useful headroom.`, 'good');
    else addInsight(container, 'Usage is broadly aligned with your target burn curve.', 'good');
  } else {
    addInsight(container, 'Set a planning target above zero to enable pacing and overrun analysis.');
  }

  if (isCurrentMonth(year, month) && budget > 0) {
    if (forecast.base > budget) {
      addInsight(container, `Recent completed-day usage projects ${formatNumber(forecast.base)} credits by month end, around ${formatNumber(forecast.base - budget)} over target.`, 'bad');
    } else if (forecast.high > budget) {
      addInsight(container, `The base forecast is within target, but the high end of the recent-rate range reaches ${formatNumber(forecast.high)} credits.`, 'warn');
    } else {
      addInsight(container, `The base forecast is ${formatNumber(forecast.base)} credits, leaving roughly ${formatNumber(budget - forecast.base)} credits against target.`, 'good');
    }

    const crossing = forecastCrossingDay(total, daily, budget, year, month);
    if (crossing?.projected) addInsight(container, `If the recent seven-day pace persists, the target would be crossed around ${dateLabel(year, month, crossing.day)}.`, 'bad');
  }

  const validDays = daily;
  const peak = [...validDays].sort((a, b) => b.credits - a.credits)[0];
  if (peak?.credits > 0 && sevenAvg > 0 && peak.credits > sevenAvg * 1.8) {
    addInsight(container, `${dateLabel(year, month, peak.day)} was a notable spike at ${formatNumber(peak.credits)} credits — ${formatNumber(peak.credits / sevenAvg, 1)}× the recent daily average.`, 'warn');
  }

  const models = modelSummary(items);
  const modelTotal = models.reduce((sum, [, credits]) => sum + credits, 0);
  if (models.length && modelTotal > 0) {
    const [topModel, topCredits] = models[0];
    addInsight(container, `${topModel} is the largest model contributor at ${formatNumber(topCredits / modelTotal * 100, 0)}% of gross AI credits.`);
  }

  const discount = monthlyTotals.grossAmount - monthlyTotals.netAmount;
  if (discount > 0.005) {
    addInsight(container, `GitHub reports ${formatUsd(monthlyTotals.grossAmount)} gross equivalent usage and ${formatUsd(monthlyTotals.netAmount)} net billed amount, a ${formatUsd(discount)} difference.`);
  }

  if (scope === 'organization') {
    addInsight(container, `Organisation mode filters ${org}'s AI-credit billing usage to ${state.user.login}; access depends on your organisation billing permissions.`);
  } else {
    addInsight(container, 'Personal mode excludes Copilot usage paid by an organisation or enterprise, by design of GitHub’s billing API.');
  }
}

function render(data) {
  const { year, month, budget, monthly, daily, dailyFailures, scope, org } = data;
  const items = monthly.usageItems || [];
  const monthlyTotals = aggregate(items);
  const total = monthlyTotals.credits;
  const validDaily = daily.filter((d) => !d.failed);
  const forecast = forecastUsage(total, validDaily, year, month);
  const sevenAvg = trailingAverage(validDaily, year, month, 7);
  const totalDays = daysInMonth(year, month);
  const today = new Date().getUTCDate();
  const remainingCalendarDays = isCurrentMonth(year, month) ? Math.max(totalDays - today + 1, 1) : 0;
  const remaining = Math.max(budget - total, 0);
  const safeDailyPace = remainingCalendarDays > 0 ? remaining / remainingCalendarDays : remaining;
  const status = budgetStatus(total, budget, forecast, year, month);
  const validDays = validDaily;
  const peak = [...validDays].sort((a, b) => b.credits - a.credits)[0] || { day: 0, credits: 0 };
  const todayRow = isCurrentMonth(year, month) ? daily.find((d) => d.day === today) : null;
  const elapsed = calendarElapsedFraction(year, month);

  el('dashboardTitle').textContent = state.demo ? 'Copilot AI credits · demo' : `${state.user.login}'s Copilot AI credits`;
  el('usagePeriod').textContent = monthLabel(year, month);
  el('creditsUsed').textContent = formatNumber(total);
  el('creditsCost').textContent = `${formatUsd(monthlyTotals.grossAmount)} gross equivalent`;

  const pct = budget > 0 ? total / budget * 100 : 0;
  el('budgetProgress').style.width = `${Math.min(100, pct)}%`;
  el('budgetProgress').style.background = pct > 100 ? 'var(--bad)' : pct > 85 ? 'var(--warn)' : 'var(--accent)';
  el('calendarMarker').style.left = `${Math.min(100, elapsed * 100)}%`;
  el('calendarMarker').classList.toggle('hidden', budget <= 0);
  el('budgetUsedText').textContent = budget > 0 ? `${formatNumber(pct, 0)}% of ${formatNumber(budget)} credits` : 'No planning target set';
  el('budgetRemainingText').textContent = budget > 0 ? (total > budget ? `${formatNumber(total - budget)} over` : `${formatNumber(budget - total)} left`) : '';

  const statusChip = el('budgetStatusChip');
  statusChip.textContent = status.label;
  statusChip.className = `status-chip ${status.key === 'none' ? 'neutral' : status.key}`;

  el('forecastCredits').textContent = formatNumber(forecast.base);
  el('forecastCredits').className = `metric-number ${statusClass(status.key)}`;
  el('forecastRange').textContent = isCurrentMonth(year, month)
    ? `${formatNumber(forecast.low)}–${formatNumber(forecast.high)} recent-rate range`
    : 'Final month total';
  el('forecastConfidence').textContent = forecast.confidence;
  el('forecastDelta').textContent = budget > 0
    ? (forecast.base > budget ? `${formatNumber(forecast.base - budget)} credits above target` : `${formatNumber(budget - forecast.base)} credits below target`)
    : 'Set a target to compare';

  el('paceStatus').textContent = status.label;
  el('paceStatus').className = `metric-number ${statusClass(status.key)}`;
  if (budget <= 0) {
    el('paceDetail').textContent = 'Set a planning target to measure pace.';
  } else if (isCurrentMonth(year, month)) {
    const expected = budget * elapsed;
    const diff = total - expected;
    el('paceDetail').textContent = `${formatNumber(Math.abs(diff))} credits ${diff >= 0 ? 'ahead of' : 'behind'} calendar pace.`;
  } else {
    el('paceDetail').textContent = total <= budget ? `${formatNumber(budget - total)} credits remained.` : `${formatNumber(total - budget)} credits over target.`;
  }

  el('dailyHeadroom').textContent = budget > 0 ? formatNumber(safeDailyPace) : '—';
  el('dailyHeadroomDetail').textContent = budget > 0
    ? (isCurrentMonth(year, month) ? `average credits/day across ${remainingCalendarDays} calendar days including today` : 'unused credits at month end')
    : 'Set a target to calculate';

  el('todayUsage').textContent = todayRow && !todayRow.failed ? formatNumber(todayRow.credits) : '—';
  el('sevenDayAvg').textContent = formatNumber(sevenAvg);
  el('peakDay').textContent = formatNumber(peak.credits);
  el('peakDayDate').textContent = peak.day ? dateLabel(year, month, peak.day) : 'no usage';
  el('netBilled').textContent = formatUsd(monthlyTotals.netAmount);
  el('discountText').textContent = monthlyTotals.discountAmount > 0
    ? `${formatUsd(monthlyTotals.discountAmount)} API-reported discount`
    : 'no API-reported discount';

  if (state.chartView === 'cumulative') renderCumulativeChart(daily, budget, forecast, year, month);
  else renderDailyChart(daily, budget, year, month);
  if (dailyFailures.length) el('chartSubtitle').textContent += ' Daily detail is partial.';
  renderModelBreakdown(items);
  renderSkuTable(items);
  renderInsights({ total, forecast, budget, sevenAvg, daily: validDaily, monthlyTotals, items, year, month, scope, org });

  const rate = state.rateLimit ? `${state.rateLimit.remaining}/${state.rateLimit.limit} API requests remaining` : 'rate limit unavailable';
  el('apiMetadata').textContent = state.demo
    ? 'Demo data is generated locally; no GitHub API requests are made.'
    : `${state.apiCalls} API requests on the last refresh; ${rate}. ${dailyFailures.length ? `${dailyFailures.length} daily detail request(s) failed, while the monthly total remained authoritative.` : 'All daily detail requests succeeded.'}`;
  exportButton.disabled = false;
}

function updateLastUpdated(data) {
  if (state.demo) {
    el('lastUpdated').textContent = `Synthetic data for ${monthLabel(data.year, data.month)} · no GitHub requests made.`;
  } else {
    el('lastUpdated').textContent = `Updated from GitHub ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date())} · ${monthLabel(data.year, data.month)} · UTC billing month.`;
  }
}

function friendlyError(error) {
  const scope = scopeSelect.value;
  if (error.name === 'AbortError') return 'The previous refresh was cancelled.';
  if (error.status === 400) return 'GitHub rejected the billing query. Check the selected month and billing source.';
  if (error.status === 401) return 'Authentication failed. Check that the token is valid and has not expired.';
  if (error.status === 403 && scope === 'personal') return 'GitHub denied access to personal billing usage. Use a fine-grained token with Plan: Read-only. If your Copilot seat is billed by a company, switch to Organisation mode.';
  if (error.status === 403 && scope === 'organization') return 'GitHub denied access to organisation billing usage. The token must be authorised for this organisation and have the required billing/administration read access.';
  if (error.status === 404 && scope === 'organization') return 'GitHub could not find that organisation billing endpoint. Check the organisation slug and your access to it.';
  if (error.status === 429) return 'GitHub rate-limited the request. Try again after the rate limit resets.';
  if ([500, 502, 503, 504].includes(error.status)) return 'GitHub’s billing API is temporarily unavailable. The app retried once; try refreshing again later.';
  return error.message || 'Something went wrong while loading usage.';
}

async function refresh() {
  hideMessage(message);
  writeSettings();
  setBusy(true, state.demo ? 'Generating…' : 'Loading monthly usage…');
  try {
    const data = state.demo ? generateDemoData() : await fetchUsage();
    state.lastData = data;
    state.dataContextKey = currentContextKey();
    render(data);
    updateLastUpdated(data);
    markDataDirty();
    if (data.dailyFailures.length) {
      showMessage(message, `Monthly usage loaded, but ${data.dailyFailures.length} daily detail request(s) failed. Totals are still valid; forecast detail may be less reliable.`, 'warning');
    } else if (state.demo) {
      showMessage(message, 'Demo mode uses synthetic local data. Connect a GitHub token when you are ready to load real usage.', 'success');
    } else {
      showMessage(message, `Updated ${monthLabel(data.year, data.month)} usage from GitHub.`, 'success');
    }
  } catch (error) {
    if (error.name !== 'AbortError') showMessage(message, friendlyError(error), 'error');
  } finally {
    setBusy(false);
  }
}

function rerenderBudgetOnly() {
  writeSettings();
  syncPreset();
  if (!state.lastData || currentContextKey() !== state.dataContextKey) return;
  state.lastData = { ...state.lastData, budget: Math.max(0, Number(budgetInput.value) || 0) };
  render(state.lastData);
}

function csvEscape(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function exportCsv() {
  if (!state.lastData) return;
  const { year, month, daily, budget, scope, org } = state.lastData;
  const rows = [
    ['date', 'credits', 'gross_amount_usd', 'net_amount_usd', 'planning_target_credits', 'scope', 'account', 'daily_detail_status'],
    ...daily.map((d) => [
      `${year}-${String(month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`,
      d.credits,
      d.grossAmount,
      d.netAmount,
      budget,
      scope,
      scope === 'organization' ? org : state.user.login,
      d.failed ? 'unavailable' : 'ok',
    ]),
  ];
  const csv = rows.map((row) => row.map(csvEscape).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `copilot-ai-credits-${year}-${String(month).padStart(2, '0')}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

connectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  hideMessage(connectMessage);
  const button = connectForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Connecting…';
  try {
    await connect(tokenInput.value);
    await refresh();
  } catch (error) {
    state.token = '';
    state.user = null;
    showMessage(connectMessage, friendlyError(error), 'error');
  } finally {
    button.disabled = false;
    button.textContent = 'Connect to GitHub';
  }
});

toggleTokenButton.addEventListener('click', () => {
  const showing = tokenInput.type === 'text';
  tokenInput.type = showing ? 'password' : 'text';
  toggleTokenButton.textContent = showing ? 'Show' : 'Hide';
  toggleTokenButton.setAttribute('aria-label', showing ? 'Show token' : 'Hide token');
});

demoButton.addEventListener('click', async () => {
  hideMessage(connectMessage);
  state.token = '';
  state.demo = true;
  state.user = { login: 'demo-user', avatar_url: '' };
  setIdentity(state.user, true);
  showDashboard();
  await refresh();
});

disconnectButton.addEventListener('click', disconnect);
themeButton.addEventListener('click', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
refreshButton.addEventListener('click', refresh);
exportButton.addEventListener('click', exportCsv);

scopeSelect.addEventListener('change', () => { syncScopeUi(); writeSettings(); markDataDirty(); });
orgInput.addEventListener('input', () => { writeSettings(); markDataDirty(); });
monthInput.addEventListener('change', () => { writeSettings(); markDataDirty(); });
budgetInput.addEventListener('input', rerenderBudgetOnly);
presetSelect.addEventListener('change', () => {
  if (presetSelect.value !== 'custom') {
    budgetInput.value = presetSelect.value;
    rerenderBudgetOnly();
  }
});

dailyViewButton.addEventListener('click', () => {
  state.chartView = 'daily';
  syncChartButtons();
  writeSettings();
  if (state.lastData) render(state.lastData);
});

cumulativeViewButton.addEventListener('click', () => {
  state.chartView = 'cumulative';
  syncChartButtons();
  writeSettings();
  if (state.lastData) render(state.lastData);
});

loadSettings();
