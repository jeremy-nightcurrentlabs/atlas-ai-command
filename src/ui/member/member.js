// The page invited people use. It talks only to the door it was loaded from.
'use strict';
const $ = id => document.getElementById(id);
let me = null, messages = [], current = null, bubble = null, files = null, events = null, owner = null;

async function call(path, body) {
  const r = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null; try { data = await r.json(); } catch { /* no body */ }
  if (!r.ok) { const e = new Error((data && data.error) || 'That did not work. Try again.'); e.status = r.status; throw e; }
  return data;
}
// Follow the newest words only while the person is at the bottom. Scrolling up, or selecting text, stops it;
// scrolling back down, or the button, starts it again.
const follow = (() => {
  const el = $('talk'); let on = true, mine = -1;
  const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'new-below'; btn.textContent = 'New words below'; btn.hidden = true;
  el.after(btn);
  const near = () => el.scrollHeight - el.scrollTop - el.clientHeight <= 40;
  const down = () => { el.scrollTop = el.scrollHeight; mine = el.scrollTop; };
  const go = () => { on = true; btn.hidden = true; down(); };
  el.addEventListener('scroll', () => { if (Math.abs(el.scrollTop - mine) <= 1) return; mine = -1; if (near()) { on = true; btn.hidden = true; } else on = false; }, { passive: true });
  el.addEventListener('wheel', e => { if (e.deltaY < 0) on = false; }, { passive: true });
  el.addEventListener('touchmove', () => { if (!near()) on = false; }, { passive: true });
  document.addEventListener('selectionchange', () => { const s = document.getSelection(); if (s && !s.isCollapsed && s.anchorNode && el.contains(s.anchorNode)) on = false; });
  btn.addEventListener('click', go);
  return { wrote() { if (on) down(); else btn.hidden = false; }, start: go };
})();
function add(kind, text) {
  const d = document.createElement('div'); d.className = 'say ' + kind; d.appendChild(document.createTextNode(text));
  $('talk').appendChild(d); if (kind === 'me') follow.start(); else follow.wrote(); return d;
}
function busy(on) { $('send').disabled = on; $('stop').hidden = !on; }
function status(text, wait) { $('status').textContent = text; $('status').className = 'status' + (wait ? ' wait' : ''); }

