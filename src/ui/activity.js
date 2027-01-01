// Activity: the finished work, newest first, grouped by day. Counts and timings only.
import { h, swap, api, act, num, dur, cap, kindWord, nameNode, TOKENS_HINT, plainBrain, loadFailed, plural } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { keptPath, onKept, openPicture } from './picture-keep.js';

const PAGE = 50;           // rows read at first, and by each press of "Show older"
let root, live, body, rows = null, error = '', timer = 0, turn = 0;
let info = { total: 0, days: {}, people: [] };      // how many there are in all and on each day, also of what is not read yet
const filter = { find: '', result: '', user: '' }, els = {};

export function init(el, l) {
  root = el; live = l;
  onKept(() => { if (rows) render(); });
  body = h('div', { class: 'panel flush' });
  const refresh = h('button', { type: 'button', class: 'btn small', onclick: e => act(e.currentTarget, load) }, icon('refresh', 15), h('span', { text: 'Refresh' }));
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Activity' }),
      h('p', { class: 'lead', text: 'What Atlas has done, newest first. Only counts and times stand here, never what was asked or answered.' }), refresh),
    filters(), body);
  // A job just finished: refresh soon if this screen is showing.
  live.on('finished', () => { if (!root.hidden) { clearTimeout(timer); timer = setTimeout(load, 600); } });
}

export function show() { if (!rows) render(); load(); }

/** The box to search in and the two choices. They stay the same while the list is drawn again. */
function filters() {
  els.find = h('input', { type: 'search', id: 'act-find', 'data-key': 'act-find', placeholder: 'Search', 'aria-label': 'Search the activity', autocomplete: 'off', spellcheck: 'false' });
  els.find.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { filter.find = els.find.value.trim(); again(); }, 250); });
  const choice = (to, word) => h('button', { type: 'button', class: `seg-btn${to ? '' : ' on'}`, 'aria-pressed': to ? 'false' : 'true', 'data-key': 'act-' + (to || 'all'), text: word, onclick: e => {
    filter.result = to;
    for (const b of els.result.children) { const on = b === e.currentTarget; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    again();
  } });
  els.result = h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'Result' }, choice('', 'Everything'), choice('failed', 'Failed'));
  els.who = h('select', { id: 'act-who', 'data-key': 'act-who', 'aria-label': 'Who', hidden: true, onchange: () => { filter.user = els.who.value; again(); } });
  return h('div', { class: 'row wrap act-filters' }, els.find, els.result, els.who);
}
/** Starts again at the newest row that fits what was chosen. */
function again() { rows = null; load(true); }
function drawWho() {
  const now = JSON.stringify(info.people);
  els.who.hidden = info.people.length < 2 && !filter.user;
  if (els.who.dataset.now === now) return;
  els.who.dataset.now = now;
  swap(els.who, h('option', { value: '', text: 'Everyone' }), info.people.map(p => h('option', { value: p.id, translate: 'no', text: p.name })));
  els.who.value = filter.user;
}

const read = before => api(`/api/activity?${new URLSearchParams({ counts: '1', limit: PAGE, ...filter, ...(before ? { before } : {}) })}`);
/** The newest rows with the older ones that were read before below them. Older ones that no longer join up, or were deleted, go. */
export function joined(fresh, had, total) {
  const last = fresh.at(-1), known = new Set(fresh.map(r => r.jobId));
  if (!had?.length || !last || !had.some(r => known.has(r.jobId))) return fresh;
  const all = [...fresh, ...had.filter(r => !known.has(r.jobId) && (r.at < last.at || (r.at === last.at && r.jobId < last.jobId)))];
  return all.length > total ? fresh : all;
}
async function load(anew = false) {
  const mine = ++turn;
  if (anew) body.setAttribute('aria-busy', 'true');
  try {
    const out = await read();
    if (mine !== turn) return;
    rows = joined(out.rows, rows, out.total); info = out; error = '';
  } catch (e) { if (mine !== turn) return; error = e.message; }
  body.removeAttribute('aria-busy');
  render();
}
async function older() {
  const last = rows.at(-1), mine = ++turn, out = await read(`${last.at}:${last.jobId}`);
  if (mine !== turn) return;
  rows = [...rows, ...out.rows]; info = out;
  render();
}

// Word, colour and sign for each result. Stopped is the Stop sign in a quiet colour: it is not a fault.
const RESULT = { ok: ['Done', 'go', 'check'], failed: ['Failed', 'stop', 'cross'], stopped: ['Stopped', 'grey', 'held'] };

const timeOf = at => new Date(Number(at)).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
function dayOf(at) {
  const d = new Date(Number(at)), today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today';
  const y = new Date(today); y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}
