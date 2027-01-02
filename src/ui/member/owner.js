// The owner's own page: what Atlas is doing, what waits for a yes, and stop and pause. The door offers it to a phone that
// the owner let in on the PC, and to nobody else. For everybody else this file does nothing: every request it makes is refused.
import { make, box, button, iconButton, icon, named, own, facts, time, gb, lasting, bar, ask, dialog, choice, sure, say, section, row, link, empty, put, calmly, frame, head, page as addPage, open, choose, goTo, last, told as tellPage, clear, isOpen, lock } from './kit.js';
import { workspace } from './workspace.js';
import { home } from './home.js';
import { control } from './control.js';
import { openDrafts } from './control-work.js';
import { openShop } from './control-models.js';
import { openReminders } from './home-reminders.js';

const EVERY = 5000, ARM_MS = 700, SURE_MS = 4000;
let page, tabs, strips, lost, count, asks, rest, brand, allowedRow, version, gone = () => {};
let now = null, timer = 0, asking = false, again = false, on = false, waiting = null;
const cards = new Map();       // the questions on the page. A card stays the same thing while it waits, so nothing moves under a finger

// The same as in src/ui/command-said.js. test/command-said.test.ts keeps the two alike.
const LEAD = /^(Run with reduced rights|Run with FULL rights|Will NOT run|Will NOT run \(reduced rights are not possible here\)) in "(.*?)": ([^]*)$/;
const lead = (how, name) =>
  how === 'Run with reduced rights' ? `Run with reduced rights in "${name}":` : how === 'Run with FULL rights' ? `Run with FULL rights in "${name}":` : how === 'Will NOT run' ? `Will NOT run in "${name}":` : `Will NOT run (reduced rights are not possible here) in "${name}":`;
const PLAIN = ['Run a command (the workspace could not be found, so this will be refused)', 'Look how this project is tested (nothing will be run)', 'Read a check that cannot be carried out (nothing will be run)'];

/** The parts in their order. {exact}: as it is. {text}: a sentence of Atlas. {}: a space. Together they are always the whole summary. */
function commandSaid(tool, summary) {
  if (PLAIN.includes(summary)) return [{ text: summary }];
  const m = LEAD.exec(summary);
  if (!m) {
    // A tool the owner made: a program with its words.
    const own = /^Run ("(?:[^"\\]|\\.)*") with ([^]*) in the workspace (\S+)$/.exec(summary);
    return own ? [{ text: `Run a program in the workspace ${own[3]}:` }, {}, { exact: own[2] === 'nothing after it' ? own[1] : `${own[1]} ${own[2]}` }] : [{ exact: summary }];
  }
  const out = [{ text: lead(m[1], m[2]) }, {}], long = /^a command of (\d+) letters\. All of it is shown below\.$/.exec(m[3]);
  if (long) return [...out, { text: `A command of ${long[1]} letters. All of it is shown below.` }];
  const site = tool === 'try_site' ? /^([^]*) +Then open (\S+) in a closed browser, and stop the command again\.$/.exec(m[3]) : null;
  if (site) return [...out, { exact: site[1].trimEnd() }, {}, { text: `Then open ${site[2]} in a closed browser, and stop the command again.` }];
  const cut = /^([^]*) \.\.\. \(this command is too long to show in full, so it will be refused\)$/.exec(m[3]);
  return cut ? [...out, { exact: `${cut[1]} ...` }, {}, { text: 'This command is too long to show in full, so it will be refused.' }] : [...out, { exact: m[3] }];
}
/** Short facts in a row, for one piece of work: who does it, for whom or where, and since when. */
const about = j => facts(j.brain, where(j), lasting(now.at - j.createdAt));

// ---------- what waits for a yes or a no

const RISK = { look: 'Only looks', change: 'Changes something on your PC', outside: 'Goes out to the internet', run: 'Runs a program on your PC' };
const SPACE = { dashboard: 'the Try it screen', workspace: 'the Workspace screen', phone: 'your phone', reminder: 'a scheduled request' };

