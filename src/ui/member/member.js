// The page invited people use. It talks only to the door it was loaded from.
'use strict';
const $ = id => document.getElementById(id);
const TALK = 'atlas-talk:', BRAIN = 'atlas-brain', KEEP_MOST = 400_000, KEEP_ALL = 2_000_000, MOST_CHATS = 30, HOUR = 60 * 60_000;
// log is the conversation, one entry for each question: { q, pic, shots, ws, job, end, a, by, files, at, note }. It is also what is kept on this device.
// chat says which of the kept conversations it is ('' before its first question), and in which workspace of the PC it works.
let me = null, log = [], place = '', current = null, owner = null, shown = false, turn = 0, chat = { id: '', ws: null }, views = [];
const full = new WeakMap();                               // the photos of a question as they were sent. In memory only: what is kept is a tiny one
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
  file: 'M6 3h8l5 5v13H6zM14 3v5h5', bin: 'M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7M10.5 11v5M13.5 11v5', off: 'M7 7l10 10M17 7L7 17', open: 'M6 9l6 6 6-6',
  folder: 'M3.5 6h6l2 2.5h9V19h-17z', model: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4', edits: 'M12 4v8M8 8h8M8 18h8',
  photo: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 17M15.5 9h.01', camera: 'M4 7.5h3.5L9 5h6l1.5 2.5H20V19H4zM12 9.7a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4',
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
/** Something that cannot be taken back takes two touches. The second half of a double tap is not the second one. */
function twice(b, words, run) {
  const first = b.textContent; let back = 0, at = 0;
  const calm = () => { clearTimeout(back); back = 0; b.classList.remove('sure'); b.textContent = first; };
  b.addEventListener('click', () => {
    if (!back) { at = Date.now(); b.classList.add('sure'); b.textContent = words; back = setTimeout(calm, 4000); } else if (Date.now() - at > 350) { calm(); run(); }
  });
}
const openSheet = d => { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); d.scrollTop = 0; d.focus(); }, closeSheet = d => { if (d.close && d.open) d.close(); else d.removeAttribute('open'); };
/** A tap beside the sheet closes it, when the tap also began there. */
function besideCloses(d) {
  const beside = e => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); }; let began = false;
  d.addEventListener('pointerdown', e => { began = beside(e); }); d.addEventListener('click', e => { if (began && e.detail > 0 && beside(e)) closeSheet(d); });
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
  return { wrote, start: go, stay() { on = false; } };      // stay: something was folded open to be read right there
})();

function empty() {
  $('empty').hidden = log.length > 0; $('new').hidden = !log.length || !me; $('new').disabled = !!current;
}
/** Photos a person sent, over their words. What a screen reader should say about them is not known here. */
function sentPhotos(urls) { const p = make('div', 'sent'); for (const u of urls) { const i = make('img'); i.alt = 'Your photo'; i.addEventListener('load', follow.wrote); i.src = u; p.append(i); } return p; }
/** One question and everything that belongs to its answer. */
function turnBox(t) {
  const box = make('section', 'turn'), asks = make('div', 'turn-asks'), v = { t, box, asks, said: null, say: null, files: null };
  if (t.shots) { v.said = sentPhotos(full.get(t) ?? t.shots); box.append(v.said); }
  if (t.q || !v.said) { v.said = make('div', 'say me', t.q); v.said.dir = 'auto'; box.append(v.said); }
  box.append(asks); $('turns').append(box); views.push(v); return v;
}
const put = (v, el) => v.asks.before(el);
// A question of Atlas itself ("may I change this file?") stands in the turn it belongs to. owner.js draws it there.
window.atlasTurn = id => views.find(v => id && v.t.job === id && v.box.isConnected)?.asks ?? null;
window.atlasWrote = () => follow.wrote();
function sayBox(v) { if (!v.say) { v.say = make('div', 'say atlas md'); v.say.dir = 'auto'; v.said.after(v.say); } return v.say; }
function draw(v, text, live) {
  if (!text) { if (v.say) { v.say.remove(); v.say = null; } return; }
  const el = sayBox(v);
  if (v.again) plain.delete(v.again);
  if (md) { el.classList.remove('plain'); md.render(el, text, { code: codeBox, live }); }
  else { el.classList.add('plain'); el.textContent = text; v.again = () => { draw(v, text, live); follow.wrote(); }; plain.add(v.again); }
}
/** The words so far, at most eight times a second. */
function drawSoon(c) { c.timer ||= setTimeout(() => { c.timer = 0; if (current === c) { draw(c.v, c.raw, true); follow.wrote(); } }, 125); }