async function show() {
  let hello;
  try { hello = await call('/api/hello'); } catch { $('join').hidden = true; $('room').hidden = false; $('ask').hidden = true; status('This computer is not answering right now. Try again in a little while.', true); return; }
  $('ask').hidden = false;
  $('rig').textContent = hello.rig ?? '';      // told only to people who were let in
  if (owner && !hello.owner) owner.stop();
  if (!hello.signedIn) { $('join').hidden = false; $('room').hidden = true; $('who').hidden = true; $('code').focus(); return; }
  await refresh();
  $('join').hidden = true; $('room').hidden = false; $('who').hidden = false;
  // A phone the owner let in on the PC also sees what Atlas is doing (owner.js).
  if (hello.owner) { owner ??= await import('./owner.js'); owner.start(show); }
  listen();
}
async function refresh() {
  me = await call('/api/me');
  $('who-name').textContent = me.name; $('rig').textContent = me.rig ?? '';
  const sel = $('brain'), was = sel.value; sel.textContent = '';
  // Letting Atlas choose comes first. It is for answers: a picture is asked for by picking a brain that makes them.
  const list = me.auto === true && me.brains.some(b => b.makes !== 'pictures') ? [{ id: 'auto', name: 'Automatic (Atlas chooses)', makes: 'answers' }, ...me.brains] : me.brains;
  for (const b of list) { const o = document.createElement('option'); o.value = b.id; o.textContent = b.name + (b.makes === 'pictures' ? ' (makes pictures)' : ''); o.dataset.makes = b.makes; sel.appendChild(o); }
  if (was) sel.value = was;
  $('left').textContent = me.dailyLimit ? `${Math.max(0, me.dailyLimit - me.today)} of ${me.dailyLimit} left today` : '';
  if (!me.taking) status('The owner is not taking requests from others right now.', true);
  else if (me.rigState && me.rigState !== 'open') status(me.owner ? 'Atlas is paused. Your request will wait its turn.' : 'The owner has paused Atlas. Your request will wait its turn.', true);
  else if (!me.brains.length) status('There is nothing for you to use here yet. Ask the owner.', true);
  else if (!current) status('Ready.');
}
function listen() {
  if (events) events.close();
  events = new EventSource('/api/events');
  events.addEventListener('delta', e => { const d = JSON.parse(e.data); if (current && d.id === current.id && bubble) { if (bubble.firstChild && bubble.firstChild.nodeType === 3) bubble.firstChild.appendData(d.text); else bubble.textContent += d.text; follow.wrote(); } });
  // The words so far were let go and the answer starts again, for example on another PC.
  events.addEventListener('reset', e => { const d = JSON.parse(e.data); if (current && d.id === current.id && bubble) bubble.textContent = ''; });
  events.addEventListener('job', e => {
    const j = JSON.parse(e.data); if (!current || j.id !== current.id) return;
    showFiles(j);
    if (j.state === 'queued') status('Waiting for its turn.', true);
    else if (j.state === 'paused') status('The owner paused Atlas. This will carry on when it is free.', true);
    else if (j.tool) status('Atlas is using a tool: ' + j.tool.title);
    else if (j.kind === 'image' && j.progress) status(`Drawing: step ${j.progress.step} of ${j.progress.steps}`);
    else if (j.state === 'running') status(j.thinking ? 'Thinking.' : 'Answering.');
  });
  events.addEventListener('owner', () => owner?.look());
  events.addEventListener('finished', e => { const j = JSON.parse(e.data); if (current && j.id === current.id) finish(j); });
  events.onerror = () => { if (events.readyState === EventSource.CLOSED) show(); };
}
// ---- files and code in an answer. Everything a brain wrote is put on the page as text, never as HTML.
function make(tag, cls, text) { const d = document.createElement(tag); if (cls) d.className = cls; if (text !== undefined) d.textContent = text; return d; }
function press(words, run) { const b = make('button', 'small-btn', words); b.type = 'button'; b.addEventListener('click', () => run(b)); return b; }
const sizeWords = n => (n < 1024 ? `${n} byte${n === 1 ? '' : 's'}` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const fileUrl = (job, end) => `/api/jobs/${encodeURIComponent(job)}/files${end}`;
function link(words, href, name, label) { const a = make('a', 'small-btn', words); a.href = href; a.download = name; a.setAttribute('aria-label', label); return a; }

/** A card for each file, under the words. It is drawn again only when the files change. */
function showFiles(j) {
  if (!bubble || !Array.isArray(j.files) || !j.files.length) return;
  const key = JSON.stringify(j.files);
  if (!files) { files = make('div', 'files'); files.setAttribute('role', 'group'); files.setAttribute('aria-label', 'Files made for you'); bubble.after(files); }
  if (files.dataset.key === key) return;
  files.dataset.key = key; files.textContent = '';
  for (const f of j.files) {
    const row = make('div', 'file'), words = make('div', 'file-words');
    words.append(make('span', 'file-name', f.name), make('span', 'file-size', sizeWords(f.size)));
    row.append(words, link('Download', fileUrl(j.id, '/' + encodeURIComponent(f.id)), f.name.split('/').pop(), 'Download ' + f.name));
    files.append(row);
  }
  const foot = make('div', 'files-foot');
  if (j.files.length > 1) foot.append(link('Download all', fileUrl(j.id, '.zip'), 'Atlas files.zip', `Download all ${j.files.length} files as one zip`));
  foot.append(make('span', 'file-size', 'Kept here for one hour.'));
  files.append(foot);
  follow.wrote();
}
/** After an hour the files are gone from the other computer, so the buttons go too. */
function endFiles(box) {
  setTimeout(() => { for (const a of box.querySelectorAll('a')) a.remove(); box.querySelector('.files-foot').textContent = 'These files are no longer kept. Ask for them again if you need them.'; }, 60 * 60_000);
}

const ENDINGS = { html: 'page.html', javascript: 'script.js', js: 'script.js', typescript: 'script.ts', ts: 'script.ts', css: 'styles.css', markdown: 'notes.md', md: 'notes.md', json: 'data.json', python: 'script.py', py: 'script.py', bash: 'script.sh', sh: 'script.sh', shell: 'script.sh', powershell: 'script.ps1', ps1: 'script.ps1', batch: 'script.bat', bat: 'script.bat', yaml: 'settings.yml', yml: 'settings.yml', csv: 'table.csv', sql: 'query.sql', xml: 'data.xml', svg: 'picture.svg', java: 'Main.java', c: 'main.c', cpp: 'main.cpp', csharp: 'Program.cs', cs: 'Program.cs', go: 'main.go', rust: 'main.rs', php: 'index.php', ruby: 'script.rb' };
/** The name the answer gave just before the code, in backticks, in bold or as a line of its own; otherwise one that suits the language. */
function codeName(lang, before) {
  const named = [...before.slice(-240).matchAll(/`([^`\n]{1,80})`|\*\*([^*\n]{1,80})\*\*|^[#\s]*([\w][\w ./-]{0,78}):?\s*$/gm)]
    .map(m => (m[1] || m[2] || m[3]).trim().replace(/:$/, '').split(/[\\/]/).pop()).filter(n => /^[\w][\w .()-]{0,78}\.[A-Za-z0-9]{1,8}$/.test(n));
  return named.pop() || (Object.hasOwn(ENDINGS, lang) ? ENDINGS[lang] : 'notes.txt');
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
function codeBox(lang, text, before) {
  const box = make('div', 'code'), bar = make('div', 'code-bar'), pre = make('pre'), name = codeName(lang.toLowerCase(), before);
  pre.append(make('code', '', text)); pre.tabIndex = 0; pre.setAttribute('aria-label', 'Code: ' + name);
  const keep = press('Save as file', () => save(name, text)); keep.setAttribute('aria-label', 'Save as file: ' + name);
  const cp = press('Copy', async b => { b.textContent = await copy(text) ? 'Copied' : 'Could not copy'; setTimeout(() => { b.textContent = 'Copy'; }, 2500); });
  bar.append(make('span', 'code-name', name), cp, keep);
  box.append(bar, pre); return box;
}
/** Lays out a finished answer: the words as they are, and each piece of code in a box of its own. */
function layOut(el, text) {
  const lines = text.split('\n'); let words = [], before = '';
  const flush = () => { const t = words.join('\n').replace(/^\n+|\s+$/g, ''); before = t; words = []; if (t) el.append(make('div', '', t)); };
  el.textContent = '';
  for (let i = 0; i < lines.length; i++) {
    const m = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/.exec(lines[i]);
    if (!m) { words.push(lines[i]); continue; }
    flush();
    const code = [], end = l => { const t = l.trim(); return t.length >= m[1].length && t === m[1][0].repeat(t.length); };
    while (++i < lines.length && !end(lines[i])) code.push(lines[i].replace(/\r$/, ''));
    el.append(codeBox(m[2], code.join('\n') + '\n', before));
  }
  flush();
  el.classList.toggle('has-code', !!el.querySelector('.code'));
}
/**
 * The conversation as it is sent. The brain is reminded of the files it last handed over, so that "make it blue" works:
 * it remembers nothing between two questions. Only the newest files, and only when they are small enough to fit.
 */
async function story() {
  const last = messages.findLast(m => m.files);
  let note = '';
  if (last) {
    note = '\n\n(Files handed over with this answer: ' + last.files.map(f => f.name).join(', ') + ')';
    if (last.files.reduce((n, f) => n + f.size, 0) <= 8000) for (const f of last.files) {
      try { const r = await fetch(fileUrl(last.job, '/' + encodeURIComponent(f.id)), { credentials: 'same-origin' }); if (r.ok) note += `\n\n${f.name} is now:\n${await r.text()}`; } catch { /* the name alone will do */ }
    }
  }
  return messages.map(m => ({ role: m.role, content: m === last ? m.content + note : m.content }));
}
// Thumbs under a finished answer. Pressing the chosen one again takes the vote back.
const THUMBS = { up: 'M3.4 9.2h2.8v7H3.4zM6.2 9.4l3-5.8c1.3 0 2 .9 2 2.2v2.4h4a1.5 1.5 0 0 1 1.5 1.8l-1 4.9a1.6 1.6 0 0 1-1.6 1.3H6.2', down: 'M3.4 10.8h2.8v-7H3.4zM6.2 10.6l3 5.8c1.3 0 2-.9 2-2.2v-2.4h4a1.5 1.5 0 0 0 1.5-1.8l-1-4.9a1.6 1.6 0 0 0-1.6-1.3H6.2' };
function rate(j) {
  let now = j.vote === true || j.vote === false ? j.vote : null, sending = false;
  const row = document.createElement('div'); row.className = 'rate'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', 'Was this answer good?');
  const made = [[true, 'up', 'Good'], [false, 'down', 'Not good']].map(([up, name, words]) => {
    const b = document.createElement('button'); b.type = 'button';
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 20 20'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); svg.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', THUMBS[name]); svg.append(p); b.append(svg, words);
    b.addEventListener('click', async () => {
      if (sending) return;
      const was = now; sending = true; now = now === up ? null : up; paint();
      try { const r = await call(`/api/jobs/${encodeURIComponent(j.id)}/vote`, { up: now }); if (r && 'vote' in r) now = r.vote === true || r.vote === false ? r.vote : null; }
      catch (err) { now = was; $('ask-problem').textContent = err.message; }
      sending = false; paint();
    });
    row.append(b);
    return [b, up];
  });
  const paint = () => { for (const [b, up] of made) { b.classList.toggle('on', now === up); b.setAttribute('aria-pressed', String(now === up)); } };
  paint(); (files || bubble).after(row); follow.wrote();
}
function finish(j) {
  showFiles(j); if (files) endFiles(files);
  if (j.kind === 'image' && j.picture) { bubble.textContent = ''; const img = document.createElement('img'); img.src = j.picture; img.alt = 'The picture you asked for'; bubble.appendChild(img); }
  else if (j.result === 'ok') {
    const words = j.text || (files ? 'Here is what you asked for.' : '');
    layOut(bubble, words); messages.push({ role: 'assistant', content: words, ...(files ? { files: j.files, job: j.id } : {}) }); rate(j);
  }
  else { if (!bubble.textContent) bubble.remove(); add('note', j.result === 'stopped' ? 'Stopped.' : (j.detail || 'That did not work.')); if (j.kind !== 'image') messages.pop(); }
  current = null; bubble = null; files = null; busy(false); status('Ready.'); refresh().catch(() => {});
}

$('join-form').addEventListener('submit', async e => {
  e.preventDefault(); $('join-problem').textContent = '';
  try { await call('/api/join', { code: $('code').value.trim(), device: /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) ? 'a phone' : 'a computer' }); $('code').value = ''; await show(); }
  catch (err) { $('join-problem').textContent = err.message; }
});
$('ask').addEventListener('submit', async e => {
  e.preventDefault(); $('ask-problem').textContent = '';
  const text = $('text').value.trim(); if (!text || current) return;
  const opt = $('brain').selectedOptions[0]; if (!opt) return;
  const picture = opt.dataset.makes === 'pictures';
  busy(true);
  try {
    if (picture) current = await call('/api/picture', { brainId: opt.value, prompt: text });
    else { messages.push({ role: 'user', content: text }); current = await call('/api/chat', { brainId: opt.value, messages: await story() }); }
    add('me', text); bubble = add('atlas', ''); $('text').value = ''; status('Waiting for its turn.', true);
  } catch (err) {
    if (!picture) messages.pop();
    busy(false); $('ask-problem').textContent = err.message;
    if (err.status === 401) show();
  }
});
$('text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('ask').requestSubmit(); } });
$('stop').addEventListener('click', async () => { if (current) try { await call(`/api/jobs/${current.id}/stop`, {}); } catch { /* it may have just finished */ } });
$('new').addEventListener('click', () => { if (current) return; messages = []; $('talk').textContent = ''; status('Ready.'); });
$('sign-out').addEventListener('click', async () => { try { await call('/api/sign-out', {}); } catch { /* already out */ } if (events) events.close(); owner?.stop(); messages = []; $('talk').textContent = ''; show(); });
show();