/** Text that goes and text that comes in its place, each in its colour. Only when it is clear where the one ends. */
const GOES = 'This text goes:\n\n', COMES = '\n\nThis text comes in its place:\n\n';
function paper(text) {
  const pre = make('pre', 'mg-detail folded'), two = text.startsWith(GOES) ? text.slice(GOES.length).split(COMES) : [];
  if (two.length === 2) pre.append(make('span', 'mg-goes', two[0]), make('span', 'mg-comes', two[1])); else pre.textContent = text;
  return pre;
}
/** What is written, changed or sent. A long one is folded, and says so: a button shows all of it. */
function detail(text) {
  const pre = paper(text), more = button('Show all', 'mg-more', () => {
    const open = !pre.classList.toggle('folded'); more.textContent = open ? 'Show less' : 'Show all'; more.setAttribute('aria-expanded', String(open));
    if (!open) pre.scrollTop = 0;
  });
  pre.tabIndex = 0; pre.dir = 'auto'; more.hidden = true; more.setAttribute('aria-expanded', 'false');
  // Whether it is too long is known only once it stands on the page, and again when the phone is turned.
  const fits = () => { if (pre.classList.contains('folded') && pre.clientHeight) { const long = pre.scrollHeight > pre.clientHeight + 2; more.hidden = !long; pre.classList.toggle('long', long); } };
  if (window.ResizeObserver) new ResizeObserver(fits).observe(pre); else { pre.classList.remove('folded'); }
  return [pre, more];
}
const until = a => a.until ?? a.askedAt + 5 * 60_000;
const AGAIN = 'Press again to say yes';
function card(a) {
  const el = make('article', 'mg-ask'), risky = a.risk === 'run' || a.risk === 'outside', all = [];
  el.dataset.risk = a.risk; el.about = a;
  const problem = make('p', 'problem'); problem.setAttribute('role', 'alert');
  let sure = null;      // the button that waits for its second press
  const calm = () => { if (!sure) return; clearTimeout(sure.timer); delete sure.b.dataset.sure; sure.word.textContent = sure.was; sure = null; };
  /** A program or the internet: one touch in passing is not a yes, and a double tap is one touch. */
  const yes = (b, word, scope) => {
    if (risky && sure?.b !== b) {
      calm(); sure = { b, word, was: word.textContent, at: Date.now(), timer: setTimeout(calm, SURE_MS) };
      b.dataset.sure = '1'; word.textContent = AGAIN; return;
    }
    if (risky && Date.now() - sure.at < 300) return;
    calm(); answer(true, scope);
  };
  const add = (b, word, scope) => { b.addEventListener('click', () => yes(b, word, scope)); all.push(b); return b; };
  const no = button('No', 'mg-no', () => answer(false)); all.push(no);
  const once = button('Yes', risky ? 'mg-yes risky' : 'mg-yes primary', () => {}); add(once, once);
  // The core says which wider answers there are, and what each of them covers. An older one offers none.
  // What they cover can change while the question waits, so the buttons are then made anew and sleep again.
  const wider = box('mg-wider');
  el.widen = now => {
    calm(); el.about = now; wider.textContent = ''; all.length = 2;
    for (const s of Array.isArray(now.scopes) ? now.scopes : []) {
      if (s.id !== 'session' && s.id !== 'always') continue;
      const b = button(undefined, 'mg-wide', () => {}), word = make('span', 'mg-wide-title', s.id === 'session' ? 'Yes, for this session' : 'Always');
      b.append(word, make('span', 'mg-wide-what', s.what)); wider.append(add(b, word, s.id));
    }
  };
  el.widen(a);
  async function answer(allow, scope) {
    calm(); el.busy = true; for (const b of all) b.disabled = true; problem.textContent = '';
    try { await ask('/approvals/' + a.id, { allow, ...(scope ? { scope } : {}) }); if (scope) covered.push([scope, wideOf(el.about, scope)]); settle(el, allow ? scope ?? 'yes' : 'no'); }
    catch (e) {
      if (e.status === 404) settle(el, 'late');
      else { problem.textContent = e.status === 423 ? 'Nothing was done. Atlas is still waiting for your answer. Saying No needs no PIN.' : e.message; el.busy = false; for (const b of all) b.disabled = false; look(); return; }
    }
    if (scope) allowed();
    await look();
  }
  const plain = s => s.trim().replace(/\.$/, '').toLowerCase(), parts = [make('p', 'mg-tag', RISK[a.risk] || RISK.change), make('h3', '', a.title)];
  const warn = [a.remote && `The model on ${a.remote} wants to do this on your PC. What comes out of it is sent back there.`,
    a.reads && 'If you say yes, it may read the files in the open workspace for the rest of this answer, and what it reads is sent to that PC.', a.warn].filter(Boolean);
  if (warn.length) parts.push(box('mg-warn', ...warn.map(w => make('p', '', w))));
  // A command is read letter for letter. Everything else is a sentence.
  if (plain(a.summary) !== plain(a.title)) {
    const s = make('div', a.risk === 'run' ? 'mg-what run' : 'mg-what', a.risk === 'run' ? undefined : a.summary); s.dir = 'auto'; parts.push(s);
    if (a.risk === 'run') s.append(...commandSaid(a.tool, a.summary).map(p => (p.exact ? make('span', 'mono', p.exact) : p.text ? make('span', '', p.text) : ' ')));
  }
  if (a.detail) parts.push(...detail(a.detail));
  const from = make('p', 'small');
  if (a.by || SPACE[a.space]) from.append(make('span', 'mg-from', a.by ? `Asked by ${a.by}.` : `Asked from ${SPACE[a.space]}.`), ' ');
  from.append(make('span', '', `No answer by ${time(until(a))} counts as No.`));
  parts.push(from, problem, box('mg-buttons', no, once));
  el.append(...parts.filter(p => p && (p.textContent || p === problem)), wider);
  // The buttons sleep for a moment when the card is new or has moved, so a touch meant for something else answers nothing.
  el.arm = () => {
    if (el.busy) return;
    const had = all.find(b => b === document.activeElement) ?? el.had; el.had = had;
    calm(); for (const b of all) b.disabled = true; clearTimeout(el.waking);
    el.waking = setTimeout(() => { if (el.busy) return; for (const b of all) b.disabled = false; el.had = null; if (had && document.activeElement === document.body) had.focus({ preventScroll: true }); }, ARM_MS);
  };
  return el;
}

