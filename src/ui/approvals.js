// The question a brain asks before it uses a tool that needs the owner's yes. It is one card, one question at a time.
//
//   - It stands where the work is: at the end of the answer it belongs to, when that conversation is on the screen
//     (see `place`). Anywhere else it is docked in a corner, over the page but not in its way: nothing is dimmed.
//   - Nothing is answered by accident. The buttons wake up a moment after a question appears or moves, and the ones
//     that allow more than this once want a second press when a program or the internet is concerned.
//   - The keyboard stays where it is. Escape never answers: in the docked card it only puts the question aside
//     ("Decide later"), and a line at the top of the screen keeps it in sight.
//   - A card that is there already is left alone while the core sends news, so words marked in it stay marked.
import { h, swap, api, toast, clearToast, who } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { commandSaid } from './command-said.js';
import { isLifted, liftButton } from './guards.js';

/** The four kinds of risk, in the owner's words. */
export const RISK = {
  look: { tag: 'Only looks', line: 'Nothing is changed and nothing leaves this PC.', ico: 'eye' },
  change: { tag: 'Changes something on this PC', line: '', ico: 'pencil' },
  outside: { tag: 'Goes out to the internet', line: 'Read below what is sent or fetched.', ico: 'upload' },
  run: { tag: 'Runs a program on this PC', line: 'A program can do anything you can do. Read the line below with care.', ico: 'terminal' },
};
const SPACE = { dashboard: 'the Try it screen', workspace: 'the Workspace screen', 'home:pc': 'the Home screen', reminder: 'a scheduled request' };
/** Where a request came from, in plain words. */
export const spaceWords = s => SPACE[s] || (s ? String(s) : 'these screens');
const riskOf = risk => (Object.hasOwn(RISK, risk) ? risk : 'change');
export const riskTag = risk => { const k = riskOf(risk), r = RISK[k]; return h('span', { class: `risk-tag ${k}` }, icon(r.ico, 15), h('span', { text: r.tag })); };

const hm = at => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const ARM_MS = 700;          // how long the buttons stay asleep after a question appears or moves
const TWICE_MS = 400;        // a double click is not a second press
const SURE_MS = 4000;        // how long the second press is waited for
let live, banner, said;
let tools = null;            // GET /api/tools, for "always asks"
let shown = null;            // the question the card shows
let shownKey = '';
let host = null;             // the conversation the card stands in; null: docked
let inView = true;           // can the person see the card where it stands?
let wokenBy = 0, sureBy = 0, awakeAt = 0;
let hadKeys = false;         // an answer was just given from inside the card, which put its button to sleep and lost the keyboard
let came = null;             // what had the keyboard before the card got it
let holdUntil = 0;           // after a yes to more than one question the core answers the others: no card flashes up for them
let busy = false;
const places = [];           // the conversations that can hold a card, see place()
const gone = new Set();      // answered here, or found to be no longer waiting
const aside = new Set();     // put aside with "Decide later"

const card = h('section', { class: 'approval-card', role: 'group', 'aria-labelledby': 'approval-title', 'aria-live': 'off' });
const dock = h('div', { class: 'approval-dock', hidden: true });

/**
 * A conversation that can hold a question. find(answerId): the element at the end of that answer, or null when it is
 * not here. follow(card): shows it to a reader who is at the bottom. go(answerId): brings that conversation on the screen.
 */
export function place(p) { places.push(p); }
const answerOf = a => a.answer || a.root || a.jobId || '';
const onScreen = el => !!el?.isConnected && el.getClientRects().length > 0;
/** The conversation on the screen that this question belongs to: { p, slot }, or null. */
function homeOf(a) {
  const id = answerOf(a);
  if (id) for (const p of places) { const slot = p.find(id); if (onScreen(slot)) return { p, slot }; }
  return null;
}

const waiting = () => (live.state?.approvals || []).filter(a => !gone.has(a.id)).sort((a, b) => a.askedAt - b.askedAt);

