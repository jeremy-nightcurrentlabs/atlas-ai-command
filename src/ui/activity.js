// Activity: the finished work, newest first, grouped by day. Counts and timings only.
import { h, swap, api, act, num, dur, cap, kindWord, nameNode, TOKENS_HINT, plainBrain } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { keptPath, onKept, openPicture } from './picture-keep.js';

const PAGE = 25;           // rows shown at first, and added by each press of "Show more"
let root, live, body, rows = null, error = '', timer = 0, shown = PAGE;

export function init(el, l) {
  root = el; live = l;
  onKept(() => { if (rows) render(); });
  body = h('div', { class: 'panel flush' });
  const refresh = h('button', { type: 'button', class: 'btn small', onclick: e => act(e.currentTarget, load) }, icon('refresh', 15), h('span', { text: 'Look again' }));
  root.append(
    h('div', { class: 'page-head' }, h('h1', { text: 'Activity' }),
      h('p', { class: 'lead', text: 'What Atlas has done, newest first. Only counts and times are kept, never what was asked or answered.' }), refresh),
    body);
  // A job just finished: refresh soon if this screen is showing.
  live.on('finished', () => { if (!root.hidden) { clearTimeout(timer); timer = setTimeout(load, 600); } });
}

export function show() { shown = PAGE; load(); }

async function load() {
  try { rows = await api('/api/activity?limit=200'); error = ''; } catch (e) { error = e.message; }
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
  return d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
}

function render() {
  if (error) { swap(body, h('p', { class: 'note bad pad', text: error })); return; }
  if (!rows) { swap(body, h('p', { class: 'muted pad', text: 'Loading...' })); return; }
  if (!rows.length) { swap(body, h('p', { class: 'empty pad', text: 'Nothing has been done yet.' })); return; }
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
    ['Result', 'result-cell', r => { const [w, tone, ico] = RESULT[r.result] || [r.result || '', 'grey', null]; return [h('span', { class: `result ${tone}` }, ico ? icon(ico, 12) : null, w), r.detail ? h('div', { class: 'small muted narrow-only', text: r.detail }) : null]; }],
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

  // Rows under a heading for each day. Only the first rows are drawn until "Show more" is pressed.
  const visible = rows.slice(0, shown);
  const perDay = new Map();
  for (const r of rows) perDay.set(dayOf(r.at), (perDay.get(dayOf(r.at)) || 0) + 1);
  const lines = [];
  let day = '';
  for (const r of visible) {
    const d = dayOf(r.at);
    if (d !== day) {
      day = d;
      lines.push(h('tr', { class: 'day-row' }, h('th', { colspan: cols.length, scope: 'colgroup' }, d, h('span', { class: 'day-count', text: `${perDay.get(d)} ${perDay.get(d) === 1 ? 'job' : 'jobs'}` }))));
    }
    lines.push(h('tr', {}, cols.map(([, c, f]) => h('td', { class: c }, f(r)))));
  }
  const left = rows.length - visible.length;
  const more = h('button', { type: 'button', class: 'btn small', 'data-key': 'activity-more', text: `Show ${Math.min(PAGE, left)} more` });
  more.addEventListener('click', () => { shown += PAGE; render(); });

  swap(body,
    h('p', { class: 'muted small pad-tight' }, showPlace ? '' : `Everything here ran ${[...places][0] || 'on this PC'}. `, h('span', { class: 'detail-only', text: TOKENS_HINT })),
    h('div', { class: 'table-wrap' }, h('table', { class: 'table activity' },
      h('thead', {}, h('tr', {}, cols.map(([t, c]) => h('th', { scope: 'col', class: c.replace('name-cell', '').replace('result-cell', '').replace('detail ', ''), text: t })))),
      h('tbody', {}, lines))),
    h('div', { class: 'more-row' },
      h('span', { text: `Showing ${num(visible.length)} of ${num(rows.length)}` }),
      left > 0 ? more : null));
}
