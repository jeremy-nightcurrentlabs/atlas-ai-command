// The page invited people use. It talks only to the door it was loaded from.
'use strict';
const $ = id => document.getElementById(id);
const TALK = 'atlas-talk:', BRAIN = 'atlas-brain', KEEP_MOST = 200_000, HOUR = 60 * 60_000;
// log is the conversation, one entry for each question: { q, pic, job, end, a, by, files, at, note }. It is also what is kept on this device.
let me = null, log = [], place = '', current = null, owner = null, shown = false, turn = 0;
let base = '', doing = '', held = '', down = false;      // what #status says: something is wrong here, what Atlas does, why it waits, the PC is away
let md = null; const plain = new Set();                  // answers that were drawn as plain words because md.js had not arrived
import('./md.js').then(m => { md = m; for (const again of plain) again(); plain.clear(); }).catch(() => { /* the words are shown as they are */ });

async function call(path, body, ms) {
  const stop = ms ? new AbortController() : null, late = ms ? setTimeout(() => stop.abort(), ms) : 0;
  try {
    const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: stop?.signal })
      .catch(() => { throw new Error('This computer is not answering right now. Try again in a little while.'); });
    let data = null; try { data = await r.json(); } catch { /* no body */ }
    if (!r.ok) { const e = new Error((data && data.error) || 'That did not work. Try again.'); e.status = r.status; throw e; }
    return data;
  } finally { clearTimeout(late); }
}
const jobUrl = (id, end = '') => `/api/jobs/${encodeURIComponent(id)}${end}`;

