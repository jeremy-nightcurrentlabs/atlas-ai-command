// The owner's project folders on the PC: their files, what changed in them, their saved versions, their tests, and what Atlas did there.
// workspace-files.js, workspace-git.js and workspace-work.js draw the parts. What a phone may ask for stands in src/core/phone-desk/workspace.ts.
import { make, box, button, icon, ask, pc, dialog, section, segments, empty, put, calmly, isOpen } from './kit.js';
import { S, at, views, when, plural, named, barButton, swap, item, fill, toChat } from './workspace-kit.js';
import { folder, add, openSearch, openKept, dropDrafts } from './workspace-files.js';
import { stopUploads } from './workspace-upload.js';
import { drawChanges, drawHistory } from './workspace-git.js';
import { hasTests, readTests, resultWords, openTests, readWork, openWork, working } from './workspace-work.js';

const LAST = 'atlas.workspace', HINTS = 8;
let root, head, tabs, now, main, more, tab = 'files', files = null, drawnTab = '', readAt = 0, atWork = '', styled = false;
const hints = new Map();       // what is said about each workspace in the list: read once in a while, because git has to look
const acts = {};
const remember = id => { try { localStorage.setItem(LAST, id); } catch { /* not allowed here: the list comes first again */ } };
const last = () => { try { return localStorage.getItem(LAST); } catch { return null; } };

// ---------- which workspace

const rights = w => (!w.write ? 'Only reads the files' : w.free ? 'Changes files without asking' : 'Asks before it changes files');
/** The workspaces as rows, each with its branch and how much is not in a version yet, once that is known. */
function rows(pick) {
  const all = S.all.map(w => { const words = make('span', 'small', rights(w)), hint = make('span', 'mg-value wk-hint'); const r = item('folder', named(w.name), words, () => pick(w), hint); if (w.id === S.ws?.id) r.setAttribute('aria-current', 'true'); return { w, r, hint }; });
  (async () => { for (const { w, hint } of all.slice(0, HINTS)) {
    const had = hints.get(w.id), show = g => swap(hint, g?.repo ? g.files.length ? make('span', '', g.files.length === 1 ? '1 file changed' : `${g.files.length} files changed`) : named(g.branch) : null);
    if (had) show(had.g); if (had && Date.now() - had.at < 60_000) continue;
    const g = await pc(`/workspaces/${w.id}/git`).catch(() => null); hints.set(w.id, { g, at: Date.now() }); show(g);
  } })();
  return all.map(x => x.r);
}
const switchIt = () => dialog(end => [make('h2', '', 'Your workspaces'), box('wk-sheet-list', ...rows(w => { end(true); enter(w); })), box('mg-buttons', button('Cancel', '', () => end(false)))]);
function enter(w) {
  Object.assign(S, { ws: w, git: null, log: null, tests: null, work: null, note: '', failed: '' }); S.off.clear(); S.met.clear(); remember(w.id); tab = 'files'; drawnTab = ''; readAt = 0; views.clear(); views.add(refresh); main.remove(); main = make('div', 'wk-stack'); more.before(main); root.scrollTop = 0; frame(); refresh();
}

// ---------- the page