/** Does something, and says so in the line at the bottom when it did not work. */
async function run(b, path, body, said = '') {
  b.disabled = true;
  try { await ask(path, body); say(said); } catch (e) { say(e.message, true); }
  b.disabled = false;
  await look();
}

// What became of a question stays in the conversation as one quiet line, also after the page was opened anew.
const SAIDS = 'atlas.said', KEEP = 100;
const ANSWERED = { yes: 'You said yes.', session: 'You said yes, for this session.', always: 'You said yes, always.', no: 'You said no.', late: 'Nobody answered in time, so it counts as No.', gone: 'This question is no longer waiting.' };
let saids = null, covered = [];
const done = new Set(), notes = new Map();       // questions that are over, though the PC may still name them; and their lines on the page
function told() { if (!saids) try { const l = JSON.parse(localStorage.getItem(SAIDS) ?? '[]'); saids = Array.isArray(l) ? l.filter(s => s && ANSWERED[s.how]) : []; } catch { saids = []; } return saids; }
function forget() { for (const el of notes.values()) el.remove(); notes.clear(); saids = []; covered = []; try { localStorage.removeItem(SAIDS); } catch { /* nothing is kept here */ } }
function note(s) { const p = make('p', 'mg-note'); p.append(icon(s.how === 'no' || s.how === 'late' || s.how === 'gone' ? 'no' : 'done', 16), box('', make('span', '', ANSWERED[s.how]), ' ', make('span', 'mg-note-what', s.title))); return p; }
const turnOf = answer => (answer && window.atlasTurn?.(answer)) || null;
const wideOf = (a, scope) => a.scopes?.find(s => s.id === scope)?.what;

