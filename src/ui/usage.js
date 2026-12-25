// Usage: who and what used the machine, over time, with totals.
import { h, s, swap, api, num, dur, nameNode, TOKENS_HINT } from './util.js';
import { locale } from './words.js';

let root, chartEl, tableEl, tabsEl, rangeEl, rigNote;
let by = 'user', days = 7, data = null, error = '', drawnAt = 0;

const TABS = [['user', 'By person'], ['brain', 'By brain'], ['rig', 'By computer']];
const RANGES = [[1, '24 hours'], [7, '7 days'], [30, '30 days']];
const KEY_HEAD = { user: 'Person', brain: 'Brain', rig: 'Computer' };

export function init(el) {
  root = el;
  tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Group usage' });
  rangeEl = h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'Time range' });
  chartEl = h('div', { class: 'panel chart-card', id: 'usage-panel', role: 'tabpanel' });
  tableEl = h('div', { class: 'panel flush usage-table' });
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Usage' }), h('p', { class: 'lead', text: 'Who used Atlas, which brains they used, and how much, over time. A job is one question answered or one picture or video made.' })),
    h('div', { class: 'row wrap between usage-controls' }, tabsEl, rangeEl),
    rigNote = h('p', { class: 'hint', hidden: true, text: 'The computer that did the work. Work that the pool sent to another PC is counted under that PC\'s name.' }),
    h('div', { class: 'usage-grid' }, chartEl, tableEl));
  renderControls();
  // Draw again when the window changes width, so the chart always fits its card.
  let t = 0;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => { if (!root.hidden && data && chartEl.clientWidth !== drawnAt) render(); }, 150); });
}

export function show() { load(); }

function renderControls() {
  if (rigNote) rigNote.hidden = by !== 'rig';
  swap(tabsEl, TABS.map(([k, label]) => h('button', {
    type: 'button', role: 'tab', class: `tab${by === k ? ' on' : ''}`, 'aria-selected': by === k ? 'true' : 'false',
    'aria-controls': 'usage-panel', 'data-key': 'tab-' + k, onclick: () => { by = k; renderControls(); load(); }, text: label,
  })));
  swap(rangeEl, RANGES.map(([d, label]) => h('button', {
    type: 'button', class: `seg-btn${days === d ? ' on' : ''}`, 'aria-pressed': days === d ? 'true' : 'false',
    'data-key': 'range-' + d, onclick: () => { days = d; renderControls(); load(); }, text: label,
  })));
}

async function load() {
  try { data = await api(`/api/usage?by=${by}&days=${days}`); error = ''; } catch (e) { error = e.message; data = null; }
  render();
}

// The chart colours are the data palette (--data-1 to --data-8), so they follow Night and Day.
// They are never a switch colour and never brass. Every second series also carries a hatch,
// so two neighbours differ by more than colour.
const COLORS = [1, 2, 3, 4, 5, 6, 7, 8].map(n => `var(--data-${n})`);

// Even steps for the side scale: 1, 2, 5, 10, 20, 25, 50, 100 and so on, with four to six lines.
function niceStep(max) {
  for (let p = 1; ; p *= 10) for (const m of [1, 2, 2.5, 5]) { const st = m * p; if (Number.isInteger(st) && max / st <= 5) return st; }
}

const pad = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function buckets(unit, nDays) {
  const out = [];
  const now = new Date();
  if (unit === 'hour') {
    const start = new Date(now.getTime() - 23 * 3600_000);
    for (let i = 0; i < 24; i++) {
      const d = new Date(start.getTime() + i * 3600_000);
      out.push({ key: `${dayKey(d)} ${pad(d.getHours())}:00`, label: `${pad(d.getHours())}:00`, show: i % 3 === 0 || i === 23 });
    }
  } else {
    for (let i = nDays - 1; i >= 0; i--) {
      const d = new Date(now); d.setDate(now.getDate() - i);
      const label = nDays <= 7 ? d.toLocaleDateString(locale(), { weekday: 'short' }) : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
      out.push({ key: dayKey(d), label, show: nDays <= 7 || i % 5 === 0 || i === 0 });
    }
  }
  return out;
}

function labelFor(key, unit, nDays) {
  if (unit === 'hour') return key.slice(11, 16);
  const d = new Date(key + 'T12:00:00');
  return nDays <= 7 ? d.toLocaleDateString(locale(), { weekday: 'short' }) : d.toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
}