export function init(l, bannerEl) {
  live = l; banner = bannerEl;
  said = h('p', { class: 'sr-only', role: 'alert' });
  document.body.append(dock, said);
  live.on('state', sync);
  live.on('connection', sync);
  // A column was folded away, or another box was in the way: look again.
  setInterval(() => { if (waiting().length) sync(); }, 1500);
  window.addEventListener('hashchange', () => setTimeout(sync));
  // A press meant for a box that has just closed must not land on the card behind it.
  document.addEventListener('close', () => { if (shown) sleep(); }, true);
  card.addEventListener('focusin', e => { if (e.relatedTarget && !card.contains(e.relatedTarget)) came = e.relatedTarget; });
  card.addEventListener('keydown', e => { if (e.key === 'Escape' && !host && !e.defaultPrevented) { e.preventDefault(); later(); } });
  new ResizeObserver(() => document.documentElement.style.setProperty('--dock-h', dock.hidden ? '0px' : `${dock.offsetHeight}px`)).observe(dock);
}
const watch = new IntersectionObserver(list => {
  const now = list.at(-1), seen = now.intersectionRatio >= 0.15;
  if (seen === inView || !now.target.isConnected) return;
  inView = seen; renderBanner(waiting());
}, { threshold: [0, 0.15, 0.3] });

// The names of the people of this rig, so a question says "Maya" and not an id.
let people = null;
export async function loadPeople() {
  try { people = (await api('/api/people', { noPin: true })).people || null; } catch { /* the id, tidied, is shown instead */ }
}
export function personName(id) {
  const p = people?.find(x => x.id === id);
  if (!p && people && id && id !== 'owner') { people = null; loadPeople(); }      // someone new: ask again, once
  return p?.name || who(id);
}

async function loadTools() {
  if (!people) await loadPeople();
  try { tools = await api('/api/tools', { noPin: true }); } catch { /* the quiet link is simply left out until this is known */ }
  if (shown) draw(waiting());
}

/** Shows what waits, in the right place. Screens call it when a conversation comes or goes. */
export function sync() {
  if (!live) return;
  const list = waiting();
  // Forget ids that are no longer waiting anywhere.
  const ids = new Set((live.state?.approvals || []).map(a => a.id));
  for (const set of [gone, aside]) for (const id of set) if (!ids.has(id)) set.delete(id);

  // What belongs to the conversation in front goes first. The rest is docked, oldest first.
  const here = list.map(a => ({ a, home: homeOf(a) })).find(x => x.home);
  const next = here?.a || list.find(a => !aside.has(a.id));
  if (!next || !live.connected || Date.now() < holdUntil) { takeAway(); renderBanner(list); return; }
  // A box that is open (a PIN, an "are you sure") is finished first. A card that is there stays as it is.
  if (document.querySelector('dialog[open]') && shown?.id !== next.id) { if (shown && !ids.has(shown.id)) takeAway(); renderBanner(list); return; }
  const slot = here?.home.slot || dock, moved = card.parentNode !== slot;
  host = here?.home || null;
  const fresh = shown?.id !== next.id;
  if (moved) { slot.append(card); inView = true; }
  card.classList.toggle('docked', !host);
  draw(list, next, fresh || moved);
  fit();
  if (moved || fresh) {
    dock.hidden = !!host;
    document.documentElement.classList.toggle('asking', !host);
    if (!host) keepClear();
    clearToast();      // an old message must not sit over a new question
    // A reader at the end of the conversation keeps seeing its end. Anyone else is told by the line at the top.
    host?.p.follow(card);
  }
  renderBanner(list);
}

/**
 * In a conversation that is lower than the card, the answers stay in sight at its lower edge while the rest is read.
 * Only when what would be done can be read whole above them: nobody should say yes to words that are covered.
 */
function fit() {
  const all = card.querySelector('.approval-detail');
  if (all) all.nextElementSibling.hidden = all.scrollHeight <= all.clientHeight + 2;
  const log = host && card.closest('[aria-live="polite"]');
  const what = card.querySelector('.approval-summary, .approval-nodetail'), row = card.querySelector('.approval-buttons');
  if (what) card.classList.toggle('stick', !!log && what.offsetTop + what.offsetHeight + row.offsetHeight + 16 <= log.clientHeight);
}

