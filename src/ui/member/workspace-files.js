// The files of a workspace on the phone: folders, one file, changing it, its older copies, and the search.
import { make, box, button, icon, own, facts, pc, pcPicture, dialog, sure, say, undoable, section, segments, empty, press, open } from './kit.js';
import { render } from './md.js';
import { S, at, q, views, changed, plural, bytes, when, nameOf, dirOf, join, named, kindOf, barButton, moreButton, toolButton, swap, item, picks, heading, askName, fill, copy, askAbout, codeView, wrapSwitch, diffLines, diffView, tag, read } from './workspace-kit.js';
import { fileState, openChange } from './workspace-git.js';
import { chooseFiles, uploads, savePhone } from './workspace-upload.js';

const MANY = 200;      // rows of one folder that are drawn at once

// ---------- a folder

/** What is in a folder, as rows. place: where it is drawn. */
export function folder(place, path) {
  let now = null; const again = () => { if (place.isConnected) return fill(place, () => pc(at(`/tree?path=${q(path)}`)), t => { now = t; draw(t); }); views.delete(again); };
  /** Once it is known what is not in a version yet. */
  again.redraw = () => { if (now) draw(now); };
  function draw(t) {
    const states = new Map((S.git?.files ?? []).map(f => [f.path, fileState(f)])), inside = [...states.keys()], all = t.entries.filter(e => e.name !== '.git' && !/^\.atlas-[\da-f]{12}\.tmp$/.test(e.name)), coming = uploads(path);      // a file that is still coming in has such a name
    if (!all.length) { swap(place, ...coming, coming.length ? null : empty('folder', 'This folder is empty.', '', S.ws.write ? button('Add photos or files', 'mg-btn', () => chooseFiles(path)) : '')); return; }
    const row = e => {
      const state = states.get(e.path), dot = e.dir ? inside.some(p => p.startsWith(e.path + '/')) : state === 'Changed' || state === 'Renamed', end = make('span', 'wk-end-of');
      if (dot) { const d = make('span', 'wk-dot'); d.append(make('span', 'sr', 'Changed')); end.append(d); } else if (state) end.append(tag(state));
      if (!e.dir) end.append(make('span', 'mg-value', bytes(e.size)));
      const b = item(e.dir ? 'folder' : e.sensitive ? 'lock' : kindOf(e.name), named(e.name), '', () => (e.dir ? openFolder(e.path) : openFile(e.path)), end.firstChild ? end : null, e.dir);
      if (e.dir) b.classList.add('wk-dir'); if (e.quiet) b.classList.add('wk-quiet'); return b;
    };
    const card = box('mg-card mg-list', ...all.slice(0, MANY).map(row));
    if (all.length > MANY) { const more = button('Show more', 'wk-more', () => { more.remove(); card.append(...all.slice(MANY).map(row)); }); card.append(more); }
    swap(place, ...coming, card, t.more ? make('p', 'small wk-under', 'Only the first 3,000 are shown.') : null);
  }
  views.add(again); return again;
}
export function openFolder(path) {
  let again; const p = open(named(nameOf(path)), { closed: () => views.delete(again) }), body = make('div', 'wk-stack');
  const more = S.ws.write && moreButton(async () => {
    const how = await picks(heading(nameOf(path)), '', [['edit', 'Rename', '', 'rename'], ['folder', 'Move to another folder', '', 'move'], ['trash', 'Delete', 'The folder and everything in it will be deleted.', 'delete', true]]);
    if (how === 'rename' && await rename(path)) p.close();
    if (how === 'move') move(path, p.close);
    if (how === 'delete') remove(path, true, p.close);
  });
  if (path.includes('/')) p.el.append(crumbs(dirOf(path)));
  p.el.append(body); again = folder(body, path); again();
  if (S.ws.write) p.acts(barButton('Add', icon('add', 22), () => add(path)), more);
}
/** Where a folder or a file lies, in small letters. */
function crumbs(dir) { const c = make('p', 'small wk-crumbs'); c.append(icon('folder', 15), named(dir.replaceAll('/', ' / '))); return c; }