// ---- small things to build the page with. Everything a person or a brain wrote is put on it as text, never as HTML.
function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
const ICONS = {
  copy: 'M9 9h11v11H9zM15 9V4H4v11h5', done: 'M5 12.5l4.5 4.5L19 7.5', save: 'M12 4v11M7 10.5l5 5 5-5M5 20h14',
  up: 'M4 11h3.5v9H4zM7.5 11.3l3.7-7.3c1.5 0 2.4 1.100 2.4 2.6v2.9h4.7a1.8 1.8 0 0 1 1.8 2.150l-1.150 6a1.9 1.9 0 0 1-1.9 1.550H7.5',
  down: 'M4 13h3.5V4H4zM7.5 12.7l3.7 7.3c1.5 0 2.4-1.100 2.4-2.6v-2.9h4.7a1.8 1.8 0 0 0 1.8-2.150l-1.150-6a1.9 1.9 0 0 0-1.9-1.550H7.5',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
};
function icon(name, size = 18) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  p.setAttribute('d', ICONS[name]); svg.append(p); return svg;
}
function tap(name, label, run) { const b = make('button', 'mini'); b.type = 'button'; b.setAttribute('aria-label', label); b.append(icon(name)); b.addEventListener('click', () => run(b)); return b; }
function link(href, name, label, ...inside) { const a = make('a', 'small-btn'); a.href = href; a.download = name; a.setAttribute('aria-label', label); a.append(...inside); return a; }
function copyButton(label, text) {
  let back = 0;
  return tap('copy', label, async b => {
    const ok = await copy(text()); clearTimeout(back);
    b.firstChild.replaceWith(icon(ok ? 'done' : 'copy')); b.setAttribute('aria-label', ok ? 'Copied' : 'Could not copy'); b.classList.toggle('did', ok);
    back = setTimeout(() => { b.firstChild.replaceWith(icon('copy')); b.setAttribute('aria-label', label); b.classList.remove('did'); }, 2000);
  });
}
const sizeWords = n => (n < 1024 ? `${n} byte${n === 1 ? '' : 's'}` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
/** "Qwen4 35B A3B (Q4_K_M)": how a model was packed says nothing to the person who talks with it. */
const short = name => String(name ?? '').replace(/\s*\((?:i?q\d|b?f16|f32|fp\d|ud-)[^()]*\)$/i, '');

// ---- the conversation, and following its newest words

// Only while the person is at the bottom. Scrolling up, or selecting text, stops it; scrolling back down, or the button, starts it again.
const follow = (() => {
  const el = $('talk'), btn = $('below'); let on = true, was = 0;
  const left = () => el.scrollHeight - el.scrollTop - el.clientHeight;
  const look = () => { btn.hidden = on || left() < 80; };
  const downTo = () => { el.scrollTop = el.scrollHeight; was = el.scrollTop; };
  const wrote = () => { if (on && log.length) downTo(); look(); };
  const go = () => { on = true; downTo(); look(); };
  el.addEventListener('scroll', () => {
    const now = el.scrollTop, rest = left();
    if (rest <= 2 || (now > was && rest <= 40)) on = true; else if (now < was - 1) on = false;
    was = now; look();
  }, { passive: true });
  el.addEventListener('wheel', e => { if (e.deltaY < 0 && el.scrollTop > 0) on = false; }, { passive: true });
  document.addEventListener('selectionchange', () => { const s = document.getSelection(); if (s && !s.isCollapsed && s.anchorNode && el.contains(s.anchorNode)) on = false; });
  btn.addEventListener('click', go);
  // The keyboard comes up, a picture arrives, the box below grows: who was at the bottom stays there.
  if (window.ResizeObserver) { const o = new ResizeObserver(wrote); o.observe(el); o.observe($('turns')); }
  return { wrote, start: go };
})();

function empty() {
  $('empty').hidden = log.length > 0; $('new').hidden = !log.length || !me; $('new').disabled = !!current;
}
/** One question and everything that belongs to its answer. */
function turnBox(t) {
  const box = make('section', 'turn'); const q = make('div', 'say me', t.q); q.dir = 'auto'; box.append(q); $('turns').append(box);
  return { t, box, say: null, files: null };
}
function sayBox(v) { if (!v.say) { v.say = make('div', 'say atlas md'); v.say.dir = 'auto'; v.box.firstChild.after(v.say); } return v.say; }
function draw(v, text, live) {
  if (!text) { if (v.say) { v.say.remove(); v.say = null; } return; }
  const el = sayBox(v);
  if (v.again) plain.delete(v.again);
  if (md) { el.classList.remove('plain'); md.render(el, text, { code: codeBox, live }); }
  else { el.classList.add('plain'); el.textContent = text; v.again = () => { draw(v, text, live); follow.wrote(); }; plain.add(v.again); }
}
/** The words so far, at most eight times a second. */
function drawSoon(c) { c.timer ||= setTimeout(() => { c.timer = 0; if (current === c) { draw(c.v, c.raw, true); follow.wrote(); } }, 125); }

function busy(on) { $('send').hidden = on; $('stop').hidden = !on; $('turns').setAttribute('aria-busy', String(on)); ready(); empty(); }
function ready() { $('send').disabled = !$('text').value.trim() || !$('brain').options.length; }
/** What Atlas does stands under the last words. What is wrong stands above the box to type in. */
function say() {
  const el = $('status'), wrong = down ? 'Your PC is not answering. Atlas tries again by itself.' : held || base, words = wrong || doing;
  if (wrong) { if (el.parentNode !== $('dock')) $('ask-problem').before(el); } else if (el.parentNode !== $('talk')) $('talk').append(el);
  el.className = 'status' + (wrong ? ' wait' : doing ? ' work' : '') + (!wrong && current?.raw && doing === 'Answering' ? ' bare' : '');
  if (el.textContent !== words) el.textContent = words;
  follow.wrote();
}

// ---- the line to the PC

const line = (() => {
  let source = null, tries = 0, timer = 0, late = 0;
  const close = () => { clearTimeout(timer); if (source) source.close(); source = null; };
  const up = () => { tries = 0; clearTimeout(late); late = 0; if (down) { down = false; say(); } };
  /** It comes back by itself. A phone that is put away does not try: it does when it is looked at again. */
  const lost = () => {
    close(); if (document.hidden) return;
    late ||= setTimeout(() => { down = true; say(); }, 3000);
    timer = setTimeout(show, Math.min(15_000, 1000 * 2 ** tries++));
  };
  const open = () => {
    close(); const s = source = new EventSource('/api/events');
    s.onopen = () => { if (s === source) { up(); catchUp(); } };
    s.onerror = () => { if (s === source) lost(); };
    for (const type of ['delta', 'reset', 'job', 'finished']) s.addEventListener(type, e => { if (s === source) heard(type, JSON.parse(e.data)); });
    s.addEventListener('owner', () => { owner?.look(); if (base && Date.now() - asked > 2000) refresh().catch(() => {}); });
  };
  let away = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { away = Date.now(); clearTimeout(late); late = 0; return; }
    // The line may look open and be dead: a phone cuts it without a word.
    if (!source || source.readyState !== EventSource.OPEN || Date.now() - away > 3000) { tries = 0; show(); } else catchUp();
  });
  window.addEventListener('online', () => { tries = 0; show(); });
  window.addEventListener('pageshow', e => { if (e.persisted) show(); });
  return { open, lost, close() { close(); clearTimeout(late); late = 0; tries = 0; down = false; } };
})();

