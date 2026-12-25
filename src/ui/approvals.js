// The approval prompt: when a brain wants to use a tool that needs the owner's yes, the question
// is shown over whatever screen is open. One question at a time, oldest first.
//
// Things this prompt is careful about:
//   - Nothing is answered by accident. The buttons wake up a moment after a question appears, so a
//     key pressed while typing somewhere else cannot say yes. Escape never answers: it only puts
//     the question aside ("Decide later"), and a line at the top of the screen keeps it in sight.
//   - Nothing on the screen underneath is redrawn, so words being typed there are kept.
//   - It is not opened over another box (a PIN, an "are you sure"): it waits for that one to close.
import { h, swap, api, modal, toast, clearToast, who } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { isLifted, liftButton } from './guards.js';

/** The four kinds of risk, in the owner's words. */
export const RISK = {
  look: { tag: 'Only looks', line: 'This only looks at something. Nothing is changed and nothing leaves this PC.', ico: 'eye' },
  change: { tag: 'Changes something on this PC', line: 'This changes something on this PC.', ico: 'pencil' },
  outside: { tag: 'Goes out to the internet', line: 'This reaches a service outside this PC. Read below what is sent or fetched.', ico: 'upload' },
  run: { tag: 'Runs a program on this PC', line: 'This runs a program on this PC. A program can do anything you can do. Read the line below with care.', ico: 'terminal' },
};
const SPACE = { dashboard: 'the Try it screen', workspace: 'the Workspace screen', reminder: 'a scheduled request' };
/** Where a request came from, in plain words. */
export const spaceWords = s => SPACE[s] || (s ? String(s) : 'these screens');
export const riskTag = risk => { const r = RISK[risk] || RISK.change; return h('span', { class: `risk-tag ${risk in RISK ? risk : 'change'}` }, icon(r.ico, 15), h('span', { text: r.tag })); };

const hm = at => new Date(at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const ARM_MS = 700;          // how long the buttons stay asleep after a question appears
let live, banner;
let tools = null;            // GET /api/tools, for "always asks"
let box = null;              // { done, body } while the prompt is open
let shownId = '';
const gone = new Set();      // answered here, or found to be no longer waiting
const aside = new Set();     // put aside with "Decide later"
let busy = false;

const waiting = () => (live.state?.approvals || []).filter(a => !gone.has(a.id)).sort((a, b) => a.askedAt - b.askedAt);

export function init(l, bannerEl) {
  live = l; banner = bannerEl;
  live.on('state', sync);
  live.on('connection', sync);
  // Another box may have been in the way: look again once it has closed.
  setInterval(() => { if (!box && waiting().some(a => !aside.has(a.id))) sync(); }, 1500);
}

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
  try { tools = await api('/api/tools', { noPin: true }); } catch { /* the third button is simply left out until this is known */ }
}

function sync() {
  const list = waiting();
  // Forget ids that are no longer waiting anywhere.
  const ids = new Set((live.state?.approvals || []).map(a => a.id));
  for (const id of [...gone]) if (!ids.has(id)) gone.delete(id);
  for (const id of [...aside]) if (!ids.has(id)) aside.delete(id);

  renderBanner(list);
  if (!list.length || !live.connected) { if (box) box.done('closed'); return; }
  if (box) { if (list[0].id !== shownId) draw(list); else count(list); return; }
  if (!list.some(a => !aside.has(a.id))) return;
  if (document.querySelector('dialog[open]')) return;       // wait for the other box to close
  open(list);
}

function renderBanner(list) {
  if (!banner) return;
  const show = list.length > 0 && !box;
  banner.hidden = !show;
  if (!show) return;
  swap(banner,
    icon('hand', 22),
    h('div', { class: 'grow' },
      h('strong', { text: `${asker(list[0])} wants to: ${lower(list[0].title)}.` }),
      h('span', { class: 'approval-banner-sub', text: list.length === 1 ? ' It is waiting for your answer.' : ` It is waiting for your answer, and for ${list.length - 1} more.` })),
    h('button', { type: 'button', class: 'btn primary', 'data-key': 'approval-answer-now', onclick: () => { aside.clear(); sync(); } }, h('span', { text: 'Answer now' })));
}