/** A question is over. In the conversation and in the sheet its line takes the place of the card, elsewhere the line at the bottom says it. */
function settle(el, how) {
  const a = el.about, answer = a.answer ?? a.jobId, s = { id: a.id, answer, how, title: a.title }, at = el.parentNode, held = el.contains(document.activeElement);
  if (!cards.delete(a.id)) return;
  clearTimeout(el.waking); done.add(a.id);
  if (answer) { saids = [...told(), s].slice(-KEEP); try { localStorage.setItem(SAIDS, JSON.stringify(saids)); } catch { /* it lasts as long as the page */ } }
  if (at && at !== asks) {
    const p = note(s); el.replaceWith(p); if (!tray?.el.contains(p)) notes.set(a.id, p);
    if (held) { p.tabIndex = -1; p.focus({ preventScroll: true }); }
  } else { el.remove(); if (how !== 'gone' && !isOpen('chat')) say(ANSWERED[how]); }
  for (const c of cards.values()) c.arm();
}
let tray = null;      // the sheet with the questions that belong to no answer in the conversation
async function showAsks() {
  if (tray) return;
  await dialog(end => {
    const el = make('div', 'mg-tray'), close = iconButton('Close', 'no', 'mg-close', () => end(false));
    tray = { el, end }; return [box('mg-head', make('h2', '', 'Waiting for you'), close), el];
  }, () => { drawAsks(); });
  const all = tray ? [...tray.el.querySelectorAll('.mg-ask')] : []; tray = null;
  for (const el of all) asks.append(el);
  if (on && now) drawAsks();
}
/** Puts the questions where they belong: into the answer that asked, into the open sheet, or to the top of the overview. The card itself stays the same. */
function drawAsks() {
  const all = now.approvals; for (const id of done) if (!all.some(a => a.id === id)) done.delete(id);
  const list = all.filter(a => !done.has(a.id)).sort((a, b) => a.askedAt - b.askedAt), chat = isOpen('chat');
  let fresh = false, moved = false;
  // The answer comes from another place, from a yes that covers it too, or nobody gave one in time.
  for (const [id, el] of [...cards]) if (!el.busy && !list.some(a => a.id === id)) { const a = el.about; settle(el, covered.find(([scope, what]) => what && wideOf(a, scope) === what)?.[0] ?? (now.at > until(a) - 2000 ? 'late' : 'gone')); }
  covered = covered.slice(-9);
  for (const a of list) {
    const el = cards.get(a.id);
    if (!el) { cards.set(a.id, card(a)); fresh = true; } else if (!el.busy && JSON.stringify(el.about.scopes) !== JSON.stringify(a.scopes)) { el.widen(a); el.arm(); }
  }
  for (const s of told()) if (!notes.get(s.id)?.isConnected) { const t = turnOf(s.answer); if (t) { const p = note(s); notes.set(s.id, p); t.append(p); } }
  const out = [], places = new Map();
  for (const a of list) {
    const el = cards.get(a.id), t = turnOf(a.answer ?? a.jobId); if (!t) out.push(el);
    const to = chat && t ? t : tray ? tray.el : asks; places.set(to, [...(places.get(to) ?? []), el]);
  }
  for (const [to, els] of places) {
    const have = [...to.children].filter(c => c.classList.contains('mg-ask'));
    if (have.length === els.length && els.every((el, i) => have[i] === el)) continue;
    // What is there already is not taken out and put back, so a detail that was scrolled stays as it is.
    moved = true; let last = null;
    for (const el of els) { if (el.parentNode !== to || (last && !(last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING))) { if (last) last.after(el); else { const first = have.find(c => c !== el); if (first) first.before(el); else to.append(el); } } last = el; }
  }
  for (const place of [asks, tray?.el].filter(Boolean)) {
    const here = place === (tray?.el ?? asks), links = here ? now.links.map(l => l.name) : [], key = links.join('\n');
    if (place.dataset.links !== key) { place.dataset.links = key; for (const el of place.querySelectorAll('.mg-link')) el.remove(); for (const n of links) place.append(box('mg-card mg-link', make('p', '', `The PC ${n} asks to be linked with yours. Answer that on your PC, where you can compare the numbers.`))); }
  }
  const title = asks.querySelector('h2'), any = asks.children.length > (title ? 1 : 0);
  if (any && !title) asks.prepend(make('h2', 'mg-cap', 'Waiting for you')); else if (any) { if (asks.firstChild !== title) asks.prepend(title); } else title?.remove();
  tell(list.length + now.links.length, out.length + now.links.length);
  if (moved || fresh) { for (const el of cards.values()) el.arm(); if (chat) window.atlasWrote?.(); }
  if (fresh) try { navigator.vibrate?.(150); } catch { /* not allowed here */ }
  if (tray && !tray.el.querySelector('.mg-ask, .mg-link')) { const last = tray.el.querySelector('.mg-note span')?.textContent; tray.end(true); if (last) say(last); }
}
/** On the other pages, and on a page that lies over the overview, a line above the pages says that something waits. A touch opens the questions right there. */
function strip(n = waiting ?? 0) {
  const show = on && n > 0 && !isOpen('chat') && (!isOpen('now') || document.body.classList.contains('over')); strips.hidden = !show;
  if (show) strips.firstChild.textContent = n === 1 ? 'Atlas is waiting for your answer' : `${n} questions are waiting for you`;
}
/** How many questions wait: on the switch and in the name of the page. elsewhere: those that the conversation does not show. */
function tell(n, elsewhere) {
  count.textContent = n || ''; count.hidden = !n; strip(n); document.title = n ? `(${n}) Atlas` : 'Atlas';
  if (elsewhere !== waiting) { waiting = elsewhere; window.dispatchEvent(new CustomEvent('atlas-waiting', { detail: elsewhere })); }
}

// ---------- what needs no question any more

