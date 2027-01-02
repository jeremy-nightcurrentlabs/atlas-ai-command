// Photos and files between this phone and a workspace: sending them there, one after the other, and keeping one here.
// A file goes in two steps, as on the PC: the question, with the PIN, gives an address that takes this one file (src/core/workspace.ts, addFile).
import { make, box, button, icon, own, ask, pc, say, undoable } from './kit.js';
import { S, q, views, changed, plural, bytes, nameOf, join, named, kindOf, toolButton, swap, picks, heading } from './workspace-kit.js';

const MOST = 200, MOST_BYTES = 200 * 1024 * 1024, NEXT = 4;      // files at once, the size of one, and how many of those that wait are named
const LOST = 'The connection to your PC broke off.';

// ---------- names

const two = n => String(n).padStart(2, '0');
const ENDS = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/heic': '.heic', 'image/heif': '.heif', 'image/webp': '.webp', 'image/gif': '.gif', 'video/mp4': '.mp4', 'video/quicktime': '.mov', 'application/pdf': '.pdf' };
const long = s => new TextEncoder().encode(s).length;
/**
 * The name a file gets on the PC: its own, without what Windows cannot keep. The camera of a phone often gives none (every photo is "image.jpg"),
 * and the photo list of Android only a number. Those get the time they were made.
 */