/** The docked card goes to the other side when it would cover the words that are being typed. */
function keepClear() {
  dock.classList.remove('other');
  const el = document.activeElement;
  if (!el?.matches?.('textarea, input, select, [contenteditable]')) return;
  const a = el.getBoundingClientRect(), b = dock.getBoundingClientRect();
  dock.classList.toggle('other', a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom);
}

function takeAway() {
  if (!shown) return;
  const had = hadKeys || card.contains(document.activeElement);
  shown = null; shownKey = ''; host = null; dock.hidden = true; inView = true;
  clearTimeout(wokenBy); clearTimeout(sureBy); watch.disconnect();
  document.documentElement.classList.remove('asking');
  card.remove();
  if (had && came?.isConnected) came.focus({ preventScroll: true });
  came = null;
}

function later() {
  for (const a of waiting()) if (!homeOf(a)) aside.add(a.id);
  sync();
}

/** The person asks for the question: here it may take the keyboard. */
function answerNow() {
  aside.clear(); sync();
  if (!shown) return;
  card.scrollIntoView({ block: 'nearest' });
  card.querySelector('h2').focus({ preventScroll: true });
}

function renderBanner(list) {
  if (!banner) return;
  const show = list.length > 0 && live.connected && Date.now() >= holdUntil && (!shown || !inView);
  const key = show ? JSON.stringify([list[0].id, shown?.id, list.length]) : '';
  if (banner.dataset.now === key) return;
  banner.dataset.now = key; banner.hidden = !show;
  if (!show) return;
  const a = shown || list[0];
  swap(banner,
    icon('hand', 22),
    h('div', { class: 'grow' },
      h('strong', { text: `${asker(a)} wants to: ${lower(a.title)}.` }),
      h('span', { class: 'approval-banner-sub', text: list.length === 1 ? ' It is waiting for your answer.' : ` It is waiting for your answer, and for ${list.length - 1} more.` })),
    h('button', { type: 'button', class: 'btn primary', 'data-key': 'approval-answer-now', onclick: answerNow }, h('span', { text: 'Answer now' })));
}

const lower = t => { const s = String(t || 'do something').replace(/\.$/, ''); return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; };
const bare = t => String(t || '').trim().replace(/\.$/, '').toLowerCase();

/** Who is asking: Atlas, or a model that runs on another PC. */
const asker = a => (a.remote ? `The model on ${a.remote}` : 'Atlas');

/** The question to turn on what is off (access.ts). */
const ACCESS = 'ask_for_tools';
/** Where nothing longer than this once can be allowed, the safeguard that makes Atlas ask may still be lifted for a while. */
function liftPart(a) {
  if (a.scopes?.length || a.space === 'home:pc' || a.tool === ACCESS) return null;      // a lifted safeguard does not count in Home (guards.ts)
  if (!tools) { loadTools(); return null; }
  if (tools?.tools?.find(t => t.name === a.tool)?.neverFree) return null;      // it asks each time, whatever is lifted
  const own = a.risk === 'run' || tools?.tools?.find(t => t.name === a.tool)?.alwaysAsk ? 'askRun' : 'ask';
  const first = (a.remote ? ['remote', own] : [own]).find(id => !isLifted(id));
  // Lifting is never an answer: this question stays here until the person says Yes or No.
  return first ? liftButton(first, first === 'remote' ? 'Lift the stricter rules...' : 'Stop asking for a while...', sync) : null;
}

/** The two longer answers. What each covers is said by the core, in words. */
const MORE = {
  session: { button: 'Yes, for this session', name: 'For this session: ', after: ' Until Atlas closes, or 12 hours at most.' },
  always: { button: 'Always', name: 'Always: ', after: '' },
};

/** Puts the buttons to sleep for a moment, so a key or a click meant for something else cannot answer. */
function sleep() {
  if (busy) return;
  awakeAt = Date.now() + ARM_MS;
  doze();
}
function doze() {
  clearTimeout(wokenBy);
  const set = off => { for (const b of card.querySelectorAll('.approval-buttons .btn')) b.disabled = off; };
  set(true);
  wokenBy = setTimeout(() => { if (!busy) set(false); }, awakeAt - Date.now());
}