/** The list, and the row in the menu that opens it. An Atlas that has no such list gets no row. */
async function allowed() {
  try {
    const list = (await ask('/allowed')).allowed; if (!on || !Array.isArray(list)) return [];
    allowedRow.hidden = false; allowedRow.querySelector('.small').textContent = list.length > 1 ? `${list.length} things` : list.length ? '1 thing' : 'Nothing right now'; return list;
  } catch (e) { if (e.status === 404) allowedRow.hidden = true; return null; }
}
async function showAllowed() {
  let list = await allowed(); if (!on) return;
  if (!list) { say('Your PC is not answering. Atlas tries again by itself.', true); return; }
  await dialog(end => {
    const el = make('div', 'mg-allowed'), problem = make('p', 'problem'), close = iconButton('Close', 'no', 'mg-close', () => end(false)); problem.setAttribute('role', 'alert');
    const paint = () => {
      el.textContent = '';
      for (const a of list) {
        const back = button('Take back', 'mg-btn', async () => {
          back.disabled = true; problem.textContent = '';
          try { await ask('/allowed/' + encodeURIComponent(a.id), { end: true }); } catch (e) { if (e.status !== 404) { problem.textContent = e.message; back.disabled = false; return; } }
          list = await allowed() ?? list.filter(x => x !== a); paint(); close.focus({ preventScroll: true });
        });
        back.setAttribute('aria-label', `Take back: ${a.title}`);
        el.append(box('mg-allow', box('mg-allow-text', make('h3', '', a.title), make('p', '', a.what), make('p', 'small', a.kind === 'session' ? (a.until ? `This session, until ${time(a.until)}` : 'This session') : 'Always')), back));
      }
      if (!list.length) el.append(make('p', '', 'Nothing right now. What you allow for a session or always is listed here.'));
    };
    paint(); return [box('mg-head', make('h2', '', 'What Atlas may do without asking'), close), el, problem];
  });
}

// ---------- what is running

const KIND = { text: 'An answer', image: 'A picture', video: 'A video' };
const HELPER = { builder: ['Builder', 'Building'], looker: ['Looker', 'Looking something up'], checker: ['Checker', 'Checking the work'], tester: ['Tester', 'Writing tests'] };
function helperRow(p) {
  const [name, busy] = HELPER[p.role] || ['Helper', 'Working'], li = make('li', p.state);
  const words = p.state === 'running' ? (p.doing ? `${busy}: ${p.doing}` : busy) : p.state === 'queued' ? 'Waiting for its turn' : p.state === 'paused' ? 'Paused'
    : p.state === 'done' ? (p.found === 'good' ? 'Found nothing wrong' : p.found === 'problems' ? 'Found problems' : 'Finished') : p.state === 'stopped' ? 'Stopped' : 'Did not finish';
  li.append(make('strong', '', name), p.where ? make('span', '', ` on ${p.where}`) : '', ' \u00B7 ', make('span', '', words));
  return li;
}
function doing(j) {
  if (j.state === 'queued') return j.place ? `Waiting for its turn, number ${j.place} in line` : 'Waiting for its turn';
  if (j.state === 'paused') return 'Paused';
  if (j.tool) return j.tool.asking ? `Waiting for your answer: ${j.tool.title}` : `Using a tool: ${j.tool.title}`;
  if (j.progress) return `Step ${j.progress.step} of ${j.progress.of}`;
  if (j.helpers.some(p => p.state === 'running' || p.state === 'queued')) return 'Its helpers are at work';
  return j.thinking ? 'Thinking' : 'Working';
}
const where = j => (j.by ? `For ${j.by}` : j.folder ? `Workspace: ${j.folder}` : j.space === 'phone' ? 'From your phone' : j.space === 'reminder' ? 'A scheduled request' : /^(?:matrix|telegram|discord):/.test(j.space) ? 'From a chat room' : j.space === 'home game' ? 'A game' : j.space === 'app' ? 'From another program' : '');
const stopIt = async (b, id) => { if (await sure('Stop this?', 'What was done so far stays. It cannot be carried on afterwards.', 'Stop it')) run(b, `/jobs/${id}/stop`, {}, 'It is stopped.'); };
const state = j => make('p', j.tool?.asking || j.state !== 'running' ? 'mg-state wait' : 'mg-state', doing(j));
const helpers = j => { const ul = make('ul', 'mg-helpers'); ul.append(...j.helpers.map(helperRow)); return j.helpers.length ? ul : null; };
/** One piece of work on the overview. A touch anywhere on it shows all there is to know, only Stop does something else. */
function work(j) {
  const title = button(j.about || KIND[j.kind] || KIND.text, 'mg-open', () => details(j.id)); if (j.about) own(title);
  const h = make('h3'); h.append(named(title, 'work ' + j.id));
  return box('mg-group mg-work', box('mg-head', h, named(iconButton('Stop', 'stop', '', b => stopIt(b, j.id)), 'stop ' + j.id)),
    about(j), state(j), j.progress ? bar(j.progress.step, j.progress.of, 'How far it is') : null, j.helpers.length ? make('p', 'small', j.helpers.length === 1 ? '1 helper' : `${j.helpers.length} helpers`) : null);
}
/**
 * One piece of work on a page of its own, while it runs and after it has ended: what was asked, who works on it, and the words so far.
 * What a guest asked is not told to the owner, so there only the facts stand.
 */
