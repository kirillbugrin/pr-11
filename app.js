'use strict';

const TEST_LOGS = [
  '[2026-12-03 09:14:02] INFO 192.168.1.15 GET /api/users 200 34ms "User list loaded"',
  '[2026-12-03 09:14:18] WARN 10.0.0.42 POST /api/login?token=abc987xyz 401 120ms "Invalid password for admin@site.ru"',
  '[2026-12-03 09:15:01] ERROR 192.168.1.15 GET /api/orders/99 500 845ms "Database timeout"',
  '--- server worker restarted manually ---',
  '[2026-12-03 09:15:33] INFO 172.16.0.8 POST /api/orders 201 62ms "Order created by user@mail.ru"',
  '[2026-12-03 09:16:10] WARN 192.168.1.15 DELETE /api/users/5 403 18ms "Access denied"',
  '[2026-12-03 09:16:45] INFO 10.0.0.42 GET /api/products?api_key=SECRET_KEY_42 200 29ms "Catalog fetched"',
  '[2026-12-03 09:17:02] ERROR 192.168.1.15 GET /api/payments 502 1520ms "Upstream gateway error"',
  'BROKEN LINE WITHOUT FORMAT',
  '[2026-12-03 09:17:40] INFO 172.16.0.8 GET /api/health 200 5ms "OK"',
  '[2026-12-03 09:18:11] WARN 85.140.12.99 GET /admin 404 11ms "Route not found"',
  '[2026-12-03 09:18:55] ERROR 10.0.0.42 POST /api/export 500 910ms "Out of memory"',
].join('\n');

const LOG_REGEX = /^\[(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]\s+(?<level>INFO|WARN|ERROR)\s+(?<ip>\d{1,3}(?:\.\d{1,3}){3})\s+(?<method>GET|POST|PUT|PATCH|DELETE)\s+(?<path>\S+)\s+(?<status>\d{3})\s+(?<duration>\d+)ms\s+"(?<message>[^"]*)"\s*$/gm;

function parseLogs(rawText) {
  const records = [];

  const allLines = rawText
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  const totalLines = allLines.length;

  for (const match of rawText.matchAll(LOG_REGEX)) {
    const g = match.groups;
    records.push({
      timestamp: g.timestamp,
      level: g.level,
      ip: g.ip,
      method: g.method,
      path: g.path,
      status: Number(g.status),
      duration: Number(g.duration),
      message: g.message,
    });
  }

  const unrecognized = totalLines - records.length;
  return { records, totalLines, unrecognized };
}

function computeStats(records, totalLines, unrecognized) {
  const total = records.length;
  const errors4xx5xx = records.filter((r) => r.status >= 400).length;
  const errorShare = total === 0 ? 0 : (errors4xx5xx / total) * 100;

  const durations = records.map((r) => r.duration);
  const avgDuration =
    durations.length === 0
      ? 0
      : durations.reduce((s, d) => s + d, 0) / durations.length;
  const maxDuration = durations.length === 0 ? 0 : Math.max(...durations);

  const ipCounts = new Map();
  for (const r of records) {
    ipCounts.set(r.ip, (ipCounts.get(r.ip) || 0) + 1);
  }
  const topIps = [...ipCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  const count4xx = records.filter((r) => r.status >= 400 && r.status < 500).length;
  const count5xx = records.filter((r) => r.status >= 500).length;

  return {
    totalLines,
    recognized: total,
    unrecognized,
    totalRequests: total,
    errors4xx5xx,
    errorShare,
    avgDuration,
    maxDuration,
    topIps,
    count4xx,
    count5xx,
  };
}

const SECRET_KEYS = '(?:token|api_key|password)';

function anonymizeLogs(rawText) {
  return rawText
    .replace(
      /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}\b/g,
      '$1.$2.$3.xxx'
    )
    .replace(
      new RegExp(`(${SECRET_KEYS}=)[^&\\s"']+`, 'gi'),
      '$1***'
    )
    .replace(
      /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g,
      '$1***@$2'
    );
}

const tbody = document.querySelector('#logsTable tbody');
const visibleCountEl = document.getElementById('visibleCount');