function busy(on) { $('send').hidden = on; $('stop').hidden = !on; $('turns').setAttribute('aria-busy', String(on)); ready(); empty(); if ($('chats').hasAttribute('open')) drawChats(); }
function ready() { $('send').disabled = !($('text').value.trim() || shots.length) || !$('brain').options.length || shots.some(s => !s.url) || (shots.length > 0 && !sees()); }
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
  chosen(); allChanges();
  shown = true; line.open(); follow.wrote();
}
/** The person is not signed in any more: nothing of the conversation stays on this device. */
function leave() {
  line.close(); me = null; place = ''; if (current) clearTimeout(current.timer);
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(TALK)) localStorage.removeItem(k); } catch { /* nothing can be kept here */ }
  chat = { id: '', ws: null }; spaces = null; shots = []; clear(); base = ''; $('text').value = ''; for (const d of [$('chats'), $('options'), menu]) closeSheet(d); $('chat-list').textContent = ''; extras(); grow(); $('waiting').hidden = true; shown = false; say();
}
function clear() { log = []; views = []; current = null; doing = held = ''; plain.clear(); $('turns').textContent = ''; $('ask-problem').textContent = ''; busy(false); }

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
      o.value = b.id; o.dataset.makes = b.makes; o.dataset.name = s; o.dataset.full = b.name; if (b.sees || (b.id === 'auto' && list.some(x => x.sees))) o.dataset.sees = '1'; sel.append(o);
    }
    if (list.some(b => b.id === was)) sel.value = was;
  }
  chosen();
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
  // The owner has more to choose than a model, so there the button opens a sheet and the list is one part of it.
  $('more').hidden = !mayMore(); $('pick').hidden = mayMore() || $('brain').options.length < 2;
  extras(); empty(); grow();
}
const mayMore = () => !!(window.atlasOwner && me && me.owner), sees = () => !!$('brain').selectedOptions[0]?.dataset.sees;

// ---- keeping the conversations on this device: words and tiny pictures, the newest first when there is too much