/** Looks who is here and draws what they may see. Also run each time the line to the PC has to be opened again. */
async function show() {
  const mine = ++turn; let hello;
  try { hello = await call('/api/hello', undefined, 10_000); if (mine === turn && hello.signedIn) await refresh(); }
  catch (err) {
    if (mine !== turn) return;
    if (err.status === 401) { setTimeout(show, 1000); return; }
    if (!me) { $('join').hidden = true; $('room').hidden = false; $('ask').hidden = true; down = true; say(); }
    line.lost(); return;
  }
  if (mine !== turn) return;
  $('ask').hidden = false; $('menu-open').hidden = !hello.signedIn;
  if (owner && !hello.owner) { owner.stop(); shown = false; }
  if (!hello.signedIn) {      // the PC's name is told only to people who were let in
    leave(); $('rig').textContent = 'Atlas'; $('join').hidden = false; $('room').hidden = true; $('who').hidden = true;
    if (matchMedia('(pointer: fine)').matches) $('code').focus();
    return;
  }
  $('who').hidden = false;
  if (!$('join').hidden || !shown) { $('join').hidden = true; $('room').hidden = false; }
  remember();
  // A phone the owner let in on the PC also sees what Atlas is doing (owner.js).
  if (hello.owner && !shown) { owner ??= await import('./owner.js'); if (mine !== turn) return; shown = true; owner.start(show); } else if (hello.owner) owner.look();
  shown = true; line.open(); follow.wrote();
}
/** The person is not signed in any more: nothing of the conversation stays on this device. */
function leave() {
  line.close(); me = null; place = ''; if (current) clearTimeout(current.timer);
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(TALK)) localStorage.removeItem(k); } catch { /* nothing can be kept here */ }
  clear(); base = ''; $('text').value = ''; grow(); $('waiting').hidden = true; shown = false; say();
}
function clear() { log = []; current = null; doing = held = ''; plain.clear(); $('turns').textContent = ''; $('ask-problem').textContent = ''; busy(false); }

