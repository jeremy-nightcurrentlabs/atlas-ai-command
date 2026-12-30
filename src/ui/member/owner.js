// The owner's own page: what Atlas is doing, what waits for a yes, and stop and pause. The door offers it to a phone that
// the owner let in on the PC, and to nobody else. For everybody else this file does nothing: every request it makes is refused.
const EVERY = 5000, ARM_MS = 700, SURE_MS = 4000;
const NUMBER = new Intl.NumberFormat();
let page, tabs, count, line, asks, rest, gone = () => {};
let now = null, drawn = '', timer = 0, asking = false, again = false, order = '', on = false;
let unlocked = { ticket: '', until: 0 };
const cards = new Map();       // the questions on the page. A card stays the same thing while it waits, so nothing moves under a finger

function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
function box(cls, ...parts) { const d = make('div', cls); d.append(...parts.filter(Boolean)); return d; }
function button(words, cls, run) { const b = make('button', cls, words); b.type = 'button'; b.addEventListener('click', () => run(b)); return b; }
const time = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const gb = mb => (mb / 1024).toFixed(1);
function lasting(ms) {
  const min = Math.floor(ms / 60_000), hours = Math.floor(min / 60);
  return min < 1 ? 'Began just now.' : min < 60 ? `Began ${min} min ago.` : `Began ${hours} h ${min % 60} min ago.`;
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
    const d = make('dialog', 'mg-box');
    const end = v => { d.remove(); done(v); };
    d.append(...build(end));
    d.addEventListener('cancel', e => { e.preventDefault(); end(false); });
    document.body.append(d);
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  });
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
/** Does something, and says so in the line at the top when it did not work. */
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
  if (a.remote) parts.push(make('p', 'mg-warn', `The model on ${a.remote} wants to do this on your PC. What comes out of it is sent back there.`));
  if (a.reads) parts.push(make('p', 'mg-warn', 'If you say yes, it may read the files in the open workspace for the rest of this answer, and what it reads is sent to that PC.'));
  if (a.warn) parts.push(make('p', 'mg-warn', a.warn));
  parts.push(make('p', '', words));
  if (!same) { const s = make('div', a.risk === 'run' ? 'mg-what mono' : 'mg-what', a.summary); s.dir = 'auto'; parts.push(s); }
  if (a.detail) { const d = make('pre', 'mg-detail', a.detail); d.tabIndex = 0; parts.push(d); }
  parts.push(make('p', 'small', a.by ? `Asked by ${a.by}.` : SPACE[a.space] ? `Asked from ${SPACE[a.space]}.` : ''), box('mg-buttons', no, yes));
  if (allLine) parts.push(allLine);
  parts.push(problem, make('p', 'small', `No answer by ${time(a.askedAt + 5 * 60_000)} counts as No.`));
  el.append(...parts.filter(p => p.textContent || p === problem));
  el.arm = () => { no.disabled = yes.disabled = true; clearTimeout(el.waking); el.waking = setTimeout(() => { no.disabled = yes.disabled = false; }, ARM_MS); };
  return el;
}
function drawAsks() {
  const list = [...now.approvals].sort((a, b) => a.askedAt - b.askedAt), key = list.map(a => a.id).join();
  const n = list.length + now.links.length;
  count.textContent = n || ''; count.hidden = !n; document.title = n ? `(${n}) Atlas` : 'Atlas';
  if (key + now.links.length === order) return;
  const fresh = list.filter(a => !cards.has(a.id));
  for (const id of [...cards.keys()]) if (!list.some(a => a.id === id)) { cards.get(id).remove(); cards.delete(id); }
  for (const a of fresh) cards.set(a.id, card(a));
  order = key + now.links.length;
  asks.replaceChildren();
  if (n) asks.append(make('h2', '', 'Waiting for you'));
  // When one goes, the next takes its place: the buttons sleep for a moment, so a second touch cannot answer it.
  for (const a of list) { asks.append(cards.get(a.id)); cards.get(a.id).arm(); }
  for (const l of now.links) asks.append(box('mg-card', make('p', '', `The PC ${l.name} asks to be linked with yours. Answer that on your PC, where you can compare the numbers.`)));
  if (fresh.length) try { navigator.vibrate?.(150); } catch { /* not allowed here */ }
}