function draw(list, a = shown, asleep = false) {
  const nth = list.length > 1 ? `1 of ${list.length}` : '';
  const key = JSON.stringify([a, nth, !!host, !!tools, !!people, (live.state?.guards?.lifted || []).map(g => g.id)]);
  if (key === shownKey) { if (asleep) sleep(); return; }
  if (!asleep && busy) return;
  const fresh = shown?.id !== a.id, had = hadKeys || card.contains(document.activeElement);
  shown = a; shownKey = key;
  if (!people) loadPeople().then(() => { if (people && shown) sync(); });
  const risk = riskOf(a.risk), strong = risk === 'run' || risk === 'outside';
  card.dataset.risk = risk; card.dataset.id = a.id;

  const btn = (cls, k, ico, text, onclick) => h('button', { type: 'button', class: `btn ${cls}`, 'data-key': k, onclick }, ico ? icon(ico, 16) : null, h('span', { text }));
  const scopes = (a.remote || a.reads ? [] : a.scopes || []).filter(s => Object.hasOwn(MORE, s.id));
  const buttons = [
    btn('approval-no', 'approval-no', 'cross', 'No', () => answer(a, false)),
    // Yes is an outline, in the risk colour for a program or the internet. It is never the filled main button.
    btn(strong ? `approval-yes outline-${risk}` : 'approval-yes', 'approval-once', 'check', a.reads ? 'Yes, for this answer' : a.yes ? a.yes : a.tool === ACCESS ? 'Yes, turn it on' : 'Yes, once', () => answer(a, true)),
    ...scopes.map(s => {
      const b = btn('approval-more', `approval-${s.id}`, '', MORE[s.id].button, () => { if (!strong || b.dataset.sure) answer(a, true, s.id); else makeSure(b, s); });
      b.setAttribute('aria-describedby', `approval-what-${s.id}`);
      return b;
    })];
  const plain = bare(a.summary) === bare(a.title);
  const goes = !host && places.find(p => p.go && p.has(answerOf(a)));
  const lift = liftPart(a);

  swap(card,
    h('div', { class: 'approval-top' },
      h('span', { class: 'approval-risk' }, icon(RISK[risk].ico, 17), h('span', { text: RISK[risk].tag })),
      h('span', { class: 'approval-count', hidden: !nth, text: nth })),
    h('h2', { id: 'approval-title', tabindex: '-1', text: a.title }),
    // Looking is not harmless here: what is read goes to the other PC.
    a.reads || !RISK[risk].line ? null : h('p', { class: 'approval-line', text: RISK[risk].line }),
    a.remote ? h('p', { class: 'approval-remote' }, icon('server', 18), h('span', {}, 'The model on ', h('strong', { text: a.remote }), ' wants to do this here, on this PC. What comes out of it is sent back to that PC.')) : null,
    a.reads ? h('p', { class: 'approval-remote' }, icon('server', 18), h('span', {}, 'If you say yes, the model on ', h('strong', { text: a.remote }), ' may read the files in the workspace you have open for the rest of this answer, and what it reads is sent to that PC. Files that usually hold passwords or keys are never sent. Atlas asks again at the next answer.')) : null,
    a.warn ? h('p', { class: 'approval-remote warn' }, icon('warn', 18), h('strong', { text: a.warn })) : null,
    plain ? h('p', { class: 'approval-nodetail', text: 'Atlas gave no more detail than this.' })
      : h('div', { class: 'approval-summary', role: 'group', 'aria-label': 'Exactly what would be done', tabindex: '0' }, risk === 'run' ? commandSaid(a.tool, a.summary).map(p => (p.exact ? h('span', { class: 'mono', text: p.exact }) : p.text ? h('span', { text: p.text }) : ' ')) : a.summary),
    // Everything a tool would send, when it is more than fits in one sentence.
    a.detail ? h('pre', { class: 'approval-detail', tabindex: '0', role: 'group', 'aria-label': risk === 'outside' ? 'Everything it would send' : 'Everything it would change', 'data-key': 'approval-detail', text: a.detail }) : null,
    a.detail ? h('p', { class: 'approval-detail-note', hidden: true, text: `${risk === 'outside' ? 'What it would send' : 'What it would change'} is shown here. Scroll to read all of it.` }) : null,
    h('p', { class: 'approval-error', role: 'alert', hidden: true }),
    h('div', { class: 'approval-buttons', 'data-n': buttons.length }, buttons),
    scopes.length ? h('div', { class: 'approval-whats' }, scopes.map(s => h('p', { id: `approval-what-${s.id}`, class: 'approval-what', 'data-scope': s.id }, h('strong', { text: MORE[s.id].name }), h('span', { text: s.what }), MORE[s.id].after))) : null,
    h('div', { class: 'approval-foot' },
      // In the conversation it stands under the person's own words.
      h('span', {}, host && a.userId === 'owner' ? null : ['Asked by ', h('strong', { text: personName(a.userId) }), ' from ', h('strong', { text: spaceWords(a.space) }), '. '], h('span', { text: `No answer by ${hm(a.until ?? a.askedAt + 5 * 60_000)} counts as No.` })),
      goes || lift || !host ? h('span', { class: 'approval-links' },
        goes ? h('button', { type: 'button', class: 'linkish', 'data-key': 'approval-go', onclick: () => goes.go(answerOf(a)) }, 'Show the conversation') : null,
        lift,
        host ? null : h('button', { type: 'button', class: 'linkish', 'data-key': 'approval-later', onclick: later }, 'Decide later')) : null));
  watch.disconnect(); watch.observe(card);
  if (asleep) sleep(); else if (Date.now() < awakeAt) doze();      // drawn again while it sleeps
  if (!fresh) return;
  said.textContent = `${asker(a)} wants to: ${lower(a.title)}.`;
  // The keyboard goes on to the next question only when it was on the one before.
  if (had) card.querySelector('h2').focus({ preventScroll: true });
}