// Under place stands the list: { now, ws, list: [{ id, at, title, ws, size }] }, the newest first. Each conversation has its own place beside it.
const chatKey = id => `${place}#${id}`, titleOf = t => (t.q.replace(/\s+/g, ' ').trim() || 'Photo').slice(0, 120);
function books() {
  let b = null; try { b = JSON.parse(localStorage.getItem(place) ?? 'null'); } catch { /* it begins anew */ }
  if (Array.isArray(b)) {      // until now there was one conversation, and it stood here itself
    const old = b.filter(t => t && typeof t.q === 'string'), text = JSON.stringify(old); b = { now: 'first', ws: null, list: old.length ? [{ id: 'first', at: old[old.length - 1].at ?? Date.now(), title: titleOf(old[0]), ws: null, size: text.length }] : [] };
    try { localStorage.removeItem(place); localStorage.setItem(chatKey('first'), text); localStorage.setItem(place, JSON.stringify(b)); } catch { /* no room */ }
  }
  return b && Array.isArray(b.list) ? b : { now: '', ws: null, list: [] };
}
const drop = (b, id) => { b.list = b.list.filter(c => c.id !== id); localStorage.removeItem(chatKey(id)); };
/** Writes the conversation down. touched: something was said in it, so it is the newest one now. */
function store(touched = true) {
  if (!place) return;
  try {
    const b = books();
    if (log.length) {
      chat.id ||= Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      let all = JSON.stringify(log), from = 0;
      while (all.length > KEEP_MOST && from < log.length - 1) all = JSON.stringify(log.slice(++from));
      const had = b.list.find(c => c.id === chat.id), it = { id: chat.id, at: touched || !had ? Date.now() : had.at, title: had?.title ?? titleOf(log[0]), ws: chat.ws, size: all.length };
      b.list = touched || !had ? [it, ...b.list.filter(c => c !== had)] : b.list.map(c => (c === had ? it : c));
      const oldest = () => b.list.filter(c => c !== it).pop();
      while (b.list.length > 1 && (b.list.length > MOST_CHATS || b.list.reduce((n, c) => n + c.size, 0) > KEEP_ALL)) drop(b, oldest().id);
      for (;;) {
        try { localStorage.setItem(chatKey(it.id), all); break; }
        catch (err) { const o = oldest(); if (!o) throw err; drop(b, o.id); }      // the browser gives less room than that
      }
    } else if (chat.id) { drop(b, chat.id); chat.id = ''; }
    b.now = chat.id; b.ws = chat.ws; localStorage.setItem(place, JSON.stringify(b));
  } catch { /* no room, or not allowed: it then lasts as long as the page */ }
}
function remember() {
  const key = `${TALK}${me.name}@${me.rig ?? ''}`; if (key === place) return;
  // The PC or this device has got a new name: what is kept here belongs to the same person, because signing out takes it all away.
  try {
    const was = localStorage.getItem(key) === null && Object.keys(localStorage).find(k => k.startsWith(TALK) && !k.includes('#'));
    if (was) for (const k of Object.keys(localStorage)) if (k === was || k.startsWith(was + '#')) { const text = localStorage.getItem(k); localStorage.removeItem(k); localStorage.setItem(key + k.slice(was.length), text); }
  } catch { /* it begins anew */ }
  place = key; const b = books(); openChat(b.now, b.ws);
}
/** Puts one of the kept conversations on the page, or an empty one. */
function openChat(id, ws) {
  if (current) return;
  const kept = books().list.find(c => c.id === id); clear(); chat = kept ? { id, ws: kept.ws ?? null } : { id: '', ws: ws ?? null };
  if (kept) try { const l = JSON.parse(localStorage.getItem(chatKey(id)) ?? '[]'); if (Array.isArray(l)) log = l.filter(t => t && typeof t.q === 'string'); } catch { /* it begins anew */ }
  for (const t of log) {
    const v = turnBox(t), last = t === log[log.length - 1];
    if (!t.end && last && t.job) { current = { id: t.job, v, raw: '' }; doing = 'Thinking'; continue; }      // the line will tell how far it is
    if (!t.end) t.end = 'gone';
    ended(v);
    // Whether it can still be judged is known to the PC. Only the newest one is worth the question.
    if (last && t.a && t.end === 'ok') call(jobUrl(t.job)).then(j => { if (v.box.isConnected) { rate(v, j.vote); follow.wrote(); } }, () => {});
  }
  busy(!!current); say(); extras(); allChanges(); follow.start();
}
/** "Today 9:12 PM", "Yesterday 8:00 AM", "Dec 3" */
function when(at) {
  const d = new Date(at), now = new Date(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime(), ago = Math.round((day(now) - day(d)) / 86_400_000), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return ago === 0 ? `Today ${time}` : ago === 1 ? `Yesterday ${time}` : d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
function drawChats() {
  const box = $('chat-list'), { list } = books(); box.textContent = ''; $('chats-wait').hidden = !current; $('chats-end').hidden = !list.length; $('chats-end').disabled = !!current;
  if (!list.length) box.append(make('p', 'note', 'Nothing here yet.'));
  for (const c of list) {
    const row = make('div', 'chat-row'), b = make('button', 'sheet-row'), words = make('span', 'chat-words'), title = make('span', 'chat-title', c.title), del = make('button', 'mini'); b.type = del.type = 'button';
    title.dir = 'auto'; title.setAttribute('translate', 'no'); words.append(title, make('span', 'small', when(c.at))); b.append(words); b.disabled = del.disabled = !!current;
    if (c.id === chat.id) { row.classList.add('now'); b.setAttribute('aria-current', 'true'); }
    b.addEventListener('click', () => { closeSheet($('chats')); if (current || c.id === chat.id) return; openChat(c.id); const k = books(); k.now = c.id; try { localStorage.setItem(place, JSON.stringify(k)); } catch { /* the last one is opened next time */ } });
    // The bin becomes the word: the first touch never takes anything away.
    del.setAttribute('aria-label', 'Delete this chat'); del.append(icon('bin', 20));
    let back = 0, at = 0;
    del.addEventListener('click', () => {
      if (back) { if (Date.now() - at > 350 && !current) { clearTimeout(back); forget([c.id]); } return; }
      at = Date.now(); del.className = 'mini sure'; del.textContent = 'Delete'; del.setAttribute('aria-label', 'Press again to delete');
      back = setTimeout(() => { back = 0; del.className = 'mini'; del.textContent = ''; del.append(icon('bin', 20)); del.setAttribute('aria-label', 'Delete this chat'); }, 4000);
    });
    row.append(b, del); box.append(row);
  }
}
function forget(ids) {
  const b = books(); try { for (const id of ids) drop(b, id); if (ids.includes(chat.id)) b.now = ''; localStorage.setItem(place, JSON.stringify(b)); } catch { /* not allowed: nothing was kept */ }
  if (ids.includes(chat.id)) openChat('', null);
  drawChats(); $('chats').focus();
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
  else if (j.tool) doing = j.tool.state === 'asking' ? 'Waiting for your answer' : 'Atlas is using a tool: ' + j.tool.title;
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
  showChanges(v);
  store(); busy(false); say(); refresh().catch(() => {});
}
/** Draws an answer that is over, now or from an earlier visit. */
function ended(v) {
  const { t } = v, foot = make('div', 'acts');
  draw(v, t.a, false);
  const left = (t.at ?? 0) + HOUR - Date.now();
  if (t.files && left > 0) { showFiles(v, t.files, t.job); endFiles(v.files, left); } else if (t.files) put(v, make('p', 'note', 'These files are no longer kept. Ask for them again if you need them.'));
  if (t.pic && t.end === 'ok') {
    const href = `/api/pictures/${encodeURIComponent(t.job)}.png`, img = make('img', 'drawn'); img.alt = 'The picture you asked for'; img.src = href;
    const get = link(href, 'Atlas picture.png', 'Save the picture', icon('save')); get.className = 'mini';
    img.addEventListener('error', () => { img.replaceWith(make('p', 'note', 'This picture is not kept any more.')); get.remove(); }); img.addEventListener('load', follow.wrote);
    put(v, img); foot.append(get);
  }
  if (t.a) foot.append(copyButton('Copy', () => t.a));
  if (t.end !== 'ok') {
    const row = make('p', 'note', t.note || 'This question was not answered.'); if (t.end !== 'stopped') row.classList.add('bad');
    put(v, row);
  }
  if (t.end !== 'ok' && t === log[log.length - 1]) {
    const again = make('button', 'again', 'Try again'); again.type = 'button';
    again.addEventListener('click', () => { if (!current && t === log[log.length - 1]) send(t.q, v); }); foot.append(again);
  }
  if (t.by && (t.a || t.pic) && t.end === 'ok') foot.append(make('span', 'by', t.by));
  if (foot.firstChild) put(v, foot);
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
    const size = make('span', 'file-size'); size.append(make('span', '', sizeWords(f.size))); if (list.length < 2) size.append(' \u00B7 ', make('span', 'file-until', 'Kept here for one hour'));
    words.append(make('span', 'file-name', f.name), size);
    const get = link(at('/' + encodeURIComponent(f.id)), f.name.split('/').pop(), 'Download ' + f.name, icon('save', 20)); get.className = 'mini';
    row.append(pic, words, get); box.append(row);
  }
  if (list.length > 1) {
    const foot = make('div', 'files-foot'); foot.append(make('span', 'file-until', 'Kept here for one hour'), link(at('.zip'), 'Atlas files.zip', `Download all ${list.length} files as one zip`, 'Download all')); box.append(foot);
  }
  if (v.files) v.files.replaceWith(box); else if (v.say) v.say.after(box); else put(v, box);
  v.files = box; follow.wrote();
}
/** After an hour the files are gone from the other computer, so the buttons go too. */
function endFiles(box, left) {
  setTimeout(() => { for (const a of box.querySelectorAll('a')) a.remove(); box.querySelector('.file-until').textContent = 'These files are no longer kept. Ask for them again if you need them.'; }, left);
}

// ---- what an answer changed in a workspace, and taking it back. Only the owner's phone asks for it

const CHANGE = { new: 'New', changed: 'Changed', deleted: 'Deleted' }, SHOWN_LINES = 40;
/** The line before and after, as the PC tells it: green came, red went. */
function diffBox(text) {
  const pre = make('pre', 'diff'), all = make('div', 'diff-lines'), lines = text.replace(/\n$/, '').split('\n'); let begun = !lines.some(l => l.startsWith('@@'));
  pre.tabIndex = 0; pre.setAttribute('translate', 'no');
  const add = list => { for (const l of list) { if (l.startsWith('@@')) { begun = true; if (all.firstChild) all.append(make('div', 'at', '\u22EF')); continue; } all.append(make('div', begun ? l[0] === '+' ? 'came' : l[0] === '-' ? 'went' : '' : 'at', l || ' ')); } };
  add(lines.slice(0, SHOWN_LINES)); pre.append(all); if (lines.length <= SHOWN_LINES + 5) { add(lines.slice(SHOWN_LINES)); return [pre]; }
  const more = make('button', 'diff-more', 'Show all'); more.type = 'button';
  more.addEventListener('click', () => { follow.stay(); add(lines.slice(SHOWN_LINES)); more.remove(); pre.focus({ preventScroll: true }); }); return [pre, more];
}
/** A row that folds something open right under it. */
function folds(b, body) {
  b.type = 'button'; b.setAttribute('aria-expanded', 'false'); body.hidden = true; b.append(icon('open'));
  b.addEventListener('click', () => { follow.stay(); body.hidden = !body.hidden; b.setAttribute('aria-expanded', String(!body.hidden)); follow.wrote(); });
}
async function showChanges(v) {
  const { t } = v; if (!t.ws || !t.job || !window.atlasOwner || v.asked) return;
  v.asked = true; const at = `/answers/${encodeURIComponent(t.job)}`; let d;
  try { d = await window.atlasOwner.ask(at + '/changes'); } catch (err) { if (err.status !== 404) v.asked = false; return; }      // 404: the PC does not know it any more
  if (!d || !Array.isArray(d.files) || !v.box.isConnected) return;
  const stand = el => { if (v.foot?.parentNode) v.foot.before(el); else put(v, el); follow.wrote(); };
  if (!d.files.length) { if (d.undone) stand(make('p', 'note', 'The changes of this answer were undone.')); return; }
  const n = d.files.length, card = make('div', 'changes'), head = make('button', 'changes-head'), said = make('span', 'changes-said'), body = make('div', 'changes-body');
  said.append(make('span', '', n === 1 ? '1 file changed' : `${n} files changed`)); head.append(icon('edits', 20), said); folds(head, body);
  const undone = () => { said.append(make('span', 'small', 'Undone')); };
  for (const f of d.files) {
    const row = make('button', 'change'), show = make('div', 'change-body'), name = make('span', 'file-name', f.path); name.dir = 'ltr';
    row.append(make('span', 'tag ' + (f.what === 'new' || f.what === 'deleted' ? f.what : ''), CHANGE[f.what] ?? 'Changed'), name); folds(row, show);
    if (f.diff) row.addEventListener('click', () => { if (!show.firstChild) show.append(...diffBox(f.diff)); }); else show.append(make('p', 'note', 'There is nothing to show of this file.'));
    body.append(row, show);
  }
  if (d.undone) undone(); else if (d.canUndo) {
    const foot = make('div', 'changes-foot'), b = make('button', 'undo', 'Undo these changes'), problem = make('p', 'problem'); b.type = 'button'; problem.setAttribute('role', 'alert');
    twice(b, 'Press again to undo', async () => {
      b.disabled = true; problem.textContent = '';
      try {
        const r = await window.atlasOwner.ask(at + '/undo', {}), left = Array.isArray(r?.left) ? r.left : []; if (!left.length) { undone(); foot.remove(); return; }
        // A file that somebody changed since is not touched. When what is in the way is gone, it can be tried again.
        problem.append(make('span', '', 'These were left as they are:'));
        for (const f of left) { const li = make('span', 'left-file'), n = make('span', 'file-name', f.path); n.dir = 'ltr'; li.append(n); if (f.why) li.append(' ', make('span', '', f.why)); problem.append(li); }
        if (r.canUndo) b.disabled = false; else b.remove(); problem.scrollIntoView({ block: 'nearest' });
      } catch (err) { problem.textContent = err.message; b.disabled = false; }
    });
    foot.append(b, problem); body.append(foot);
  }
  card.append(head, body); stand(card);
}
/** After a visit to another page the PC may still know what the last answers changed. */
function allChanges() { if (window.atlasOwner) for (const v of views.filter(x => x.t.ws && x.t.end).slice(-6)) showChanges(v); }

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
  // Photos go along again while this page still has them, the newest first and four in all. Of the others the brain is told that there was one.
  const seen = sees(), pics = new Map(); let left = MOST_SHOTS;
  for (const t of [...told].reverse()) { const p = t.shots && seen && full.get(t); if (p && p.length <= left) { left -= p.length; pics.set(t, p); } }
  const asked = t => (pics.has(t) ? { content: t.q || LOOK(), images: pics.get(t) } : { content: t.shots ? t.q + (t.shots.length > 1 ? ` (${t.shots.length} photos were here)` : ' (a photo was here)') : t.q });
  return told.slice(-50).flatMap(t => [{ role: 'user', ...asked(t) }, ...(t.a ? [{ role: 'assistant', content: t === last ? t.a + note : t.a, ...(t.job ? { job: t.job } : {}) }] : [])]);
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

// ---- photos to send: made small on this phone, so that they arrive quickly and fit

const MOST_SHOTS = 4, LOOK = () => 'What is in this picture?' + (/^en\b/i.test(navigator.language) ? '' : ` (Answer in the language "${navigator.language}".)`);      // when somebody sends a photo and no words
let shots = [];       // { url, small }: url is empty while the photo is being made small
async function shrink(file) {
  // An address made of the file's own bytes: the page may show pictures from nowhere else. The browser turns the photo upright by itself.
  const data = await new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = no; r.readAsDataURL(file); });
  const img = await new Promise((yes, no) => { const i = new Image(); i.onload = () => yes(i); i.onerror = no; i.src = data; });
  const draw1 = (most, how) => {
    const s = Math.min(1, most / Math.max(img.naturalWidth, img.naturalHeight)), c = make('canvas'), g = c.getContext('2d'); c.width = Math.max(1, Math.round(img.naturalWidth * s)); c.height = Math.max(1, Math.round(img.naturalHeight * s));
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', how);
  };
  let url = draw1(1600, 0.85); if (url.length > 1_800_000) url = draw1(1600, 0.6);      // the PC takes 1.5 MB for one
  return { url, small: draw1(160, 0.7) };
}
async function addPhotos(files) {
  const list = [...files], room = MOST_SHOTS - shots.length; $('ask-problem').textContent = list.length > room ? 'At most 4 photos go with one question.' : '';
  await Promise.all(list.slice(0, room).map(async f => {
    const s = { url: '', small: '' }; shots.push(s); extras();
    try { Object.assign(s, await shrink(f)); } catch { shots = shots.filter(x => x !== s); $('ask-problem').textContent = 'This photo could not be opened. Try another one.'; }
    extras();
  }));
}
/** What goes along with the next question stands over the box to type in: the workspace, and the photos. */
function extras() {
  const ws = mayMore() && $('brain').selectedOptions[0]?.dataset.makes !== 'pictures' ? chat.ws : null; $('chip').hidden = !ws; $('chip-name').textContent = ws?.name ?? '';
  const box = $('shots'); box.textContent = ''; box.hidden = !shots.length;
  shots.forEach((s, i) => {
    const one = make('div', 'shot'), off = make('button', 'off'); off.type = 'button'; off.setAttribute('aria-label', `Take off photo ${i + 1}`); off.append(icon('off', 14));
    off.addEventListener('click', () => { shots = shots.filter(x => x !== s); extras(); });
    if (s.small) { const img = make('img'); img.alt = ''; img.src = s.small; one.append(img); }
    one.append(off); box.append(one);
  });
  $('blind').hidden = !shots.length || sees(); $('extras').hidden = !ws && !shots.length; ready(); follow.wrote();
}