let brains = '', later = 0, asked = 0;
async function refresh() {
  asked = Date.now(); me = await call('/api/me', undefined, 10_000);
  $('who-name').textContent = me.name; $('rig').textContent = me.rig || 'Atlas'; $('menu-rig').textContent = me.rig ?? '';
  // Letting Atlas choose comes first. It is for answers: a picture is asked for by picking a brain that makes them.
  const list = me.auto === true && me.brains.some(b => b.makes !== 'pictures') ? [{ id: 'auto', name: 'Automatic (Atlas chooses)', makes: 'answers' }, ...me.brains] : me.brains;
  const sel = $('brain'), key = JSON.stringify(list);
  if (key !== brains) {      // an open list stays as it is when nothing changed
    let was = sel.value; brains = key; sel.textContent = '';
    if (!was) try { was = localStorage.getItem(BRAIN) ?? ''; } catch { /* the first one, then */ }
    for (const b of list) {
      const s = short(b.name), o = make('option', '', (list.filter(x => short(x.name) === s).length > 1 ? b.name : s) + (b.makes === 'pictures' ? ' (makes pictures)' : ''));
      o.value = b.id; o.dataset.makes = b.makes; o.dataset.name = s; sel.append(o);
    }
    if (list.some(b => b.id === was)) sel.value = was;
  }
  $('pick').hidden = list.length < 2; chosen();
  // The menu always tells it. Over the box to type in it stands only when it begins to matter.
  const left = Math.max(0, me.dailyLimit - me.today), words = me.dailyLimit ? `${left} of ${me.dailyLimit} left today` : '';
  $('menu-left').textContent = words; $('left').textContent = left <= 10 ? words : '';
  base = !me.taking ? 'The owner is not taking requests from others right now.'
    : me.rigState && me.rigState !== 'open' ? (me.owner ? 'Atlas is paused. Your request will wait its turn.' : 'The owner has paused Atlas. Your request will wait its turn.')
      : !me.brains.length ? 'There is nothing for you to use here yet. Ask the owner.' : '';
  // Nobody tells a guest that it is over, so the page asks now and then.
  clearTimeout(later); if (base) later = setTimeout(() => { if (me && !document.hidden) refresh().catch(() => {}); }, 20_000);
  say();
}
/** The box says who will answer. */
function chosen() {
  const opt = $('brain').selectedOptions[0];
  $('text').placeholder = !opt || opt.value === 'auto' ? 'Message Atlas' : opt.dataset.makes === 'pictures' ? 'Describe a picture' : `Message ${opt.dataset.name}`;
  empty(); grow();
}

// ---- keeping the conversation on this device: words only, the newest first when there is too much

function store() {
  if (!place) return;
  try {
    let all = JSON.stringify(log), from = 0;
    while (all.length > KEEP_MOST && from < log.length - 1) all = JSON.stringify(log.slice(++from));
    if (log.length) localStorage.setItem(place, all); else localStorage.removeItem(place);
  } catch { /* no room, or not allowed: it then lasts as long as the page */ }
}
function remember() {
  const key = `${TALK}${me.name}@${me.rig ?? ''}`; if (key === place) return;
  clear(); place = key;
  try { const l = JSON.parse(localStorage.getItem(key) ?? '[]'); if (Array.isArray(l)) log = l.filter(t => t && typeof t.q === 'string'); } catch { /* it begins anew */ }
  for (const t of log) {
    const v = turnBox(t), last = t === log[log.length - 1];
    if (!t.end && last && t.job) { current = { id: t.job, v, raw: '' }; doing = 'Thinking'; continue; }      // the line will tell how far it is
    if (!t.end) t.end = 'gone';
    ended(v);
    // Whether it can still be judged is known to the PC. Only the newest one is worth the question.
    if (last && t.a && t.end === 'ok') call(jobUrl(t.job)).then(j => { if (v.box.isConnected) { rate(v, j.vote); follow.wrote(); } }, () => {});
  }
  busy(!!current); say(); follow.start();
}

// ---- what the PC tells about the question that is being answered

function heard(type, j) {
  const c = current; if (!c) return;
  if (!c.id) { c.early.push([type, j]); return; }      // the PC can be faster than its own answer to the question
  if (j.id !== c.id) return;
  if (type === 'finished') finish(j);
  else if (type === 'job') news(j);
  else if (type === 'reset') { if (c.meanwhile) { c.meanwhile = []; c.anew = true; } c.raw = ''; drawSoon(c); say(); }      // the answer starts again, for example on another PC
  else if (c.meanwhile) c.meanwhile.push(j.text);
  else { const first = !c.raw; c.raw += j.text; drawSoon(c); if (first) { doing = 'Answering'; say(); } }
}
function news(j) {
  const c = current; showFiles(c.v, j.files, j.id);
  held = j.state === 'paused' ? (me.owner ? 'Atlas is paused. This will carry on when it is free.' : 'The owner paused Atlas. This will carry on when it is free.') : '';
  if (j.state === 'queued') doing = 'Waiting for its turn';
  else if (j.tool) doing = 'Atlas is using a tool: ' + j.tool.title;
  else if (j.kind === 'image' && j.progress) doing = `Drawing: step ${j.progress.step} of ${j.progress.steps}`;
  else if (j.kind === 'image') doing = 'Drawing';
  else if (j.state === 'running') doing = j.thinking || !c.raw ? 'Thinking' : 'Answering';
  if (j.state === 'running' && base && !c.fresh) { c.fresh = true; refresh().catch(() => {}); }
  say();
}
/**
 * After the line was away: asks for everything written so far. What comes over the new line meanwhile may already be in it,
 * so the end of the one is matched with the beginning of the other, and no word stands there twice.
 */