const dayKey = at => { const d = new Date(Number(at)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function render() {
  drawWho();
  if (error) { swap(body, loadFailed(error, load, 'pad')); return; }
  if (!rows) { swap(body, h('p', { class: 'muted pad', text: 'Loading...' })); return; }
  if (!rows.length) { swap(body, h('p', { class: 'empty pad', role: 'status', text: filter.find || filter.result || filter.user ? 'Nothing found.' : 'Nothing has been done yet.' })); return; }
  const spaces = new Set(rows.map(r => r.space || 'dashboard'));
  const rigs = new Set(rows.map(r => r.rig).filter(Boolean));
  const showSpace = !(spaces.size === 1 && spaces.has('dashboard'));
  const here = live?.state?.app?.rig || '';
  // Work the pool sent away says so beside the brain, so the Computer column is only for anything else.
  const showRig = rigs.size > 1 && !here;
  const places = new Set(rows.map(r => r.place).filter(Boolean));
  const showPlace = places.size > 1;
  // Columns: [heading, class, cell(r)]. "wide" columns fold away in a narrow window.
  const cols = [
    ['Time', 'nowrap when', r => timeOf(r.at)],
    ['Result', 'result-cell', r => { const [w, tone, ico] = RESULT[r.result] || [r.result || '', 'grey', null]; return [h('span', { class: `result ${tone}` }, ico ? icon(ico, 12) : null, w), r.detail ? h('div', { class: `small muted ${r.result === 'failed' ? 'why-failed' : 'narrow-only'}`, text: r.detail }) : null]; }],
    ['Who', '', r => r.who],
    showSpace ? ['Space', '', r => cap(r.space)] : null,
    ['Kind', '', r => {
      // A finished picture or video can be opened from its row, and says so when a copy was kept.
      if ((r.kind !== 'image' && r.kind !== 'video') || r.result !== 'ok' || !r.jobId || (r.space || 'dashboard') !== 'dashboard') return kindWord(r.kind);
      const see = h('button', { type: 'button', class: 'linkish', 'data-key': 'activity-picture-' + r.jobId, text: 'See it' });
      see.addEventListener('click', () => openPicture(r.jobId, `Made ${timeOf(r.at)} with ${r.brain}.`, Number(r.at), r.kind));
      return [kindWord(r.kind), ' ', see, keptPath(r.jobId) ? h('span', { class: 'pill go kept-mark' }, icon('check', 12), 'Kept') : null];
    }],
    ['Brain', 'name-cell', r => [nameNode(r.rig && here && r.rig !== here ? plainBrain(r.brain, r.rig) : r.brain), r.rig && here && r.rig !== here ? h('div', { class: 'ran-on' }, icon('server', 13), h('span', { text: `Ran on ${r.rig}` })) : null]],
    showPlace ? ['Where it ran', '', r => r.place] : null,
    showRig ? ['Computer', '', r => r.rig] : null,
    ['Tokens in / out', 'num wide nowrap detail-only', r => (r.kind !== 'text' ? '' : `${num(r.tokensIn)} / ${num(r.tokensOut)}`)],
    ['Pictures', 'num wide detail-only', r => (r.pictures ? num(r.pictures) : '')],
    ['Waited', 'num nowrap detail-only', r => dur(r.waitMs)],
    ['Took', 'num nowrap', r => dur(r.runMs)],
    ['Detail', 'detail wide detail-only', r => r.detail || ''],
  ].filter(Boolean);

  // Rows under a heading for each day, with how many there are of that day in all.
  const lines = [];
  let day = '';
  for (const r of rows) {
    const d = dayOf(r.at);
    if (d !== day) {
      day = d;
      lines.push(h('tr', { class: 'day-row' }, h('th', { colspan: cols.length, scope: 'colgroup' }, d, h('span', { class: 'day-count', text: plural(info.days[dayKey(r.at)] || 1, 'request') }))));
    }
    lines.push(h('tr', {}, cols.map(([, c, f]) => h('td', { class: c }, f(r)))));
  }
  const more = h('button', { type: 'button', class: 'btn small', 'data-key': 'activity-more', text: 'Show older' });
  more.addEventListener('click', () => act(more, older));

  swap(body,
    h('p', { class: 'muted small pad-tight' }, showPlace ? '' : `Everything here ran ${[...places][0] || 'on this PC'}. `, h('span', { class: 'detail-only', text: TOKENS_HINT })),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table activity' },
      h('thead', {}, h('tr', {}, cols.map(([t, c]) => h('th', { scope: 'col', class: c.replace('name-cell', '').replace('result-cell', '').replace('detail ', ''), text: t })))),
      h('tbody', {}, lines))),
    h('div', { class: 'more-row' },
      h('span', { text: `Showing ${num(rows.length)} of ${num(info.total)}` }),
      rows.length < info.total ? more : null));
}
