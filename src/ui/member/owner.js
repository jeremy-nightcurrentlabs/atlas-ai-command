// The owner's own page: what Atlas is doing, what waits for a yes, and stop and pause. The door offers it to a phone that
// the owner let in on the PC, and to nobody else. For everybody else this file does nothing: every request it makes is refused.
const EVERY = 5000, ARM_MS = 700, SURE_MS = 4000;
const NUMBER = new Intl.NumberFormat();
const PAGE = 'atlas.page';     // where the page that was open last is remembered
let page, tabs, count, line, asks, rest, jobs, idle, brand, allowedRow, gone = () => {};
let now = null, timer = 0, asking = false, again = false, on = false, waiting = null, finger = false, late = false, scrolled = 0;
let unlocked = { ticket: '', until: 0 };
const cards = new Map();       // the questions on the page. A card stays the same thing while it waits, so nothing moves under a finger

function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
function box(cls, ...parts) { const d = make('div', cls); d.append(...parts.filter(Boolean)); return d; }
function button(words, cls, run) { const b = make('button', cls, words); b.type = 'button'; b.addEventListener('click', () => run(b)); return b; }
/** A button that is only a picture. It says its words to a screen reader. */
function iconButton(label, path, cls, run) { const b = button(undefined, 'mg-icon ' + cls, run); b.setAttribute('aria-label', label); b.append(icon(path)); return b; }
const PATHS = { pause: 'M9 6v12M15 6v12', stop: 'M8 8h8v8H8z', hold: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2', more: 'M9 6l6 6-6 6', done: 'M5 12.5l4.5 4.5L19 7.5', no: 'M6.5 6.5l11 11M17.5 6.5l-11 11', key: 'M12 3l7 3v5.500c0 4.300-2.900 7.800-7 9.500-4.100-1.700-7-5.200-7-9.500V6zM9 12l2.200 2.200L15.200 10' };
function icon(path, size = 20) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  p.setAttribute('d', PATHS[path]); if (path === 'stop') svg.setAttribute('class', 'full'); svg.append(p); return svg;
}
/** Gives a button a name, so that it is found again after its part of the page was drawn anew. */
function named(b, key) { b.dataset.k = key; return b; }
/** Words from a person or a model: they keep their own direction, and are never translated. */
function own(el) { el.dir = 'auto'; el.setAttribute('translate', 'no'); return el; }
/** Short facts in a row, with a dot between them. */
function facts(...all) {
  const p = make('p', 'mg-facts');
  for (const f of all.filter(Boolean)) { if (p.firstChild) p.append(' \u00B7 '); p.append(typeof f === 'string' ? make('span', '', f) : f); }
  return p;
}
const time = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const gb = mb => (mb / 1024).toFixed(1).replace(/\.0$/, '');
function lasting(ms) {
  const min = Math.floor(ms / 60_000), hours = Math.floor(min / 60);
  return min < 1 ? 'Began just now' : min < 60 ? `Began ${min} min ago` : `Began ${hours} h ${min % 60} min ago`;
}
function bar(done, of, label) { const p = make('progress', 'mg-bar'); p.max = of; p.value = Math.min(done, of); p.setAttribute('aria-label', label); return p; }