// ---- the options of the owner: a photo, the workspace, the model

let spaces = null, unfolded = '';      // the workspaces as the PC last told them, and the part of the sheet that is folded open
function optionRow(name, title, words, run) {
  const b = make('button', 'sheet-row'), text = make('span', 'option-words'); b.type = 'button'; text.append(make('span', '', title)); if (words) text.append(words instanceof Node ? words : make('span', 'small', words));
  if (name) b.append(icon(name, 20)); b.append(text); b.addEventListener('click', run); return b;
}
const named = (cls, words) => { const s = make('span', cls, words); s.setAttribute('translate', 'no'); s.dir = 'auto'; return s; };
function drawOptions() {
  const box = $('options-list'), sel = $('brain'), opt = sel.selectedOptions[0], can = sees(); box.textContent = '';
  const pick = camera => { const i = $('photo'); i.multiple = !camera; if (camera) i.setAttribute('capture', 'environment'); else i.removeAttribute('capture'); closeSheet($('options')); i.click(); };
  // Inside an Android app the list of pictures has no camera in it, so the camera gets a row of its own.
  if (can && /Android/.test(navigator.userAgent)) box.append(optionRow('camera', 'Take a photo', '', () => pick(true)), optionRow('photo', 'Choose a photo', '', () => pick(false)));
  else { const b = optionRow('photo', 'Photo', can ? 'Take or choose a photo' : "This model can't see pictures", () => pick(false)); b.disabled = !can; box.append(b); }
  const part = (key, pic, title, now, rows) => {
    const list = make('div', 'option-list'), head = optionRow(pic, title, now, () => { unfolded = unfolded === key ? '' : key; drawOptions(); $('options-list').querySelector(`[data-part="${key}"]`).focus({ preventScroll: true }); });
    head.dataset.part = key; head.setAttribute('aria-expanded', String(unfolded === key)); head.append(icon('open')); box.append(head); if (unfolded === key) { list.append(...rows()); box.append(list); }
  };
  const tick = (b, on) => { if (on) { b.setAttribute('aria-current', 'true'); b.append(icon('done', 20)); } return b; };
  part('ws', 'folder', 'Workspace', chat.ws ? named('small', chat.ws.name) : 'No workspace', () => {
    const choose = ws => { chat.ws = ws; store(false); closeSheet($('options')); extras(); };
    const rows = [tick(optionRow('', 'No workspace', '', () => choose(null)), !chat.ws)];
    for (const w of spaces ?? []) { const b = optionRow('', '', !w.write ? 'Only reads the files' : w.free ? 'Changes files without asking' : 'Asks before it changes files', () => choose({ id: w.id, name: w.name })); b.querySelector('.option-words').firstChild.replaceWith(named('', w.name)); rows.push(tick(b, chat.ws?.id === w.id)); }
    if (spaces && !spaces.length) rows.push(make('p', 'note', 'Add a folder on the Workspace screen first.'));
    return rows;
  });
  const many = [...sel.options], said = o => (many.filter(x => x.dataset.name === o.dataset.name).length > 1 ? o.dataset.full : o.dataset.name);
  if (many.length) part('model', 'model', 'Model', opt?.value === 'auto' ? 'Automatic' : named('small', opt ? said(opt) : ''), () => many.map(o => {
    const auto = o.value === 'auto', b = optionRow('', auto ? 'Automatic' : '', auto ? 'Atlas chooses' : o.dataset.makes === 'pictures' ? 'Makes pictures' : o.dataset.sees ? 'Can see pictures' : '', () => { sel.value = o.value; sel.dispatchEvent(new Event('change')); closeSheet($('options')); });
    if (!auto) b.querySelector('.option-words').firstChild.replaceWith(named('', said(o)));
    return tick(b, o === opt);
  }));
}
async function openOptions() {
  unfolded = ''; drawOptions(); openSheet($('options'));
  try {
    const { workspaces } = await window.atlasOwner.ask('/workspaces'); const same = JSON.stringify(workspaces) === JSON.stringify(spaces); spaces = workspaces;
    if (chat.ws) { const w = spaces.find(x => x.id === chat.ws.id); if (!w) { chat.ws = null; store(false); extras(); } else if (w.name !== chat.ws.name) { chat.ws = { id: w.id, name: w.name }; store(false); extras(); } else if (same) return; } else if (same) return;
    drawOptions();
  } catch { /* the PC does not answer: the page says so by itself */ }
}