export async function add(dir) {
  const where = dir ? `It will be made inside "${nameOf(dir)}".` : 'It will be made in the top folder of this workspace.';
  const what = await picks('Add', dir ? `Into the folder "${nameOf(dir)}".` : 'Into the top folder of this workspace.', [['up', 'Add photos or files', '', 'files'], /Android/.test(navigator.userAgent) && ['picture', 'Take a photo', '', 'photo'], ['text', 'New file', '', 'file'], ['folder', 'New folder', '', 'folder']]); if (!what) return;
  // Inside an Android app the list of files has no camera in it, so the camera gets a row of its own.
  if (what === 'files' || what === 'photo') { chooseFiles(dir, what === 'photo'); return; }
  const flat = name => { if (/[\\/]/.test(name)) throw new Error('A name cannot have a slash in it.'); return join(dir, name); };
  if (what === 'folder') { if (await askName('New folder', where, '', 'Make the folder', name => pc(at('/folder'), { path: flat(name) }))) { say('Made the folder.'); changed(); } return; }
  const made = await askName('New file', where, '', 'Make the file', name => pc(at('/file'), { path: flat(name), text: '', create: true })); if (!made) return;
  changed(); openFile(made.path, { edit: true });
}
async function rename(path) {
  const made = await askName('Rename', '', nameOf(path), 'Rename', name => { if (/[\\/]/.test(name)) throw new Error('A name cannot have a slash in it.'); return name === nameOf(path) ? { path } : pc(at('/rename'), { from: path, to: join(dirOf(path), name) }); });
  if (made) { draftsFollow(path, made.path); changed(); } return made && made.path;
}
/** Asks which folder it goes into, beginning where it is. Gives the folder, or false. */
const askFolder = path => dialog(end => {
  const from = dirOf(path), where = make('div'), list = make('div', 'wk-into'), go = button('Move here', 'primary', () => end({ into: at })); let at = from;
  const row = (pic, name, to) => item(pic, name, '', () => show(to)), show = to => {
    at = to; go.disabled = to === from; swap(where, crumbs(to || S.ws.name));
    return fill(list, () => pc(`/workspaces/${S.ws.id}/tree?path=${q(to)}`), t => {
      const all = t.entries.filter(e => e.dir && !e.quiet && e.path !== path && e.name !== '.git'), up = to ? row('back', make('span', '', 'One folder up'), dirOf(to)) : null;
      swap(list, up, ...all.map(e => { const b = row('folder', named(e.name), e.path); b.classList.add('wk-dir'); return b; }), all.length ? null : make('p', 'small wk-under', to ? 'There are no folders in this one.' : 'There are no other folders yet.'));
      if (up) up.querySelector('.mg-arrow').remove(); list.scrollTop = 0;
    });
  };
  show(from); return [make('h2', '', 'Move to another folder'), where, list, box('mg-buttons', button('Cancel', '', () => end(false)), go)];
});
/** followed(path): it has another place now, also when that was taken back. */
async function move(path, followed) {
  const to = await askFolder(path), ws = S.ws.id; if (!to) return;
  const follow = (a, b) => { draftsFollow(a, b); followed(b); changed(); };
  try {
    const { path: now } = await pc(at('/move'), { from: path, into: to.into }), one = `"${nameOf(now)}"`, where = to.into ? `"${nameOf(to.into)}"` : 'the top folder'; follow(path, now);
    undoable(`Moved ${one} to ${where}.`, async () => { await pc(`/workspaces/${ws}/rename`, { from: now, to: path }); follow(now, path); });
  } catch (error) { say(error.message, true); }
}
export async function remove(path, dir, gone) {
  const name = nameOf(path);
  if (!await sure(`Delete "${name}"?`, dir ? 'The folder and everything in it will be deleted. A copy is kept so you can put it back.' : 'The file will be deleted. A copy is kept so you can put it back.', 'Delete it')) return;
  try {
    const { kept } = await pc(at('/delete'), { path }), ws = S.ws.id; dropDraft(path); gone?.(); changed();
    undoable(`Deleted "${name}". A copy is kept.`, async () => { await pc(`/workspaces/${ws}/restore`, { kept }); say(`Put back "${path}".`); changed(); });
  } catch (error) { say(error.message, true); }
}