const lower = t => { const s = String(t || 'do something').replace(/\.$/, ''); return /^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s; };

/** Who is asking: Atlas, or a model that runs on another PC. */
const asker = a => (a.remote ? `The model on ${a.remote}` : 'Atlas');

/**
 * The safeguard that makes Atlas ask this, as something the owner may lift for a while. For a model on another PC
 * the stricter rules come first; once those are lifted, the ordinary asking may still hold it.
 */
function liftPart(a, def) {
  const own = a.risk === 'run' || def?.alwaysAsk ? 'askRun' : 'ask';
  const first = (a.remote ? ['remote', own] : [own]).find(id => !isLifted(id));
  const words = first === 'remote' ? 'Atlas asks about every change and every command of a model on another PC. You can lift those stricter rules for a while.'
    : first === 'askRun' ? 'Atlas asks every time before this kind of work. If that is in your way, you can lift the asking for a while.'
    : first === 'ask' ? 'If the asking is in your way, you can lift it for a while.'
    : 'The asking is off for now, but this question was already waiting. It still needs your answer.';
  return h('div', { class: 'approval-lift' },
    h('p', { class: 'approval-note', text: words }),
    // Lifting is never an answer: this question stays here until the person says Yes or No.
    first ? liftButton(first, first === 'remote' ? 'Lift the stricter rules...' : 'Stop asking for a while...', () => { if (box) draw(waiting()); }) : null);
}

function open(list) {
  clearToast();      // an old message must not sit over a new question
  if (!tools) loadTools().then(() => { if (box) draw(waiting()); });
  modal(done => {
    const body = h('div', { class: 'approval-body' });
    box = { done, body };
    queueMicrotask(() => draw(list));
    return body;
  }, { calm: true, label: 'approval-title', firm: true }).then(how => {
    box = null; shownId = '';
    // Closed without an answer (Escape, or "Decide later"): keep the question in sight.
    if (how === 'later' || how === null) for (const a of waiting()) aside.add(a.id);
    renderBanner(waiting());
  });
  box.body.closest('dialog').classList.add('approval');
}

function count(list) {
  const el = box?.body.querySelector('.approval-count');
  if (el) { el.textContent = list.length > 1 ? `1 of ${list.length}` : ''; el.hidden = list.length < 2; }
}