function frame() {
  const w = S.ws, g = S.git, repo = g?.repo === true, many = S.all.length > 1; for (const b of [acts.search, acts.ask]) b.hidden = !w; acts.add.hidden = !w?.write;
  if (!w) {
    put(head, []); put(tabs, []); put(now, []); put(more, []); drawnTab = '';
    swap(main, S.all.length ? section('Your workspaces', ...rows(enter)) : empty('folder', 'No folder chosen yet', 'A workspace is a folder on your PC that you let Atlas open. Add one there, on the Workspace screen, and it is here too.', button('Look again', 'mg-btn', () => look())));
    return;
  }
  const words = make('span', 'wk-where-text'), facts = make('span', 'small'), name = make('h2'); name.append(named(w.name)); if (!w.write) facts.append(make('span', '', 'Only reads the files')); if (repo && g.branch) { if (facts.firstChild) facts.append(' \u00B7 '); facts.append(named(g.branch)); }
  words.append(name, facts); const where = many ? button(undefined, 'wk-where', switchIt) : make('div', 'wk-where'); where.append(words); if (many) { where.append(icon('more', 18)); where.setAttribute('aria-haspopup', 'dialog'); where.dataset.k = 'where'; }
  put(head, [[`where ${w.id}`, where]]);
  if (!repo && tab !== 'files') tab = 'files';
  const seg = repo ? segments('Files or changes', [['files', 'Files'], ['changes', 'Changes'], ['history', 'History']], tab, v => { tab = v; drawTab(); }) : null;
  if (seg && g.files.length) { const n = make('span', 'wk-count-of', String(g.files.length)); seg.children[1].append(n); } if (seg) for (const b of seg.children) b.dataset.k = `tab ${b.textContent}`;
  put(tabs, [['seg', seg]]); drawNow(); drawMore();
}
function drawNow() { put(now, [['now', tab === 'files' ? working(S.jobs) : null]]); }
/** Under the files: the tests, what Atlas did, and the older copies. */
function drawMore() {
  const list = []; if (tab === 'files' && S.ws) {
    if (hasTests(S.tests)) { const r = S.tests.last && resultWords(S.tests.last); list.push(item('tests', 'Tests', r ? make('span', `small wk-tone ${r[1]}`, r[0]) : 'Check that the project still works', openTests)); }
    if (S.work?.length) list.push(item('spark', 'What Atlas changed', `${plural(S.work.length, 'answer')}, the newest ${when(S.work[0].at)}`, openWork));
    if (S.ws.write || S.work?.length) list.push(item(icon('clock'), 'Older copies of files', 'Copies from before files were changed or deleted', () => openKept()));
  }
  put(more, [['more', list.length ? box('mg-card mg-list', ...list) : null], ['none', tab === 'files' && S.git?.repo === false ? make('p', 'small wk-under', S.git.message) : null]]);
}
/** The part that is chosen. Files are read anew by themselves; the others are drawn from where the versions stand. */
function drawTab(again = false) {
  const g = S.git, print = tab === 'files' ? 'files' : JSON.stringify([tab, g, S.failed, S.log === null]); drawNow(); drawMore();
  if (drawnTab === print && !(again && tab === 'files')) return;
  const typing = document.activeElement?.id === 'wk-note';
  if (tab === 'files') { if (drawnTab !== 'files') { views.delete(files); main.textContent = ''; const place = make('div', 'wk-stack'); main.append(place); files = folder(place, ''); } files(); }
  else if (tab === 'changes') drawChanges(main);
  else drawHistory(main);
  drawnTab = print; if (typing) document.getElementById('wk-note')?.focus();
}

/** Reads how things stand. Called when the page is opened, and when something was changed. */
async function refresh() {
  if (!S.ws) return; const ws = S.ws.id, mine = () => S.ws?.id === ws; readAt = Date.now(); if (tab === 'files') drawTab(true);
  const quiet = p => p.catch(() => null), versions = async () => { const g = await pc(at('/git')); if (!mine()) return; const was = S.git; S.git = g; hints.set(ws, { g, at: Date.now() }); if (was && (was.branch !== g.branch || was.ahead !== g.ahead)) S.log = null; frame(); if (tab !== 'files') drawTab(); for (const v of views) v.redraw?.(); };
  await Promise.all([quiet(versions()), quiet(readTests()), quiet(readWork())]); if (mine()) { drawNow(); drawMore(); }
}
/** Which workspaces there are. The one that was open last is opened again. */
function look() {
  return fill(S.ws ? make('div') : main, () => ask('/workspaces'), ({ workspaces }) => {
    S.all = workspaces; const w = workspaces.find(x => x.id === (S.ws?.id ?? last())) ?? (workspaces.length === 1 ? workspaces[0] : null);
    if (!w) { S.ws = null; frame(); return; }
    if (S.ws?.id !== w.id) { enter(w); return; }
    S.ws = w; frame(); if (Date.now() - readAt > 3000) refresh();
  });
}

export const workspace = {
  build(el) {
    if (!styled) { styled = true; const css = make('link'); css.rel = 'stylesheet'; css.href = 'workspace.css'; document.head.append(css); }
    root = el; head = make('div'); tabs = make('div'); now = make('div'); main = make('div', 'wk-stack'); more = make('div', 'wk-stack'); el.classList.add('wk'); el.append(head, tabs, now, main, more); views.add(refresh);
  },
  show() { look(); },
  /** What runs in this workspace. When something has ended there, the files may be different. */
  look(said) {
    if (!S.ws) return; S.jobs = said.jobs.filter(j => j.folder === S.ws.name && !j.by); const print = S.jobs.map(j => j.id).join(' '), ended = atWork && atWork.split(' ').some(id => !print.includes(id)); atWork = print;
    if (ended) refresh(); calmly('workspace', () => { if (isOpen('workspace')) drawNow(); });
  },
  buttons() {
    acts.search ??= barButton('Search in the files', icon('search', 22), openSearch); acts.add ??= barButton('Add', icon('add', 22), () => add('')); acts.ask ??= barButton('Ask Atlas', 'spark', () => toChat());
    for (const b of [acts.search, acts.ask]) b.hidden = !S.ws; acts.add.hidden = !S.ws?.write; return [acts.search, acts.add, acts.ask];
  },
  clear() { stopUploads(); dropDrafts(); try { localStorage.removeItem(LAST); } catch { /* nothing is kept here */ } views.clear(); hints.clear(); Object.assign(S, { all: null, ws: null, git: null, log: null, tests: null, work: null, jobs: [], note: '', failed: '' }); S.off.clear(); S.met.clear(); tab = 'files'; drawnTab = ''; atWork = ''; },
};