function render() {
  if (error) { swap(chartEl, h('p', { class: 'note bad', text: error })); swap(tableEl); return; }
  if (!data) { swap(chartEl, h('p', { class: 'muted', text: 'Loading...' })); return; }
  const keys = data.totals.map(t => t.key);
  const color = k => COLORS[keys.indexOf(k) % COLORS.length];
  const veiled = k => keys.indexOf(k) % 2 === 1;
  const sw = k => h('i', { class: `sw${veiled(k) ? ' veil' : ''}`, style: { backgroundColor: color(k) } });
  const bs = buckets(data.unit, data.days);
  const known = new Set(bs.map(b => b.key));
  for (const r of data.rows) if (!known.has(r.bucket)) { known.add(r.bucket); bs.push({ key: r.bucket, label: labelFor(r.bucket, data.unit, data.days), show: true }); }
  bs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byBucket = new Map(bs.map(b => [b.key, new Map()]));
  for (const r of data.rows) { const m = byBucket.get(r.bucket); if (m) m.set(r.key, (m.get(r.key) || 0) + r.jobs); }
  const max = Math.max(1, ...[...byBucket.values()].map(m => [...m.values()].reduce((a, b) => a + b, 0)));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;

  // The chart is drawn at the real width of its card, so its lettering is never shrunk.
  const W = Math.max(280, Math.min(1560, Math.round(chartEl.clientWidth - 38) || 900)), H = W < 520 ? 220 : 280, L = 38, R = 6, T = 12, B = 32;
  drawnAt = chartEl.clientWidth;
  const cw = (W - L - R) / bs.length, bw = Math.max(3, Math.min(48, cw * 0.62));
  const every = Math.max(1, Math.ceil(76 / cw));
  bs.forEach((b, i) => { b.show = (bs.length - 1 - i) % every === 0; });
  const y = v => T + (H - T - B) * (1 - v / top);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Jobs per ${data.unit === 'hour' ? 'hour' : 'day'}, coloured by ${KEY_HEAD[by].toLowerCase()}` });
  svg.append(s('defs', {}, s('pattern', { id: 'usage-veil', width: 5, height: 5, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' },
    s('line', { x1: 0, y1: 0, x2: 0, y2: 5, class: 'veil' }))));
  for (let v = 0; v <= top; v += step) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 0 ? 'axis' : 'grid' }));
    svg.append(s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'tick' }, String(v)));
  }
  bs.forEach((b, i) => {
    const x = L + i * cw + (cw - bw) / 2;
    let acc = 0;
    for (const k of keys) {
      const v = byBucket.get(b.key).get(k) || 0;
      if (!v) continue;
      const y0 = y(acc), y1 = y(acc + v);
      svg.append(s('rect', { x, y: y1, width: bw, height: Math.max(1, y0 - y1 - 1.5), rx: 1.5, style: `fill: ${color(k)}` },
        s('title', {}, `${b.label}: ${k}, ${v} ${v === 1 ? 'job' : 'jobs'}`)));
      if (veiled(k)) svg.append(s('rect', { x, y: y1, width: bw, height: Math.max(1, y0 - y1 - 1.5), rx: 1.5, fill: 'url(#usage-veil)', 'pointer-events': 'none' }));
      acc += v;
    }
    if (b.show) svg.append(s('text', { x: L + i * cw + cw / 2, y: H - 8, 'text-anchor': 'middle', class: 'tick' }, b.label));
  });

  const totalJobs = data.totals.reduce((a, t) => a + t.jobs, 0);
  swap(chartEl,
    h('div', { class: 'panel-head' },
      h('h2', { text: `Jobs per ${data.unit === 'hour' ? 'hour' : 'day'}` }),
      h('span', { class: 'panel-meta', text: `${num(totalJobs)} in ${data.days === 1 ? 'the last 24 hours' : `the last ${data.days} days`}` })),
    totalJobs ? svg : h('p', { class: 'empty', text: 'Nothing was done in this time.' }),
    keys.length ? h('ul', { class: 'legend' }, keys.map(k => h('li', {}, sw(k), k))) : null);

  const cols = [KEY_HEAD[by], 'Jobs', 'Tokens in', 'Tokens out', 'Pictures', 'Time running', 'Time waiting', 'Failed', 'Stopped by you'];
  const DETAIL = new Set(['Tokens in', 'Tokens out', 'Time waiting', 'Failed', 'Stopped by you']);
  const dc = (name, base) => `${base}${DETAIL.has(name) ? ' detail-only' : ''}`.trim();
  swap(tableEl, data.totals.length ? [h('p', { class: 'muted small pad-tight detail-only', text: TOKENS_HINT }), h('div', { class: 'table-wrap' }, h('table', { class: 'table' },
    h('thead', {}, h('tr', {}, cols.map((c, i) => h('th', { scope: 'col', class: dc(c, i ? 'num' : ''), text: c })))),
    h('tbody', {}, data.totals.map(t => h('tr', {},
      h('td', { class: 'name-cell' }, sw(t.key), ' ', by === 'brain' ? nameNode(t.key) : t.key),
      h('td', { class: 'num', text: num(t.jobs) }),
      h('td', { class: 'num detail-only', text: num(t.tokensIn) }),
      h('td', { class: 'num detail-only', text: num(t.tokensOut) }),
      h('td', { class: 'num', text: num(t.pictures) }),
      h('td', { class: 'num', text: dur(t.runMs) }),
      h('td', { class: 'num detail-only', text: dur(t.waitMs) }),
      h('td', { class: 'num detail-only' }, (t.failed ?? t.notOk) > 0 ? h('span', { class: 'result stop', text: num(t.failed ?? t.notOk) }) : '0'),
      h('td', { class: 'num muted detail-only', text: num(t.stopped || 0) }))))))] : null);
}