/** The first press on a longer yes: says once more what it covers, and waits for the second. */
function makeSure(b, s) {
  calm();
  const line = card.querySelector(`[data-scope="${s.id}"]`), word = b.lastChild;
  b.dataset.sure = '1'; line.classList.add('sure');
  word.textContent = 'Press again';
  line.firstChild.textContent = 'Press again to allow: ';
  if (host) line.scrollIntoView({ block: 'nearest' });
  b.disabled = true; setTimeout(() => { if (!busy) { b.disabled = false; if (document.activeElement === document.body) b.focus({ preventScroll: true }); } }, TWICE_MS);
  sureBy = setTimeout(calm, SURE_MS);
}
function calm() {
  clearTimeout(sureBy);
  for (const b of card.querySelectorAll('.approval-more[data-sure]')) { delete b.dataset.sure; b.lastChild.textContent = MORE[b.dataset.key.slice(9)].button; }
  for (const l of card.querySelectorAll('.approval-what.sure')) { l.classList.remove('sure'); l.firstChild.textContent = MORE[l.dataset.scope].name; }
}

async function answer(a, allow, scope = '') {
  if (busy) return;
  busy = true; hadKeys = card.contains(document.activeElement);
  clearTimeout(sureBy);
  let why = '', done = '';
  for (const b of card.querySelectorAll('.approval-buttons .btn')) b.disabled = true;
  try {
    await api(`/api/approvals/${a.id}`, { method: 'POST', body: { allow, ...(scope ? { scope } : {}) }, pinFor: allow ? scope === 'session' ? `${lower(a.title)}, and not ask again about this in this session` : scope ? `${lower(a.title)}, and not ask again about this` : lower(a.title) : '' });
    gone.add(a.id);
    if (scope) holdUntil = Date.now() + 500;
    done = !allow ? 'Atlas will not do that.' : scope === 'session' ? 'Atlas carries on, and does not ask about this again in this session. You can take that back on the Tools screen.'
      : scope ? 'Atlas carries on, and does not ask about this again. You can take that back on the Tools screen.' : 'Atlas carries on.';
  } catch (e) {
    if (e.status === 404) { gone.add(a.id); why = 'That question is no longer waiting. Atlas took the answer as No.'; }
    else if (e.cancelled) why = 'The PIN was not entered, so nothing was done. Atlas is still waiting for your answer. Saying No needs no PIN.';
    else why = e.message;
  }
  busy = false;
  calm();
  sync();
  hadKeys = false;
  if (scope && done) setTimeout(sync, 520);
  if (shown?.id === a.id) {
    // Why nothing happened, in words, on the question that is still open.
    sleep();
    const p = card.querySelector('.approval-error'); p.textContent = why; p.hidden = !why;
    host?.p.follow(card);
  } else if (why) toast(why, true);
  else if (scope || !shown) toast(done);
}