function details(id, title = '') {
  let seen = null, closed = false, busy = false, over = false, drawn = '', known = now.jobs.find(j => j.id === id), request = known?.about || title;
  const head1 = make('div', 'mg-part'), said = make('div', 'mg-answer'), foot = make('div', 'mg-foot-acts mg-dock');
  const ended = async () => {
    try { seen = await window.atlasTalk.job(id); } catch (e) { if (e.status !== 404) return false; }
    over = !seen || !!seen.result; return over;
  };
  const talkOn = () => window.atlasChat({ workspace: seen.workspaceId && known?.folder ? { id: seen.workspaceId, name: known.folder } : null, turns: [{ q: request || 'What did you do?', a: seen.text, job: id }], title: request });
  const paint = () => {
    const j = known, ok = seen?.result === 'ok', h = make('h3', 'mg-request', request || KIND[j?.kind ?? seen?.kind] || KIND.text); if (request) own(h);
    const how = ok ? 'Finished' : seen?.result === 'stopped' ? 'Stopped' : 'Did not finish';
    put(head1, [['card', box('mg-card mg-machine', h, over ? seen && make('p', ok ? 'mg-state done' : 'mg-state wait', how) : j && state(j),
      over ? seen && facts(seen.brainName) : j && about(j), !over && j?.progress ? bar(j.progress.step, j.progress.of, 'How far it is') : null)],
    ['helpers', !over && j?.helpers.length ? (() => { const s = make('section'); s.append(make('h2', 'mg-cap', 'Helpers'), box('mg-card', helpers(j))); return s; })() : null],
    ['gone', over && !seen ? make('p', 'small mg-none', 'Your PC does not have this answer any more.') : null]]);
    const key = seen ? `${seen.result ?? ''} ${(seen.text ?? '').length} ${(seen.files ?? []).length}` : '';
    if (key !== drawn) { drawn = key; if (seen && (seen.result || seen.text)) window.atlasTalk.draw(said, seen, !over); }
    put(foot, [['stop', !over && j ? named(button('Stop', 'stop', b => stopIt(b, id)), 'stop here') : null],
      ['chat', over && ok && seen.text && seen.kind === 'text' ? named(button('Go on in the chat', 'primary', () => { if (!window.atlasTalk.show(id)) talkOn(); }), 'chat here') : null]]);
  };
  const look1 = async () => {
    if (busy || over || closed) return; busy = true;
    known = now?.jobs.find(j => j.id === id) ?? known; const runs = now?.jobs.some(j => j.id === id);
    // The words of a guest's answer are not asked for: the PC would not tell them.
    if (!runs) await ended(); else if (known.by === '' && known.kind === 'text') { try { seen = await window.atlasTalk.job(id); over = !!seen.result; } catch { /* the page says by itself that the PC is away */ } }
    busy = false; if (!closed) paint();
  };
  const o = open('Details', { look: () => look1(), closed() { closed = true; } });
  o.el.append(head1, said, foot); if (known) paint(); look1();
}

const pausing = () => dialog(end => [make('h2', '', 'Pause Atlas?'),
  choice('pause', 'Pause now', 'Work on this PC stops for now and the graphics card is freed. Waiting work stays in line.', () => end('pause')),
  choice('hold', 'Finish this, then stop', 'What is running is finished first. Then the graphics card is freed, and new work waits until you resume.', () => end('drain')),
  box('mg-buttons', button('Cancel', '', () => end(false)))]);
const SAID = { pause: 'Atlas is paused, and the graphics card is free.', drain: 'Atlas finishes what is running, and starts nothing new.' };
function machine() {
  const s = now.switch, words = { open: 'Atlas is running', paused: 'Atlas is paused', held: 'Atlas is stopped', draining: 'Atlas finishes its work, then stops' }[s], c = now.card;
  // With nothing at work there is nothing to choose: one touch frees the card, and Resume stands in its place.
  const act = s === 'open' ? iconButton('Pause Atlas', 'pause', '', async b => { const action = now.jobs.length ? await pausing() : 'pause'; if (action) run(b, '/switch', { action }, SAID[action]); })
    : button('Resume', 'mg-pill', b => run(b, '/switch', { action: 'resume' }, 'Atlas is running again.'));
  const parts = [box('mg-head', make('h2', 'mg-lamp ' + s, words), named(act, 'switch'))];
  if (c) parts.push(facts(c.name.replace(/^NVIDIA (?:GeForce )?/, ''), `${gb(c.usedMb)} of ${gb(c.totalMb)} GB`, c.tempC === null ? '' : `${Math.round(c.tempC)} °C`), bar(c.usedMb, c.totalMb, 'Memory of the graphics card in use'));
  parts.push(make('p', 'small', now.loaded.length ? `Loaded: ${now.loaded.map(l => l.name).join(', ')}` : 'No model is loaded.'));
  if (!now.jobs.length) parts.push(make('p', 'small', 'Nothing is running right now.'));
  return box('mg-card mg-machine', ...parts);
}
/** Looks like the box to type in of the chat, and leads to it: a new conversation, with the keyboard open. */
function asking1() {
  return named(button('Ask a question', 'mg-ask-row', () => { if (!window.atlasChat?.({})) choose('chat'); }), 'ask');
}