// ---- asking

async function send(text, instead) {
  const opt = $('brain').selectedOptions[0], had = instead ? instead.t.shots && { small: instead.t.shots, url: full.get(instead.t) } : shots.length && { small: shots.map(s => s.small), url: shots.map(s => s.url) };
  if (!(text || had) || current || !opt || !me) return;
  $('ask-problem').textContent = '';
  if (instead) { log.pop(); views.pop(); instead.box.remove(); } else { shots = []; extras(); }
  for (const b of $('turns').querySelectorAll('.again')) b.remove();
  const pic = opt.dataset.makes === 'pictures', ws = !pic && mayMore() && chat.ws, t = { q: text, ...(pic ? { pic } : {}), ...(had ? { shots: had.small } : {}), ...(ws ? { ws: ws.id } : {}) };
  if (had && had.url) full.set(t, had.url);
  const c = { id: '', v: turnBox(t), raw: '', early: [], at: Date.now() };
  log.push(t); current = c; doing = 'Waiting for its turn'; busy(true); say(); follow.start();
  try {
    const j = t.pic ? await call('/api/picture', { brainId: opt.value, prompt: text }) : await call('/api/chat', { brainId: opt.value, messages: await story(), ...(ws ? { workspaceId: ws.id } : {}) });
    if (current !== c) return;
    c.id = t.job = j.id; store(); news(j); window.dispatchEvent(new Event('atlas-sent'));
    for (const [type, e] of c.early) if (current === c) heard(type, e);
    if (c.stop) stop();
  } catch (err) {
    if (current !== c) return;
    log.pop(); views.pop(); c.v.box.remove(); current = null; if (had && had.url && !shots.length) { shots = had.url.map((url, i) => ({ url, small: had.small[i] })); extras(); } doing = held = '';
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
  e.preventDefault(); const text = $('text').value.trim(); if (!(text || shots.length) || current || shots.some(s => !s.url) || (shots.length && !sees())) return;
  $('text').value = ''; grow(); send(text); if (fine.matches) $('text').focus();
});
$('text').addEventListener('input', () => { $('ask-problem').textContent = ''; grow(); });
// With a mouse there is a keyboard with a real Enter key. On a touch screen Enter is the only way to begin a new line.
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && fine.matches) { e.preventDefault(); $('ask').requestSubmit(); } });
$('stop').addEventListener('click', () => { if (current && Date.now() - (current.at ?? 0) > 500) stop(); });      // the second half of a double tap on Send lands here too
$('brain').addEventListener('change', () => { try { localStorage.setItem(BRAIN, $('brain').value); } catch { /* not remembered */ } chosen(); });
// The conversation that was here stays among the earlier ones.
$('new').addEventListener('click', () => { if (current) return; openChat('', null); store(); });
$('more').addEventListener('click', openOptions);
$('chip-off').addEventListener('click', () => { chat.ws = null; store(false); extras(); });
$('photo').addEventListener('change', e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addPhotos(files); });

const menu = $('menu'), closeMenu = () => closeSheet(menu);
for (const d of [menu, $('chats'), $('options')]) besideCloses(d);
$('menu-open').addEventListener('click', () => openSheet(menu));
menu.addEventListener('click', e => { if (e.target !== menu && e.target.closest('.sheet-row')) closeMenu(); });
$('chats-open').addEventListener('click', () => { closeMenu(); drawChats(); openSheet($('chats')); });
twice($('chats-end'), 'Press again to delete all', () => { if (!current) forget(books().list.map(c => c.id)); });
$('sign-out').addEventListener('click', async () => {
  closeMenu(); turn++;
  try { await call('/api/sign-out', {}); } catch { /* already out */ }
  owner?.stop(); leave(); show();
});
// owner.js says how many questions of Atlas itself wait for a yes or a no. The ones that belong to this conversation stand in it; for the others there is this line, and a sheet.
window.addEventListener('atlas-waiting', e => { const n = Number(e.detail) || 0; $('waiting').hidden = n < 1; $('waiting-words').textContent = n === 1 ? 'Atlas is waiting for your answer' : `${n} questions are waiting for you`; });
$('waiting').addEventListener('click', () => window.dispatchEvent(new Event('atlas-show-questions')));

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