// ---------- one file

const isText = f => f.kind === 'text' && typeof f.text === 'string';
const prose = f => f.language === 'markdown' || f.language === 'text';
/** Why a file is only read on the phone. '': it can be changed. */
const fixed = f => (!S.ws.write || !isText(f) ? 'no' : f.text.includes('\uFFFD') ? 'Some letters of this file cannot be read, so it is not changed from the phone.' : f.text.length > 400_000 ? 'This file is too long to be changed on a phone.' : '');

/** o: { line, edit }. */
export function openFile(pathIn, o = {}) {
  let path = pathIn, file = null, way = o.line ? 'text' : 'page', allowed = false, finding = null, line = o.line ?? 0, edit = o.edit;
  const title = named(nameOf(path)), body = make('div', 'wk-stack'), load = () => { if (body.isConnected) return fill(body, () => read(path), draw); views.delete(load); };
  const p = open(title, { closed: () => views.delete(load) }); p.el.append(body); views.add(load); load();
  const state = () => S.git?.files?.find(f => f.path === path);
  function draw(f) {
    if (file && f.changedAt === file.changedAt && f.size === file.size && body.firstChild && isText(f) && f.text === file.text && !kept(path)) { acts(f); return; }
    file = f; const g = state();
    const about = facts(path.includes('/') ? named(dirOf(path)) : '', bytes(f.size), when(f.changedAt)); about.classList.add('wk-about');
    const tools = box('wk-tools', about), parts = [tools], why = fixed(f), take = () => button('Save on this phone', 'mg-btn', b => press(b, () => savePhone(f), null));
    if (f.sensitive && !allowed) {
      swap(body, tools, empty('key', 'This file is private', 'Files like this usually hold passwords or keys. Atlas never gives them to a model.', button('Show it', 'mg-btn', () => { allowed = true; file = null; draw(f); }))); acts(f); return;
    }
    const d = S.ws.write && isText(f) && !why ? kept(path) : null;
    if (d) parts.push(box('mg-card wk-draft', make('p', '', `Atlas kept text you typed here and did not save, from ${when(d.at)}.`), d.changedAt === f.changedAt ? null : make('p', 'small', 'The file has changed since then.'),
      box('mg-acts', button('Throw it away', 'mg-btn', () => { dropDraft(path); file = null; draw(f); }), button('Go on with it', 'mg-btn', () => change(f, d)))));
    if (why.length > 2) parts.push(make('p', 'small wk-under', why));
    if (f.kind === 'image') parts.push(...picture(f));
    else if (f.kind === 'pdf') parts.push(empty('file', 'This is a PDF document.', 'Save it on this phone to read it, or open it on your PC.', take()));
    else if (!isText(f)) parts.push(empty('file', 'This file cannot be shown here.', f.message ?? '', take()));
    else if (!f.text) parts.push(empty('file', 'This file is empty.', '', why ? '' : button('Write in it', 'mg-btn', () => change(f))));
    else if (f.language === 'markdown' && way === 'page' && !finding) {
      const md = own(make('div', 'wk-md')); render(md, f.text.replace(/^---\n[^]*?\n---\n/, '')); parts.push(md);
    } else {
      const code = codeView(f.text, { line, prose: prose(f) }); tools.append(wrapSwitch(code, prose(f))); if (finding) parts.push(findBar(code, finding, () => { finding = null; file = null; draw(f); })); parts.push(code); line = 0;
    }
    if (isText(f) && f.text) tools.append(toolButton('Find in this file', 'search', () => { if (finding) { finding.focus(); return; } finding = { words: '' }; file = null; draw(f); }));
    if (isText(f) && f.text && f.language === 'markdown') parts.splice(1, 0, segments('How to show this file', [['page', 'Preview'], ['text', 'Text']], finding ? 'text' : way, v => { way = v; finding = null; file = null; draw(f); }));
    if (g) parts.splice(1, 0, button('Show the change', 'mg-btn wk-change', () => openChange(path)));
    swap(body, ...parts); acts(f); finding?.focus();
    if (edit) { edit = false; if (!why) change(f); }
  }
  function acts(f) {
    const why = fixed(f), hidden = f.sensitive && !allowed;
    p.acts(...[isText(f) && !f.sensitive && barButton('Ask Atlas', 'spark', () => askAbout(path)), !why && !hidden && barButton('Edit', icon('edit', 22), () => change(f)), moreButton(() => menu(f))].filter(Boolean));
  }
  async function menu(f) {
    const g = state(), how = await picks(heading(nameOf(path)), '', [isText(f) && !(f.sensitive && !allowed) && ['copy', 'Copy the whole text', '', 'copy'], ['down', 'Save on this phone', '', 'save'], ['clock', 'Older copies', 'Copies from before it was changed', 'kept'],
      S.ws.write && ['edit', 'Rename', '', 'rename'], S.ws.write && ['folder', 'Move to another folder', '', 'move'], S.ws.write && g && fileState(g) === 'Changed' && ['undo', 'Undo my changes to this file', 'The file goes back to the last saved version.', 'undo'], S.ws.write && ['trash', 'Delete', '', 'delete', true]]);
    if (how === 'copy') copy(f.text);
    if (how === 'save') savePhone(f).catch(error => say(error.message, true));
    if (how === 'kept') openKept(path);
    if (how === 'undo') openChange(path);
    if (how === 'rename') { const to = await rename(path); if (to) follow(to); }
    if (how === 'move') move(path, follow);
    if (how === 'delete') remove(path, false, p.close);
  }
  const follow = to => { path = to; title.textContent = nameOf(to); file = null; load(); };
  const change = (f, d) => editor(path, f, d, () => { file = null; changed(); });
}
/** The line to find words in the text of a file. finding: what was typed, kept when the file is drawn anew. */
function findBar(code, finding, shut) {
  const input = make('input'), count = make('span', 'small wk-found-of'); let timer = 0; count.setAttribute('role', 'status');
  input.type = 'search'; input.placeholder = 'Find in this file'; input.setAttribute('aria-label', 'Find in this file'); input.value = finding.words; input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('autocapitalize', 'off'); input.setAttribute('enterkeyhint', 'search');
  let all = 0; const go = step => { look(); const n = code.go(step); count.textContent = n ? `${n.toLocaleString()} of ${all.toLocaleString()}` : ''; if (!n && finding.words) count.textContent = 'Not found'; for (const b of [back, next]) b.disabled = !n; };
  let last = null; const look = () => { clearTimeout(timer); if (input.value === last) return; last = finding.words = input.value; all = code.find(last); };
  const back = toolButton('Previous', 'unfold', () => go(-1)), next = toolButton('Next', 'unfold', () => go(1)); back.classList.add('wk-up');
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { if (input.value !== last) go(0); }, 250); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go(input.value === last ? (e.shiftKey ? -1 : 1) : 0); } if (e.key === 'Escape') { e.preventDefault(); shut(); } });
  finding.focus = () => { input.focus({ preventScroll: true }); input.select(); }; back.disabled = next.disabled = true;
  setTimeout(() => { if (finding.words) go(0); }); return box('wk-find', input, count, back, next, toolButton('Close', 'close', shut));
}
const SHOWN = 30_000_000;      // what the PC sends to be looked at (phone-desk/desk.ts)
function picture(f) {
  const save = () => button('Save on this phone', 'mg-btn', b => press(b, () => savePhone(f), null));
  if (/\.(?:svg|ico)$/i.test(f.name)) return [empty('file', 'A phone cannot show this kind of picture', 'Open it on your PC.', save())];
  if (f.size > SHOWN) return [empty('picture', 'This picture is too large to be shown here', '', save())];
  const el = make('div', 'wk-picture');
  fill(el, () => pcPicture(at(`/raw?path=${q(f.path)}`)), src => {
    const img = make('img'); img.alt = `The picture ${f.name}`; img.src = src; img.addEventListener('error', () => swap(el, make('p', 'small', 'This picture could not be shown.')));
    const b = button(undefined, 'wk-zoom', () => b.setAttribute('aria-pressed', String(el.classList.toggle('large')))); b.setAttribute('aria-pressed', 'false'); b.setAttribute('aria-label', 'Full size'); b.append(img); swap(el, b);
  });
  return [el];
}