async function catchUp() {
  const c = current; if (!c || !c.id || c.meanwhile) return;
  c.meanwhile = []; c.anew = false;
  let j = null, gone = false;
  try { j = await call(jobUrl(c.id), undefined, 10_000); if (!j.result) await new Promise(r => setTimeout(r, 250)); } catch (err) { gone = err.status === 404; }
  if (current !== c) return;
  const more = c.meanwhile; c.meanwhile = null;
  if (gone) { finish({ id: c.id, result: 'gone', text: c.raw }); return; }
  if (j && j.result) { finish(j); return; }
  if (j && !c.anew) {
    const text = j.text ?? ''; let n = more.length;
    while (n && !text.endsWith(more.slice(0, n).join(''))) n--;
    c.raw = text + more.slice(n).join('');
  } else c.raw += more.join('');
  drawSoon(c); if (j) news(j);
}
function finish(j) {
  const c = current, { v } = c, { t } = v; clearTimeout(c.timer);
  t.job = j.id; t.end = j.result; t.by = short(j.brainName); t.at = Date.now();
  if (Array.isArray(j.files) && j.files.length) t.files = j.files.map(f => ({ id: f.id, name: f.name, size: f.size }));
  t.a = j.kind === 'image' ? '' : j.text || (j.result === 'ok' ? c.raw || (t.files ? 'Here is what you asked for.' : '') : c.raw);
  if (j.result !== 'ok') t.note = j.result === 'stopped' ? 'Stopped.' : j.result === 'gone' ? 'Your PC does not have this answer any more.' : (j.detail || 'That did not work').replace(/([^.!?…。])$/, '$1.');
  current = null; doing = held = '';
  ended(v); if (t.a && t.end === 'ok') rate(v, j.vote);
  store(); busy(false); say(); refresh().catch(() => {});
}
/** Draws an answer that is over, now or from an earlier visit. */
function ended(v) {
  const { t, box } = v, foot = make('div', 'acts');
  draw(v, t.a, false);
  const left = (t.at ?? 0) + HOUR - Date.now();
  if (t.files && left > 0) { showFiles(v, t.files, t.job); endFiles(v.files, left); } else if (t.files) box.append(make('p', 'note', 'These files are no longer kept. Ask for them again if you need them.'));
  if (t.pic && t.end === 'ok') {
    const href = `/api/pictures/${encodeURIComponent(t.job)}.png`, img = make('img', 'drawn'); img.alt = 'The picture you asked for'; img.src = href;
    const get = link(href, 'Atlas picture.png', 'Save the picture', icon('save')); get.className = 'mini';
    img.addEventListener('error', () => { img.replaceWith(make('p', 'note', 'This picture is not kept any more.')); get.remove(); }); img.addEventListener('load', follow.wrote);
    box.append(img); foot.append(get);
  }
  if (t.a) foot.append(copyButton('Copy', () => t.a));
  if (t.end !== 'ok') {
    const row = make('p', 'note', t.note || 'This question was not answered.'); if (t.end !== 'stopped') row.classList.add('bad');
    box.append(row);
  }
  if (t.end !== 'ok' && t === log[log.length - 1]) {
    const again = make('button', 'again', 'Try again'); again.type = 'button';
    again.addEventListener('click', () => { if (!current && t === log[log.length - 1]) send(t.q, v); }); foot.append(again);
  }
  if (t.by && (t.a || t.pic) && t.end === 'ok') foot.append(make('span', 'by', t.by));
  if (foot.firstChild) box.append(foot);
  v.foot = foot; follow.wrote();
}