function draw(list) {
  if (!box) return;
  const a = list[0];
  if (!a) { box.done('closed'); return; }
  const fresh = a.id !== shownId;
  shownId = a.id;
  const r = RISK[a.risk] || RISK.change;
  const def = tools?.tools?.find(t => t.name === a.tool);
  // "Do not ask again" is offered for tools that look, change or reach a service, and never for one that always asks.
  // A yes to a model on another PC is never remembered.
  const always = !a.remote && !!def && !def.alwaysAsk && (a.risk === 'look' || a.risk === 'change' || a.risk === 'outside');
  const strong = a.risk === 'run' || a.risk === 'outside';
  const dialog = box.body.closest('dialog');
  dialog.dataset.risk = a.risk in RISK ? a.risk : 'change';

  const tick = always ? h('input', { type: 'checkbox', id: 'approval-always', 'data-key': 'approval-always' }) : null;
  // One exact command in one workspace may be trusted. Never ticked for the owner: it starts empty every time.
  const trust = !tick && !a.remote && a.canTrust === true ? h('input', { type: 'checkbox', id: 'approval-trust', 'data-key': 'approval-trust' }) : null;
  // Yes to every file change of this one answer. Commands and the internet still ask.
  const every = a.canJob === true ? h('input', { type: 'checkbox', id: 'approval-job', 'data-key': 'approval-job' }) : null;
  const no = h('button', { type: 'button', class: 'btn approval-no', 'data-key': 'approval-no', onclick: () => answer(a, false) }, icon('cross', 16), h('span', { text: 'No' }));
  // For a program or the internet, Yes is an outline in the risk colour, never the filled main button.
  const once = h('button', { type: 'button', class: strong ? `btn approval-yes outline-${a.risk}` : 'btn approval-yes', 'data-key': 'approval-once', onclick: () => answer(a, true, { always: !!tick?.checked, trust: !!trust?.checked, job: !!every?.checked }) }, icon('check', 16), h('span', { text: a.reads ? 'Yes, for this answer' : tick || trust || every ? 'Yes' : 'Yes, once' }));
  const say = () => { once.lastChild.textContent = trust?.checked ? 'Yes, and do not ask again for this command' : tick?.checked ? 'Yes, and do not ask again' : every?.checked ? 'Yes, to every file change' : 'Yes'; };
  for (const el of [trust, tick, every]) el?.addEventListener('change', say);
  const buttons = [no, once];
  const plain = String(a.summary || '').trim().replace(/\.$/, '').toLowerCase() === String(a.title || '').trim().replace(/\.$/, '').toLowerCase();
  const until = hm(a.askedAt + 5 * 60_000);

  swap(box.body,
    h('div', { class: 'approval-top' },
      h('span', { class: 'approval-kicker', text: a.remote ? 'A model on another PC wants to do this' : 'Atlas wants to do this' }),
      h('span', { class: 'approval-count', hidden: list.length < 2, text: list.length > 1 ? `1 of ${list.length}` : '' })),
    h('h2', { id: 'approval-title', tabindex: '-1', autofocus: '', text: a.title }),
    a.remote ? h('p', { class: 'approval-remote' }, icon('server', 20), h('span', {}, 'The model on ', h('strong', { text: a.remote }), ' wants to do this here, on this PC. What comes out of it is sent back to that PC.')) : null,
    // Looking is not harmless here: what is read goes to the other PC.
    a.reads ? h('p', { class: 'approval-remote' }, icon('server', 20), h('span', {}, 'If you say yes, the model on ', h('strong', { text: a.remote }), ' may read the files in the workspace you have open for the rest of this answer, and what it reads is sent to that PC. Files that usually hold passwords or keys are never sent. Atlas asks again at the next answer.')) : null,
    a.warn ? h('p', { class: 'approval-remote' }, icon('warn', 20), h('strong', { text: a.warn })) : null,
    h('div', { class: 'approval-risk' }, riskTag(a.risk), h('p', { text: r.line })),
    plain ? h('p', { class: 'approval-nodetail', text: 'Atlas gave no more detail than this.' })
      : h('div', { class: `approval-summary${a.risk === 'run' ? ' mono' : ''}`, role: 'group', 'aria-label': 'Exactly what would be done', tabindex: '0' }, a.summary),
    // Everything a tool would send, when it is more than fits in one sentence.
    a.detail ? h('pre', { class: 'approval-detail', tabindex: '0', role: 'group', 'aria-label': a.risk === 'outside' ? 'Everything it would send' : 'Everything it would change', 'data-key': 'approval-detail', text: a.detail }) : null,
    a.detail ? h('p', { class: 'approval-detail-note', text: `${a.risk === 'outside' ? 'What it would send' : 'What it would change'} is shown here. Scroll to read all of it.` }) : null,
    h('p', { class: 'approval-who' }, 'Asked by ', h('strong', { text: personName(a.userId) }), ' from ', h('strong', { text: spaceWords(a.space) }), '.'),
    h('div', { class: 'approval-buttons' }, buttons),
    every ? h('label', { class: 'check-line approval-always', for: 'approval-job' }, every, h('span', {}, 'Yes to writing files for the rest of this answer', h('span', { class: 'check-sub', text: 'New files, changes in files and new folders. Deleting, renaming, commands and the internet still ask.' }))) : null,
    tick ? h('label', { class: 'check-line approval-always', for: 'approval-always' }, tick, h('span', {}, 'Do not ask again for this tool', h('span', { class: 'check-sub', text: a.risk === 'outside' ? 'Atlas will then use this tool whenever a brain asks, without showing you what it sends. You can change this on the Tools screen.' : 'Atlas will then use it without asking. You can change this on the Tools screen.' }))) : null,
    trust ? h('label', { class: 'check-line approval-always', for: 'approval-trust' }, trust, h('span', {}, 'Do not ask again for exactly this command in this workspace', h('span', { class: 'check-sub', text: 'Only this command, letter for letter. Anything different still asks.' }))) : null,
    liftPart(a, def),
    h('div', { class: 'approval-foot' },
      h('span', { text: `No answer by ${until} counts as No.` }),
      h('button', { type: 'button', class: 'linkish', 'data-key': 'approval-later', onclick: () => box?.done('later') }, 'Decide later')));
  box.body.querySelector('h2').focus({ preventScroll: true });

  // The buttons sleep for a moment, so a key or a click meant for something else cannot answer.
  if (fresh) {
    for (const b of buttons) b.disabled = true;
    setTimeout(() => { if (shownId === a.id && !busy) for (const b of buttons) b.disabled = false; }, ARM_MS);
  }
}

