// Saved versions of a workspace on the phone: what changed, saving a version, sending and getting, the history, and branches.
import { make, box, button, icon, facts, pc, sure, say, section, row, empty, press, open, back } from './kit.js';
import { S, at, q, views, changed, plural, when, nameOf, dirOf, named, barButton, swap, item, askName, fill, diffLines, countOf, linesWords, shownDiff, foldedFiles, tag } from './workspace-kit.js';
import { openFile, remove } from './workspace-files.js';

export const fileState = f => (f.unstaged === '?' || f.staged === 'A' ? 'New' : f.staged === 'D' || f.unstaged === 'D' ? 'Deleted' : f.staged === 'R' ? 'Renamed' : f.staged === 'U' ? 'Changed in two places' : 'Changed');
/** Does something with the versions. body: one, or several that belong together. What Send and Get say when they fail is long, so it stays on the page. */
async function git(b, body, said) {
  const ws = S.ws.id, far = ['push', 'pull'].includes(body.action); S.failed = '';
  const out = await press(b, async () => {
    let now; try { for (const one of [body].flat()) now = await pc(`/workspaces/${ws}/git`, one); } catch (error) { if (!far) throw error; if (ws === S.ws.id) S.failed = error.message; return false; }
    if (ws === S.ws.id) { S.git = now; S.log = null; } return true;
  }, '');
  if (out) say(said); changed(); return out;
}

// ---------- what changed