// ---------- changing a file. What is typed is kept on this phone until it is saved, thrown away, or the phone is signed out.

const DRAFT = 'atlas.draft.', draftKey = path => `${DRAFT}${S.ws.id}:${path}`;
function kept(path) { try { const d = JSON.parse(localStorage.getItem(draftKey(path)) ?? 'null'); return d && typeof d.text === 'string' ? d : null; } catch { return null; } }
function draftsFollow(from, to) { try { const a = draftKey(from), b = draftKey(to); for (const k of Object.keys(localStorage)) if (k === a || k.startsWith(`${a}/`)) { const d = localStorage.getItem(k); localStorage.removeItem(k); localStorage.setItem(b + k.slice(a.length), d); } } catch { /* nothing is kept here */ } }
function dropDraft(path) { try { localStorage.removeItem(draftKey(path)); } catch { /* nothing is kept here */ } }
export function dropDrafts() { try { for (const k of Object.keys(localStorage)) if (k.startsWith(DRAFT)) localStorage.removeItem(k); } catch { /* nothing is kept here */ } }

function editor(path, f, draft, saved) {
  const plain = f.text.replace(/\r\n?/g, '\n'), name = nameOf(path), area = make('textarea', 'wk-area'), ws = S.ws.id; let basis = draft?.changedAt ?? f.changedAt, timer = 0;
  const dirty = () => area.value !== plain, key = draftKey(path), keep = () => { clearTimeout(timer); timer = 0; if (f.sensitive) return; try { if (dirty()) localStorage.setItem(key, JSON.stringify({ text: area.value, at: Date.now(), changedAt: basis })); else localStorage.removeItem(key); } catch { /* no room: it lasts as long as the page */ } };
  const away = () => { if (document.hidden) keep(); };
  const p = open(named(name), {
    async leave() { if (!dirty()) return true; if (!await sure('Leave unsaved changes?', 'Your changes to this file have not been saved. They will be lost.', 'Leave without saving')) return false; clearTimeout(timer); timer = 0; try { localStorage.removeItem(key); } catch { /* nothing is kept here */ } return true; },
    closed() { if (timer) keep(); document.removeEventListener('visibilitychange', away); if (draft) saved(); },
  });
  p.el.classList.add('wk-edit'); area.value = draft?.text ?? plain; area.spellcheck = prose(f); area.setAttribute('autocapitalize', prose(f) ? 'sentences' : 'off'); area.setAttribute('autocomplete', 'off'); area.setAttribute('translate', 'no');
  area.setAttribute('aria-label', `The text of ${name}`); area.classList.toggle('prose', prose(f)); area.dir = prose(f) ? 'auto' : 'ltr';
  const save = button('Save', 'mg-pill', () => press(save, () => store())); save.disabled = !dirty(); p.acts(save); p.el.append(area);
  area.addEventListener('input', () => { save.disabled = !dirty(); clearTimeout(timer); timer = setTimeout(keep, 700); });
  document.addEventListener('visibilitychange', away);
  const out = () => (f.lineEnding === 'crlf' ? area.value.replaceAll('\n', '\r\n') : area.value), write = b => pc(`/workspaces/${ws}/file`, b);
  const done = words => { clearTimeout(timer); timer = 0; try { localStorage.removeItem(key); } catch { /* nothing is kept here */ } draft = null; p.close(); saved(); setTimeout(() => say(words)); };
  async function store() {
    try { const r = await write({ path, text: out(), expectChangedAt: basis }); done(r.kept ? `Saved ${name}. The earlier version is kept.` : `Saved ${name}.`); }
    catch (error) {
      keep(); if (error.status !== 409) throw error;
      const how = await picks('This file changed on disk', `Another program changed "${name}" after you opened it. Nothing was saved, so nothing is lost.`, [
        ['copy', 'Keep mine as a copy', 'What you typed is saved in a new file beside it.', 'copy'], ['done', 'Save mine all the same', 'The other version is kept under "Older copies of files".', 'over'], ['refresh', 'Show the newer version', 'What you typed is dropped.', 'reload', true]]);
      if (how === 'copy') { const dot = name.lastIndexOf('.'), stamp = new Date().toTimeString().slice(0, 8).replaceAll(':', ''), to = join(dirOf(path), dot > 0 ? `${name.slice(0, dot)} (my copy ${stamp})${name.slice(dot)}` : `${name} (my copy ${stamp})`); await write({ path: to, text: out(), create: true }); done(`Your version is saved as "${nameOf(to)}".`); }
      if (how === 'over') { await write({ path, text: out() }); done(`Saved ${name}. The earlier version is kept.`); }
      if (how === 'reload') done('Showing the newer version from disk.');
    }
  }
}