async function answer(a, allow, { always = false, trust = false, job = false } = {}) {
  if (busy) return;
  busy = true;
  let ok = false, said = '', said2 = '';
  for (const b of box?.body.querySelectorAll('.approval-buttons .btn, .approval-always input') || []) b.disabled = true;
  try {
    await api(`/api/approvals/${a.id}`, { method: 'POST', body: { allow, ...(trust ? { trust: true } : a.remote ? {} : { always }), ...(job ? { job: true } : {}) }, pinFor: allow ? lower(a.title) + (trust ? ', and not ask again for this command' : job ? ', and every other file change in this answer' : '') : '' });
    gone.add(a.id); ok = true;
    if (always || trust) tools = null;      // the tool's choice has changed
    if (job && allow) said2 = 'Atlas carries on, and makes the file changes of this answer without asking again.';
    if (trust && allow) said2 = 'Atlas carries on, and will not ask again for exactly this command. You can take that back on the Tools screen.';
  } catch (e) {
    if (e.status === 404) { gone.add(a.id); toast('That question is no longer waiting. Atlas took the answer as No.', true); }
    else if (e.cancelled) said = 'The PIN was not entered, so nothing was done. Atlas is still waiting for your answer. Saying No needs no PIN.';
    else said = e.message;
  }
  busy = false;
  const list = waiting();
  if (!box) { renderBanner(list); return; }
  if (!list.length) { box.done('answered'); if (ok) toast(said2 || (allow ? 'Atlas carries on.' : 'Atlas will not do that.')); return; }
  shownId = list[0].id === a.id ? '' : shownId;
  draw(list);
  // Why nothing happened, in words, on the question that is still open.
  if (said && list[0].id === a.id) { const p = box?.body.querySelector('.approval-foot span'); if (p) { p.textContent = said; p.classList.add('bad'); p.setAttribute('role', 'alert'); } }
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
export function usedLine(used) {
  if (!used?.length) return null;
  const why = h('p', { class: 'tools-used-why', role: 'status', hidden: true });
  return h('div', { class: 'tools-used' },
    h('div', { class: 'tools-used-line' }, h('span', { text: 'Tools used:' }),
      used.map(u => {
        // The reason is shown only when it is asked for, and only when Atlas was given one.
        const ask = !u.ok && u.reason ? h('button', { type: 'button', class: 'linkish', 'data-key': 'tool-why', 'aria-expanded': 'false', text: 'Why?' }) : null;
        if (ask) ask.addEventListener('click', () => { const open = why.hidden || why.dataset.for !== u.title + u.reason; why.hidden = !open; why.dataset.for = open ? u.title + u.reason : ''; why.textContent = `${u.title}: ${u.reason}`; ask.setAttribute('aria-expanded', String(open)); });
        return h('span', { class: u.ok ? '' : 'bad' }, icon(u.ok ? 'check' : 'cross', 14), u.ok ? u.title : `${u.title} (did not work)`, ask);
      })),
    why);
}
