// The page invited people use. It talks only to the door it was loaded from.
'use strict';
const $ = id => document.getElementById(id);
let me = null, messages = [], current = null, bubble = null, events = null;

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
  $('rig').textContent = hello.rig;
  if (!hello.signedIn) { $('join').hidden = false; $('room').hidden = true; $('who').hidden = true; $('code').focus(); return; }
  await refresh();
  $('join').hidden = true; $('room').hidden = false; $('who').hidden = false;
  listen();
}
async function refresh() {
  me = await call('/api/me');
  $('who-name').textContent = me.name;
  const sel = $('brain'), was = sel.value; sel.textContent = '';
  // Letting Atlas choose comes first. It is for answers: a picture is asked for by picking a brain that makes them.
  const list = me.auto === true && me.brains.some(b => b.makes !== 'pictures') ? [{ id: 'auto', name: 'Automatic (Atlas chooses)', makes: 'answers' }, ...me.brains] : me.brains;
  for (const b of list) { const o = document.createElement('option'); o.value = b.id; o.textContent = b.name + (b.makes === 'pictures' ? ' (makes pictures)' : ''); o.dataset.makes = b.makes; sel.appendChild(o); }
  if (was) sel.value = was;
  $('left').textContent = me.dailyLimit ? `${Math.max(0, me.dailyLimit - me.today)} of ${me.dailyLimit} left today` : '';
  if (!me.taking) status('The owner is not taking requests from others right now.', true);
  else if (me.rigState && me.rigState !== 'open') status('The owner has paused Atlas. Your request will wait its turn.', true);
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
    if (j.state === 'queued') status('Waiting for its turn.', true);
    else if (j.state === 'paused') status('The owner paused Atlas. This will carry on when it is free.', true);
    else if (j.tool) status('Atlas is using a tool: ' + j.tool.title);
    else if (j.kind === 'image' && j.progress) status(`Drawing: step ${j.progress.step} of ${j.progress.steps}`);
    else if (j.state === 'running') status(j.thinking ? 'Thinking.' : 'Answering.');
  });
  events.addEventListener('finished', e => { const j = JSON.parse(e.data); if (current && j.id === current.id) finish(j); });
  events.onerror = () => { if (events.readyState === EventSource.CLOSED) show(); };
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
  paint(); bubble.after(row); follow.wrote();
}
function finish(j) {
  if (j.kind === 'image' && j.picture) { bubble.textContent = ''; const img = document.createElement('img'); img.src = j.picture; img.alt = 'The picture you asked for'; bubble.appendChild(img); }
  else if (j.result === 'ok') { bubble.textContent = j.text; messages.push({ role: 'assistant', content: j.text }); rate(j); }
  else { if (!bubble.textContent) bubble.remove(); add('note', j.result === 'stopped' ? 'Stopped.' : (j.detail || 'That did not work.')); if (j.kind !== 'image') messages.pop(); }
  current = null; bubble = null; busy(false); status('Ready.'); refresh().catch(() => {});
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
    else { messages.push({ role: 'user', content: text }); current = await call('/api/chat', { brainId: opt.value, messages }); }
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
$('sign-out').addEventListener('click', async () => { try { await call('/api/sign-out', {}); } catch { /* already out */ } if (events) events.close(); messages = []; $('talk').textContent = ''; show(); });
show();