// ---------- older copies

const how = k => `${k.why === 'deleted' ? 'Kept when it was deleted' : 'Kept before it was changed'}, ${when(k.at)}${k.dir ? ', a folder' : `, ${bytes(k.size)}`}`;
/** All of them by file, or those of one file. */
export function openKept(path = '') {
  const p = open('Older copies of files', { closed: () => views.delete(load) }), body = make('div', 'wk-stack'), load = () => { if (body.isConnected) return fill(body, () => pc(at('/kept')), draw); views.delete(load); }; p.el.append(body); views.add(load); load();
  function draw(all) {
    const list = path ? all.filter(k => k.path === path) : all, files = new Map(); for (const k of list) files.set(k.path, [...(files.get(k.path) ?? []), k]);
    if (!list.length) { swap(body, empty('clock', path ? 'Nothing has been kept yet for this file.' : 'Nothing has been kept yet for this workspace.', 'Each time a file is changed or deleted from Atlas, the earlier version is kept here.')); return; }
    const copies = some => some.map(k => item(k.dir ? 'folder' : 'text', when(k.at), k.why === 'deleted' ? 'Kept when it was deleted' : 'Kept before it was changed', () => (k.dir ? back(k) : look(k)), k.dir ? '' : bytes(k.size)));
    if (path) { swap(body, crumbs(path), box('mg-card mg-list', ...copies(list))); return; }
    swap(body, box('mg-card mg-list', ...[...files].map(([file, some]) => {
      const text = make('span', 'mg-link-text'); text.append(named(file, 'mg-link-title'), make('span', 'small', `${plural(some.length, 'copy', 'copies')}, the newest ${when(some[0].at)}`));
      const el = make('div', 'wk-fold'), b = button(undefined, 'mg-link-row wk-item', () => { const on = list2.hidden; list2.hidden = !on; b.setAttribute('aria-expanded', String(on)); }), list2 = box('wk-copies', ...copies(some)); list2.hidden = true; b.setAttribute('aria-expanded', 'false');
      b.append(icon(some[0].dir ? 'folder' : kindOf(file)), text, icon('unfold', 18, 'wk-open')); el.append(b, list2); return el;
    })), make('p', 'small wk-under', 'Each time a file is changed or deleted from Atlas, the earlier version is kept here.'));
  }
  async function back(k, close) {
    if (!S.ws.write) { say('Atlas may only read here, so nothing can be put back until changes are allowed.', true); return; }
    if (!await sure(`Put back "${nameOf(k.path)}"?`, 'What is there now is kept first, so that can be undone too.', 'Put back')) return;
    try { await pc(at('/restore'), { kept: k.id }); say(`Put back "${k.path}".`); close?.(); changed(); } catch (error) { say(error.message, true); }
  }
  function look(k) {
    const o = open(named(nameOf(k.path))), place = make('div', 'wk-stack'); o.el.append(place);
    if (S.ws.write) o.acts(button('Put back', 'mg-pill', () => back(k, o.close)));
    fill(place, () => pc(at(`/kept/text?kept=${q(k.id)}`)), c => {
      const head = make('p', 'small wk-under', how(k)); if (typeof c.text !== 'string') { swap(place, head, empty('file', 'This copy cannot be shown here, because it is not text or is very large. It can still be put back.', '')); return; }
      const whole = () => (c.text ? codeView(c.text, { prose: true }) : empty('file', 'This copy is empty.', '')), part = make('div', 'wk-stack');
      if (!c.diff) { swap(place, head, make('p', 'small wk-under', c.same ? 'The file is the same as this copy now.' : c.there ? 'This is the copy:' : 'This file is not there now. This is the copy:'), whole()); return; }
      const show = v => swap(part, v === 'diff' ? [make('p', 'small wk-under', 'Green lines come back, red lines go.'), diffView(diffLines(c.diff))] : whole());
      swap(place, head, segments('How to show this copy', [['diff', 'What is different'], ['whole', 'The whole copy']], 'diff', show), part); show('diff');
    });
  }
}