/** What else goes on. A row leads to the page that deals with it, when there is one. */
function others() {
  const m = now.more, rows = [], to = (run, path, title, words, value) => rows.push(named(link(path, title, words, run, value), 'also ' + title));
  for (const d of now.downloads) rows.push(box('mg-group', box('mg-row', make('span', '', `Downloading ${d.name}`), make('span', 'mg-value', d.totalBytes ? `${Math.floor(d.doneBytes / d.totalBytes * 100)}%` : 'Waiting')), d.totalBytes ? bar(d.doneBytes, d.totalBytes, d.name) : null,
    named(button(undefined, 'mg-cover', () => goTo('control', openShop)), 'load ' + d.name)));
  for (const el of rows) el.lastChild.setAttribute('aria-label', 'Downloads');
  if (m.reminders) to(() => goTo('home', openReminders), 'bell', 'Reminders', m.nextReminder ? `The next one: ${new Date(m.nextReminder).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : '', String(m.reminders));
  if (m.searches) to(() => choose('home'), 'search', 'Searches at home', '', `Running: ${m.searches}`);
  if (m.commands) to(() => choose('workspace'), 'folder', 'Commands in the terminal', '', `Running: ${m.commands}`);
  if (m.proof || m.proofWaiting) rows.push(row('Atlas Proof', `At work: ${m.proof}`, m.proofWaiting ? `Waiting: ${m.proofWaiting}` : ''));
  if (m.drafts) to(() => goTo('control', openDrafts), 'mail', 'Emails written for you', 'Read them, then send them.', String(m.drafts));
  return rows.length ? section('Also', ...rows) : null;
}

// ---------- what ended lately

const SHOWN = 3, NEWS_MS = 60_000;
let news = [], newsAt = 0, had = '', all1 = false;
/** When it ended: the time today, the day before that. */
function ago(at) {
  const d = new Date(at); return d.toDateString() === new Date(now.at).toDateString() ? time(at) : d.toLocaleDateString([], { weekday: 'short' });
}
/** Asked only when a piece of work has come or gone, and now and then. */
async function hear() {
  const key = now.jobs.map(j => j.id).join(' '); if (key === had && Date.now() - newsAt < NEWS_MS) return;
  had = key; newsAt = Date.now();
  try { const { done: list } = await ask('/news?since=0'); if (!on || !Array.isArray(list)) return; news = list.reverse(); calmly('overview', overview); } catch { /* an older Atlas has no news, and a PC that is away is said elsewhere */ }
}
function lately() {
  if (!news.length) return null;
  const rows = (all1 ? news : news.slice(0, SHOWN)).map(n => {
    const b = named(link(n.ok ? 'done' : 'no', own(make('span', '', n.title)), box('small', make('span', '', ago(n.at)), ...n.ok ? [] : [' \u00B7 ', make('span', '', 'Did not finish')]), () => { if (!window.atlasTalk?.show(n.id)) details(n.id, n.title); }), 'done ' + n.id);
    b.classList.add('mg-ended', n.ok ? 'good' : 'bad'); return b;
  });
  if (!all1 && news.length > SHOWN) rows.push(named(button('Show all', 'mg-all', () => { all1 = true; overview(); }), 'all'));
  return section('Ended lately', ...rows);
}

function draw() {
  drawAsks();
  tellPage(now);
  if (version) version.textContent = `Atlas ${now.version}`;
  if (isOpen('now')) hear();
  calmly('overview', overview);
}
function overview() {
  if (!on || !now) return;
  const running = now.jobs.length ? section('Working now') : null; if (running) put(running.lastChild, now.jobs.map(j => ['job ' + j.id, work(j)]));
  put(rest, [['machine', machine()], ['ask', asking1()], ['now', running], ['done', lately()], ['others', others()]]);
}

// ---------- keeping it fresh

async function look() {
  if (!on || document.hidden) return;
  if (asking) { again = true; return; }
  asking = true; clearTimeout(timer);
  try { now = await ask(''); page.classList.remove('stale'); lost.hidden = true; if (on) { draw(); } }
  catch (e) { if (e.status === 401 || e.status === 404) { stop(); gone(); } else { page.classList.add('stale'); if (now) lost.hidden = false; else put(rest, [['away', empty('refresh', 'Your PC is not answering. Atlas tries again by itself.', '', button('Try again', 'mg-btn', () => look()))]]); } }
  asking = false;
  if (!on) return;
  if (again) { again = false; timer = setTimeout(look, 300); } else timer = setTimeout(look, EVERY);
}
document.addEventListener('visibilitychange', () => look());
window.addEventListener('online', () => look());

// The strip over the box to type in (member.js). An older member.js uses the first name.
for (const name of ['atlas-show-overview', 'atlas-show-questions']) window.addEventListener(name, () => { if (on && now) showAsks(); });
window.addEventListener('atlas-sent', () => look());

function build() {
  for (const name of ['owner', 'pages']) { const css = make('link'); css.rel = 'stylesheet'; css.href = `${name}.css`; document.head.append(css); }
  tabs = frame();
  const over = addPage('now', 'Overview', 'overview', { build() { /* made below */ }, show() { if (now) draw(); } });
  page = over.el; count = make('span', 'mg-count'); count.hidden = true; over.b.append(count);
  const talks = window.atlasTalk;
  addPage('chat', 'Chat', 'chat', { room: true, show() { if (now) drawAsks(); },
    title() { const t = talks?.title(); return t ? own(make('span', '', t)) : 'Chat'; },
    buttons() { const b = button(undefined, 'icon-btn', () => talks.list()); b.setAttribute('aria-label', 'Earlier chats'); b.append(icon('clock', 22)); return talks ? [b] : []; } });
  window.addEventListener('atlas-chat', () => { if (on && isOpen('chat')) head(); });
  window.addEventListener('atlas-page', () => strip());
  // Each has a file of its own.
  for (const [id, words, path, part] of [['workspace', 'Workspace', 'folder', workspace], ['home', 'Home', 'home', home], ['control', 'Control', 'control', control]]) addPage(id, words, path, { ...part, show() { if (now) drawAsks(); part.show?.(); if (now) part.look?.(now); } });
  asks = make('div', 'mg-asks'); asks.setAttribute('aria-live', 'polite'); rest = make('div', 'mg-rest');
  page.append(asks, rest);
  strips = button(undefined, 'mg-strip', () => { if (on && now) showAsks(); }); strips.append(make('span'), icon('more', 18)); strips.hidden = true; lost = make('p', 'mg-lost', 'Your PC is not answering. Atlas tries again by itself.'); lost.setAttribute('role', 'status'); lost.hidden = true; tabs.before(lost, strips);
  brand = document.querySelector('.bar-name');
  allowedRow = button(undefined, 'sheet-row', () => setTimeout(showAllowed)); allowedRow.hidden = true;
  const text = make('span'); text.append('What Atlas may do without asking', make('span', 'small')); allowedRow.append(icon('key'), text);
  version = make('span', 'small'); document.getElementById('who')?.append(version); document.getElementById('menu-list')?.append(allowedRow); document.getElementById('menu-open')?.addEventListener('click', allowed);
}
/** Called by member.js. ended: what to do when this phone is no longer let in. */
export function start(ended) {
  gone = ended;
  if (!page) build();
  if (!on) { on = true; window.atlasOwner = { ask, choose, say }; allowed(); tabs.hidden = false; brand.hidden = true; document.body.classList.add('owner'); choose(last(), false); }
  else document.getElementById('room').hidden = !isOpen('chat');
  look();
}
export function stop() {
  on = false; clearTimeout(timer); now = null; delete window.atlasOwner; tray?.end(false); for (const c of cards.values()) c.remove(); cards.clear(); done.clear(); forget(); lock();
  if (page) { tell(0, 0); clear(); strips.hidden = lost.hidden = true; allowedRow.hidden = tabs.hidden = true; brand.hidden = false; news = []; newsAt = 0; had = ''; all1 = false; version.textContent = ''; for (const el of [asks, rest]) el.textContent = ''; document.body.classList.remove('owner'); delete document.body.dataset.page; }
}
/** Signing out cannot be taken back from here: a new code from the PC is needed. */
export const leaving = () => sure('Sign out?', 'The chats on this phone are deleted. To come back you need a new code from your PC.', 'Sign out');
export { ask, look };