/** What has to be done so that the files that are chosen, and no others, go into the next version. */
export function stageSteps(files, off) {
  const inn = files.filter(f => !off.has(f.path)), out = files.filter(f => off.has(f.path) && f.staged !== '.' && f.unstaged !== '?'); if (inn.length === files.length) return { steps: [], all: true };
  const fresh = inn.filter(f => f.unstaged !== '.'), steps = [];
  if (out.length) steps.push({ action: 'unstage', files: out.flatMap(f => (f.was ? [f.path, f.was] : [f.path])) });
  if (fresh.length) steps.push({ action: 'stage', files: fresh.map(f => f.path) });
  return { steps, all: false };
}
/** The tab with the changes. */
export function drawChanges(place) {
  const g = S.git, write = S.ws.write, files = g.files, chosen = () => files.filter(f => !S.off.has(f.path)); for (const p of [...S.off]) if (!files.some(f => f.path === p)) S.off.delete(p);
  // A new file that usually holds passwords goes into a version only when it is chosen.
  for (const f of files) if (f.private && !S.met.has(f.path)) { S.met.add(f.path); if (fileState(f) === 'New') S.off.add(f.path); }
  const note = make('textarea', 'wk-note-box'), save = button('Save a version', 'primary wk-wide', async () => {
    const message = note.value.trim(); if (!message) { say('Write a short note saying what changed', true); note.focus(); return; }
    const { steps, all } = stageSteps(files, S.off); if (await git(save, [...steps, { action: 'save', message, ...(all ? { all: true } : {}) }], 'Saved a version.')) { S.note = ''; note.value = ''; changed(); }
  }), count = make('p', 'small wk-count');
  const tell = () => { const n = chosen().length; count.textContent = n === files.length ? '' : `${plural(n, 'file')} of ${files.length} will be in this version.`; count.hidden = !count.textContent; save.disabled = !n; };
  const rows = files.map(f => {
    const text = make('span', 'mg-link-text'), b = button(undefined, 'mg-link-row wk-item', () => openChange(f.path)), dir = dirOf(f.path); text.append(named(nameOf(f.path), 'mg-link-title')); if (dir) text.append(named(dir, 'small')); if (f.private) text.append(make('span', 'small', 'Files like this usually hold passwords or keys.')); b.append(text, tag(fileState(f)), icon('more', 18, 'mg-arrow'));
    if (!write) return b;
    const check = button(undefined, 'wk-check', () => { const on = S.off.has(f.path); if (on) S.off.delete(f.path); else S.off.add(f.path); check.setAttribute('aria-checked', String(on)); tell(); }); check.setAttribute('role', 'checkbox'); check.setAttribute('aria-checked', String(!S.off.has(f.path))); check.setAttribute('aria-label', `${f.path} goes into the next version`); check.append(icon('done', 16));
    return box('wk-row', check, b);
  });
  const parts = [files.length ? box('mg-card mg-list', ...rows) : empty('done', 'Nothing has changed since the last saved version.', '')];
  if (files.length && write) {
    note.rows = 2; note.value = S.note; note.placeholder = 'A short note, for example: added the summer picnic'; note.id = 'wk-note'; note.maxLength = 5000; note.addEventListener('input', () => { S.note = note.value; }); const label = make('label', '', 'What did you change?'); label.htmlFor = 'wk-note';
    parts.push(g.signs ? box('wk-form', label, note, count, save) : make('p', 'small wk-under', 'Your name and email address are written into every version, and Atlas does not know them yet. Save the first version on your PC, where it asks for them.')); tell();
  }
  parts.push(sending());
  swap(place, ...parts);
}
/** Where the versions are sent, and whether they have been. */
function sending() {
  const g = S.git, write = S.ws.write, hub = !!g.github;
  if (!g.sends) return g.sendsToNote ? make('p', 'small wk-under', g.sendsToNote) : null;
  const words = [g.ahead ? `${plural(g.ahead, 'saved version')} not sent yet` : '', g.behind ? `${plural(g.behind, 'newer version')} to get` : ''].filter(Boolean).join(', ') || (g.sent ? 'Everything is sent and up to date, as far as Atlas knows.' : 'Nothing has been sent yet.');
  const send = button(hub ? 'Send to GitHub' : 'Send', 'mg-btn', async () => {
    const n = g.files.length, words = n === 0 ? `The saved versions of the branch ${g.branch} go out to ${to}.` : n === 1 ? `The saved versions of the branch ${g.branch} go out to ${to}. 1 file has changes that are not in a version yet. They are not sent.` : `The saved versions of the branch ${g.branch} go out to ${to}. ${n} files have changes that are not in a version yet. They are not sent.`;
    if (await sure(hub ? 'Send to GitHub?' : 'Send the saved versions?', words, 'Send')) git(send, { action: 'push' }, hub ? 'Sent to GitHub.' : 'Sent.');
  }), to = (g.github || g.sendsTo || 'the place set on your PC').replace(/^https:\/\//, ''), get = button('Get latest', 'mg-btn', () => git(get, { action: 'pull' }, 'You have the latest.'));
  const s = section(hub ? 'GitHub' : 'Send and get', box('mg-group', g.sendsTo || hub ? named(to, 'small wk-to') : null, make('p', '', words), S.failed ? make('p', 'problem', S.failed) : null, g.sendsToNote ? make('p', 'small', g.sendsToNote) : null, write ? box('mg-buttons', send, get) : null)); return s;
}

/** One changed file: its lines before and after. From here to the next one without going back. */
export function openChange(path) {
  const body = make('div', 'wk-stack'), title = named(nameOf(path)), load = () => {
    if (!body.isConnected) { views.delete(load); return; }
    const f = S.git?.files?.find(x => x.path === path); if (!f) { p.close(); return; }
    return fill(body, async () => {
      // One half may be chosen for the next version already, and the other not.
      const ask = staged => pc(at(`/git/diff?path=${q(path)}${staged ? '&staged=1' : ''}`)), all = []; if (f.staged !== '.' && f.unstaged !== '?') all.push(await ask(true)); if (f.unstaged !== '.') all.push(await ask(false)); return { f, diff: all.map(d => d.diff).join('\n'), cut: all.some(d => d.cut) };
    }, draw);
  }, p = open(title, { closed: () => views.delete(load) });
  p.el.append(body); views.add(load); load();
  function draw({ f, diff, cut }) {
    const lines = diffLines(diff), state = fileState(f), files = S.git.files, next = files[files.indexOf(files.find(x => x.path === path)) + 1], dir = dirOf(path), head = facts(dir ? named(dir) : '', state === 'Changed' ? '' : state, lines.length ? linesWords(countOf(lines)) : ''); head.classList.add('wk-about');
    const isNew = state === 'New', undo = S.ws.write && state !== 'Changed in two places' && state !== 'Renamed' ? button(isNew ? 'Delete this file' : 'Undo my changes to this file', isNew ? 'mg-btn wk-undo danger' : 'mg-btn wk-undo', async () => {
      if (isNew) { remove(path, false); return; }
      if (await sure(`Undo your changes to "${nameOf(path)}"?`, 'The file goes back to the last saved version. A copy of how it is now is kept, so you can put it back from "Older copies of files".', 'Undo my changes')) git(undo, { action: 'undo-file', files: [path] }, `"${nameOf(path)}" is back to the last saved version.`);
    }) : null;
    p.acts(...(state === 'Deleted' ? [] : [barButton('Open the file', icon('file', 22), () => openFile(path))]));
    swap(body, head, ...shownDiff(diff, { cut }), undo ? box('mg-acts', undo) : null, next ? box('mg-card mg-list', item(null, named(nameOf(next.path)), 'The next changed file', () => { path = next.path; title.textContent = nameOf(path); body.closest('main').scrollTop = 0; load(); })) : null);
  }
}

// ---------- the history

export function drawHistory(place) {
  const list = make('div', 'wk-stack'), g = S.git; let shown = 50;
  swap(place, box('mg-card mg-list', item(icon('branch'), 'Branch', '', openBranches, named(g.branch === '(detached)' ? '' : g.branch, 'mg-value'))), list);
  fill(list, async () => { const ws = S.ws.id, log = S.log ?? await pc(at('/git/log')); if (ws === S.ws.id) S.log = log; return log; }, log => {
    if (!log.length) { swap(list, empty('clock', 'No version has been saved yet.', '')); return; }
    const days = new Map(); for (const [i, v] of log.slice(0, shown).entries()) { const d = new Date(v.at).toDateString(); days.set(d, [...(days.get(d) ?? []), [i, v]]); }
    const one = ([i, v]) => { const open = i < g.ahead && g.sends; return item(null, named(v.subject), facts(v.author ? named(v.author) : '', new Date(v.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), open ? 'Not sent' : ''), () => openVersion(v)); };
    swap(list, ...[...days].map(([, some]) => section(when(some[0][1].at).replace(/ \d+:\d\d.*$/, ''), ...some.map(one))), log.length >= shown ? make('p', 'small wk-under', 'The newest 50 are shown.') : null);
  });
}
function openVersion(v) {
  const p = open('What this version changed'), body = make('div', 'wk-stack'), head = make('h2', 'wk-subject'); head.append(named(v.subject)); head.firstChild.dir = 'auto';
  p.el.append(box('wk-stack tight', head, facts(v.author ? named(v.author) : '', when(v.at), named(v.short))), body);
  fill(body, () => pc(at(`/git/version?version=${v.hash}`)), d => swap(body, d.files.length ? foldedFiles(d.files) : make('p', 'small wk-under', 'This version changed no files.'), d.more ? make('p', 'small wk-under', `And ${plural(d.more, 'more file')}.`) : null));
}
function openBranches() {
  const p = open('Branches'), body = make('div', 'wk-stack'), write = S.ws.write; p.el.append(body);
  const load = () => fill(body, () => pc(at('/git/branches')), list => {
    swap(body, list.length ? box('mg-card mg-list', ...list.map(b => {
      if (b.current || !write) { const r = row('', ''); r.className = 'wk-branch'; r.textContent = ''; r.append(icon('branch'), named(b.name, 'mg-link-title'), b.current ? make('span', 'wk-tag new', 'You are here') : ''); return r; }
      const r = item(icon('branch'), named(b.name), '', async () => { if (await sure(`Switch to ${b.name}?`, 'The files of this folder change to how they are there. Nothing is lost: when your changes would be in the way, Atlas does not switch and says so.', 'Switch') && await git(r, { action: 'switch', name: b.name }, `Switched to ${b.name}.`)) back(); }); return r;
    })) : empty('branch', 'No version has been saved yet.', ''), make('p', 'small wk-under', 'A branch is a separate line of versions.'));
  });
  if (write) p.acts(barButton('New branch', icon('add', 22), async () => {
    const made = await askName('New branch', 'A branch is a separate line of versions. Letters, numbers, dashes, dots and slashes.', '', 'Make the branch', async name => { S.git = await pc(at('/git'), { action: 'branch', name }); S.log = null; return name; });
    if (made) { say(`Now on the new branch ${made}.`); changed(); back(); }
  }));
  load();
}