// ---- files and code in an answer

/** A card for the files, under the words. It is drawn again only when they change. */
function showFiles(v, list, job) {
  if (!Array.isArray(list) || !list.length) return;
  const key = JSON.stringify(list.map(f => [f.id, f.name, f.size])); if (v.files?.dataset.key === key) return;
  const box = make('div', 'files'); box.dataset.key = key; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Files made for you');
  const at = end => jobUrl(job, '/files' + end);
  for (const f of list) {
    const row = make('div', 'file'), words = make('div', 'file-words'), pic = make('span', 'file-icon'); pic.append(icon('file', 20));
    words.append(make('span', 'file-name', f.name), make('span', 'file-size', sizeWords(f.size)));
    const get = link(at('/' + encodeURIComponent(f.id)), f.name.split('/').pop(), 'Download ' + f.name, icon('save', 20)); get.className = 'mini';
    row.append(pic, words, get); box.append(row);
  }
  const foot = make('div', 'files-foot'); foot.append(make('span', 'file-size', 'Kept here for one hour.'));
  if (list.length > 1) foot.append(link(at('.zip'), 'Atlas files.zip', `Download all ${list.length} files as one zip`, 'Download all'));
  box.append(foot);
  if (v.files) v.files.replaceWith(box); else if (v.say) v.say.after(box); else v.box.append(box);
  v.files = box; follow.wrote();
}
/** After an hour the files are gone from the other computer, so the buttons go too. */
function endFiles(box, left) {
  setTimeout(() => { for (const a of box.querySelectorAll('a')) a.remove(); box.querySelector('.files-foot').textContent = 'These files are no longer kept. Ask for them again if you need them.'; }, left);
}

