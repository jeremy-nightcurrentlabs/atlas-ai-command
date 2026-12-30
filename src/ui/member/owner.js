// The owner's own page: what Atlas is doing, what waits for a yes, and stop and pause. The door offers it to a phone that
// the owner let in on the PC, and to nobody else. For everybody else this file does nothing: every request it makes is refused.
const EVERY = 5000, ARM_MS = 700, SURE_MS = 4000;
const NUMBER = new Intl.NumberFormat();
const PAGE = 'atlas.page';     // where the page that was open last is remembered
let page, tabs, count, line, asks, rest, jobs, idle, brand, gone = () => {};
let now = null, timer = 0, asking = false, again = false, order = '', on = false, waiting = null, chosen = false, finger = false, late = false, scrolled = 0;
let unlocked = { ticket: '', until: 0 };
const cards = new Map();       // the questions on the page. A card stays the same thing while it waits, so nothing moves under a finger

function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
function box(cls, ...parts) { const d = make('div', cls); d.append(...parts.filter(Boolean)); return d; }
function button(words, cls, run) { const b = make('button', cls, words); b.type = 'button'; b.addEventListener('click', () => run(b)); return b; }
/** A button that is only a picture. It says its words to a screen reader. */
function iconButton(label, path, cls, run) { const b = button(undefined, 'mg-icon ' + cls, run); b.setAttribute('aria-label', label); b.append(icon(path)); return b; }
const PATHS = { pause: 'M9 6v12M15 6v12', stop: 'M8 8h8v8H8z', hold: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM12 7.5V12l3 2', more: 'M9 6l6 6-6 6' };
function icon(path) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 20, height: 20, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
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

function dialog(build) {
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
    const title = d.querySelector('h2'); if (title) { title.id = 'mg-title'; d.setAttribute('aria-labelledby', 'mg-title'); }
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    // A touch beside the sheet is a No. Only when it also began there: a finger that slides off the sheet closes nothing.
    const beside = e => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
    let began = false;
    d.addEventListener('pointerdown', e => { began = beside(e); });
    d.addEventListener('click', e => { if (began && beside(e)) end(false); });
    document.body.append(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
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
  if (words) quiet = setTimeout(() => { line.hidden = true; }, 8000);
}

// ---------- what waits for a yes or a no

const RISK = {
  look: ['Only looks', 'This only looks at something. Nothing is changed.'],
  change: ['Changes something on your PC', 'This changes something on your PC.'],
  outside: ['Goes out to the internet', 'This reaches a service outside your PC. Read below what is sent or fetched.'],
  run: ['Runs a program on your PC', 'This runs a program on your PC. A program can do anything you can do. Read the line below with care.'],
};
const SPACE = { dashboard: 'the Try it screen', workspace: 'the Workspace screen', phone: 'your phone', reminder: 'a scheduled request' };

/** What is written, changed or sent. A long one is folded, and says so: a button shows all of it. */
function detail(text) {
  const pre = make('pre', 'mg-detail folded', text), more = button('Show all', 'mg-more', () => {
    const open = !pre.classList.toggle('folded'); more.textContent = open ? 'Show less' : 'Show all'; more.setAttribute('aria-expanded', String(open));
    if (!open) pre.scrollTop = 0;
  });
  pre.tabIndex = 0; pre.dir = 'auto'; more.hidden = true; more.setAttribute('aria-expanded', 'false');
  // Whether it is too long is known only once it stands on the page, and again when the phone is turned.
  const fits = () => { if (pre.classList.contains('folded') && pre.clientHeight) { const long = pre.scrollHeight > pre.clientHeight + 2; more.hidden = !long; pre.classList.toggle('long', long); } };
  if (window.ResizeObserver) new ResizeObserver(fits).observe(pre); else { pre.classList.remove('folded'); }
  return [pre, more];
}
function card(a) {
  const el = make('article', 'mg-ask'), [tag, words] = RISK[a.risk] || RISK.change, risky = a.risk === 'run' || a.risk === 'outside';
  el.dataset.risk = a.risk;
  const all = a.canJob ? make('input') : null; let allLine = null;
  if (all) { all.type = 'checkbox'; allLine = make('label', 'mg-check'); allLine.append(all, make('span', '', 'Yes to writing files for the rest of this answer')); }
  const no = button('No', 'mg-no', () => answer(false)), yes = button('Yes', risky ? 'mg-yes risky' : 'mg-yes primary', () => {
    // A program or the internet: one touch in passing is not a yes.
    if (risky && yes.dataset.sure !== '1') { yes.dataset.sure = '1'; yes.textContent = 'Press again to say yes'; setTimeout(() => { delete yes.dataset.sure; yes.textContent = 'Yes'; }, SURE_MS); return; }
    answer(true);
  });
  const problem = make('p', 'problem'); problem.setAttribute('role', 'alert');
  async function answer(allow) {
    no.disabled = yes.disabled = true; problem.textContent = '';
    try { await ask('/approvals/' + a.id, { allow, ...(allow && all?.checked ? { job: true } : {}) }); say(allow ? 'You said yes. Atlas carries on.' : 'You said no. Atlas will not do that.'); }
    catch (e) { if (e.status === 404) say('That question is no longer waiting. Atlas took the answer as No.', true); else { problem.textContent = e.status === 423 ? 'Nothing was done. Atlas is still waiting for your answer. Saying No needs no PIN.' : e.message; no.disabled = yes.disabled = false; return; } }
    await look();
  }
  const same = a.summary.trim().replace(/\.$/, '').toLowerCase() === a.title.trim().replace(/\.$/, '').toLowerCase();
  const parts = [make('p', 'mg-tag', tag), make('h3', '', a.title)];
  if (a.risk !== 'change') parts.push(make('p', '', words));      // for a change, the coloured line says it all
  const warn = [a.remote && `The model on ${a.remote} wants to do this on your PC. What comes out of it is sent back there.`,
    a.reads && 'If you say yes, it may read the files in the open workspace for the rest of this answer, and what it reads is sent to that PC.', a.warn].filter(Boolean);
  if (warn.length) parts.push(box('mg-warn', ...warn.map(w => make('p', '', w))));
  if (!same) { const s = make('div', a.risk === 'run' ? 'mg-what mono' : 'mg-what', a.summary); s.dir = 'auto'; parts.push(s); }
  if (a.detail) parts.push(...detail(a.detail));
  const from = make('p', 'small');
  if (a.by || SPACE[a.space]) from.append(make('span', '', a.by ? `Asked by ${a.by}.` : `Asked from ${SPACE[a.space]}.`), ' ');
  from.append(make('span', '', `No answer by ${time(a.askedAt + 5 * 60_000)} counts as No.`));
  parts.push(from);
  if (allLine) parts.push(allLine);
  parts.push(problem, box('mg-buttons', no, yes));
  el.append(...parts.filter(p => p.textContent || p === problem));
  el.arm = () => {
    const had = document.activeElement === no ? no : document.activeElement === yes ? yes : el.had; el.had = had;
    no.disabled = yes.disabled = true; clearTimeout(el.waking);
    el.waking = setTimeout(() => { no.disabled = yes.disabled = false; el.had = null; if (had && document.activeElement === document.body) had.focus({ preventScroll: true }); }, ARM_MS);
  };
  return el;
}
function drawAsks() {
  const list = [...now.approvals].sort((a, b) => a.askedAt - b.askedAt), key = [...list.map(a => a.id), ...now.links.map(l => 'link ' + l.name)].join();
  const n = list.length + now.links.length;
  tell(n);
  if (key === order) return;
  const fresh = list.filter(a => !cards.has(a.id));
  for (const id of [...cards.keys()]) if (!list.some(a => a.id === id)) { cards.get(id).remove(); cards.delete(id); }
  for (const a of fresh) cards.set(a.id, card(a));
  order = key;
  for (const el of [...asks.children]) if (!el.classList.contains('mg-ask')) el.remove();
  if (n) asks.prepend(make('h2', 'mg-cap', 'Waiting for you'));
  // When one goes, the next takes its place: the buttons sleep for a moment, so a second touch cannot answer it.
  // What stays is not moved, so a detail that was scrolled or opened stays as it is.
  list.forEach((a, i) => { const el = cards.get(a.id); if (asks.children[i + 1] !== el) asks.insertBefore(el, asks.children[i + 1] ?? null); el.arm(); });
  for (const l of now.links) asks.append(box('mg-card', make('p', '', `The PC ${l.name} asks to be linked with yours. Answer that on your PC, where you can compare the numbers.`)));
  if (fresh.length) try { navigator.vibrate?.(150); } catch { /* not allowed here */ }
}
/** How many questions wait: on the switch, in the name of the page, and for the other page. */
function tell(n) {
  count.textContent = n || ''; count.hidden = !n; document.title = n ? `(${n}) Atlas` : 'Atlas';
  if (n !== waiting) { waiting = n; window.dispatchEvent(new CustomEvent('atlas-waiting', { detail: n })); }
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
  if (l.state === 'training' || l.state === 'paused') {
    parts.push(box('mg-group', make('h3', '', 'Lessons'), make('p', l.state === 'training' ? 'mg-state' : 'mg-state still', LESSON[l.state]), bar(l.step, l.of, 'How far the lessons are'),
      box('mg-buttons', l.state === 'paused' ? act('lessons', 'Resume lessons', 'lessons-resume', 'The lessons go on.') : act('lessons', 'Pause lessons', 'lessons-pause', 'The lessons are paused.'), act('lessons stop', 'Stop lessons', 'lessons-stop', 'The lessons are stopped.'))));
  } else if (LESSON[l.state]) parts.push(row('Lessons', LESSON[l.state]));
  if (!parts.length) parts.push(make('p', 'small mg-group', 'No training is running. Start one on the PC, under Training Academy.'));
  return section('Training Academy', ...parts);
}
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
  try { now = await ask(''); page.classList.remove('stale'); if (on) { draw(); if (!chosen) { chosen = true; if (waiting) choose('manage', false); } } }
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
  if (keep) { chosen = true; try { localStorage.setItem(PAGE, to); } catch { /* not allowed here: it opens with the overview next time */ } }
}
function last() { try { return localStorage.getItem(PAGE) === 'ask' ? 'ask' : 'manage'; } catch { return 'manage'; } }
window.addEventListener('atlas-show-overview', () => { if (on) { choose('manage'); page.parentNode.scrollTop = scrolled = 0; } });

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
  page.append(asks, rest, line);
  rest.addEventListener('pointerdown', () => { finger = true; });
  // A little later, because the click comes after the finger has gone.
  for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, () => { if (finger) setTimeout(() => { finger = false; if (late && on && now) draw(); }, 350); });
  brand = document.querySelector('.bar-name');
  document.querySelector('.bar-mid').append(tabs); document.getElementById('room').before(page);
}
/** Called by member.js. ended: what to do when this phone is no longer let in. */
export function start(ended) {
  gone = ended;
  if (!page) build();
  if (!on) { on = true; chosen = false; tabs.hidden = false; brand.hidden = true; choose(last(), false); }
  else choose(page.hidden ? 'ask' : 'manage', false);
  look();
}
export function stop() {
  on = false; clearTimeout(timer); now = null; order = ''; cards.clear(); shown.clear(); folds.clear(); unlocked = { ticket: '', until: 0 };
  if (page) { tell(0); page.hidden = tabs.hidden = true; brand.hidden = false; for (const el of [asks, jobs, rest]) el.textContent = ''; delete document.body.dataset.page; }
}
export { look };