export function goodName(file) {
  const clean = file.name.normalize('NFC').replaceAll(/[\p{Cc}\p{Cf}"*/:<>?\\|]/gu, ' ').replaceAll(/\s+/g, ' ').trim().replace(/[. ]+$/, ''), dot = clean.lastIndexOf('.'), end = dot > 0 && clean.length - dot < 12 ? clean.slice(dot) : '';
  let stem = end ? clean.slice(0, dot) : clean; const kind = /^image\//.test(file.type) ? 'Photo' : /^video\//.test(file.type) ? 'Video' : 'File';
  if (!stem || /^(?:image|blob|photo|video)$/i.test(stem) || (kind !== 'File' && /^\d{9,}$/.test(stem))) {
    const d = new Date(file.lastModified || Date.now()); stem = `${kind} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
  }
  if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(stem)) stem = '_' + stem;
  const last = end || (ENDS[file.type] ?? ''), all = [...stem]; while (long(all.join('') + last) > 200) all.pop();
  return all.join('').trim() + last;
}

// ---------- choosing

let input = null;
/** Opens the phone's own list of photos and files, or its camera. */
export function chooseFiles(dir, camera = false) {
  const ws = S.ws; input?.remove(); const i = input = make('input'); i.type = 'file'; i.hidden = true;
  if (camera) { i.accept = 'image/*'; i.setAttribute('capture', 'environment'); } else i.multiple = true;
  i.addEventListener('change', () => { const list = [...i.files]; i.remove(); if (list.length) add(ws, dir, list).catch(error => say(error.message, true)); });
  document.body.append(i); i.click();      // it has to be on the page, or an iPhone forgets it
}
const same = name => name.normalize('NFC').toLowerCase();
/** What becomes of files whose names are taken. false: nothing is added at all. */
function askTaken(taken) {
  const one = taken.length === 1, title = one ? heading(taken[0].name) : box('', make('h2', '', 'Some of these names are already there'), own(make('p', 'small', taken.slice(0, 5).map(f => f.name).join(', ') + (taken.length > 5 ? ', ...' : ''))));
  return picks(title, one ? 'A file with that name is already there.' : '', [
    ['copy', 'Keep both', 'The new one gets a number behind its name.', 'both'], ['refresh', 'Replace', 'The earlier version is kept under "Older copies of files".', 'over'], ['no', 'Skip', 'What is there stays as it is.', 'skip']]);
}
async function add(ws, dir, list) {
  if (list.length > MOST) { say(`That is more than ${MOST} files. Choose fewer at a time.`, true); return; }
  const { entries } = await pc(`/workspaces/${ws.id}/tree?path=${q(dir)}`), there = new Map(entries.filter(e => !e.dir).map(e => [same(e.name), e.path]));
  let files = list.map(file => ({ file, name: goodName(file), state: 'waits', done: 0, over: '', why: '' })); const met = new Set();
  // Of two new ones with the same name, the second gets a number without a question.
  const taken = files.filter(f => { const n = same(f.name), first = !met.has(n); met.add(n); return first && there.has(n); });
  if (taken.length) {
    const how = await askTaken(taken); if (!how) return;
    if (how === 'skip') files = files.filter(f => !taken.includes(f));
    if (how === 'over') for (const f of taken) f.over = there.get(same(f.name));
    if (!files.length) { say('Nothing was added.'); return; }
  }
  const g = { ws: ws.id, dir, files, el: make('div', 'mg-card mg-list wk-coming'), head: make('p', 'wk-coming-head') }; g.head.setAttribute('role', 'status');
  groups.push(g); draw(g); redraw(); work();
}

// ---------- sending. It goes on while other pages are open.

const groups = []; let busy = false;
/** What is on its way into this folder, to stand over its files. */
export const uploads = dir => groups.filter(g => g.ws === S.ws?.id && g.dir === dir).map(g => g.el);
const redraw = () => { for (const v of [...views]) v.redraw?.(); };
/** This phone is no longer let in. */
export function stopUploads() { for (const g of groups.splice(0)) for (const f of g.files) { f.state = 'stopped'; f.x?.abort(); } }

/** The file itself. fetch cannot say how far it is. */
const send = (f, address) => new Promise((yes, no) => {
  const x = f.x = new XMLHttpRequest(); x.open('POST', '/api/owner/pc' + address); x.setRequestHeader('Content-Type', 'application/octet-stream');
  x.upload.addEventListener('progress', e => { f.done = e.loaded; f.tell?.(); });
  x.addEventListener('load', () => { let out = null; try { out = JSON.parse(x.responseText); } catch { /* said below */ } if (x.status === 200 && out) yes(out); else no(Object.assign(new Error(out?.error ?? 'That did not work. Try again.'), { status: x.status })); });
  for (const e of ['error', 'abort', 'timeout']) x.addEventListener(e, () => no(new Error(LOST)));
  x.send(f.file);
});
/** Very many small files are more than the PC lets a phone ask in a minute: then it waits. */
async function patient(f, run) {
  for (let n = 0; ; n++) try { return await run(); } catch (error) { if (error.status !== 429 || n > 7 || f.state !== 'goes') throw error; await new Promise(r => { setTimeout(r, 10_000); }); }
}
async function one(g, f) {
  const W = `/workspaces/${g.ws}`, to = join(g.dir, f.name); f.state = 'goes'; f.done = 0; draw(g);
  try {
    if (f.file.size > MOST_BYTES) throw Object.assign(new Error('It is over 200 MB, which is too much to send from a phone.'), { status: 413 });
    const { id } = await patient(f, () => pc(`${W}/add`, { path: to, bytes: f.file.size })); if (f.state !== 'goes') return;
    f.path = (await patient(f, () => send(f, `${W}/add/${id}`))).path;
  } catch (error) {
    if (f.state !== 'goes') return; f.state = 'failed'; f.why = error.message;
    // Without a PIN or a connection none of the others would arrive either.
    if (!error.status || [401, 423].includes(error.status)) for (const x of g.files) if (x.state === 'waits') { x.state = 'failed'; x.why = error.message; }
    return;
  } finally { f.x = null; }
  f.state = 'done'; if (!f.over || f.path === to) return;
  // The old one goes only now that the new one is there whole. If that does not work, both are there.
  try {
    const { kept } = await pc(`${W}/delete`, { path: f.over });
    try { f.path = (await pc(`${W}/rename`, { from: f.path, to })).path; f.kept = kept; } catch (error) { await pc(`${W}/restore`, { kept }); throw error; }
  } catch (error) { f.state = 'beside'; f.why = error.message; }
}
async function work() {
  if (busy) return; busy = true;
  try { for (;;) {
    const g = groups.find(x => x.files.some(f => f.state === 'waits')); if (!g) break;
    await one(g, g.files.find(f => f.state === 'waits')); if (!groups.includes(g)) continue;
    draw(g); if (!g.files.some(f => f.state === 'waits')) ended(g);
  } } finally { busy = false; }
}
/** Everything of it has come, or has not. What did not stays on the page, with a way to try again. */
function ended(g) {
  const got = g.files.filter(f => f.state === 'done' || f.state === 'beside'), W = `/workspaces/${g.ws}`; g.files = g.files.filter(f => ['failed', 'beside'].includes(f.state));
  if (!g.files.length) groups.splice(groups.indexOf(g), 1);
  draw(g); redraw(); if (!got.length) return; changed();
  const what = got.length === 1 ? `"${nameOf(got[0].path)}"` : plural(got.length, 'file'), where = g.dir ? `"${nameOf(g.dir)}"` : 'the top folder';
  undoable(got.length === 1 && got[0].kept ? `Replaced ${what}. The earlier version is kept.` : `Added ${what} to ${where}.`, async () => { try { for (const f of [...got].reverse()) await (f.kept ? pc(`${W}/restore`, { kept: f.kept }) : pc(`${W}/delete`, { path: f.path })); } finally { changed(); } });
}
function stop(g, files) { for (const f of files) { const was = f.state; f.state = 'stopped'; if (was === 'goes') f.x?.abort(); } draw(g); if (!g.files.some(f => ['waits', 'goes'].includes(f.state)) && !busy) ended(g); }

function draw(g) {
  const going = g.files.filter(f => ['goes', 'waits'].includes(f.state)), bad = g.files.filter(f => ['failed', 'beside'].includes(f.state)), waits = going.filter(f => f.state === 'waits'), rest = waits.length - NEXT;
  const words = going.length ? `Adding ${plural(going.length, 'file')}...` : bad.every(f => f.state === 'beside') ? 'Not replaced' : 'Not added'; if (g.head.textContent !== words) g.head.textContent = words;
  const again = () => { for (const f of bad) if (f.state === 'failed') f.state = 'waits'; g.files = g.files.filter(f => f.state !== 'beside'); draw(g); work(); };
  const row = f => {
    const text = make('div', 'mg-link-text'), said = make('span', f.why && bad.includes(f) ? 'small wk-why' : 'small'); text.append(named(f.name, 'mg-link-title'), said); let end = null; f.tell = null;
    if (bad.includes(f)) said.textContent = f.state === 'beside' ? `It is beside the old one, as "${nameOf(f.path)}". ${f.why}` : f.why;
    else {
      if (f.state === 'goes') { const p = make('progress', 'mg-bar'); p.max = f.file.size || 1; p.setAttribute('aria-label', f.name); text.append(p); f.tell = () => { p.value = f.done; said.textContent = `${bytes(Math.min(f.done, f.file.size))} of ${bytes(f.file.size)}`; }; f.tell(); } else said.textContent = 'Waiting';
      end = toolButton(`Cancel: ${f.name}`, 'close', () => stop(g, [f]));
    }
    return box('wk-coming-row', icon(kindOf(f.name)), text, end);
  };
  const acts = going.length > 1 ? [button('Cancel all', 'mg-btn', () => stop(g, going))] : going.length || !bad.length ? [] : [button('Close', 'mg-btn', () => { const i = groups.indexOf(g); if (i >= 0) groups.splice(i, 1); redraw(); }), bad.some(f => f.state === 'failed') ? button('Try again', 'mg-btn', again) : ''];
  swap(g.el, g.head, ...bad.map(row), ...going.filter(f => f.state === 'goes').map(row), ...waits.slice(0, NEXT).map(row), rest > 0 ? make('p', 'small wk-note', `And ${plural(rest, 'more file')}.`) : null, acts.length ? box('mg-acts', ...acts) : null);
}

// ---------- keeping a file on this phone

const SMALL = 5 * 1024 * 1024;
/**
 * A small file, or a private one, is read first: then the PIN can be asked for, and what went wrong can be said here. A larger one goes straight
 * to the phone's own downloads, without standing in the memory of the page. f: what the PC said about the file.
 */
export async function savePhone(f) {
  const path = `/pc/workspaces/${S.ws.id}/save?path=${q(f.path)}`, a = make('a'); let url = '';
  if (f.size > MOST_BYTES) throw new Error('This file is over 200 MB, which is too much for a phone');
  if (f.size <= SMALL || f.sensitive) url = URL.createObjectURL(new Blob([await ask(path, undefined, 'blob')], { type: 'application/octet-stream' }));
  a.href = url || '/api/owner' + path; a.download = f.name; a.hidden = true; document.body.append(a); a.click(); a.remove();
  if (url) setTimeout(() => URL.revokeObjectURL(url), 60_000);
  say(`Saving "${f.name}" on this phone.`);
}