// The tool a job is using right now. It counts as waiting while a question about that job is open.
export function toolNow(state, job) {
  if (!job?.tool) return null;
  const asking = job.tool.state === 'asking' || (state?.approvals || []).some(a => (a.root || a.jobId) === job.id);
  return { ...job.tool, state: asking ? 'asking' : 'working' };
}

// What a brain is doing with a tool right now, and what it has used for this answer.
export function toolLine(tool) {
  if (!tool) return null;
  const asking = tool.state === 'asking';
  return h('div', { class: `tool-now${asking ? ' asking' : ''}`, role: 'status' }, icon(asking ? 'hand' : 'tools', 17),
    h('span', { text: asking ? `Waiting for your answer: ${tool.title || tool.name}` : tool.own ? tool.title : `Using a tool: ${tool.title || tool.name}` }));
}
/** Keeps what an answer used a tool for. A call for helpers that was refused is only a fault when no other followed: models mostly put it right themselves. */
export function noteUse(t, u) {
  // Stopped or paused is no fault of the tool: after a pause it is used anew.
  if (u.stopped) return;
  const helpers = u.tool === 'use_helpers';
  if (helpers && t.used) t.used = t.used.filter(x => !x.stand);
  // What helpers do is told on their own line.
  if (helpers && u.ok !== false) return;
  const had = new Set((t.helpers || []).map(p => p.id));
  const stand = () => (t.helpers || []).some(p => !had.has(p.id)) ? 'over' : t.done ? 'failed' : 'open';
  (t.used ||= []).push({ title: u.title || u.tool, ok: u.ok !== false, reason: u.reason || '', ...(helpers ? { stand } : {}) });
}
export function usedLine(all) {
  const used = all?.filter(u => u.stand?.() !== 'over');
  if (!used?.length) return null;
  const why = h('p', { class: 'tools-used-why', role: 'status', hidden: true });
  // The same tool, used many times, is one line with a number.
  const kinds = [...Map.groupBy(used, u => `${u.ok} ${u.title} ${u.ok ? '' : u.reason || ''}`).values()];
  return h('div', { class: 'tools-used' },
    h('div', { class: 'tools-used-line' }, h('span', { text: 'What Atlas did:' }),
      kinds.map(list => {
        const u = list[0];
        if (u.stand?.() === 'open') return h('span', {}, icon('clock', 14), `${u.title} (not started yet)`);
        // The reason is shown only when it is asked for, and only when Atlas was given one.
        const ask = !u.ok && u.reason ? h('button', { type: 'button', class: 'linkish', 'data-key': 'tool-why', 'aria-expanded': 'false', text: 'Why?' }) : null;
        if (ask) ask.addEventListener('click', () => { const open = why.hidden || why.dataset.for !== u.title + u.reason; why.hidden = !open; why.dataset.for = open ? u.title + u.reason : ''; why.textContent = `${u.title}: ${u.reason}`; ask.setAttribute('aria-expanded', String(open)); });
        return h('span', { class: u.ok ? '' : 'bad' }, icon(u.ok ? 'check' : 'cross', 14), u.ok ? u.title : `${u.title} (did not work)`, list.length > 1 ? h('span', { class: 'tools-used-n', text: `×${list.length}` }) : null, ask);
      })),
    why);
}