/** One request. When the PC wants the PIN first, it is asked for here, and the request is made again. */
async function ask(path, body) {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (unlocked.ticket && Date.now() < unlocked.until) headers['x-atlas-unlock'] = unlocked.ticket;
  const r = await fetch('/api/owner' + path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  if (r.status === 423 && path !== '/unlock' && await pin()) return ask(path, body);
  if (!r.ok) throw Object.assign(new Error((data && data.error) || 'That did not work. Try again.'), { status: r.status });
  return data;
}

// ---------- boxes in front of the page

let titles = 0;        // the PIN may be asked for over another sheet
/** build: what stands in it. shown: called once it is on the page. */
function dialog(build, shown) {
  return new Promise(done => {
    const d = make('dialog', 'sheet mg-box');
    const from = document.activeElement?.dataset.k;
    const end = v => {
      if (d.close && d.open) d.close();
      d.remove();
      // The keyboard goes back to where it was, also when that part of the page was drawn anew in the meantime.
      if (from && document.activeElement === document.body) [...rest.querySelectorAll('[data-k]')].find(b => b.dataset.k === from)?.focus({ preventScroll: true });
      done(v);
    };
    d.append(...build(end));
    const title = d.querySelector('h2'); if (title) { title.id = `mg-title-${++titles}`; d.setAttribute('aria-labelledby', title.id); }
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    // A touch beside the sheet is a No. Only when it also began there: a finger that slides off the sheet closes nothing.
    const beside = e => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let began = false;
    d.addEventListener('pointerdown', e => { began = beside(e); });
    d.addEventListener('click', e => { if (began && beside(e)) end(false); });
    document.body.append(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
    shown?.();
  });
}
/** One row of a sheet: a picture, what it does, and what that means. */
function choice(path, title, words, run) {
  const b = button(undefined, 'sheet-row mg-choice', run), text = make('span', 'mg-choice-text');
  text.append(make('span', 'mg-choice-title', title), make('span', 'small', words)); b.append(icon(path), text); return b;
}
const sure = (title, words, yes) => dialog(end => [make('h2', '', title), make('p', '', words),
  box('mg-buttons', button('Cancel', '', () => end(false)), button(yes, 'primary', () => end(true)))]);
function pin() {
  return dialog(end => {
    const f = make('form'), input = make('input'), label = make('label', '', 'Your PIN'), problem = make('p', 'problem');
    input.type = 'password'; input.id = 'mg-pin'; input.autocomplete = 'off'; label.htmlFor = 'mg-pin'; problem.setAttribute('role', 'alert');
    const go = make('button', 'primary', 'Go on'); go.type = 'submit';
    f.append(make('h2', '', 'Enter your PIN'), make('p', '', 'It is the PIN you set on the PC. This phone stays unlocked for ten minutes.'), label, input, problem, box('mg-buttons', button('Cancel', '', () => end(false)), go));
    f.addEventListener('submit', async e => {
      e.preventDefault(); go.disabled = true;
      try { const out = await ask('/unlock', { pin: input.value }); unlocked = { ticket: out.ticket, until: out.unlockedUntil }; end(true); }
      catch (err) { problem.textContent = err.message; input.value = ''; go.disabled = false; input.focus(); }
    });
    return [f];
  });
}
/** Does something, and says so in the line at the bottom when it did not work. */
async function run(b, path, body, said = '') {
  b.disabled = true;
  try { await ask(path, body); say(said); } catch (e) { say(e.message, true); }
  b.disabled = false;
  await look();
}
let quiet = 0;
function say(words, bad = false) {
  clearTimeout(quiet); line.textContent = words; line.className = 'mg-said' + (bad ? ' bad' : ''); line.hidden = !words;
  if (words) quiet = setTimeout(() => { line.hidden = true; }, bad ? 8000 : 4000);
}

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
  if (plain(a.summary) !== plain(a.title)) { const s = make('div', a.risk === 'run' ? 'mg-what mono' : 'mg-what', a.summary); s.dir = 'auto'; parts.push(s); }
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
  } else { el.remove(); if (how !== 'gone' && !page.hidden) say(ANSWERED[how]); }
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
  const list = all.filter(a => !done.has(a.id)).sort((a, b) => a.askedAt - b.askedAt), chat = page.hidden;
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
/** How many questions wait: on the switch and in the name of the page. elsewhere: those that the conversation does not show. */
function tell(n, elsewhere) {
  count.textContent = n || ''; count.hidden = !n; document.title = n ? `(${n}) Atlas` : 'Atlas';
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
const HELPER = { builder: ['Builder', 'Building'], looker: ['Looker', 'Looking something up'], checker: ['Checker', 'Checking the work'], tester: ['Tester', 'Writing tests'], repairer: ['CodeForge', 'Working on the code'] };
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
const where = j => (j.by ? `For ${j.by}` : j.folder ? `Workspace: ${j.folder}` : j.space === 'phone' ? 'From your phone' : j.space === 'reminder' ? 'A scheduled request' : j.space.startsWith('matrix:') ? 'From a chat room' : j.space === 'home game' ? 'A game' : j.space === 'app' ? 'From another program' : '');
function work(j) {
  const title = make('h3', '', j.about || KIND[j.kind] || KIND.text), helpers = make('ul', 'mg-helpers'); helpers.append(...j.helpers.map(helperRow));
  if (j.about) own(title);
  const stop = named(iconButton('Stop', 'stop', '', async b => { if (await sure('Stop this?', 'What was done so far stays. It cannot be carried on afterwards.', 'Stop it')) run(b, `/jobs/${j.id}/stop`, {}, 'It is stopped.'); }), 'stop ' + j.id);
  return box('mg-group', box('mg-head', title, stop), facts(j.brain, where(j), lasting(now.at - j.createdAt)),
    make('p', j.tool?.asking || j.state !== 'running' ? 'mg-state wait' : 'mg-state', doing(j)),
    j.progress ? bar(j.progress.step, j.progress.of, 'How far it is') : null, j.helpers.length ? helpers : null);
}

const pausing = () => dialog(end => [make('h2', '', 'Pause Atlas?'),
  choice('pause', 'Pause now', 'Work on this PC stops for now and the graphics card is freed. Waiting work stays in line. A training that is running is paused too, and you resume it by itself.', () => end('pause')),
  choice('hold', 'Finish, then hold', 'What is running is finished first. Then the graphics card is freed, and new work waits until you resume.', () => end('drain')),
  box('mg-buttons', button('Cancel', '', () => end(false)))]);
const SAID = { pause: 'Atlas is paused.', drain: 'Atlas finishes what is running, and starts nothing new.' };
function machine() {
  const s = now.switch, words = { open: 'Atlas is running', paused: 'Atlas is paused', held: 'Atlas is on hold', draining: 'Atlas finishes its work, then holds' }[s], c = now.card;
  const act = s === 'open' ? iconButton('Pause Atlas', 'pause', '', async b => { const action = await pausing(); if (action) run(b, '/switch', { action }, SAID[action]); })
    : button('Resume', 'mg-pill', b => run(b, '/switch', { action: 'resume' }, 'Atlas is running again.'));
  const parts = [box('mg-head', make('h2', 'mg-lamp ' + s, words), named(act, 'switch'))];
  if (c) parts.push(facts(c.name.replace(/^NVIDIA (?:GeForce )?/, ''), `${gb(c.usedMb)} of ${gb(c.totalMb)} GB`, c.tempC === null ? '' : `${Math.round(c.tempC)} °C`), bar(c.usedMb, c.totalMb, 'Memory of the graphics card in use'));
  parts.push(make('p', 'small', now.loaded.length ? `Loaded: ${now.loaded.map(l => l.name).join(', ')}` : 'No model is loaded.'));
  return box('mg-card mg-machine', ...parts);
}

const NIGHT = { checking: 'Checking the model and the card', loading: 'Loading the model', validation: 'Preparing the check questions', training: 'Preparing new exercises', fitting: 'Training and grading', probing: 'Checking code predictions',
  tuning: 'Tuning the inner layers', grading: 'Comparing it with the original', paused: 'Paused', done: 'Finished', failed: 'Interrupted', stopped: 'Stopped' };
const LESSON = { training: 'Training', paused: 'Paused', done: 'Finished', failed: 'Did not work', stopped: 'Stopped' };
const ENDED = { done: at => `Finished at ${at}`, stopped: at => `Stopped at ${at}`, failed: at => `Interrupted at ${at}`, paused: at => `Paused at ${at}` };
/** When something ended: the time alone for today, and with the day for everything before. */
function ended(phase, at) {
  const words = NIGHT[phase] || 'Finished'; if (!at) return words;
  if (new Date(at).toDateString() === new Date(now.at).toDateString() && ENDED[phase]) return ENDED[phase](time(at));
  return `${words} \u00B7 ${new Date(at).toLocaleString([], { ...(now.at - at < 6 * 86_400_000 ? { weekday: 'short' } : { day: 'numeric', month: 'short' }), hour: 'numeric', minute: '2-digit' })}`;
}
// What was folded open or shut stays so while the page is drawn again, until the work begins or ends.
const folds = new Map();
function fold(key, open, title, state, ...parts) {
  const d = make('details', 'mg-fold'), head = named(make('summary'), 'fold ' + key), text = box('mg-fold-text', title, state);
  d.dataset.fold = key; if (open) d.dataset.usual = 'open';
  head.append(text, icon('more')); d.append(head, box('mg-fold-body', ...parts));
  head.addEventListener('click', () => folds.set(key, !d.open));
  return d;
}
function pairs(rows) {
  const dl = make('dl', 'mg-pairs');
  for (const [label, value] of rows.filter(r => r[1] !== '')) dl.append(box('', make('dt', '', label), make('dd', '', value)));
  return dl;
}
function training(t) {
  const parts = [], n = t.night, l = t.lessons, act = (key, words, action, said) => named(button(words, 'mg-btn', b => run(b, '/training', { action }, said)), 'training ' + key);
  if (n) {
    const right = (a, of) => `${a} of ${of} right`, g = n.grade;
    parts.push(fold(n.busy ? 'night busy' : 'night', n.busy, make('h3', '', n.goal || 'Overnight training'),
      make('p', n.busy ? 'mg-state' : 'small', n.stopping ? 'Saving what it has learned' : n.busy ? NIGHT[n.phase] || 'Working' : ended(n.phase, n.endedAt)),
      n.busy && n.of ? box('mg-far', bar(n.step, n.of, 'How far this step is'), make('span', 'small', `${n.step} of ${n.of}`)) : null,
      !n.busy && n.message ? make('p', 'small', n.message) : null,
      pairs([['Model', n.model], ['Ends by', n.busy ? time(n.until) : ''], ['Rounds', String(n.rounds)], ['Better versions kept', String(n.kept)], ['Exercises', NUMBER.format(n.examples)],
        ['Test before', g ? right(g.before, g.of) : ''], ['Test after', g ? right(g.after, g.of) : ''],
        ['Result', g ? (g.verdict === 'better' ? 'The trained version won' : g.verdict === 'worse' ? 'The original won' : 'No clear difference') : '']]),
      n.stopping ? null : box('mg-buttons', ...(n.busy ? [act('pause', 'Pause training', 'pause', 'The training is paused. Its rounds are saved.'),
        n.rounds > 0 && ['training', 'validation', 'fitting', 'probing', 'tuning'].includes(n.phase) ? act('finish', 'Finish now', 'finish', 'It ends early and tests what it has learned.') : null].filter(Boolean)
        : n.canResume ? [act('resume', 'Resume training', 'resume', 'The training goes on.')] : []))));
  }
  if (l?.state === 'training' || l?.state === 'paused') {
    parts.push(box('mg-group', make('h3', '', 'Lessons'), make('p', l.state === 'training' ? 'mg-state' : 'mg-state still', LESSON[l.state]), bar(l.step, l.of, 'How far the lessons are'),
      box('mg-buttons', l.state === 'paused' ? act('lessons', 'Resume lessons', 'lessons-resume', 'The lessons go on.') : act('lessons', 'Pause lessons', 'lessons-pause', 'The lessons are paused.'), act('lessons stop', 'Stop lessons', 'lessons-stop', 'The lessons are stopped.'))));
  } else if (LESSON[l?.state]) parts.push(row('Lessons', LESSON[l.state]));
  // An older Atlas says nothing about starting one. Then it is started on the PC.
  const s = t.start, idling = !n?.busy && !['training', 'paused'].includes(l?.state);
  if (idling && s?.can) parts.push(box('mg-group mg-begin', parts.length ? null : make('p', 'small', 'No training is running.'), named(button('Start a training', 'mg-btn', () => begin(now.training.start)), 'training start')));
  else if (idling && s?.why) parts.push(make('p', 'small mg-group', s.why));
  else if (!parts.length) parts.push(make('p', 'small mg-group', 'No training is running. Start one on the PC, under Training Academy.'));
  return section('Training Academy', ...parts);
}
/** Choosing what to train and for how long. */
const begin = start => dialog(end => {
  let goal = start.goals[0]?.id, hours = start.hours[0];
  const goals = make('div', 'mg-goals'), times = make('div', 'mg-hours'), until = make('p', 'mg-until'), problem = make('p', 'problem'); problem.setAttribute('role', 'alert');
  const paint = () => {
    for (const b of goals.children) b.setAttribute('aria-checked', String(b.dataset.v === goal));
    for (const b of times.children) b.setAttribute('aria-checked', String(Number(b.dataset.v) === hours));
    until.textContent = `Ends at about ${time(Date.now() + hours * 3_600_000)}`;
  };
  const pick = (place, label, b, v, take) => { b.dataset.v = v; b.setAttribute('role', 'radio'); place.setAttribute('role', 'radiogroup'); place.setAttribute('aria-label', label); place.append(b); b.addEventListener('click', () => { take(); paint(); }); };
  for (const g of start.goals) { const b = button(undefined, 'sheet-row', () => {}); b.append(make('span', '', g.name), icon('done')); pick(goals, 'What to practise', b, g.id, () => { goal = g.id; }); }
  for (const h of start.hours) { const b = button(`${h} h`, '', () => {}); b.setAttribute('aria-label', `${h} hours`); pick(times, 'How long', b, h, () => { hours = h; }); }
  const go = button('Start', 'primary', async () => {
    go.disabled = true; problem.textContent = '';
    try { await ask('/training', { action: 'start', hours, goal }); end(true); say('The training begins.'); look(); }
    catch (e) { problem.textContent = e.status === 423 ? 'Nothing was started. It needs your PIN.' : e.message; go.disabled = false; }
  });
  paint();
  return [make('h2', '', 'Start a training'), goals, make('h3', 'mg-cap', 'How long'), times, until,
    make('p', 'small', 'It uses the graphics card the whole time, so answers from models on this PC may wait until it ends or you pause it.'),
    problem, box('mg-buttons', button('Cancel', '', () => end(false)), go)];
});
const section = (title, ...parts) => { const s = make('section'); s.append(make('h2', 'mg-cap', title), box('mg-card mg-list', ...parts)); return s; };
/** A name on one side, what there is to say about it on the other. */
function row(name, value, more = '', done = 0, of = 0) {
  return box('mg-group', box('mg-row', make('span', '', name), make('span', 'mg-value', value)), more ? make('p', 'small', more) : null, of ? bar(done, of, name) : null);
}
function others() {
  const m = now.more, rows = [];
  if (now.test) rows.push(row(`Testing a model: ${now.test.name}`, now.test.of ? `${now.test.done} of ${now.test.of}` : 'Loading the model', '', now.test.done, now.test.of));
  for (const d of now.downloads) rows.push(row(`Downloading ${d.name}`, d.totalBytes ? `${Math.floor(d.doneBytes / d.totalBytes * 100)}%` : 'Waiting', '', d.doneBytes, d.totalBytes));
  if (m.proof || m.proofWaiting) rows.push(row('Atlas Proof', `At work: ${m.proof}`, m.proofWaiting ? `Waiting: ${m.proofWaiting}` : ''));
  if (m.commands) rows.push(row('Commands in the terminal', `Running: ${m.commands}`));
  if (m.searches) rows.push(row('Searches at home', `Running: ${m.searches}`));
  if (m.drafts) rows.push(row('Emails written for you', String(m.drafts), 'Waiting to be read on your PC'));
  if (m.reminders) rows.push(row('Reminders', `Open: ${m.reminders}`, m.nextReminder ? `The next one: ${new Date(m.nextReminder).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''));
  return rows.length ? section('Also', ...rows) : null;
}

// ---------- drawing. Only what is different is drawn again: the rest of the page, the scrolling and the keyboard stay where they are.

const shown = new Map();
/** Puts parts into a place on the page. all: [a name for the part, the part as it should be now]. */
function put(place, all) {
  const list = all.filter(([, el]) => el), kept = [];
  for (const [key, el] of list) {
    const was = shown.get(key), html = was?.el === el ? was.html : el.outerHTML;
    if (was?.html === html && was.el.parentNode === place) { kept.push(was.el); continue; }
    for (const d of el.querySelectorAll('details')) { if (was && !was.html.includes(`data-fold="${d.dataset.fold}"`)) folds.delete(d.dataset.fold); d.open = folds.get(d.dataset.fold) ?? d.dataset.usual === 'open'; }
    const focus = was?.el.contains(document.activeElement) ? document.activeElement.dataset.k : undefined;
    if (was?.el.parentNode === place) was.el.replaceWith(el); else place.append(el);
    shown.set(key, { el, html, place }); kept.push(el);
    if (focus) [...el.querySelectorAll('[data-k]')].find(b => b.dataset.k === focus)?.focus({ preventScroll: true });
  }
  for (const [key, was] of shown) if (was.place === place && !kept.includes(was.el)) { was.el.remove(); shown.delete(key); }
  kept.forEach((el, i) => { if (place.children[i] !== el) place.insertBefore(el, place.children[i] ?? null); });
}
function draw() {
  drawAsks();
  // While a finger is on the page nothing is taken away from under it.
  if (finger) { late = true; return; }
  late = false;
  put(jobs, now.jobs.map(j => ['job ' + j.id, work(j)]));
  jobs.parentNode.hidden = !now.jobs.length; idle.hidden = now.jobs.length > 0;
  put(rest, [['machine', machine()], ['now', jobs.parentNode], ['idle', idle], ['training', now.training ? training(now.training) : null], ['others', others()], ['foot', make('p', 'small mg-foot', `Atlas ${now.version}`)]]);
}

// ---------- keeping it fresh

async function look() {
  if (!on || document.hidden) return;
  if (asking) { again = true; return; }
  asking = true; clearTimeout(timer);
  try { now = await ask(''); page.classList.remove('stale'); if (on) { draw(); } }
  catch (e) { if (e.status === 401 || e.status === 404) { stop(); gone(); } else { page.classList.add('stale'); say('Your PC is not answering. Atlas tries again by itself.', true); } }
  asking = false;
  if (!on) return;
  if (again) { again = false; timer = setTimeout(look, 300); } else timer = setTimeout(look, EVERY);
}
document.addEventListener('visibilitychange', () => look());

function choose(to, keep = true) {
  for (const b of tabs.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === to));
  // Both pages scroll in the same place, so where the overview was is kept.
  const place = page.parentNode; if (!page.hidden) scrolled = place.scrollTop;
  page.hidden = to !== 'manage'; document.getElementById('room').hidden = to === 'manage';
  document.body.dataset.page = to === 'manage' ? 'manage' : 'chat';
  if (to === 'manage') place.scrollTop = scrolled;
  line.hidden = true;
  if (now) drawAsks();       // the questions stand on the page that is open
  if (keep) { try { localStorage.setItem(PAGE, to); } catch { /* not allowed here: it opens with the overview next time */ } }
}
function last() { try { return localStorage.getItem(PAGE) === 'ask' ? 'ask' : 'manage'; } catch { return 'manage'; } }
// The strip over the box to type in (member.js). An older member.js uses the first name.
for (const name of ['atlas-show-overview', 'atlas-show-questions']) window.addEventListener(name, () => { if (on && now) showAsks(); });
window.addEventListener('atlas-sent', () => look());

function build() {
  const css = make('link'); css.rel = 'stylesheet'; css.href = 'owner.css'; document.head.append(css);
  const tab = (words, to) => { const b = button(undefined, '', () => choose(to)); b.dataset.tab = to; b.append(make('span', '', words)); return b; };
  tabs = make('nav', 'mg-tabs'); tabs.setAttribute('aria-label', 'Pages');
  tabs.append(tab('Overview', 'manage'), tab('Chat', 'ask'));
  count = make('span', 'mg-count'); count.hidden = true; tabs.firstChild.append(count);
  page = make('section', 'mg'); page.id = 'manage';
  line = make('p', 'mg-said'); line.setAttribute('role', 'status'); line.hidden = true;
  line.addEventListener('click', () => { line.hidden = true; });
  asks = make('div', 'mg-asks'); asks.setAttribute('aria-live', 'polite'); rest = make('div', 'mg-rest');
  const work0 = section('Working now'); jobs = work0.lastChild; idle = make('p', 'small mg-none', 'Nothing is running right now.');
  page.append(asks, rest); document.body.append(line);
  rest.addEventListener('pointerdown', () => { finger = true; });
  // A little later, because the click comes after the finger has gone.
  for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, () => { if (finger) setTimeout(() => { finger = false; if (late && on && now) draw(); }, 350); });
  brand = document.querySelector('.bar-name');
  document.querySelector('.bar-mid').append(tabs); document.getElementById('room').before(page);
  allowedRow = button(undefined, 'sheet-row', () => setTimeout(showAllowed)); allowedRow.hidden = true;
  const text = make('span'); text.append('What Atlas may do without asking', make('span', 'small')); allowedRow.append(icon('key'), text);
  document.getElementById('menu-list')?.append(allowedRow); document.getElementById('menu-open')?.addEventListener('click', allowed);
}
/** Called by member.js. ended: what to do when this phone is no longer let in. */
export function start(ended) {
  gone = ended;
  if (!page) build();
  if (!on) { on = true; window.atlasOwner = { ask }; allowed(); tabs.hidden = false; brand.hidden = true; choose(last(), false); }
  else choose(page.hidden ? 'ask' : 'manage', false);
  look();
}
export function stop() {
  on = false; clearTimeout(timer); now = null; delete window.atlasOwner; tray?.end(false); for (const c of cards.values()) c.remove(); cards.clear(); done.clear(); forget(); shown.clear(); folds.clear(); unlocked = { ticket: '', until: 0 };
  if (page) { tell(0, 0); line.hidden = allowedRow.hidden = true; page.hidden = tabs.hidden = true; brand.hidden = false; for (const el of [asks, jobs, rest]) el.textContent = ''; delete document.body.dataset.page; }
}
export { ask, look };