function renderTable(records) {
  tbody.replaceChildren();
  visibleCountEl.textContent = `(показано: ${records.length})`;

  if (records.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'empty';
    td.textContent = 'Нет записей, удовлетворяющих фильтрам';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  const frag = document.createDocumentFragment();

  records.forEach((r, idx) => {
    const tr = document.createElement('tr');
    tr.classList.add(`level-${r.level.toLowerCase()}`);

    const cells = [
      String(idx + 1),
      r.timestamp,
      null,
      r.ip,
      r.method,
      r.path,
      String(r.status),
      String(r.duration),
      r.message,
    ];

    cells.forEach((value, colIndex) => {
      const td = document.createElement('td');

      if (colIndex === 2) {
        const badge = document.createElement('span');
        badge.className = `badge ${r.level}`;
        badge.textContent = r.level;
        td.appendChild(badge);
      } else if (colIndex === 5) {
        td.className = 'path';
        td.textContent = value;
      } else if (colIndex === 6) {
        const statusClass =
          r.status >= 500 ? 'status-5xx'
          : r.status >= 400 ? 'status-4xx'
          : 'status-2xx';
        td.classList.add(statusClass);
        td.textContent = value;
      } else if (colIndex === 8) {
        td.className = 'msg';
        td.textContent = value;
      } else {
        td.textContent = value;
      }

      tr.appendChild(td);
    });

    frag.appendChild(tr);
  });

  tbody.appendChild(frag);
}

const statsEl = document.getElementById('stats');

function statCard(label, value, sub) {
  const card = document.createElement('div');
  card.className = 'stat-card';

  const l = document.createElement('div');
  l.className = 'label';
  l.textContent = label;

  const v = document.createElement('div');
  v.className = 'value';
  v.textContent = value;

  card.append(l, v);

  if (sub) {
    const s = document.createElement('div');
    s.className = 'sub';
    s.textContent = sub;
    card.appendChild(s);
  }
  return card;
}

function renderStats(stats) {
  statsEl.replaceChildren();

  const topIpText =
    stats.topIps.length === 0
      ? '—'
      : stats.topIps.map(([ip, n]) => `${ip} — ${n}`).join('\n');

  const cards = [
    statCard('Всего строк в тексте', String(stats.totalLines)),
    statCard(
      'Распознано / не распознано',
      `${stats.recognized} / ${stats.unrecognized}`
    ),
    statCard(
      'Запросов / доля ошибок (>=400)',
      `${stats.totalRequests}`,
      `${stats.errorShare.toFixed(1)}%  (4xx: ${stats.count4xx}, 5xx: ${stats.count5xx})`
    ),
    statCard(
      'Среднее / максимальное время',
      `${stats.avgDuration.toFixed(1)} ms`,
      `max: ${stats.maxDuration} ms`
    ),
    statCard('Топ-3 IP', '', topIpText),
  ];

  cards.forEach((c) => statsEl.appendChild(c));
}

const filterLevelEl = document.getElementById('filterLevel');
const filterStatusEl = document.getElementById('filterStatus');
const filterSearchEl = document.getElementById('filterSearch');

let parsedRecords = [];

function matchesStatusClass(status, statusClass) {
  if (statusClass === 'ALL') return true;
  if (statusClass === '2xx') return status >= 200 && status < 300;
  if (statusClass === '4xx') return status >= 400 && status < 500;
  if (statusClass === '5xx') return status >= 500;
  return true;
}

function applyFilters() {
  const level = filterLevelEl.value;
  const statusClass = filterStatusEl.value;
  const query = filterSearchEl.value.trim().toLowerCase();

  const filtered = parsedRecords.filter((r) => {
    if (level !== 'ALL' && r.level !== level) return false;
    if (!matchesStatusClass(r.status, statusClass)) return false;
    if (query) {
      const haystack = `${r.ip} ${r.path} ${r.message}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  renderTable(filtered);
}

[filterLevelEl, filterStatusEl, filterSearchEl].forEach((el) => {
  el.addEventListener('input', applyFilters);
  el.addEventListener('change', applyFilters);
});

const rawLogsEl = document.getElementById('rawLogs');
const statsPanel = document.getElementById('statsPanel');
const filtersPanel = document.getElementById('filtersPanel');
const tablePanel = document.getElementById('tablePanel');
const anonymPanel = document.getElementById('anonymPanel');
const anonymizedEl = document.getElementById('anonymized');
const copyStatusEl = document.getElementById('copyStatus');

document.getElementById('btnTest').addEventListener('click', () => {
  rawLogsEl.value = TEST_LOGS;
  rawLogsEl.focus();
});

document.getElementById('btnParse').addEventListener('click', () => {
  const { records, totalLines, unrecognized } = parseLogs(rawLogsEl.value);
  parsedRecords = records;

  const stats = computeStats(records, totalLines, unrecognized);
  renderStats(stats);

  statsPanel.hidden = false;
  filtersPanel.hidden = false;
  tablePanel.hidden = false;

  filterLevelEl.value = 'ALL';
  filterStatusEl.value = 'ALL';
  filterSearchEl.value = '';

  applyFilters();
});

document.getElementById('btnAnonymize').addEventListener('click', () => {
  const anonymized = anonymizeLogs(rawLogsEl.value);
  anonymizedEl.textContent = anonymized;
  anonymPanel.hidden = false;
  copyStatusEl.textContent = '';
});

document.getElementById('btnCopy').addEventListener('click', async () => {
  const text = anonymizedEl.textContent;
  try {
    await navigator.clipboard.writeText(text);
    copyStatusEl.textContent = 'Скопировано';
  } catch (err) {
    copyStatusEl.textContent = 'Не удалось скопировать (нет доступа к clipboard)';
  }
  setTimeout(() => {
    if (copyStatusEl.textContent === 'Скопировано') {
      copyStatusEl.textContent = '';
    }
  }, 2000);
});