// ---------- what is running

const KIND = { text: 'An answer', image: 'A picture', video: 'A video' };
const HELPER = { builder: ['Builder', 'Building'], looker: ['Looker', 'Looking something up'], checker: ['Checker', 'Checking the work'], tester: ['Tester', 'Writing tests'], repairer: ['CodeForge', 'Working on the code'] };
function helperRow(p) {
  const [name, busy] = HELPER[p.role] || ['Helper', 'Working'], li = make('li', p.state);
  const words = p.state === 'running' ? (p.doing ? `${busy}: ${p.doing}` : busy) : p.state === 'queued' ? 'Waiting for its turn' : p.state === 'paused' ? 'Paused'
    : p.state === 'done' ? (p.found === 'good' ? 'Found nothing wrong' : p.found === 'problems' ? 'Found problems' : 'Finished') : p.state === 'stopped' ? 'Stopped' : 'Did not finish';
  li.append(make('strong', '', name), p.where ? make('span', 'small', ` on ${p.where}`) : '', make('span', 'mg-doing', words));
  return li;
}
function doing(j) {
  if (j.state === 'queued') return j.place ? `Waiting for its turn, number ${j.place} in line.` : 'Waiting for its turn.';
  if (j.state === 'paused') return 'Paused.';
  if (j.tool) return j.tool.asking ? `Waiting for your answer: ${j.tool.title}` : `Using a tool: ${j.tool.title}`;
  if (j.progress) return `Step ${j.progress.step} of ${j.progress.of}.`;
  if (j.helpers.some(p => p.state === 'running' || p.state === 'queued')) return 'Its helpers are at work.';
  return j.thinking ? 'Thinking.' : 'Working.';
}
const where = j => (j.by ? `For ${j.by}` : j.folder ? `Workspace: ${j.folder}` : j.space === 'phone' ? 'From your phone' : j.space === 'reminder' ? 'A scheduled request' : j.space.startsWith('matrix:') ? 'From a chat room' : j.space === 'home game' ? 'A game' : j.space === 'app' ? 'From another program' : '');
function work(j) {
  const title = make('h3', '', j.about || KIND[j.kind] || KIND.text), facts = make('p', 'small mg-facts');
  if (j.about) title.dir = 'auto';
  for (const t of [j.brain, where(j), lasting(now.at - j.createdAt)].filter(Boolean)) facts.append(make('span', '', t));
  const helpers = make('ul', 'mg-helpers'); helpers.append(...j.helpers.map(helperRow));
  const stop = button('Stop', 'stop', async b => { if (await sure('Stop this?', 'What was done so far stays. It cannot be carried on afterwards.', 'Stop it')) run(b, `/jobs/${j.id}/stop`, {}, 'It is stopped.'); });
  return box('mg-card', title, facts, make('p', j.tool?.asking || j.state !== 'running' ? 'mg-state wait' : 'mg-state', doing(j)),
    j.progress ? bar(j.progress.step, j.progress.of, 'How far it is') : null, j.helpers.length ? helpers : null, box('mg-buttons', stop));
}

function machine() {
  const s = now.switch, words = { open: 'Atlas is running', paused: 'Atlas is paused', held: 'Atlas is on hold', draining: 'Atlas finishes its work, then holds' }[s];
  const parts = [make('h2', 'mg-lamp ' + s, words)];
  if (now.card) parts.push(make('p', 'mg-memory', `${now.card.name}: ${gb(now.card.usedMb)} of ${gb(now.card.totalMb)} GB in use${now.card.tempC === null ? '' : `, ${Math.round(now.card.tempC)} °C`}`), bar(now.card.usedMb, now.card.totalMb, 'Memory of the graphics card in use'));
  parts.push(make('p', 'small', now.loaded.length ? `Loaded: ${now.loaded.map(l => l.name).join(', ')}` : 'No model is loaded.'));
  const pause = button('Pause', '', async b => { if (await sure('Pause Atlas?', 'Work on this PC stops for now and the graphics card is freed. Waiting work stays in line. A training that is running is paused too, and you resume it by itself.', 'Pause')) run(b, '/switch', { action: 'pause' }, 'Atlas is paused.'); });
  const drain = button('Finish, then hold', '', b => run(b, '/switch', { action: 'drain' }, 'Atlas finishes what is running, and starts nothing new.'));
  const go = button('Resume', 'primary', b => run(b, '/switch', { action: 'resume' }, 'Atlas is running again.'));
  parts.push(box('mg-buttons', ...(s === 'open' ? [drain, pause] : [go])));
  return box('mg-card', ...parts);
}