// ---------- the search

let asked = '';
export function openSearch() {
  const p = open('Search'), input = make('input', 'wk-search'), body = make('div', 'wk-stack'), ws = S.ws.id; let timer = 0, last = '';
  input.type = 'search'; input.placeholder = 'Search in the files'; input.setAttribute('aria-label', 'Search in the files'); input.autocomplete = 'off'; input.spellcheck = false; input.setAttribute('autocapitalize', 'off'); input.setAttribute('enterkeyhint', 'search'); input.value = asked.startsWith(ws) ? asked.slice(ws.length) : '';
  body.setAttribute('aria-live', 'polite');
  const look = () => {
    clearTimeout(timer); const words = input.value.trim(); if (words === last) return; last = words; asked = ws + words;
    if (words.length < 2) { swap(body, make('p', 'small wk-under', 'Type at least two letters to search for')); return; }
    fill(body, () => pc(`/workspaces/${ws}/search?q=${q(words)}`), r => draw(r, words));
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 500); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { look(); input.blur(); } });
  p.el.append(input, body); if (input.value) look(); else input.focus();
  function marked(text, words) {
    const t = own(make('span', 'wk-found')), i = text.toLowerCase().indexOf(words.toLowerCase()); t.dir = 'ltr'; if (i < 0) { t.textContent = text; return t; }
    const from = Math.max(0, i - 24); t.append((from ? '...' : '') + text.slice(from, i), make('mark', '', text.slice(i, i + words.length)), text.slice(i + words.length)); return t;
  }
  function draw(r, words) {
    const files = new Map(), more = new Map(r.more.map(m => [m.path, m.count])); for (const h of r.hits) files.set(h.path, [...(files.get(h.path) ?? []), h]);
    if (!r.hits.length && !r.names.length) { swap(body, empty('search', `Nothing found for "${words}".`, r.complete ? '' : 'The search stopped early, so there may be more.')); return; }
    const total = r.hits.length + [...more.values()].reduce((a, b) => a + b, 0);
    swap(body, r.names.length ? section('Files with this in their name', ...r.names.slice(0, 20).map(n => item(kindOf(n), marked(nameOf(n), words), dirOf(n) ? named(dirOf(n), 'small') : '', () => openFile(n), null, false))) : null,
      r.hits.length ? make('p', 'small wk-under', `${plural(total, 'line')} in ${plural(files.size, 'file')}`) : null,
      ...[...files].map(([path, hits]) => {
        const s = section('', ...hits.map(h => { const b = button(undefined, 'mg-link-row wk-item wk-hit', () => openFile(path, { line: h.line })); b.append(make('span', 'wk-n', String(h.line)), marked(h.text, words)); b.setAttribute('aria-label', `Line ${h.line}: ${h.text}`); return b; }), more.get(path) ? make('p', 'small wk-note', `and ${more.get(path)} more in this file`) : '');
        s.querySelector('h2').append(named(path)); return s;
      }), r.complete ? null : make('p', 'small wk-under', 'The search stopped early, so there may be more.'));
  }
}