const ENDINGS = new Map(Object.entries({ html: 'page.html', javascript: 'script.js', js: 'script.js', typescript: 'script.ts', ts: 'script.ts', css: 'styles.css', markdown: 'notes.md', md: 'notes.md', json: 'data.json', python: 'script.py', py: 'script.py', bash: 'script.sh', sh: 'script.sh', shell: 'script.sh', powershell: 'script.ps1', ps1: 'script.ps1', batch: 'script.bat', bat: 'script.bat', yaml: 'settings.yml', yml: 'settings.yml', csv: 'table.csv', sql: 'query.sql', xml: 'data.xml', svg: 'picture.svg', java: 'Main.java', c: 'main.c', cpp: 'main.cpp', csharp: 'Program.cs', cs: 'Program.cs', go: 'main.go', rust: 'main.rs', php: 'index.php', ruby: 'script.rb' }));
/** The name the answer gave just before the code, in backticks, in bold or as a line of its own. */
function codeName(before) {
  const named = [...before.slice(-240).matchAll(/`([^`\n]{1,80})`|\*\*([^*\n]{1,80})\*\*|^[#\s]*([\w][\w ./-]{0,78}):?\s*$/gm)]
    .map(m => (m[1] || m[2] || m[3]).trim().replace(/:$/, '').split(/[\\/]/).pop()).filter(n => /^[\w][\w .()-]{0,78}\.[A-Za-z0-9]{1,8}$/.test(n));
  return named.pop() || '';
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {   // over a private network the page has no https address, and browsers then allow only this older way
    const t = make('textarea', 'sr'); t.value = text; t.readOnly = true; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* not allowed here */ }
    t.remove(); return ok;
  }
}
function save(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' })), a = make('a');
  a.href = url; a.download = name; a.hidden = true; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
/** The bar names the file when the answer did, and the language otherwise. A file that is saved always gets a name that suits. */
function codeBox(lang, text, before) {
  const box = make('div', 'code'), bar = make('div', 'code-bar'), pre = make('pre'), told = codeName(before ?? ''), name = told || ENDINGS.get(String(lang ?? '').toLowerCase()) || 'notes.txt';
  pre.append(make('code', '', text)); pre.tabIndex = 0; pre.setAttribute('aria-label', 'Code: ' + name);
  bar.append(make('span', 'code-name', told || lang || 'text'), copyButton('Copy the code', () => text), tap('save', 'Save as file: ' + name, () => save(name, text)));
  box.append(bar, pre); return box;
}

/**
 * The conversation as it is sent. The brain is reminded of the files it last handed over, so that "make it blue" works:
 * it remembers nothing between two questions. Only the newest files, and only when they are small enough to fit.
 */
async function story() {
  const told = log.filter(t => !t.pic && (t.a || t === log[log.length - 1])), last = [...told].reverse().find(t => t.files && t.a); let note = '';
  if (last) {
    note = '\n\n(Files handed over with this answer: ' + last.files.map(f => f.name).join(', ') + ')';
    if (last.at + HOUR > Date.now() && last.files.reduce((n, f) => n + f.size, 0) <= 8000) for (const f of last.files) {
      try { const r = await fetch(jobUrl(last.job, '/files/' + encodeURIComponent(f.id)), { credentials: 'same-origin' }); if (r.ok) note += `\n\n${f.name} is now:\n${await r.text()}`; } catch { /* the name alone will do */ }
    }
  }
  // The door takes a hundred pieces. The oldest are left out.
  return told.slice(-50).flatMap(t => [{ role: 'user', content: t.q }, ...(t.a ? [{ role: 'assistant', content: t === last ? t.a + note : t.a }] : [])]);
}
/** Thumbs under a finished answer. Pressing the chosen one again takes the vote back. */
function rate(v, vote) {
  const id = v.t.job; let now = vote === true || vote === false ? vote : null, sending = false;
  const row = make('span', 'rate'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Was this answer good?');
  const paint = () => { for (const [b, up] of made) { b.classList.toggle('on', now === up); b.setAttribute('aria-pressed', String(now === up)); } };
  const made = [[true, 'up', 'Good'], [false, 'down', 'Not good']].map(([up, name, words]) => [tap(name, words, async () => {
    if (sending) return;
    const was = now; sending = true; now = now === up ? null : up; paint();
    try { const r = await call(jobUrl(id, '/vote'), { up: now }); if (r && 'vote' in r) now = r.vote === true || r.vote === false ? r.vote : null; }
    catch (err) { now = was; $('ask-problem').textContent = err.message; }
    sending = false; paint();
  }), up]);
  row.append(...made.map(([b]) => b)); paint(); v.foot.firstChild.after(row);
}

// ---- asking

async function send(text, instead) {
  const opt = $('brain').selectedOptions[0]; if (!text || current || !opt || !me) return;
  $('ask-problem').textContent = '';
  if (instead) { log.pop(); instead.box.remove(); }
  for (const b of $('turns').querySelectorAll('.again')) b.remove();
  const t = { q: text, ...(opt.dataset.makes === 'pictures' ? { pic: true } : {}) }, c = { id: '', v: turnBox(t), raw: '', early: [], at: Date.now() };
  log.push(t); current = c; doing = 'Waiting for its turn'; busy(true); say(); follow.start();
  try {
    const j = t.pic ? await call('/api/picture', { brainId: opt.value, prompt: text }) : await call('/api/chat', { brainId: opt.value, messages: await story() });
    if (current !== c) return;
    c.id = t.job = j.id; store(); news(j);
    for (const [type, e] of c.early) if (current === c) heard(type, e);
    if (c.stop) stop();
  } catch (err) {
    if (current !== c) return;
    log.pop(); c.v.box.remove(); current = null; doing = held = '';
    if (!$('text').value) $('text').value = text;
    grow(); store(); busy(false); say(); $('ask-problem').textContent = err.message;
    if (err.status === 401) show();
  }
}
async function stop() {
  const c = current; if (!c) return;
  if (!c.id) { c.stop = true; return; }
  try { await call(jobUrl(c.id, '/stop'), {}); } catch { catchUp(); }      // it may have just finished
}
/** The box is as high as its words, up to six lines (member.css). */
function grow() { const t = $('text'); t.style.height = ''; if (t.scrollHeight) t.style.height = `${t.scrollHeight}px`; ready(); }      // 0: it is not to be seen yet

$('join-form').addEventListener('submit', async e => {
  e.preventDefault(); $('join-problem').textContent = ''; const go = $('join-form').querySelector('.primary'); if (go.disabled) return;
  go.disabled = true;
  try { await call('/api/join', { code: $('code').value.trim(), device: /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) ? 'a phone' : 'a computer' }); $('code').value = ''; await show(); }
  catch (err) { $('join-problem').textContent = err.message; }
  go.disabled = false;
});
const fine = matchMedia('(pointer: fine)');
$('ask').addEventListener('submit', e => {
  e.preventDefault(); const text = $('text').value.trim(); if (!text || current) return;
  $('text').value = ''; grow(); send(text); if (fine.matches) $('text').focus();
});
$('text').addEventListener('input', () => { $('ask-problem').textContent = ''; grow(); });
// With a mouse there is a keyboard with a real Enter key. On a touch screen Enter is the only way to begin a new line.
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine.matches) { e.preventDefault(); $('ask').requestSubmit(); } });
$('stop').addEventListener('click', () => { if (current && Date.now() - (current.at ?? 0) > 500) stop(); });      // the second half of a double tap on Send lands here too
$('brain').addEventListener('change', () => { try { localStorage.setItem(BRAIN, $('brain').value); } catch { /* not remembered */ } chosen(); });
$('new').addEventListener('click', () => { if (current) return; clear(); store(); say(); });

const menu = $('menu'), closeMenu = () => { if (menu.close && menu.open) menu.close(); else menu.removeAttribute('open'); };
$('menu-open').addEventListener('click', () => { if (menu.showModal) menu.showModal(); else menu.setAttribute('open', ''); menu.focus(); });
menu.addEventListener('click', e => {
  const r = menu.getBoundingClientRect(), out = e.target === menu && e.detail > 0 && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  if (out || e.target.closest('.sheet-row')) closeMenu();
});
$('sign-out').addEventListener('click', async () => {
  closeMenu(); turn++;
  try { await call('/api/sign-out', {}); } catch { /* already out */ }
  owner?.stop(); leave(); show();
});
// owner.js says how many questions of Atlas itself wait for a yes or a no. They are answered on its page.
window.addEventListener('atlas-waiting', e => { const n = Number(e.detail) || 0; $('waiting').hidden = n < 1; $('waiting-words').textContent = n === 1 ? 'Atlas is waiting for your answer' : `${n} questions are waiting for you`; });
$('waiting').addEventListener('click', () => window.dispatchEvent(new Event('atlas-show-overview')));

// The bar gets its line only when something lies under it, on each of the two pages for itself.
const tops = {}, pageNow = () => document.body.dataset.page ?? 'chat', edge = () => document.querySelector('.bar').classList.toggle('over', tops[pageNow()] > 1);
document.querySelector('main').addEventListener('scroll', e => { const el = e.target; if (el.id !== 'talk' && (el.closest('#room, dialog') || el.clientHeight < innerHeight / 2)) return; tops[pageNow()] = el.scrollTop; edge(); }, { passive: true, capture: true });
new MutationObserver(edge).observe(document.body, { attributes: true, attributeFilter: ['data-page'] });
// The keyboard of an iPhone lies over the page instead of making it smaller, so the page is made as high as what can be seen.
if (window.visualViewport) {
  const view = window.visualViewport, fit = () => {
    if (view.scale > 1.01) return;       // somebody looks closer
    const root = document.documentElement; root.style.setProperty('--tall', `${view.height}px`); root.classList.toggle('keys', innerHeight - view.height > 120);
    if (scrollY) scrollTo(0, 0);
  };
  view.addEventListener('resize', fit); view.addEventListener('scroll', fit); fit();
}
window.addEventListener('resize', grow);
show();