const NIGHT = { checking: 'Checking the model and the card', loading: 'Loading the model', validation: 'Preparing the check questions', training: 'Preparing new exercises', fitting: 'Training and grading', probing: 'Checking code predictions',
  tuning: 'Tuning the inner layers', grading: 'Comparing it with the original', paused: 'Paused', done: 'Finished', failed: 'Interrupted', stopped: 'Stopped' };
const LESSON = { training: 'Training', paused: 'Paused', done: 'Finished', failed: 'Did not work', stopped: 'Stopped' };
function training(t) {
  const parts = [make('h2', '', 'Training Academy')], n = t.night, l = t.lessons, act = (action, said) => b => run(b, '/training', { action }, said);
  if (n) {
    parts.push(make('h3', '', n.goal ? `Overnight training: ${n.goal}` : 'Overnight training'), make('p', n.busy ? 'mg-state' : 'mg-state still', n.stopping ? 'Saving what it has learned.' : NIGHT[n.phase] || 'Working'));
    if (n.busy && n.of) parts.push(make('p', 'small', `${n.step} of ${n.of}`), bar(n.step, n.of, 'How far this step is'));
    const facts = make('p', 'small mg-facts');
    facts.append(make('span', '', n.model), make('span', '', n.busy ? `Ends by ${time(n.until)}` : n.endedAt ? `Ended at ${time(n.endedAt)}` : ''), make('span', '', `Rounds: ${n.rounds}`), make('span', '', `Better versions kept: ${n.kept}`), make('span', '', `Exercises: ${NUMBER.format(n.examples)}`));
    parts.push(facts);
    if (n.grade) parts.push(make('p', '', `Test: ${n.grade.before} of ${n.grade.of} right before, ${n.grade.after} of ${n.grade.of} after.`), make('p', 'small', n.grade.verdict === 'better' ? 'The trained version won.' : n.grade.verdict === 'worse' ? 'The original won.' : 'No clear difference.'));
    if (!n.busy && n.message) parts.push(make('p', 'small', n.message));
    if (!n.stopping) parts.push(box('mg-buttons', ...(n.busy ? [n.rounds > 0 && ['training', 'validation', 'fitting', 'probing', 'tuning'].includes(n.phase) ? button('Finish now', '', act('finish', 'It ends early and tests what it has learned.')) : null, button('Pause training', '', act('pause', 'The training is paused. Its rounds are saved.'))]
      : n.canResume ? [button('Resume training', 'primary', act('resume', 'The training goes on.'))] : [])));
  }
  if (LESSON[l.state]) {
    parts.push(make('h3', '', 'Lessons'), make('p', l.state === 'training' ? 'mg-state' : 'mg-state still', LESSON[l.state]));
    if (l.state === 'training' || l.state === 'paused') parts.push(bar(l.step, l.of, 'How far the lessons are'), box('mg-buttons', button('Stop lessons', 'stop', act('lessons-stop', 'The lessons are stopped.')), l.state === 'paused' ? button('Resume lessons', 'primary', act('lessons-resume', 'The lessons go on.')) : button('Pause lessons', '', act('lessons-pause', 'The lessons are paused.'))));
  } else if (!n) parts.push(make('p', '', 'No training is running. Start one on the PC, under Training Academy.'));
  return box('mg-card', ...parts.filter(p => p.textContent || p.tagName === 'PROGRESS' || p.childElementCount));
}
function others() {
  const m = now.more, rows = [];
  if (now.test) rows.push([`Testing a model: ${now.test.name}`, now.test.of ? `${now.test.done} of ${now.test.of}` : 'Loading the model', now.test.done, now.test.of]);
  for (const d of now.downloads) rows.push([`Downloading ${d.name}`, d.totalBytes ? `${Math.floor(d.doneBytes / d.totalBytes * 100)}%` : 'Waiting', d.doneBytes, d.totalBytes]);
  if (m.proof || m.proofWaiting) rows.push(['Atlas Proof', `At work: ${m.proof}. Waiting: ${m.proofWaiting}.`]);
  if (m.commands) rows.push(['Commands in the terminal', `Running: ${m.commands}`]);
  if (m.searches) rows.push(['Searches at home', `Running: ${m.searches}`]);
  if (m.drafts) rows.push(['Emails written for you', `Waiting to be read on your PC: ${m.drafts}`]);
  if (m.reminders) rows.push(['Reminders', m.nextReminder ? `Open: ${m.reminders}. The next one: ${new Date(m.nextReminder).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : `Open: ${m.reminders}`]);
  if (!rows.length) return null;
  return box('mg-card', make('h2', '', 'Also'), ...rows.map(([name, words, done, of]) => box('mg-row', make('strong', '', name), make('span', 'small', words), of ? bar(done, of, name) : null)));
}

function draw() {
  drawAsks();
  const { at, approvals, ...rest0 } = now, key = JSON.stringify(rest0) + Math.floor(at / 60_000);
  if (key === drawn) return;
  drawn = key;
  const jobs = now.jobs.length ? now.jobs.map(work) : [make('p', 'mg-none', 'Nothing is running right now.')];
  // What the finger or the keyboard is on stays where it is.
  const held = rest.contains(document.activeElement) ? [...rest.querySelectorAll('button')].indexOf(document.activeElement) : -1;
  rest.replaceChildren(...[machine(), make('h2', '', 'Working now'), ...jobs, now.training ? training(now.training) : null, others(), make('p', 'small mg-foot', `Atlas ${now.version}`)].filter(Boolean));
  if (held >= 0) rest.querySelectorAll('button')[held]?.focus({ preventScroll: true });
}

// ---------- keeping it fresh

async function look() {
  if (!on || document.hidden) return;
  if (asking) { again = true; return; }
  asking = true; clearTimeout(timer);
  try { now = await ask(''); page.classList.remove('stale'); if (on) draw(); }
  catch (e) { if (e.status === 401 || e.status === 404) { stop(); gone(); } else { page.classList.add('stale'); say('Your PC is not answering. Atlas tries again by itself.', true); } }
  asking = false;
  if (!on) return;
  if (again) { again = false; timer = setTimeout(look, 300); } else timer = setTimeout(look, EVERY);
}
document.addEventListener('visibilitychange', () => look());

function choose(name) {
  for (const b of tabs.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
  page.hidden = name !== 'manage'; document.getElementById('room').hidden = name === 'manage';
}
/** Called by member.js. ended: what to do when this phone is no longer let in. */
export function start(ended) {
  gone = ended;
  if (!page) {
    const css = make('link'); css.rel = 'stylesheet'; css.href = 'owner.css'; document.head.append(css);
    tabs = make('nav', 'mg-tabs'); tabs.setAttribute('aria-label', 'Pages');
    const first = button('Overview', '', () => choose('manage')), second = button('Ask', '', () => choose('ask'));
    first.dataset.tab = 'manage'; second.dataset.tab = 'ask';
    count = make('span', 'mg-count'); count.hidden = true; first.append(count); tabs.append(first, second);
    page = make('section', 'mg'); page.id = 'manage';
    line = make('p', 'mg-said'); line.setAttribute('role', 'status'); line.hidden = true;
    asks = make('div', 'mg-asks'); asks.setAttribute('aria-live', 'polite'); rest = make('div', 'mg-rest');
    page.append(line, asks, rest);
    document.querySelector('main').before(tabs); document.getElementById('room').before(page);
  }
  if (!on) { on = true; tabs.hidden = false; choose('manage'); }
  else choose(page.hidden ? 'ask' : 'manage');
  look();
}
export function stop() {
  on = false; clearTimeout(timer); now = null; drawn = order = ''; cards.clear(); unlocked = { ticket: '', until: 0 }; document.title = 'Atlas';
  if (page) { page.hidden = tabs.hidden = true; asks.replaceChildren(); rest.replaceChildren(); }
}
export { look };
