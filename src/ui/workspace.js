// Workspace: look at and work on files in folders the owner has chosen.
// Files on the left, the viewer and editor in the middle, "Ask Atlas" on the right.
import { h, swap, api, modal, confirmBox, toast, act, plainReason, num, plural, bytes, when, ago, plainBrain } from './util.js';
import { icon } from './icons.js';
import { toolLine, usedLine, noteUse, toolNow, place, sync as showQuestion } from './approvals.js';
import { makeEditor, languageWord } from './ws-editor.js';
import { renderMarkdown } from './ws-markdown.js';
import { makeTerminal } from './ws-terminal.js';
import { rowsFromUnified, rowsFromTexts, countChanges, linesWords, diffTable } from './ws-diff.js';
import { follow, keepNodes } from './follow.js';
import { codeBar, copyAnswer, suggestName, notesLines, helperLines, partLines, planLines, AUTO, routeLine, voteButtons } from './answer-tools.js';
import { paceLine } from './pace.js';
import { label, learned, widen } from './ws-learned.js';
import { chatPicture } from './picture-keep.js';
import { earlier, openOf, finishWords } from './ask-talk.js';
import { askPictures, thumbs, withShots } from './ask-pictures.js';
import { flowDesk, isResting, waysList, waysRow, wayChosen, wayOf, saysGo, checkTold } from './ws-flow.js';
import { teamDesk, noOnline } from './ws-team.js';
import { taskDesk } from './ws-tasks.js';
import { secondDesk } from './ws-second.js';
import { makePictures } from './ws-pictures.js';
import { splitter } from './splitter.js';
import { need } from './page-settings.js';
import { githubExtra } from './ws-github.js';
import { liftButton } from './guards.js';
import { handsBox } from './people-pool.js';
import { planLine } from './plans.js';
import { makePreview, startPreviews, isPage } from './ws-preview.js';
import { canFind, openFind as findInPage } from './find-bar.js';
import { inApp } from './text-keys.js';
import { tooSoon, EARLY_WORDS } from './stop-guard.js';
import { openList, isOpen as listOpen } from './ws-palette.js';
import { makeTests } from './ws-tests.js';
import { makeReview } from './ws-review.js';
import { lostLine, talksDesk } from './ws-talks.js';
import { outsideOf } from './talks.js';
import { talkBox, canRecord } from './home-voice.js';
import { liveTalk } from './home-live.js';
import { isNod } from './home-live-turns.js';
import { reportCard } from './ws-report.js';
import { NEW, beginNotes, notesBar, notesFile } from './ws-notes.js';
import { pointChips, pointTake, pointClear } from './ws-point.js';
import { tipBox, featuresButton, used } from './tips.js';
import { workspaceFeatures } from './ws-features.js';
import { rowsInSight, pick, outermost, goneWith, asksDelete, meantBy, sorted, newName, linkedFile, shownOf, startPage, movedPath, reorder } from './ws-pick.js';
import { versionView, askWho } from './ws-versions.js';
import { openMenu } from './ws-menu.js';
import { keptWindow } from './ws-kept.js';
import { draftDesk } from './ws-drafts.js';
import { fileDesk, dragTabs } from './ws-files.js';

let live = null, root = null, loaded = false, showing = null;   // showing: the workspace on screen ('' is the welcome)
const els = {};
let term = null;
let askFollow = null;
const splits = {};
// Which columns are folded away, and whether Ask Atlas has the wide reading layout. Remembered on this PC.
const cols = { sideShut: false, askShut: false, askWide: false };
try { Object.assign(cols, JSON.parse(window.atlasKeep.get('atlas.ws.cols') || '{}')); } catch { /* starts open */ }
const st = {
  list: [], git: null, id: '', error: '',
  side: 'files',                        // 'files' or 'changes'
  tree: new Map(), open: new Set(['']), sel: null,       // sel: { path, dir }
  many: null,                           // several chosen: { items, from, lead }; counts only while lead is still sel
  search: null,                         // { q, res, busy, error }
  tabs: [], cur: '',                    // open files and before/after views
  other: '',                            // with two files side by side: the one in the side that is not in use
  closed: [],                           // the paths of the files that were closed, the last one at the end
  status: null, log: [], branches: [], statusError: '',
  gitFail: '',                          // why the last Send or Get the latest did not work; stays until the next action
  note: '', connect: '',                // typed in the Changes tab and not used yet: the note for a version, and an address
  addr: { open: false, draft: '', error: '' },   // the form for the address Atlas sends to
  ask: { brainId: '', turns: [], jobId: null },
};
/** The conversations of the workspaces that are not on screen. An answer goes on while the person looks at another one. */
const talks = new Map();
/** The answer with this id, on screen or not. */
const turnOf = jobId => [st.ask, ...talks.values()].flatMap(t => t.turns).find(t => t.jobId === jobId);
/** The same, and also by the number of its work in steps: a question before a step has an answer stands under that. */
const turnFor = id => turnOf(id) || [st.ask, ...talks.values()].flatMap(t => t.turns).find(t => t.flow?.id === id);
/** What the conversation of a workspace waits for now. */
const waitFor = (id, jobId) => { const t = id === st.id ? st.ask : talks.get(id); if (t) { t.jobId = jobId; t.stopSince = Date.now(); } };
const REMEMBER = 'atlas-workspace';
const ws = () => st.list.find(w => w.id === st.id) || null;
const canWrite = () => !!ws()?.write;
const base = () => `/api/workspaces/${st.id}`;
const q = v => encodeURIComponent(v);
const nameOf = p => String(p).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(p);
const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const join = (dir, name) => (dir ? `${dir}/${name}` : name);
/** Solutions that wait until the owner has looked at them. */
const toLook = () => live?.state?.parts?.solutions?.waiting || 0;
let moreOpen = false, mapOpen = false;
const MODE_WORD = { look: 'Atlas may only read here', write: 'Atlas may edit here', free: 'Atlas may work freely here' };
const modeOf = w => w.write ? w.free ? 'free' : 'write' : 'look';
const size = n => (n < 1024 ? plural(n, 'byte') : bytes(n));

export function init(rootEl, liveBus) {
  root = rootEl; live = liveBus;
  askVoice = talkBox({ key: 'ask', input: () => els.askForm?.querySelector('textarea'), here: () => location.hash.startsWith('#/workspace'), place: () => st.id }, live);
  askLive = liveTalk({ key: 'ask', here: () => location.hash.startsWith('#/workspace') && !!st.id, cover: on => { if (els.askForm) els.askForm.hidden = on; }, say: sayAloud, keep: keepWords,
    asks: () => (live.state?.approvals || []).some(a => a.space === 'workspace'), goes: () => { const b = brainNow(); return !b || st.ask.brainId === AUTO.id ? null : b.online ? { name: b.name, away: 'web' } : b.pool ? { name: b.name, away: 'pc' } : null; },
    work: { place: () => st.id, runs: () => !!st.ask.jobId, halt: haltAloud, add: (words, where) => { if (where !== st.id) throw new Error(MOVED); return addRemark(words, true); },
      waits: () => !st.ask.jobId && (!!flows.waiting(st.ask) || /[?？؟]\s*$/.test(st.ask.turns.at(-1)?.text ?? '')) } }, live);
  els.body = h('div', { class: 'ws-body' });
  swap(root,
    h('div', { class: 'page-head ws-top' }, h('h1', { text: 'Workspace' }),
      els.lead = h('p', { class: 'lead', text: 'Look at and work on the files in a folder you choose. Atlas sees no folder until you add it here.' }),
      els.pick = h('div', { class: 'ws-pick', hidden: true }), featuresButton('workspace')),
    els.body);
  let brainsSeen = '';
  startPreviews(live);
  startAsk();
  startTips();
  live.on('state', s2 => { const sig = (s2?.brains || []).map(b => b.id + b.name).join('|'); if (loaded && sig !== brainsSeen) { brainsSeen = sig; renderAskHead(); renderAskForm(); if (st.id) { team.load(st.id); tasks.load(st.id); second.load(st.id); } } });
  let looked = 0;
  live.on('state', () => { if (looked !== toLook()) { looked = toLook(); if (loaded && st.side === 'files' && !st.search) renderFiles(); } });
  live.on('delta', d => { const t = turnOf(d.jobId); if (t) { t.text += d.text; paintAnswer(t); } });
  live.on('reset', d => { const t = turnOf(d.jobId); if (t) { t.text = ''; paintAnswer(t); } });
  live.on('finished', onAnswer);
  live.on('plan', d => { const t = turnOf(d.jobId); if (t) { t.plan = d.plan; renderAskLog(); } });
  // The model has read what was added while it works.
  live.on('heard', d => { const t = turnOf(d.jobId); if (t?.added) { for (const a of t.added) a.read = true; renderAskLog(); } });
  // Tools: what the brain is using for the answer being written, and whether tools are switched on at all.
  let toolsSeen;
  live.on('state', s2 => {
    const availability = `${s2?.toolsOn}`;
    if (loaded && availability !== toolsSeen) { toolsSeen = availability; renderAskForm(); }
    const t = st.ask.jobId && st.ask.turns.find(x => x.jobId === st.ask.jobId);
    if (!t || t.done) return;
    const j = (s2?.jobs || []).find(x => x.id === t.jobId);
    const words = startWords(s2, j);
    if (t.startWords !== words) { t.startWords = words; const w = t.bodyEl?.querySelector('.working'); if (w) w.textContent = words; }
    const now = toolNow(s2, j);
    const key = now ? `${now.state}:${now.title || now.name}` : '';
    const team = JSON.stringify(j?.helpers || []);
    if (j?.helpers && t.teamKey !== team) { t.teamKey = team; t.helpers = j.helpers; renderAskLog(); }
    const parts = JSON.stringify(j?.parts || []);
    if (j && (t.partsKey || '[]') !== parts) { t.partsKey = parts; t.parts = j.parts; renderAskLog(); }
    if ((t.toolKey || '') !== key) { t.toolKey = key; t.tool = now; renderAskLog(); }
  });
  live.on('tool', u => {
    const t = st.ask.jobId && st.ask.turns.find(x => x.jobId === st.ask.jobId);
    if (!t || t.done || (u.userId && u.userId !== 'owner')) return;
    // What a helper uses is told on its own line.
    if (!u.root) noteUse(t, u);
    // A picture the brain asked for: a card under the answer follows it until it is there.
    if (u.tool === 'make_picture' && u.ok !== false) (t.pics ||= []).push(chatPicture(live, { space: 'workspace', id: u.pictureJobId, wrote: () => askFollow.wrote() }));
    renderAskLog();
    // A tool may have made, changed or removed a file: show the folders as they are now, and say which files.
    if (st.id && u.ok !== false) filesAfterTool(t, u).catch(() => {});
  });
  // The code map of the workspace on screen: told when a map starts or finishes being built.
  live.on('codemap', e => {
    if (!e?.workspaceId) return;
    if (e.state === 'failed') codemap.failed.add(e.workspaceId); else codemap.failed.delete(e.workspaceId);
    if (e.workspaceId === st.id) loadMap();
  });
  // A folder waiting for permission is looked at again now and then, so the screen notices when it can be used.
  let lastWaitCheck = 0;
  live.on('state', () => { if (loaded && st.list.some(w => w.waiting) && Date.now() - lastWaitCheck > 8000 && !root.hidden) { lastWaitCheck = Date.now(); loadList(); } });
  // The safeguard against whole drives was lifted or put back: such a workspace opens or closes with it.
  let foldersLifted = null;
  live.on('state', s2 => { const now = !!s2?.guards?.lifted?.some(g => g.id === 'folders'); if (foldersLifted !== now) { const first = foldersLifted === null; foldersLifted = now; if (!first && loaded && st.list.some(w => w.wide)) loadList(); } });
  pictures = makePictures({ live, here: () => st.id, talk: id => id === st.id ? st.ask : talks.get(id), write: canWrite, show: () => special({ key: 'pictures', type: 'pictures', title: 'Pictures' }), wrote: () => { renderAskLog(); askFollow?.wrote(); }, changed: () => lookAtDisk(0), ask: words => askAbout({ words }) });
  tests = makeTests({ live, id: () => st.id, openFile, ask: askAbout, changeMode, allowed: () => term.refresh(), changed: () => { renderTabs(); } });
  // What a tool or a command left on disk shows at once, also when it belongs to no answer of the conversation on screen.
  live.on('tool', u => { if (u.ok !== false) lookAtDisk(); });
  live.on('terminal', r => { if (r.state !== 'running') lookAtDisk(); });
  live.on('finished', () => { lookAtDisk(); renderTools(); if (loaded && st.id && tests.none()) void tests.load(true); });
  window.addEventListener('keydown', shortcut);
  // Another program may have changed something while the person was there.
  window.addEventListener('focus', () => { if (inView()) { lookAtDisk(0); loadGit().then(() => { if (inView()) renderSideTabs(); }); } });
  term = makeTerminal({ live, get: () => ws(), allowChanges: btn => changeMode(btn), ask: askAbout, onOpen: open => { root.querySelector('.ws')?.classList.toggle('term-open', open); if (open && els.ws) applyCols(); } });
  window.addEventListener('resize', () => { if (els.ws?.isConnected) applyCols(); });
  // A question of Atlas stands at the end of the answer it belongs to, also when that is in the workspace that is not on screen.
  place({ find: id => turnFor(id)?.askEl, has: id => !!turnFor(id), follow: card => askFollow.show(card), go: async id => {
    location.hash = '#/workspace';
    const there = [...talks].find(([, t]) => t.turns.includes(turnFor(id)));
    if (there) await openWorkspace(there[0]);
    if (cols.askShut) setCols({ askShut: false });
    showQuestion();
  } });
  window.addEventListener('beforeunload', e => { if (st.tabs.some(t => t.dirty)) { e.preventDefault(); e.returnValue = ''; } });
}

export async function show() {
  handsAsked.clear();
  st.id = st.id || window.atlasKeep.get(REMEMBER) || '';
  await loadList();
}

async function loadList() {
  const wasWaiting = isShut(ws());
  try {
    const out = await api('/api/workspaces');
    st.list = out.workspaces || []; st.git = out.git || null; st.error = '';
  } catch (e) { if (!e.cancelled) st.error = e.message; }
  if (!ws()) st.id = st.list[0]?.id || '';
  const first = !loaded;
  loaded = true;
  // A folder that was waiting for permission and can be used now is opened properly.
  if (first || st.id !== showing || (wasWaiting !== isShut(ws()))) await openWorkspace(st.id, true); else { renderPicker(); renderSide(); tasks.load(st.id); }
}

// ---------------- waiting for permission (only when Atlas runs as a background service) ----------------

const isWaiting = w => !!w?.waiting;
/** A whole drive or protected folder, while the safeguard against those is on. */
const isWide = w => !!w?.wide && !w.exists;
/** Not usable for now, and the reason is known. */
const isShut = w => isWaiting(w) || isWide(w);
const waitingWords = w => w.waitingWhy || w.why || 'Atlas is waiting for your permission to use this folder. Answer the question in the Atlas window.';

// ---------------- the code map ----------------

const codemap = { info: null, error: '', failed: new Set() };

async function loadMap() {
  const id = st.id;
  if (!id) return;
  try {
    const out = await api('/api/codemap', { noPin: true });
    if (id !== st.id) return;
    codemap.info = (out.workspaces || []).find(x => x.workspaceId === id) || null; codemap.error = '';
  } catch (e) { if (!e.cancelled) codemap.error = e.message; }
  renderMap();
}

function mapLine(m) {
  if (codemap.failed.has(st.id) && !m?.building) return 'Atlas could not read the code this time.';
  if (!m) return 'Looking...';
  if (m.building) return 'Reading the code in this folder...';
  if (!m.updatedAt) return 'Atlas has not read the code in this folder yet.';
  if (!m.files) return 'Atlas has found no code in this folder yet.';
  const at = ago(m.checkedAt || m.updatedAt);
  return `Files with code: ${num(m.files)}. Updated ${at}.`;
}

function mapCard() {
  els.map = h('div', { class: 'ws-map', 'data-key': 'ws-map' });
  drawMap();
  return els.map;
}

function renderMap() { if (els.map?.isConnected) drawMap(); }

function drawMap() {
  const w = ws();
  if (!w || !w.exists || isShut(w)) { swap(els.map); els.map.hidden = true; return; }
  els.map.hidden = false;
  const m = codemap.info && codemap.info.workspaceId === w.id ? codemap.info : null;
  const building = !!m?.building;
  const again = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ws-map-again', disabled: building },
    label('refresh', m?.updatedAt ? 'Read the files again' : 'Read the files now', 15));
  again.addEventListener('click', () => act(again, async () => {
    try { await api('/api/codemap/rebuild', { method: 'POST', body: { workspaceId: w.id }, pinFor: 'read the files again' }); }
    catch (e) { if (e.cancelled) { toast('The files were not read again, because the PIN was not entered.'); return; } throw e; }
    codemap.failed.delete(w.id);
    if (codemap.info?.workspaceId === w.id) codemap.info.building = true;
    drawMap();
  }));
  const notes = (m?.notes || []).filter(Boolean), line = codemap.error || mapLine(m), loud = building || !!codemap.error || codemap.failed.has(w.id);
  swap(els.map, h('details', { open: mapOpen, ontoggle: e => { mapOpen = e.currentTarget.open; } },
    h('summary', { class: `ws-map-line${building ? ' busy' : ''}`, 'data-key': 'ws-map-line' }, building ? h('span', { class: 'working', 'aria-hidden': 'true' }) : null, h('span', { role: 'status', title: line, text: loud ? line : 'What Atlas knows about your files' }), icon('right', 13, 'ws-map-turn')),
    loud ? null : h('p', { class: 'ws-map-what', text: line }),
    h('p', { class: 'ws-map-what', text: 'Atlas notes where things stand in the code of this folder, so that a model finds them without reading every file. The notes stay on this PC.' }),
    notes.length ? h('ul', { class: 'ws-map-notes' }, notes.map(n => h('li', { text: n }))) : null,
    m?.skipped?.length ? h('p', { class: 'ws-map-what detail-only', text: `Folders left out, such as downloaded packages: ${m.skipped.slice(0, 6).join(', ')}${m.skipped.length > 6 ? ', and more' : ''}.` }) : null,
    building ? null : again));
}

let typedBefore = '';
/** The open files of the workspaces that are not on screen, while Atlas is open. Only which ones: what is in them is read again. */
const filesOf = new Map();
const noteFiles = () => filesOf.set(showing, { files: st.tabs.filter(t => t.type === 'file').map(t => ({ path: t.path, mode: t.mode })), cur: curTab()?.path, closed: st.closed });
async function openAgain(id) {
  const was = filesOf.get(id); if (!was) return;
  st.closed = was.closed;
  const at = base(), got = await Promise.all(was.files.map(f => api(`${at}/file?path=${q(f.path)}`, { noPin: true }).catch(() => null)));
  if (id !== st.id) return;
  got.forEach((info, i) => {
    if (!info || st.tabs.some(t => t.key === 'file:' + info.path)) return;
    const tab = { key: 'file:' + info.path, type: 'file', path: info.path, title: info.name, info, dirty: false, mode: was.files[i].mode }; setText(tab, info); st.tabs.push(tab); drafts.look(tab);
  });
  if (!st.cur) st.cur = (st.tabs.find(t => t.path === was.cur) ?? st.tabs[0])?.key || '';
  renderTabs(); renderViewer(); renderFiles();
}
const mayLeave = async () => {
  if (!st.tabs.some(t => t.dirty)) return true;
  const yes = await confirmBox('Leave unsaved changes?', 'Some open files have changes you have not saved. They will be lost.', 'Leave without saving');
  if (yes) for (const t of st.tabs) drafts.drop(t);
  return yes;
};
async function openWorkspace(id, force) {
  if (!force && id === st.id) return;
  // Until the person says yes, the open files still belong to the workspace on screen.
  if (showing && st.tabs.some(t => t.dirty)) st.id = showing;
  if (!(await mayLeave())) { renderPicker(); return; }
  if (showing !== id) {
    if (showing) talks.set(showing, { turns: st.ask.turns, jobId: st.ask.jobId, stopSince: st.ask.stopSince, typed: els.askForm?.querySelector('textarea')?.value || '', heard: askVoice.heard() });
    const was = talks.get(id); talks.delete(id);
    Object.assign(st.ask, was || { turns: [], jobId: null }); typedBefore = was?.typed || ''; askVoice.mark(was?.heard);
  }
  if (showing && showing !== id) noteFiles();
  const other = showing !== id;
  if (showing !== id) pointClear();      // what was pointed at belongs to the workspace it was seen in
  if (showing !== id) askLive.moved();
  st.id = id; showing = id; askVoice.moved();
  window.atlasKeep.set(REMEMBER, id);
  st.tree = new Map(); st.open = new Set(['']); st.sel = null; st.search = null; st.tabs = []; st.cur = ''; st.other = ''; st.closed = [];
  st.status = null; st.log = []; st.branches = []; st.statusError = '';
  st.gitFail = ''; st.note = ''; st.connect = ''; st.addr = { open: false, draft: '', error: '' };
  tests.reset(); pictures.reset();
  codemap.info = null; codemap.error = '';
  layout();
  const box = els.askForm?.querySelector('textarea'); if (box && typedBefore) box.value = typedBefore;
  typedBefore = '';
  els.pace?.clear(); if (st.ask.jobId && st.ask.jobId !== 'starting') els.pace?.follow(st.ask.jobId);
  if (!id) return;
  if (isShut(ws())) { renderSide(); return; }
  loadMap(); await kept.load(id); if (id !== st.id) return;
  loadAsk(id); void tests.load(true);
  await Promise.all([loadFolder(''), loadGit(), other ? openAgain(id) : null]);
  renderSide();
}

// ---------------- the frame ----------------

function layout() {
  // With a folder open, the line of help gives its place to the folder's own controls.
  els.lead.hidden = !!st.list.length; els.pick.hidden = !st.list.length;
  if (!st.list.length) {
    swap(els.body, h('div', { class: 'panel ws-welcome' },
      st.error ? h('p', { class: 'note bad', text: st.error }) : null,
      icon('workspace', 44),
      h('h2', { text: 'Choose a folder to work in' }),
      h('p', { text: 'A workspace is a folder on this PC that you let Atlas open. You can read the files, change them, and ask a brain about them. Atlas cannot see any other folder.' }),
      h('div', { class: 'row wrap ws-welcome-go' },
        h('button', { type: 'button', class: 'btn primary', 'data-key': 'ws-add', onclick: e => addFolder(e.currentTarget) }, label('plus', 'Add a folder')),
        h('button', { type: 'button', class: 'btn', 'data-key': 'ws-clone', onclick: e => cloneProject(e.currentTarget) }, label('download', 'Get a project from GitHub')))));
    return;
  }
  els.sideTabs = h('div', { class: 'tabs ws-side-tabs', role: 'tablist', 'aria-label': 'Files or changes' });
  els.side = h('div', { class: 'ws-side-body' });
  els.side.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && st.search && st.side === 'files') { e.preventDefault(); st.search = null; renderFiles(); els.side.querySelector('#ws-q')?.focus(); } });
  els.side.addEventListener('keydown', treeKeys);
  desk.attach(els.side);
  els.side.addEventListener('keydown', e => {
    const row = e.target.closest?.('.ws-row[data-key^="tree:"]');
    if (!row || e.defaultPrevented || st.side !== 'files' || !canWrite() || !asksDelete(e)) return;
    e.preventDefault();
    const now = picked(), at = rowsInSight(st.tree, st.open).find(r => r.path === row.dataset.key.slice(5));
    const means = meantBy(now, at, st.many?.lead === st.sel ? st.many?.out : null);
    if (!means.length) return;
    if (means !== now) { choose(means, at.path, at.path); renderFiles(); }
    els.side.querySelector('[data-key="f-delete"]')?.click();      // the same question as the button asks
  });
  els.tabs = h('div', { class: 'ws-tabs', role: 'tablist', 'aria-label': 'Open files' });
  // The wheel goes up and down, and the tabs stand side by side.
  els.tabs.addEventListener('wheel', e => { if (e.ctrlKey || !e.deltaY || els.tabs.scrollWidth <= els.tabs.clientWidth) return; e.preventDefault(); els.tabs.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1) * (getComputedStyle(els.tabs).direction === 'rtl' ? -1 : 1); }, { passive: false });
  dragTabs(els.tabs, (key, target, after) => { st.tabs = reorder(st.tabs, key, target, after); renderTabs(); });
  els.tools = h('div', { class: 'wi-tools' });
  makeSides();
  els.askHead = h('div', { class: 'ws-ask-head' });
  els.askLog = h('div', { class: 'ws-ask-log', role: 'log', 'aria-live': 'polite', tabindex: 0, 'aria-label': 'Questions and answers' });
  askFollow = follow(els.askLog);
  els.pace ||= paceLine(live);
  els.askForm = h('form', { class: 'ws-ask-form' });
  els.ws = h('div', { class: 'ws' });
  makeSplits();
  const fold = (which, words) => h('button', { type: 'button', class: 'ws-fold', 'data-key': `ws-${which}-shut`, 'aria-label': words, title: words, onclick: () => setCols({ [which + 'Shut']: true }) }, icon(which === 'side' ? 'left' : 'right', 16));
  const back = (which, ico, words, name) => h('button', { type: 'button', class: 'ws-reopen', 'data-key': `ws-${which}-open`, 'aria-label': words, title: words, onclick: () => setCols({ [which + 'Shut']: false }) }, icon(ico, 20), h('span', { text: name }));
  els.askFold = fold('ask', 'Hide the Ask Atlas column');
  swap(els.ws,
    h('aside', { class: 'panel ws-side', 'aria-label': 'Files' }, back('side', 'folder', 'Show the files column', 'Files'),
      h('div', { class: 'ws-side-head' }, els.sideTabs, fold('side', 'Hide the files column')), els.side),
    splits.side.el,
    h('section', { class: 'panel ws-main', 'aria-label': 'The open file' }, h('div', { class: 'wi-top' }, els.tabs, els.tools), els.sides, splits.term.el, term.el),
    splits.ask.el,
    h('aside', { class: 'panel ws-ask', 'aria-label': 'Ask Atlas' }, back('ask', 'try', 'Show the Ask Atlas column', 'Ask Atlas'), els.askHead, tasks.el, els.askLog, els.pace.el, tips.el, els.askForm, askLive.panel));
  swap(els.body, els.ws);
  els.ws.classList.toggle('term-open', term.isOpen());
  applyCols();
  term.refresh();
  renderPicker(); renderSide(); renderTabs(); renderViewer(); renderAskHead(); renderAskLog(); renderAskForm();
  showQuestion();
}

// ---------------- the columns: handles to drag, folding away, the wide reading layout ----------------

const SIDE_MIN = 220, MAIN_MIN = 320, ASK_MIN = 320, HANDLE = 14, STRIP = 48;
/** True while the three parts sit side by side. In a narrower window they stack, and there are no handles. */
const sideBySide = () => !!els.ws && getComputedStyle(els.ws).getPropertyValue('--ws-cols').trim() === '3';
const widthOf = sel => els.ws.querySelector(sel)?.offsetWidth || 0;      // page units, like the sizes the handles set

const between = (lo, v, hi) => Math.round(Math.max(lo, Math.min(hi, v)));

function makeSplits() {
  const total = () => els.ws.clientWidth;
  const askNow = () => (cols.askWide ? ASK_MIN : cols.askShut ? STRIP : Math.max(ASK_MIN, widthOf('.ws-ask')));
  const sideNow = () => (cols.sideShut ? STRIP : Math.max(SIDE_MIN, widthOf('.ws-side')));
  splits.side = splitter({ key: 'ws-side', label: 'Width of the files column', start: () => between(270, total() * 0.16, 360),
    limits: () => [SIDE_MIN, Math.max(SIDE_MIN, total() - askNow() - (cols.askWide ? 0 : MAIN_MIN) - 2 * HANDLE)],
    set: px => els.ws.style.setProperty('--ws-side', px + 'px') });
  // Ask Atlas may take up to 70% of the width, as long as the other two keep their smallest widths.
  splits.ask = splitter({ key: 'ws-ask', label: 'Width of the Ask Atlas column', flip: true, start: () => between(400, total() * 0.3, 760),
    limits: () => [ASK_MIN, Math.max(ASK_MIN, Math.min(Math.round(total() * 0.7), total() - sideNow() - MAIN_MIN - 2 * HANDLE))],
    set: px => els.ws.style.setProperty('--ws-ask', px + 'px') });
  // The Commands panel under the editor: drag its top edge up and down.
  splits.term = splitter({ key: 'ws-term', label: 'Height of the command window', upDown: true, flip: true, start: () => 384,
    limits: () => [200, Math.max(200, Math.round(els.ws.clientHeight * 0.7))],
    set: px => els.ws.style.setProperty('--ws-term', px + 'px') });
}

function applyCols() {
  if (!els.ws) return;
  els.ws.classList.toggle('side-shut', cols.sideShut);
  els.ws.classList.toggle('ask-shut', cols.askShut && !cols.askWide);
  els.ws.classList.toggle('ask-wide', cols.askWide);
  if (!sideBySide()) return;
  // Ask Atlas first, then files, so each is fitted against the room the other leaves.
  splits.ask.apply(); splits.side.apply(); splits.term.apply(); splits.pair.apply();
}

function setCols(change) {
  Object.assign(cols, change); if (change.askWide) used('ws-wide');
  if (change.askShut) { cols.askWide = false; askVoice?.moved(); askLive?.moved(); }      // nobody is listened to where that is not seen
  window.atlasKeep.set('atlas.ws.cols', JSON.stringify(cols));
  applyCols();
  renderAskHead();
  showQuestion();
  // Bring the keyboard to the button that undoes what was just done.
  const key = change.sideShut === true ? 'ws-side-open' : change.sideShut === false ? 'ws-side-shut' : change.askShut === true ? 'ws-ask-open' : change.askShut === false ? 'ws-ask-shut' : 'ws-ask-wide';
  els.ws.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
}

// ---------------- choosing a workspace ----------------

function renderPicker() {
  if (!els.pick) return;
  const w = ws();
  const select = h('select', { id: 'ws-select', 'data-key': 'ws-select', onchange: e => openWorkspace(e.target.value) },
    st.list.map(x => h('option', { value: x.id, selected: x.id === st.id, text: isWaiting(x) ? `${x.name} (waiting)` : isWide(x) ? `${x.name} (safeguard is on)` : x.exists ? x.name : `${x.name} (folder not found)` })));
  swap(els.pick,
    h('label', { class: 'sr-only', for: 'ws-select', text: 'Workspace' }),
    select,
    w ? h('div', { class: 'ws-mode' },
      h('span', { class: `ws-badge ${w.write ? 'write' : 'look'}` }, icon(w.write ? 'pencil' : 'eye', 15), h('span', { text: MODE_WORD[modeOf(w)] })),
      h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ws-mode', onclick: e => changeMode(e.currentTarget), text: 'Permissions' })) : null,
    h('div', { class: 'ws-pick-go' },
      h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-add', onclick: e => addFolder(e.currentTarget) }, label('plus', 'Add a folder', 15)),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-clone', onclick: e => cloneProject(e.currentTarget) }, label('download', 'Get a project from GitHub', 15)),
      w ? h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-more', 'aria-expanded': String(moreOpen), onclick: () => { moreOpen = !moreOpen; renderPicker(); } }, label(moreOpen ? 'up' : 'down', moreOpen ? 'Less' : 'More', 15)) : null),
    moreOpen && w ? h('div', { class: 'ws-pick-more' },
      h('p', { class: 'ws-where', title: w.path }, h('span', { class: 'ws-label', text: 'Folder: ' }), w.path),
      w.exists ? h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-show', onclick: e => showOutside(e.currentTarget, 'show') }, label('folder', 'Show in folder', 15)) : null,
      h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'ws-forget', onclick: e => forget(e.currentTarget) }, label('remove', 'Remove from this list', 15))) : null);
}

const MODES = [
  { mode: 'look', name: 'Atlas may only read here', sub: 'You can read every file. Nothing in the folder can be changed from here.', tag: 'Safest' },
  { mode: 'write', name: 'Atlas may edit here, and asks first', sub: 'You can edit and save files here. A model asks you before it changes a file or runs a command. A copy of the earlier version is kept each time.' },
  { mode: 'free', name: 'Atlas may work freely here', sub: 'A model changes files, runs commands and tests, and tries its work in a browser here without asking each time. Best for building an app.' },
];
/** What "work freely" means, said before it is chosen. */
const FREE = [
  'Commands run with reduced rights: they cannot change most files outside this folder. Where this PC cannot do that, Atlas still asks.',
  'A command can still read many of your files and use the internet, and models make mistakes. Choose this for a project folder, not for one with private papers.',
  'Atlas still asks before it opens a website, sends something through a service, or installs Chromium. Models on other PCs always ask.',
];
function modeOptions(get, set) {
  const box = h('div', { class: 'options ws-mode-options', role: 'radiogroup', 'aria-label': 'What Atlas may do in this folder' });
  const more = h('div', { class: 'ws-mode-more', role: 'status' });
  const draw = () => { swap(more, get() === 'free' ? FREE.map(t => h('p', { text: t })) : []); swap(box, MODES.map(m => h('button', { type: 'button', class: `option${get() === m.mode ? ' on' : ''}`, role: 'radio', 'aria-checked': get() === m.mode ? 'true' : 'false', 'data-key': 'mode-' + m.mode,
    onclick: () => { set(m.mode); draw(); } },
    h('span', { class: 'option-name' }, m.name, m.tag ? h('span', { class: 'tag', text: m.tag }) : null), h('span', { class: 'option-sub', text: m.sub })))); };
  draw();
  return h('div', {}, box, more);
}

async function changeMode(btn) {
  const w = ws(); if (!w) return;
  let mode = modeOf(w);
  const ok = await modal(done => [
    h('h2', { id: 'dialog-title', text: `What may Atlas do in "${w.name}"?` }),
    modeOptions(() => mode, v => { mode = v; }),
    h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }),
      h('button', { type: 'button', class: 'btn primary', onclick: () => done(true), text: 'Save this choice' })),
  ], { calm: true });
  if (!ok || mode === modeOf(w)) return;
  const write = mode !== 'look';
  await act(btn, async () => {
    await api(`${base()}`, { method: 'PATCH', body: { write, free: mode === 'free' } });
    toast(mode === 'free' ? 'Saved. Atlas may now work freely here.' : write ? 'Saved. Atlas may now edit here, and asks first.' : 'Saved. Atlas may now only read here.');
    await loadList();
    for (const t of st.tabs) if (t.editor) t.editor.setReadOnly(!write);
    renderSide(); renderViewer(); renderAskLog(); term.refresh();
  });
}

/** Outside Atlas: 'show' opens the computer's file window at this file, or at the workspace folder; 'open' opens a web page in the person's own browser. */
async function showOutside(btn, how, path = '') {
  await act(btn, async () => {
    const out = await api(`${base()}/${how}`, { method: 'POST', body: { path }, pinFor: how === 'open' ? `open ${nameOf(path)} in your browser` : 'show the folder' });
    if (!out.opened) toast(`Atlas could not open a window on this PC. It is here: ${out.path}`, true);
    else toast(how === 'open' ? 'Opened in your browser on this PC.' : 'The folder is open on this PC.');
  });
}

async function forget(btn) {
  const w = ws(); if (!w) return;
  if (!(await confirmBox(`Remove "${w.name}" from this list?`, ['The folder and everything in it stay exactly as they are on your PC.', 'You can add the folder again at any time.'], 'Remove from the list', false)) || !(await mayLeave())) return;
  await act(btn, async () => { await api(base(), { method: 'DELETE' }); st.tabs = []; toast(`"${w.name}" is off the list. The folder is still on your PC.`); st.id = ''; loaded = false; await loadList(); });
}

/** The on-screen folder chooser. Resolves { path, write } or null. */
export function chooseFolder({ title, intro, okLabel, askMode }) {
  return modal(done => {
    let mode = 'look', now = null, busy = false, chosen = false;
    // A folder made here is empty and made for work, so changes that are asked for first are suggested. What the person chose stays.
    const made = new Set(), modes = h('div');
    const drawModes = () => { if (askMode) swap(modes, modeOptions(() => mode, v => { mode = v; chosen = true; })); };
    drawModes();
    const crumbs = h('nav', { class: 'fc-crumbs', 'aria-label': 'Where you are' });
    const list = h('ul', { class: 'fc-list' });
    const why = h('p', { class: 'fc-why', role: 'status' });
    const go = h('button', { type: 'button', class: 'btn primary', 'data-key': 'fc-go', disabled: true, onclick: () => done({ path: now.path, write: mode !== 'look', free: mode === 'free' }) }, label('check', okLabel));
    // A new, empty folder inside the one that is open. The core says in words when it cannot be made.
    const newBtn = h('button', { type: 'button', class: 'btn small', 'data-key': 'fc-new', disabled: true }, label('plus', 'New folder', 15));
    const newHelp = h('span', { class: 'fc-new-help', id: 'fc-new-help' });
    const newBox = h('div', { class: 'fc-new-box', hidden: true });
    const closeNew = () => { newBox.hidden = true; swap(newBox); newBtn.hidden = false; };
    newBtn.addEventListener('click', () => {
      if (!now?.path) return;
      const input = h('input', { type: 'text', id: 'fc-new-name', 'data-key': 'fc-new-name', maxlength: 80, autocomplete: 'off', spellcheck: 'false', placeholder: 'For example: My project' });
      const err = h('p', { class: 'note bad', role: 'alert', hidden: true });
      const make = h('button', { type: 'button', class: 'btn primary small', 'data-key': 'fc-new-make' }, label('check', 'Make', 15));
      const cancel = h('button', { type: 'button', class: 'btn small', 'data-key': 'fc-new-cancel', onclick: () => { closeNew(); newBtn.focus(); } }, 'Cancel');
      const doMake = async () => {
        const name = input.value.trim();
        if (!name) { err.textContent = 'Type a name for the new folder first.'; err.hidden = false; input.focus(); return; }
        make.disabled = true;
        try {
          const now2 = await api('/api/folders', { method: 'POST', body: { path: now.path, name }, pinFor: `make the folder ${name}` });
          closeNew();
          toast(`Made the folder "${name}". You are in it now.`);
          made.add(now2.path);
          await open(now2.path);
          go.focus();
          return;
        } catch (e) { if (!e.cancelled) { err.textContent = e.message; err.hidden = false; } }
        make.disabled = false; input.focus();
      };
      make.addEventListener('click', doMake);
      input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); doMake(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeNew(); newBtn.focus(); }
      });
      swap(newBox, h('label', { for: 'fc-new-name', text: 'Name for the new folder' }), h('div', { class: 'fc-new-row' }, input, make, cancel),
        h('span', { class: 'hint', text: `It is made inside "${nameOf(now.path)}".` }), err);
      newBox.hidden = false; newBtn.hidden = true; input.focus();
    });
    const open = async path => {
      if (busy) return; busy = true;
      swap(list, h('li', {}, h('span', { class: 'working', text: 'Opening...' })));
      try { now = await api('/api/folders' + (path ? `?path=${q(path)}` : '')); } catch (e) { busy = false; if (e.cancelled) { done(null); return; } swap(list, h('li', {}, h('p', { class: 'note bad', text: e.message }))); return; }
      busy = false;
      const suits = made.has(now.path) ? 'write' : 'look';
      if (!chosen && mode !== suits) { mode = suits; drawModes(); }
      closeNew();
      newBtn.disabled = !now.path;
      newHelp.textContent = now.path ? '' : 'Open a folder first, then you can make a new one inside it.';
      // where you are, as steps you can press
      const parts = now.path ? now.path.split(/[\\/]/).filter(Boolean) : [];
      const sep = now.path.includes('\\') ? '\\' : '/';
      const steps = [{ name: 'Starting places', path: '' }];
      let acc = now.path.startsWith('/') ? '/' : '';
      parts.forEach((p, k) => { acc = k === 0 && !acc ? p + (sep === '\\' ? '\\' : '') : acc + (acc.endsWith(sep) ? '' : sep) + p; steps.push({ name: p, path: acc }); });
      swap(crumbs, steps.map((s2, k) => [k ? h('span', { class: 'fc-sep', 'aria-hidden': 'true' }, icon('right', 13)) : null,
        k === steps.length - 1 ? h('span', { class: 'fc-here', 'aria-current': 'true', text: s2.name }) : h('button', { type: 'button', class: 'fc-step', onclick: () => open(s2.path), text: s2.name })]));
      swap(list,
        now.path ? h('li', {}, h('button', { type: 'button', class: 'fc-row up', 'data-key': 'fc-up', onclick: () => open(now.parent || '') }, icon('up', 20), h('span', { text: 'Up one level' }))) : null,
        now.folders.map(f => h('li', {}, h('button', { type: 'button', class: 'fc-row', onclick: () => open(f.path) }, icon('folder', 22), h('span', { class: 'grow', text: f.name }), h('span', { class: 'fc-open' }, 'Open', icon('right', 14))))),
        now.path && !now.folders.length ? h('li', {}, h('p', { class: 'empty', text: 'There are no folders inside this one.' })) : null);
      const can = askMode ? !!now.canChoose : !!now.path;
      go.disabled = !can;
      why.textContent = !now.path ? 'Press a place in the list, then keep opening folders until you are in the one you want.'
        : can ? `You are in "${nameOf(now.path)}".` : (now.why || 'This folder cannot be chosen.');
      why.classList.toggle('no', !!now.path && !can);
      // Refused by the safeguard against whole drives and system folders, which can be lifted. Atlas's own data stays closed.
      if (now.path && !can && !/Atlas's own data/.test(now.why || '')) why.append(' ', liftButton('folders', 'Lift this safeguard for a while...', () => open(now.path)));
    };
    open('');
    return widen(h('div', { class: 'fc' },
      h('h2', { id: 'dialog-title', text: title }), intro ? h('p', { text: intro }) : null,
      h('div', { class: 'fc-top' }, crumbs, newBtn), newHelp, newBox, list, why,
      modes,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go)));
  }, { calm: true });
}

async function addFolder(btn) {
  const pick = await chooseFolder({ title: 'Add a folder', intro: 'Choose the folder Atlas may open. It cannot see anything outside it.', okLabel: 'Choose this folder', askMode: true });
  if (!pick) return;
  await act(btn, async () => {
    const w = await api('/api/workspaces', { method: 'POST', body: { path: pick.path, write: pick.write } });
    if (pick.free) await api(`/api/workspaces/${w.id}`, { method: 'PATCH', body: { free: true } });
    toast(`Added "${w.name}". ${pick.free ? 'Atlas may work freely here.' : pick.write ? 'Atlas may edit here, and asks first.' : 'Atlas may only read here.'}`);
    st.id = w.id; loaded = false; await loadList();
  });
}

let cloning = { url: '', into: '' };      // kept when it did not work, so nothing has to be typed again
async function cloneProject(btn) {
  const off = st.git && st.git.remoteAllowed === false;
  if (st.git && !st.git.installed) { await modal(done => [h('h2', { id: 'dialog-title', text: 'Git is needed for this' }), h('p', { text: st.git.message }), h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn primary', onclick: () => done(true), text: 'OK' }))], { calm: true }); return; }
  let { into } = cloning;
  const out = await modal(done => {
    const url = h('input', { id: 'clone-url', type: 'url', placeholder: 'https://github.com/name/project', value: cloning.url, autocomplete: 'off', spellcheck: 'false' });
    const where = h('span', { class: 'ws-into', title: into || null, text: into ? `Inside "${nameOf(into)}"` : 'No folder chosen yet' });
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const submit = h('button', { type: 'submit', class: 'btn primary', disabled: off }, label('download', 'Get the project'));
    const form = h('form', {},
      h('h2', { id: 'dialog-title', text: 'Get a project from GitHub' }),
      h('p', { text: 'Atlas copies the project into a new folder on this PC and adds it as a workspace.' }),
      off ? need('github', 'Atlas may not reach GitHub now.', { then: () => { submit.disabled = false; form.querySelector('.need')?.remove(); return loadGit(); } }) : null,
      h('div', { class: 'field' }, h('label', { for: 'clone-url', text: 'The address of the project' }), url),
      h('div', { class: 'field' }, h('label', { text: 'The folder to put it in' }),
        h('div', { class: 'row wrap' }, h('button', { type: 'button', class: 'btn', 'data-key': 'clone-where', onclick: async () => { const p = await chooseFolder({ title: 'Where should the project go?', okLabel: 'Put it in this folder' }); if (p) { into = p.path; where.textContent = `Inside "${nameOf(into)}"`; where.title = into; } } }, label('folder', 'Choose a folder')), where)),
      st.git?.signIn ? h('p', { class: 'hint', text: st.git.signIn }) : null,
      error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }),
        submit));
    form.addEventListener('submit', e => {
      e.preventDefault();
      const problem = !url.value.trim() ? 'Paste the address of the project first.' : !into ? 'Choose the folder to put it in.' : '';
      if (problem) { error.textContent = problem; error.hidden = false; (url.value.trim() ? form.querySelector('[data-key="clone-where"]') : url).focus(); return; }
      done({ url: url.value.trim(), into });
    });
    return form;
  }, { calm: true });
  if (!out) return;
  cloning = out;
  toast('Getting the project. This can take a minute...');
  await act(btn, async () => {
    const w = await api('/api/workspaces/clone', { method: 'POST', body: { url: out.url, into: out.into } });
    cloning = { url: '', into: '' };
    toast(`"${w.name}" is ready.`);
    st.id = w.id; loaded = false; await loadList();
  });
}

// ---------------- the file pane ----------------

/** Nothing is in this workspace yet. */
const isEmpty = () => st.tree.get('')?.entries.length === 0;
const SORT = 'atlas.ws.sort';
const sortBy = () => window.atlasKeep.get(SORT) || 'name';
/** quiet: nobody asked for it. A folder that is gone then just goes from the list. */
async function loadFolder(path, quiet) {
  const at = base(), here = st.tree, was = isEmpty();
  try { const out = await api(`${at}/tree?path=${q(path)}`); out.entries = sorted(shownOf(out.entries), sortBy()); here.set(path, out); if (here === st.tree) st.treeError = ''; }
  catch (e) { if (here !== st.tree) return; if (quiet) { if (path && e.status === 404) { st.tree.delete(path); st.open.delete(path); } return; } if (path === '') st.treeError = e.message; else toast(e.message, true); st.open.delete(path); }
  if (path === '' && here === st.tree && was !== isEmpty() && !curTab()) drawViewer();
}

function renderSide() {
  if (!els.side) return;
  renderSideTabs();
  if (st.side === 'changes') renderChanges(); else renderFiles();
}
function renderSideTabs() {
  const n = st.status?.repo ? st.status.files.length : 0;
  swap(els.sideTabs,
    h('button', { type: 'button', class: `tab${st.side === 'files' ? ' on' : ''}`, role: 'tab', 'aria-selected': st.side === 'files' ? 'true' : 'false', 'data-key': 'side-files', onclick: () => { st.side = 'files'; renderSide(); } }, label('folder', 'Files', 16)),
    h('button', { type: 'button', class: `tab${st.side === 'changes' ? ' on' : ''}`, role: 'tab', 'aria-selected': st.side === 'changes' ? 'true' : 'false', 'data-key': 'side-changes', onclick: () => { st.side = 'changes'; renderSide(); loadGit().then(renderSide); } },
      label('history', 'Changes', 16), n ? h('span', { class: 'ws-count', text: n, 'aria-label': plural(n, 'file') + ' changed' }) : null));
}

function renderFiles() {
  const w = ws();
  if (isWide(w)) {
    swap(els.side, h('div', { class: 'ws-waiting', role: 'status', 'data-key': 'ws-wide-shut' },
      icon('lock', 28),
      h('p', { class: 'ws-waiting-title', text: 'Closed by a safeguard' }),
      h('p', { text: w.why }),
      liftButton('folders', 'Lift this safeguard for a while...', () => loadList())));
    return;
  }
  if (isWaiting(w)) {
    swap(els.side, h('div', { class: 'ws-waiting', role: 'status', 'data-key': 'ws-waiting' },
      icon('hand', 28),
      h('p', { class: 'ws-waiting-title', text: 'Waiting for your permission' }),
      h('p', { text: waitingWords(w) })));
    return;
  }
  const top = st.tree.get('');
  const form = h('form', { class: 'ws-search', role: 'search', onsubmit: e => { e.preventDefault(); runSearch(form.querySelector('input').value); } },
    h('label', { class: 'sr-only', for: 'ws-q', text: 'Search in the files of this workspace' }),
    h('input', { id: 'ws-q', type: 'text', 'data-key': 'ws-q', placeholder: 'Search in the files', value: st.search?.q || '', autocomplete: 'off' }),
    h('button', { type: 'submit', class: 'btn small', 'data-key': 'ws-q-go' }, label('search', 'Search', 15)));
  // The search and the New buttons stay in sight at the top, and what can be done with the chosen file stays at the bottom.
  const tools = h('div', { class: 'ws-side-tools' }, form, st.search ? null : [newButtons(), orderLine()]);
  if (st.search) { swap(els.side, tools, searchResults()); return; }
  swap(els.side, tools,
    st.treeError ? h('p', { class: 'note bad', text: st.treeError }) : !top ? h('p', { class: 'working', text: 'Opening the folder...' })
      : top.entries.length ? h('ul', { class: 'ws-tree', role: 'tree', 'aria-multiselectable': canWrite() ? 'true' : null, 'aria-label': 'Files in this workspace' }, treeRows(''))
        : h('p', { class: 'empty', text: 'This folder is empty.' }),
    top?.more ? h('p', { class: 'hint', text: 'Only the first 3,000 are shown.' }) : null,
    h('div', { class: 'ws-side-foot' }, fileActions(), projectLinks(top && !st.treeError)));
}

function treeRows(path, chosen = new Set(picked().map(i => i.path))) {
  const node = st.tree.get(path);
  if (!node) return [h('li', { role: 'none' }, h('span', { class: 'working', text: 'Opening...' }))];
  if (!node.entries.length) return [h('li', { role: 'none', class: 'ws-none', text: 'Empty folder' })];
  return node.entries.map(e => {
    const open = e.dir && st.open.has(e.path);
    const on = chosen.has(e.path);
    const isCur = !e.dir && st.cur === 'file:' + e.path;
    const btn = h('button', { type: 'button', role: 'treeitem', class: `ws-row${e.quiet ? ' quiet' : ''}${on ? ' on' : ''}${on && chosen.size > 1 ? ' picked' : ''}${isCur ? ' cur' : ''}${desk.isCut(e.path) ? ' cut' : ''}`, draggable: canWrite() ? 'true' : null, 'data-key': 'tree:' + e.path, 'aria-expanded': e.dir ? String(open) : null, 'aria-selected': on ? 'true' : 'false',
      title: e.dir ? e.name : `${e.name}\n${size(e.size)}, changed ${when(e.changedAt)}`,
      onclick: ev => (canWrite() && (ev.shiftKey || ev.ctrlKey || ev.metaKey) ? pickRow(e.path, ev) : e.dir ? toggleFolder(e) : openFile(e.path)) },
      e.dir ? icon(open ? 'down' : 'right', 14, 'ws-chev') : h('span', { class: 'ws-chev' }),
      icon(e.dir ? 'folder' : e.kind === 'image' ? 'picture' : 'file', 17),
      h('span', { class: 'ws-name', text: e.name }),
      e.sensitive ? h('span', { class: 'ws-private', text: 'private' }) : null,
      e.link ? h('span', { class: 'ws-private', text: 'link' }) : null);
    return h('li', { role: 'none' }, btn, open ? h('ul', { class: 'ws-tree', role: 'group' }, treeRows(e.path, chosen)) : null);
  });
}

/** What is chosen in the list. Of several only what is in sight counts, so nothing is deleted that the person does not see. */
function picked() {
  if (!st.sel || st.many?.lead !== st.sel) return st.sel ? [st.sel] : [];
  const seen = new Set(rowsInSight(st.tree, st.open).map(r => r.path));
  return st.many.items.filter(i => seen.has(i.path));
}
function choose(items, from, lead) {
  st.sel = items.find(i => i.path === lead) ?? items.at(-1) ?? null;
  st.many = { items, from, lead: st.sel };
}
/** A click with Shift, Ctrl or Cmd chooses, and opens nothing. */
function pickRow(path, ev) {
  const from = st.many && (st.many.lead === st.sel) ? st.many.from : st.sel?.path;
  const now = pick(rowsInSight(st.tree, st.open), { items: picked(), from }, path, { add: ev.ctrlKey || ev.metaKey, range: ev.shiftKey });
  choose(now.items, now.from, path);
  if (!now.items.some(i => i.path === path)) st.many.out = path;      // taken out of the choice, and the keyboard stays on it
  renderFiles();
}

async function toggleFolder(e) {
  st.sel = { path: e.path, dir: true };
  if (st.open.has(e.path)) st.open.delete(e.path); else { st.open.add(e.path); renderFiles(); await loadFolder(e.path); }
  renderFiles();
}

/** Where a new file or folder goes: inside the chosen folder, or beside the chosen file. */
const newPlace = () => (st.sel ? (st.sel.dir ? st.sel.path : dirOf(st.sel.path)) : '');

/** Open files and folders go along when something gets another name or place. Text that is not saved stays. */
function followed(from, to) {
  const id = st.id, moved = p => movedPath(p, from, to);
  for (const t of st.tabs) {
    if (t.type !== 'file' || moved(t.path) === t.path) continue;
    const path = moved(t.path), key = 'file:' + path;
    if (st.cur === t.key) st.cur = key; if (st.other === t.key) st.other = key;
    Object.assign(t, { key, path, title: nameOf(path), live: null, info: { ...t.info, path, name: nameOf(path), ...(t.info.raw ? { raw: `${base()}/raw?path=${q(path)}` } : {}) } });
    // Another ending can make it another kind of file.
    api(`${base()}/file?path=${q(path)}`, { noPin: true }).then(info => {
      if (id !== st.id || t.path !== path || !st.tabs.includes(t)) return;
      if (!t.dirty) setText(t, info); else if (info.kind === 'text') t.info = info;
      renderTabs(); if (onScreen(t)) renderViewer();
    }, () => {});
  }
  st.closed = st.closed.map(moved);
  const open = [...st.open].map(moved); st.open.clear(); for (const p of open) st.open.add(p);
  for (const p of [...st.tree.keys()]) if (p && moved(p) !== p) st.tree.delete(p);
}
/** Shows things that were just made or moved, chosen in the list. dirs: the folders to read again. */
async function showThere(items, dirs) {
  const id = st.id, here = new Set(items.map(i => dirOf(i.path)));
  for (const dir of here) for (let d = dir; d; d = dirOf(d)) st.open.add(d);
  await Promise.all([...new Set([...dirs, ...here, ...[...st.open].filter(p => !st.tree.has(p))])].map(dir => loadFolder(dir, true)));
  if (id !== st.id) return;
  if (items.length) choose(items, items[0].path, items[0].path);
  renderSide(); renderTabs(); renderViewer();
  loadGit().then(() => renderSide());
}
/** What was deleted goes from the tabs and the list. */
function forgetGone(gone) {
  for (const t of st.tabs) if (t.type === 'file' && goneWith(gone, t.path)) drafts.drop(t);
  st.tabs = st.tabs.filter(t => t.type === 'proposal' || !t.path || !goneWith(gone, t.path));
  if (!st.tabs.some(t => t.key === st.cur)) st.cur = (st.tabs.find(t => t.key === st.other) ?? st.tabs[0])?.key || '';
  for (const p of [...st.tree.keys()]) if (p && goneWith(gone, p)) st.tree.delete(p);
  for (const p of [...st.open]) if (p && goneWith(gone, p)) st.open.delete(p);
  if (st.sel && goneWith(gone, st.sel.path)) st.sel = null;
}
/** The menu of a file, cut and paste, dragging, and files from outside (ws-files.js). */
const desk = fileDesk({ id: () => st.id, base, write: canWrite, folder: () => ws().path, here: () => inView() && st.side === 'files' && !st.search,
  row: path => rowsInSight(st.tree, st.open).find(r => r.path === path), picked, choose: items => { choose(items, items[0].path, items[0].path); renderFiles(); },
  // What was just copied is still chosen: then it goes beside it and not into it.
  place: items => (st.sel?.dir && items.some(i => i.path === st.sel.path) ? dirOf(st.sel.path) : newPlace()),
  followed, gone: forgetGone, lost: items => unsavedIn(items), there: showThere, open: path => openFile(path), beside: path => openFile(path, 0, true), toggle: row => toggleFolder(row),
  rename: row => renameItem(null, row), remove: items => (items.length === 1 ? deleteItem(null, items[0]) : deleteItems(null, items)), make: (dir, folder) => newItem(null, dir, folder), show: (path, how) => showOutside(null, how, path) });
/** Text that is not saved yet, kept for after a crash (ws-drafts.js). */
const drafts = draftDesk({ base, changed: tab => { if (onScreen(tab)) renderViewer(); }, use: (tab, text) => {
  tab.mode = 'edit'; if (tab.editor) tab.editor.setValue(text); else tab.draft = text;
  renderViewer(); markDirty(tab);
} });

function newButtons() {
  if (!canWrite()) return null;
  const where = newPlace(), tip = where ? `Goes inside "${nameOf(where)}"` : 'Goes in the top folder. Choose a folder first to put it inside that one.';
  return h('div', { class: 'ws-actions-grid' },
    h('button', { type: 'button', class: 'btn small', 'data-key': 'f-new', title: tip, onclick: e => newItem(e.currentTarget, where, false) }, label('plus', 'New file', 15)),
    h('button', { type: 'button', class: 'btn small', 'data-key': 'f-newdir', title: tip, onclick: e => newItem(e.currentTarget, where, true) }, label('folder', 'New folder', 15)));
}

/** The order of the list, and a look at the folder as it is now. */
function orderLine() {
  const order = h('select', { 'data-key': 'f-sort', 'aria-label': 'Order of the files', onchange: e => {
    window.atlasKeep.set(SORT, e.target.value);
    for (const node of st.tree.values()) node.entries = sorted(node.entries, sortBy());
    renderFiles();
  } }, [['name', 'By name'], ['date', 'Newest first'], ['kind', 'By kind']].map(([v, text]) => h('option', { value: v, selected: v === sortBy(), text })));
  return h('div', { class: 'ws-order' }, order, canWrite() ? h('button', { type: 'button', class: 'ws-foot-link ws-add-files', 'data-key': 'f-add', title: 'You can also drag files onto the list.', onclick: () => desk.choose(newPlace()) }, icon('download', 15), h('span', { text: 'Add files' })) : null, h('button', { type: 'button', class: 'ws-again', 'data-key': 'f-refresh', title: 'Look at the folder again', 'aria-label': 'Look at the folder again', onclick: e => act(e.currentTarget, async () => {
    for (const dir of [...st.tree.keys()]) await loadFolder(dir, dir !== '');
    lookAtDisk(0); await loadGit(); renderSide();
  }) }, icon('refresh', 16)));
}

/** The keys in the list of files, as in a window of files: the arrows choose, and Enter opens. */
function treeKeys(e) {
  const btn = e.target.closest?.('.ws-row[data-key^="tree:"]');
  if (!btn || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || st.side !== 'files') return;
  const list = rowsInSight(st.tree, st.open), at = list.findIndex(r => r.path === btn.dataset.key.slice(5)), row = list[at]; if (!row) return;
  const open = row.dir && st.open.has(row.path), ahead = getComputedStyle(els.side).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight', key = e.key === ahead ? 'in' : /^Arrow(?:Left|Right)$/.test(e.key) ? 'out' : e.key;
  if (key === 'F2') { if (!canWrite()) return; e.preventDefault(); choose([row], row.path, row.path); renderFiles(); els.side.querySelector('[data-key="f-rename"]')?.click(); return; }
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: list.length - 1, in: open ? at + 1 : at, out: list.findIndex(r => r.path === dirOf(row.path)) }[key];
  if (to === undefined) return;
  e.preventDefault();
  if ((key === 'in' && row.dir && !open) || (key === 'out' && open)) { if (!e.repeat) toggleFolder(row); return; }
  const next = list[to]; if (!next || (key === 'in' && !row.dir)) return;
  els.side.querySelector(`[data-key="${CSS.escape('tree:' + next.path)}"]`)?.focus({ preventScroll: true });
  if (e.shiftKey && canWrite()) pickRow(next.path, { shiftKey: true }); else { choose([next], next.path, next.path); renderFiles(); }
  document.activeElement?.scrollIntoView?.({ block: 'nearest' });
}

function fileActions() {
  if (!canWrite()) return h('p', { class: 'ws-foot-note' }, icon('eye', 16), h('span', { text: 'Atlas may only read here. To change files, press Permissions above.' }));
  const all = picked(), sel = all.length === 1 ? all[0] : null;
  if (!all.length) return null;
  return h('div', { class: 'ws-actions' },
    sel ? h('p', { class: 'ws-actions-where', title: sel.path, text: `Selected: ${nameOf(sel.path)}` }) : h('p', { class: 'ws-actions-where', role: 'status', text: `Selected: ${plural(all.length, 'item')}` }),
    h('div', { class: 'ws-actions-grid' },
      sel ? h('button', { type: 'button', class: 'btn small', 'data-key': 'f-rename', onclick: e => renameItem(e.currentTarget, sel) }, label('pencil', 'Rename', 15)) : null,
      h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'f-delete', onclick: e => (sel ? deleteItem(e.currentTarget, sel) : deleteItems(e.currentTarget, all)) }, label('remove', 'Delete', 15))));
}

/** What belongs to the whole project, small, under the list. */
function projectLinks(map) {
  const b = (key, text, title, run, more) => h('button', { type: 'button', class: 'ws-foot-link', 'data-key': key, title, onclick: run }, h('span', { text }), more);
  return h('div', { class: 'ws-foot-links' },
    b('f-notes', 'Project notes', 'What Atlas reads about this project before every task', e => openNotes(e.currentTarget)),
    canWrite() ? b('f-kept', 'Older copies of files', 'Copies from before files were changed or deleted', () => keptVersions()) : null,
    canWrite() ? b('f-learned', 'What Atlas learned', 'What Atlas learned', () => learned(), toLook() ? h('span', { class: 'ws-learn-new', text: `${toLook()} new` }) : null) : null,
    map ? mapCard() : null);
}

// ---- the project's notes (ws-notes.js)

const notesNow = () => notesFile(st.tree.get('')?.entries);
/** The line over the open file, when that is a file for notes. */
function sayNotes() {
  const t = curTab(), text = t?.type === 'file' && t.info.kind === 'text';
  els.notes?.say(text ? { path: t.path, used: notesNow(), text: t.editor ? t.editor.value() : t.draft ?? t.saved, write: canWrite(), crlf: t.info.lineEnding === 'crlf' } : null);
}

/** Opens the notes that Atlas reads, or helps to begin them. */
async function openNotes(btn) {
  const id = st.id;
  await loadFolder('');
  if (id !== st.id) return;
  if (!st.tree.has('') || st.treeError) { toast(st.treeError || 'The folder could not be opened.', true); return; }
  if (!notesNow()) {
    if (!(await beginNotes(canWrite())) || id !== st.id) return;
    await act(btn, async () => { await api(`${base()}/file`, { method: 'POST', body: { path: NEW, text: '', create: true }, pinFor: 'make the project notes' }); await refreshFolder(''); });
  }
  const path = notesNow(); if (!path || id !== st.id) return;
  if (cols.askWide) setCols({ askWide: false });
  await openFile(path);
  const tab = curTab();
  // With nothing in it there is nothing to read, only to write.
  if (tab?.path === path && canWrite() && tab.mode !== 'edit' && !(tab.editor?.value() ?? tab.saved ?? '').trim()) { tab.mode = 'edit'; renderViewer(); }
  if (tab?.mode === 'edit') tab.editor?.focus({ preventScroll: true });
}

/** stem: only the name without its ending is chosen, for giving another name to what is there. Else all of it, so that typing replaces the ending too. */
function askName(title, intro, start, okLabel, slashes = false, stem = false) {
  return modal(done => {
    const input = h('input', { id: 'ws-name', type: 'text', value: start || '', autocomplete: 'off', spellcheck: 'false', maxlength: 200 });
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const form = h('form', {}, h('h2', { id: 'dialog-title', text: title }), intro ? h('p', { text: intro }) : null,
      h('div', { class: 'field' }, h('label', { for: 'ws-name', text: 'Name' }), input), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), h('button', { type: 'submit', class: 'btn primary', text: okLabel })));
    form.addEventListener('submit', e => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) { error.textContent = 'Type a name first.'; error.hidden = false; return; }
      if (!slashes && /[\\/]/.test(v)) { error.textContent = 'A name cannot have a slash in it.'; error.hidden = false; return; }
      done(v);
    });
    queueMicrotask(() => { input.focus(); const dot = input.value.lastIndexOf('.'); input.setSelectionRange(0, stem && dot > 0 ? dot : input.value.length); });
    return form;
  }, { calm: true });
}

async function refreshFolder(dir) { await loadFolder(dir); if (dir) st.open.add(dir); renderFiles(); loadGit().then(() => renderSide()); }

async function newItem(btn, dir, folder) {
  const typed = await askName(folder ? 'New folder' : 'New file', dir ? `It will be made inside "${nameOf(dir)}".` : 'It will be made in the top folder of this workspace.', folder ? '' : 'notes.md', folder ? 'Make the folder' : 'Make the file');
  if (!typed) return;
  const name = folder ? typed : newName(typed);
  await act(btn, async () => {
    const path = join(dir, name);
    if (folder) await api(`${base()}/folder`, { method: 'POST', body: { path } });
    else await api(`${base()}/file`, { method: 'POST', body: { path, text: '', create: true } });
    st.sel = { path, dir: folder };
    await refreshFolder(dir);
    if (folder) return;
    // There is nothing in it to read yet, only to write.
    await openFile(path);
    const tab = curTab(); if (tab?.path !== path || tab.info.kind !== 'text') return;
    if (tab.mode !== 'edit') { tab.mode = 'edit'; renderViewer(); }
    setTimeout(() => { if (curTab() === tab) tab.editor.focus(); });      // after the button has taken the keyboard back
  });
}

async function renameItem(btn, sel) {
  const name = await askName(`Rename "${nameOf(sel.path)}"`, '', nameOf(sel.path), 'Rename', false, !sel.dir);
  if (!name || name === nameOf(sel.path)) return;
  await act(btn, async () => {
    const to = join(dirOf(sel.path), name);
    await api(`${base()}/rename`, { method: 'POST', body: { from: sel.path, to } });
    followed(sel.path, to);
    await showThere([{ path: to, dir: sel.dir }], [dirOf(sel.path)]);
  });
}

/** Open files with unsaved text that go when these are deleted. The copy that is kept has only what was saved. */
const unsavedIn = items => st.tabs.filter(t => t.type === 'file' && t.dirty && goneWith(items, t.path));
function unsavedWords(items) {
  const lost = unsavedIn(items);
  return lost.length ? [h('p', { class: 'note warn' }, icon('warn', 17), h('span', { text: `Not saved yet, and lost for good when you delete: ${lost.map(t => t.title).join(', ')}.` }))] : [];
}

async function deleteItem(btn, sel) {
  if (!(await confirmBox(`Delete "${nameOf(sel.path)}"?`, [sel.dir ? 'The folder and everything in it will be deleted.' : 'The file will be deleted.', ...unsavedWords([sel]), 'A copy is kept so you can put it back. Look under "Older copies of files".'], 'Delete it'))) return;
  await act(btn, async () => {
    await api(`${base()}/delete`, { method: 'POST', body: { path: sel.path } });
    forgetGone([sel]); st.sel = null;
    toast(`Deleted "${nameOf(sel.path)}". A copy is kept.`);
    await refreshFolder(dirOf(sel.path));
    renderTabs(); renderViewer();
  });
}

/** Several at once: one question for all of them, then each is deleted the way a single one is, with a copy kept. */
async function deleteItems(btn, items) {
  const id = st.id, at = base(), lead = st.sel, most = 8;
  if (!(await confirmBox(`Delete ${plural(items.length, 'item')}?`, [
    h('ul', { class: 'ws-doomed', translate: 'no' }, items.slice(0, most).map(i => h('li', { text: i.path }))),
    items.length > most ? `and ${num(items.length - most)} more` : [],
    items.some(i => i.dir) ? 'Folders are deleted with everything in them.' : [],
    unsavedWords(items),
    'A copy of each is kept so you can put them back. Look under "Older copies of files".'].flat(), 'Delete them')) || id !== st.id) return;
  await act(btn, async () => {
    const gone = []; let first = null;
    for (const i of outermost(items)) {
      try { await api(`${at}/delete`, { method: 'POST', body: { path: i.path } }); gone.push(i); } catch (e) {
        first ??= { path: i.path, why: e.message };
        if (e.cancelled || !e.status) break;      // no PIN, or Atlas does not answer: the others would fail the same way
      }
    }
    const left = items.filter(i => !goneWith(gone, i.path)), done = items.length - left.length;
    toast([done ? `Deleted ${plural(done, 'item')}. A copy of each is kept.` : '', first ? `"${nameOf(first.path)}" was not deleted: ${first.why}` : ''].filter(Boolean).join(' '), !!first);
    if (id !== st.id || !gone.length) return;
    const same = st.sel === lead; forgetGone(gone);
    // What could not be deleted stays chosen, unless something else was chosen meanwhile.
    if (same) choose(left, left[0]?.path);
    await Promise.all([...new Set(gone.map(i => dirOf(i.path)))].map(loadFolder));
    if (id !== st.id) return;
    renderSide(); renderTabs(); renderViewer();
    loadGit().then(() => renderSide());
  });
}

async function keptVersions() {
  let list;
  try { list = await api(`${base()}/kept`); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
  const put = await keptWindow(list, { base: base(), write: canWrite() });
  if (!put) return;
  const at = [{ path: put.path, dir: put.dir }], lost = unsavedIn(at), id = st.id;
  if (lost.length && (!(await confirmBox(`Put back "${nameOf(put.path)}"?`, `Your changes to these files have not been saved. They will be lost: ${lost.map(t => t.title).join(', ')}.`, 'Put back')) || id !== st.id)) return;
  await act(null, async () => {
    const out = await api(`${base()}/restore`, { method: 'POST', body: { kept: put.id } });
    toast(`Put back "${out.path}".`);
    st.tree.delete(dirOf(out.path));
    await refreshFolder(dirOf(out.path));
    for (const t of st.tabs.filter(x => x.type === 'file' && goneWith([{ path: out.path, dir: put.dir }], x.path))) await reloadTab(t, !!put.dir, lost.includes(t));
  });
}

// ---------------- search ----------------

async function runSearch(text) {
  const qy = text.trim();
  if (!qy) { st.search = null; renderFiles(); return; }
  const mine = st.search = { q: qy, busy: true };
  renderFiles();
  try { mine.res = await api(`${base()}/search?q=${q(qy)}`); } catch (e) { mine.error = e.message; }
  mine.busy = false;
  if (st.search === mine && st.side === 'files') renderFiles();      // not when the person went back or searched for something else
}

function searchResults() {
  const sr = st.search;
  const back = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ws-q-back', onclick: () => { st.search = null; renderFiles(); } }, label('up', 'Back to the files', 15));
  if (sr.busy) return h('div', { class: 'ws-results' }, back, h('p', { class: 'working', text: 'Searching...' }));
  if (sr.error) return h('div', { class: 'ws-results' }, back, h('p', { class: 'note bad', text: sr.error }));
  const by = new Map();
  for (const hit of sr.res.hits) { if (!by.has(hit.path)) by.set(hit.path, []); by.get(hit.path).push(hit); }
  const nameOnly = sr.res.names.filter(n => !by.has(n));
  const total = sr.res.hits.length;
  return h('div', { class: 'ws-results' }, back,
    h('p', { class: 'ws-results-sum', role: 'status', text: total || nameOnly.length ? `"${sr.q}": ${plural(total, 'line')} in ${plural(by.size, 'file')}${sr.res.complete ? '' : '. The search stopped early, so there may be more.'}` : `Nothing found for "${sr.q}".` }),
    nameOnly.length ? h('div', { class: 'ws-hit-file' }, h('div', { class: 'ws-hit-head', text: 'Files with this in their name' }),
      h('ul', {}, nameOnly.map(n => h('li', {}, h('button', { type: 'button', class: 'ws-hit', onclick: () => openFile(n) }, icon('file', 15), h('span', { text: n })))))) : null,
    [...by].map(([path, hits]) => h('div', { class: 'ws-hit-file' },
      h('div', { class: 'ws-hit-head' }, icon('file', 15), h('span', { text: path })),
      h('ul', {}, hits.slice(0, 20).map(hit => h('li', {}, h('button', { type: 'button', class: 'ws-hit', onclick: () => openFile(path, hit.line) },
        h('span', { class: 'ws-hit-n', text: `Line ${hit.line}` }), h('span', { class: 'ws-hit-t', text: hit.text })))),
        hits.length > 20 ? h('li', { class: 'ws-none', text: `and ${hits.length - 20} more in this file` }) : null))));
}

// ---------------- open files ----------------

const curTab = () => st.tabs.find(t => t.key === st.cur) || null;

/** aside: in the other side of the middle, next to what is open. */
async function openFile(path, line, aside) {
  st.sel = { path, dir: false };
  let tab = st.tabs.find(t => t.key === 'file:' + path);
  if (!tab) {
    const id = st.id; let info;
    try { info = await api(`${base()}/file?path=${q(path)}`); } catch (e) { if (!e.cancelled && id === st.id) toast(e.message, true); return; }
    if (id !== st.id) return;      // another workspace is on the screen now
    tab = { key: 'file:' + path, type: 'file', path: info.path, title: info.name, info, dirty: false };
    setText(tab, info);
    if (!st.tabs.some(t => t.key === tab.key)) { st.tabs.push(tab); drafts.look(tab); } else tab = st.tabs.find(t => t.key === tab.key);
  }
  if (aside) beside(tab);
  st.cur = tab.key;
  if (line && tab.info.kind === 'text') tab.mode = 'edit';
  renderTabs(); renderViewer();
  if (st.side === 'files' && !st.search) renderFiles();
  if (line && tab.editor) requestAnimationFrame(() => tab.editor.goTo(line));
  intoSight();
}

function setText(tab, info) {
  drafts.drop(tab);
  tab.info = info; tab.dirty = false;
  if (info.kind !== 'text') return;
  tab.saved = info.text.replace(/\r\n/g, '\n');
  tab.changedAt = info.changedAt; tab.draft = undefined;
  // The same file read again: the place in it stays.
  if (tab.editor && tab.readAs === info.language) { tab.editor.renew(tab.saved); return; }
  tab.readAs = info.language;
  tab.mode ||= info.language === 'markdown' || isPage(info.path) ? 'preview' : 'edit';
  tab.editor = null; tab.draft = undefined; tab.finding = false;
}

/** Opens a web page and runs it, also when its code is what was shown last. */
async function openPreview(path) {
  await openFile(path);
  const tab = curTab();
  if (tab?.path === path && tab.mode !== 'preview') { keepDraft(tab); tab.mode = 'preview'; renderViewer(); }
}

/** mayGo: the file may be gone now, and then its tab goes too. over: the person agreed that what is not saved goes. */
async function reloadTab(tab, mayGo, over) {
  try { const info = await api(`${base()}/file?path=${q(tab.path)}`); if (tab.dirty && !over) return; setText(tab, info); } catch (e) { if (mayGo && e.status === 404) await closeTab(tab); else toast(e.message, true); return; }
  renderTabs(); if (onScreen(tab)) renderViewer();
}

async function closeTab(tab) {
  if (tab.dirty && !(await confirmBox(`Close "${tab.title}" without saving?`, 'Your changes to this file have not been saved. They will be lost.', 'Close without saving'))) return;
  dropTabs([tab]);
}
/** Several at once, with one question for all that is not saved. */
async function closeTabs(tabs) {
  const lost = tabs.filter(t => t.dirty);
  if (lost.length === 1 && tabs.length === 1) return closeTab(lost[0]);
  if (lost.length && !(await confirmBox('Close without saving?', `Your changes to these files have not been saved. They will be lost: ${lost.map(t => t.title).join(', ')}.`, 'Close without saving'))) return;
  dropTabs(tabs);
}
function dropTabs(tabs) {
  const gone = new Set(tabs.filter(t => st.tabs.includes(t))); if (!gone.size) return;      // pressed twice: it is closed already
  const k = st.tabs.findIndex(t => t.key === st.cur), left = st.tabs.filter(t => !gone.has(t));
  for (const t of gone) drafts.drop(t);
  // With two side by side the other one stays. Else the one beside it comes to the front, the next before the one before.
  const stays = st.other && st.tabs.find(t => t.key === st.other);
  if (gone.has(st.tabs[k]) && stays && !gone.has(stays)) st.cur = stays.key;
  else if (gone.has(st.tabs[k])) st.cur = (st.tabs.slice(k).find(t => !gone.has(t)) ?? st.tabs.slice(0, k).findLast(t => !gone.has(t)))?.key || '';
  const paths = [...gone].filter(t => t.type === 'file').map(t => t.path);
  st.closed = [...st.closed.filter(p => !paths.includes(p)), ...paths].slice(-30);
  st.tabs = left;
  renderTabs(); renderViewer();
  if (st.side === 'files' && !st.search) renderFiles();
}
async function openLastClosed() {
  while (st.closed.length) { const path = st.closed.pop(); if (!st.tabs.some(t => t.key === 'file:' + path)) { await openFile(path); return; } }
}
/** The next tab, or the one before, and from the last to the first. */
function nextTab(step) {
  const n = st.tabs.length, k = st.tabs.findIndex(t => t.key === st.cur); if (n < 2) return;
  toTab(st.tabs[(k + step + n) % n]);
  const text = openText();
  if (text) text.editor.focus(); else els.tabs.querySelector('.on .ws-tab-name')?.focus({ preventScroll: true });
}
/** Is this one in sight, in either of the two sides? */
const onScreen = tab => !!tab && (tab.key === st.cur || tab.key === st.other);
/** Puts a tab in the other side. What is open now stays in its own. */
function beside(tab) {
  settle();
  const now = curTab(); if (!now || tab.key === st.other) { st.cur = tab.key; return; }
  // The one that is open now goes to the side, and the one next to it takes its place.
  const k = st.tabs.indexOf(tab), stays = tab === now ? (st.other ? null : st.tabs[k + 1] ?? st.tabs[k - 1]) : now; if (!stays) return;
  st.other = stays.key; st.cur = tab.key; useSide(1 - inUse);
}
const toSide = tab => { beside(tab); renderTabs(); renderViewer(); };
function toTab(t) { st.cur = t.key; renderTabs(); renderViewer(); if (st.side === 'files' && !st.search) renderFiles(); }
const tabMenu = (e, t) => openMenu(e, [
  { text: 'Close', keys: 'Ctrl+W', run: () => closeTab(t) },
  { text: 'Close others', off: st.tabs.length < 2, run: () => closeTabs(st.tabs.filter(x => x !== t)) },
  { text: 'Close all', run: () => closeTabs([...st.tabs]) },
  { text: 'Open the last closed file', keys: 'Ctrl+Shift+T', off: !st.closed.length, run: () => openLastClosed() },
  '-',
  { text: 'Open to the side', off: onScreen(t) && (!!st.other || st.tabs.length < 2), run: () => toSide(t) },
  t.type === 'file' && { text: 'Copy the path', run: () => desk.copyPath([t]) },
  t.type === 'file' && { text: 'Show in folder', run: () => showOutside(null, 'show', t.path) },
  t.type === 'file' && isPage(t.path) && { text: 'Open in your browser', run: () => showOutside(null, 'open', t.path) },
], t.title);

function renderTabs() {
  if (!els.tabs) return;
  settle(); renderTools();
  const along = els.tabs.scrollLeft;
  // Two buttons side by side, because a button cannot stand in a button: the name shows the file, the cross closes it. The middle button
  // closes a tab, and so does Delete on it. The first would otherwise begin to scroll.
  swap(els.tabs, st.tabs.map(t => h('div', { class: `ws-tab${t.key === st.cur ? ' on' : t.key === st.other ? ' beside' : ''}`, 'data-tab': t.key, draggable: 'true', role: 'presentation', title: t.path || null, oncontextmenu: e => tabMenu(e, t), onmousedown: e => { if (e.button === 1) e.preventDefault(); }, onauxclick: e => { if (e.button === 1) { e.preventDefault(); closeTab(t); } } },
    h('button', { type: 'button', role: 'tab', class: 'ws-tab-name', 'aria-selected': t.key === st.cur ? 'true' : 'false', 'data-key': 'tab:' + t.key,
      onclick: () => toTab(t),
      onkeydown: e => { if (e.key === 'Delete' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) { e.preventDefault(); closeTab(t).then(() => { if (document.activeElement === document.body) els.tabs.querySelector('.on .ws-tab-name')?.focus(); }); } } },
      icon(t.type === 'file' ? (t.info.kind === 'image' ? 'picture' : 'file') : t.type === 'tests' ? 'check' : t.type === 'pictures' ? 'picture' : 'history', 15),
      h('span', { text: t.title }),
      t.dirty ? [h('span', { class: 'ws-dot', 'aria-hidden': 'true' }), h('span', { class: 'sr-only', text: ' (not saved)' })] : null),
    h('button', { type: 'button', class: 'ws-tab-x', tabindex: -1, 'data-key': 'tab-x:' + t.key, 'aria-label': 'Close this tab', title: 'Close this tab', onclick: () => closeTab(t) }, icon('cross', 14)))));
  els.tabs.hidden = !st.tabs.length; els.tabs.scrollLeft = along;
  // With many tabs, the one that was just opened may stand outside the strip.
  if (tabSeen === st.cur) return;
  tabSeen = st.cur;
  const on = els.tabs.querySelector('.on')?.getBoundingClientRect(), strip = els.tabs.getBoundingClientRect();
  if (on && on.left < strip.left) els.tabs.scrollLeft -= strip.left - on.left; else if (on && on.right > strip.right) els.tabs.scrollLeft += on.right - strip.right;
}
let tabSeen = '';

function markDirty(tab) {
  const bar = panes.find(p => p.tab === tab)?.bar;
  const dirty = tab.editor ? tab.editor.value() !== tab.saved : false;
  const same = dirty === tab.dirty; tab.dirty = dirty;
  drafts.note(tab); if (same) return;
  renderTabs();
  const flag = bar?.querySelector('.ws-unsaved'); if (flag) flag.hidden = !dirty;
  const save = bar?.querySelector('[data-key="ws-save"]'); if (save) save.disabled = !dirty;
}

// ---- one file, or two side by side. els.bar and els.view are always those of the side that is in use, and st.cur is the file in it.

const panes = [];
let inUse = 0;
const pairOpen = () => !!st.other;

function makeSides() {
  panes.length = 0; st.other = '';
  for (let i = 0; i < 2; i++) {
    const p = { tab: null, notes: null, bar: h('div', { class: 'ws-bar' }), view: h('div', { class: 'ws-view' }) };
    p.el = h('div', { class: 'ws-pane' }, p.bar, p.view);
    const use = () => { if (pairOpen() && panes.indexOf(p) !== inUse) takeSide(); };
    p.el.addEventListener('pointerdown', use, true); p.el.addEventListener('focusin', use);
    panes.push(p);
  }
  splits.pair = splitter({ key: 'ws-pair', label: 'Width of the file on the left', start: () => (els.sides.clientWidth - HANDLE) / 2,
    limits: () => [PANE_MIN, Math.max(PANE_MIN, els.sides.clientWidth - PANE_MIN - HANDLE)], set: px => els.sides.style.setProperty('--ws-pair', px + 'px') });
  els.sides = h('div', { class: 'ws-sides' }, panes[0].el, splits.pair.el, panes[1].el);
  new ResizeObserver(() => { if (pairOpen()) splits.pair.apply(); }).observe(els.sides);
  useSide(0);
}
const PANE_MIN = 220;
// A click on a web page that runs in the other side is only seen here as the keyboard going there.
window.addEventListener('blur', () => { if (pairOpen() && panes[1 - inUse].el.contains(document.activeElement)) takeSide(); });
function useSide(n) { inUse = n; els.bar = panes[n].bar; els.view = panes[n].view; els.notes = panes[n].notes; panes.forEach((p, i) => p.el.classList.toggle('in-use', i === n)); }
/** The person went to the other side: what is open there is the open file now. Nothing in the two is drawn again. */
function takeSide() {
  [st.cur, st.other] = [st.other, st.cur]; useSide(1 - inUse);
  renderTabs(); renderAskForm(); if (st.side === 'files' && !st.search) renderFiles();
}
/** A file shows in one side only, and a side without a file closes. */
function settle() {
  if (!panes.length) return;
  const has = key => st.tabs.some(t => t.key === key);
  if (st.other && !has(st.other)) st.other = '';
  if (st.other && (st.cur === st.other || !has(st.cur))) {      // what is in the other side was opened, or stays alone
    const was = panes[inUse].tab;
    st.cur = st.other; st.other = was && st.tabs.includes(was) && was.key !== st.cur ? was.key : ''; useSide(1 - inUse);
  }
  if (!st.other && inUse === 1) { panes.reverse(); els.sides.append(splits.pair.el, panes[1].el); useSide(0); }      // one that is alone is the first
}
function shutSide(pane) { if (pane === panes[inUse]) { st.cur = st.other; useSide(1 - inUse); } st.other = ''; renderTabs(); renderViewer(); if (st.side === 'files' && !st.search) renderFiles(); }

/** The middle, and the note under "Ask Atlas" that follows the open file. */
function renderViewer() {
  tipSoon();
  if (!panes.length) return;
  settle();
  const two = pairOpen(), now = [st.cur, st.other];
  els.sides.classList.toggle('two', two); panes[inUse].el.hidden = false; panes[1 - inUse].el.hidden = !two;
  if (two) {
    [st.other, st.cur] = now; useSide(1 - inUse); drawSide(); [st.cur, st.other] = now; useSide(1 - inUse);
  } else { const p = panes[1 - inUse]; p.tab = null; p.notes = null; swap(p.bar); swap(p.view); }
  drawSide();
  if (two) splits.pair.apply();
  renderAskForm();
}
function drawSide() {
  // A preview or a comparison is made anew each time: the place in it stays, also when another tab was looked at.
  const pane = panes[inUse], page = () => els.view.querySelector('.ws-preview, .df-wrap, .wi-tests'), was = page();
  if (was && pane.tab) pane.tab.scrolled = was.scrollTop;
  els.bar.classList.toggle('one-row', curTab()?.type === 'file');
  drawViewer(); pane.tab = curTab(); pane.notes = els.notes;
  if (pairOpen()) els.bar.append(h('button', { type: 'button', class: 'ws-tab-x ws-side-x', 'data-key': 'ws-side-x', title: 'Show one file', 'aria-label': 'Show one file', onclick: () => shutSide(pane) }, icon('cross', 15)));
  const now = page(); if (now && pane.tab?.scrolled) now.scrollTop = pane.tab.scrolled;
}

function drawViewer() {
  if (!els.view) return;
  const tab = curTab();
  if (!tab) {
    swap(els.bar);
    els.bar.hidden = true;
    if (isEmpty() && !isShut(ws())) {
      swap(els.view, h('div', { class: 'ws-blank' }, icon('folder', 40), h('p', { class: 'ws-blank-line', text: 'This folder is empty.' }),
        h('p', { text: canWrite() ? 'Say what you want, and Atlas makes it here.' : 'Atlas may only read here. To let it build here, press Permissions at the top.' }),
        canWrite() ? h('button', { type: 'button', class: 'btn primary', 'data-key': 'ws-build', onclick: () => { if (cols.askShut) setCols({ askShut: false }); pickWay('build'); } }, label('plus', 'Build something')) : null));
      return;
    }
    swap(els.view, h('div', { class: 'ws-blank' }, icon('file', 40),
      h('p', { class: 'ws-blank-line', text: isWide(ws()) ? 'Closed by a safeguard' : isWaiting(ws()) ? 'Waiting for your permission' : 'Choose a file on the left to open it here.' }),
      isShut(ws()) ? null : h('p', { class: 'wi-keys' }, h('span', {}, h('kbd', { text: 'Ctrl+P' }), ' opens a file by a few letters of its name'), h('span', {}, h('kbd', { text: 'Ctrl+Shift+P' }), ' lists all you can do here')),
      h('p', { text: isShut(ws()) ? 'The files of this folder show here once Atlas may use it.' : canWrite() ? 'You can read it, change it and save it. A copy of the earlier version is always kept.' : 'Atlas may only read here, so files open for reading.' })));
    return;
  }
  els.bar.hidden = false;
  if (tab.type === 'pictures') { swap(els.bar, h('span', { class: 'ws-path wi-what', text: 'The pictures of this project' }), h('span', { class: 'grow' })); swap(els.view, pictures.el); return; }
  if (tab.type === 'tests' || tab.type === 'review') {
    swap(els.bar, tab.type === 'tests' ? h('span', { class: 'ws-path wi-what', text: 'The tests of this project' }) : tab.review.top, h('span', { class: 'grow' }));
    swap(els.view, tab.type === 'tests' ? tests.el : tab.review.el);
    return;
  }
  if (tab.type === 'version') { renderVersionTab(tab); return; }
  if (tab.type === 'diff' || tab.type === 'proposal') { renderDiffTab(tab); return; }
  const info = tab.info, write = canWrite();
  const banner = !write ? h('p', { class: 'ws-banner', role: 'note' }, icon('eye', 17), h('span', { text: 'Atlas may only read here, so nothing can be changed.' }),
    h('button', { type: 'button', class: 'btn small', onclick: e => changeMode(e.currentTarget), text: 'Allow changes' })) : drafts.bar(tab);
  const where = h('span', { class: 'ws-path', title: info.path }, info.path);
  const show = e => showOutside(e.currentTarget, 'show', tab.path);
  const outside = [isPage(info.path) ? h('button', { type: 'button', class: 'btn small bar-first', 'data-key': 'ws-browser', title: 'Open in your browser', 'aria-label': 'Open in your browser', onclick: e => showOutside(e.currentTarget, 'open', tab.path) }, label('window', 'Open in your browser', 15)) : null,
    h('button', { type: 'button', class: 'btn small bar-pic', 'data-key': 'ws-show-file', title: 'Show in folder', 'aria-label': 'Show in folder', onclick: show }, icon('folder', 16))];

  if (info.kind !== 'text') {
    const full = info.kind === 'image' ? h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-pic-full', 'aria-pressed': String(!!tab.full), onclick: () => { tab.full = !tab.full; renderViewer(); } }, label('search', 'Full size', 15)) : null;
    swap(els.bar, where, h('span', { class: 'grow' }), outside, full);
    if (info.kind === 'image') {
      const dims = h('p', { class: 'ws-pic-size', text: size(info.size) });
      const img = h('img', { class: 'ws-pic', onclick: () => full.click(), src: info.raw, alt: `The picture ${info.name}` });
      img.addEventListener('load', () => { dims.textContent = `${img.naturalWidth} by ${img.naturalHeight} pixels, ${size(info.size)}`; });
      img.addEventListener('error', () => { dims.textContent = 'This picture could not be shown.'; });
      swap(els.view, banner, h('div', { class: `ws-pic-wrap${tab.full ? ' full' : ''}`, tabindex: tab.full ? 0 : null, role: 'group', 'aria-label': `The picture ${info.name}` }, img), dims);
    } else if (info.kind === 'pdf') {
      // The core does not let its answers be shown inside a frame, so a PDF opens in a window of its own.
      swap(els.view, banner, h('div', { class: 'ws-blank' }, icon('file', 40),
        h('p', { class: 'ws-blank-line', text: 'This is a PDF document.' }),
        h('p', { text: `${info.name}, ${size(info.size)}. It opens in a window of its own, in the PDF viewer.` }),
        h('a', { class: 'btn primary', href: info.raw, target: '_blank', rel: 'noopener', 'data-key': 'ws-pdf' }, label('eye', 'Open the PDF'))));
    } else swap(els.view, banner, h('div', { class: 'ws-blank' }, icon('file', 40), h('p', { class: 'ws-blank-line', text: info.message || 'This file cannot be shown here.' }), h('p', { text: `${info.name}, ${size(info.size)}` }),
      h('p', { text: 'To open it with another program, show it in its folder.' }), h('button', { type: 'button', class: 'btn primary', 'data-key': 'ws-show-other', onclick: show }, label('folder', 'Show in folder'))));
    return;
  }

  // text and code
  els.notes = notesBar(); sayNotes();
  const twoWay = info.language === 'markdown' || isPage(info.path);
  const modes = twoWay ? h('div', { class: 'seg-buttons', role: 'group', 'aria-label': 'How to show this file' },
    [['preview', 'eye', 'Preview'], ['edit', info.language === 'html' ? 'file' : 'pencil', info.language === 'html' ? 'Code' : (write ? 'Edit' : 'Text')]].map(([m, ico, word]) =>
      h('button', { type: 'button', class: `seg-btn bar-last${tab.mode === m ? ' on' : ''}`, title: word, 'aria-label': word, 'aria-pressed': tab.mode === m ? 'true' : 'false', 'data-key': 'ws-mode-' + m, onclick: () => { keepDraft(tab); tab.mode = m; renderViewer(); } }, label(ico, word, 15)))) : null;
  const unsaved = h('span', { class: 'ws-unsaved bar-next', title: 'Not saved yet', hidden: !tab.dirty }, h('span', { class: 'ws-dot', 'aria-hidden': 'true' }), h('span', { text: 'Not saved yet' }));
  const editing = tab.mode === 'edit';
  swap(els.bar, where,
    info.sensitive ? h('span', { class: 'ws-private', text: 'private' }) : null,
    unsaved, h('span', { class: 'grow' }), outside, modes,
    editing ? h('button', { type: 'button', class: 'btn small bar-next', 'aria-label': 'Jump to a part', 'data-key': 'ws-outline', title: 'The parts of this file (Ctrl+Shift+O)', onclick: () => showOutline() }, label('trend', 'Jump to a part', 15)) : null,
    editing ? h('button', { type: 'button', class: 'btn small bar-next', title: 'Find', 'aria-label': 'Find', 'data-key': 'ws-find', 'aria-pressed': tab.finding ? 'true' : 'false', onclick: () => { if (tab.finding) { tab.finding = false; renderViewer(); } else openFind(tab); } }, label('search', 'Find', 15)) : null,
    write ? h('button', { type: 'button', class: 'btn small primary bar-last', 'aria-label': 'Save', 'data-key': 'ws-save', title: 'Save (Ctrl+S)', disabled: !tab.dirty, onclick: e => saveTab(tab, e.currentTarget) }, label('save', 'Save', 15)) : null);

  if (!editing) {
    const text = tab.editor ? tab.editor.value() : tab.saved;
    if (info.language === 'markdown') {
      const picture = src => (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(src) ? null : `${base()}/raw?path=${q(join(dirOf(info.path), src.replace(/^\.\//, '')))}`);
      swap(els.view, banner, els.notes.el, h('div', { class: 'ws-preview', tabindex: 0 }, renderMarkdown(text, { image: picture, link: href => { const path = linkedFile(dirOf(info.path), href); return path && { path, open: () => openFile(path) }; } }).el));
    } else {
      // It stays where it is when the rest is drawn again: a frame that is moved starts over.
      tab.live ||= makePreview({ base: base(), path: info.path, name: info.name });
      tab.live.above(banner, tab.dirty);
      if (tab.live.el.parentNode !== els.view) swap(els.view, tab.live.el);
    }
    return;
  }

  if (!tab.editor) {
    tab.editor = makeEditor({ text: tab.draft ?? tab.saved, language: info.language, readOnly: !write, label: `The text of ${info.name}`,
      onChange: () => { markDirty(tab); sayNotes(); }, onSave: () => saveTab(tab), onFind: () => openFind(tab), wrap: wraps(info),
      onName: (name, line) => goToName(name, tab.path, line), choices: c => choices(tab, c),
      onCursor: (line, col) => { const p = els.view.querySelector('.ws-linecol'); if (p) p.textContent = `Line ${line}, column ${col}`; } });
  }
  tab.editor.setReadOnly(!write);
  swap(els.view, banner, els.notes.el, tab.finding ? findBar(tab) : null, tab.editor.el,
    h('div', { class: 'ws-keys' },
      h('span', { class: 'grow', text: write ? 'Ctrl+S saves.' : 'This file is open for reading only.' }), h('span', { class: 'sr-only', text: 'To leave the editor by keyboard: Escape, then Tab.' }),
      h('label', { class: 'ws-wraps' }, h('input', { type: 'checkbox', role: 'switch', 'data-key': 'ws-wrap', checked: wraps(info), onchange: e => setWraps(info, e.target.checked) }), h('span', { text: 'Wrap long lines' })),
      h('span', { class: 'ws-pos detail-only', text: languageWord(info.language) }),
      h('span', { class: 'ws-pos ws-linecol detail-only', text: '' })));
  tab.editor.place();
}

// Whether long lines go on under themselves: one choice for texts and one for code, remembered on this PC.
const wrapKey = info => `atlas.ws.wrap.${/^(?:markdown|text)$/.test(info.language) && /\.(?:md|markdown|txt)$/i.test(info.path) ? 'text' : 'code'}`;
const wraps = info => (window.atlasKeep.get(wrapKey(info)) ?? (wrapKey(info).endsWith('text') ? '1' : '')) === '1';
function setWraps(info, on) {
  window.atlasKeep.set(wrapKey(info), on ? '1' : '0');
  for (const t of st.tabs) if (t.editor && wrapKey(t.info) === wrapKey(info)) t.editor.setWrap(on);
}

function keepDraft(tab) { if (tab.editor) tab.draft = tab.editor.value(); }

/** Opens the line to find something in, with the words that are chosen in the text already in it. replace: also the line to put other words there. */
function openFind(tab, replace = tab.replacing) {
  // In the preview of a text there is nothing to choose in: its words are found in the text itself.
  if (tab.mode !== 'edit') { tab.mode = 'edit'; renderViewer(); }
  const words = tab.editor.chosen().text;
  if (words.trim() && !words.includes('\n')) tab.findText = words;
  tab.finding = true; tab.replacing = !!replace && canWrite(); renderViewer();
  els.view.querySelector(words.trim() && tab.replacing ? '#ws-replace-q' : '#ws-find-q')?.select();
}

function findBar(tab) {
  const count = h('span', { class: 'ws-find-count', role: 'status' });
  const input = h('input', { id: 'ws-find-q', type: 'text', 'data-key': 'ws-find-q', placeholder: 'Find in this file', value: tab.findText || '', autocomplete: 'off', spellcheck: 'false' });
  const go = step => {
    tab.findText = input.value;
    const r = tab.editor.find(input.value, step);
    count.textContent = !r ? '' : r.total ? `${r.at} of ${r.total}` : 'Not found';
  };
  const shut = () => { tab.finding = false; renderViewer(); tab.editor.focus(); };
  const other = h('input', { id: 'ws-replace-q', type: 'text', 'data-key': 'ws-replace-q', placeholder: 'Replace with', value: tab.replaceText || '', autocomplete: 'off', spellcheck: 'false', oninput: e => { tab.replaceText = e.target.value; } });
  const put = all => {
    // The first press shows the place, so nothing is changed unseen.
    const n = tab.editor.replace(input.value, other.value, all);
    if (all) count.textContent = n ? `${num(n)} replaced` : input.value ? 'Not found' : ''; else go(n ? 1 : 0);
  };
  const form = h('form', { class: 'ws-find', role: 'search', onsubmit: e => { e.preventDefault(); if (document.activeElement === other) put(false); else go(1); } },
    h('div', { class: 'ws-find-line' }, h('label', { class: 'sr-only', for: 'ws-find-q', text: 'Find in this file' }), input,
      h('button', { type: 'submit', class: 'btn small' }, label('down', 'Next', 15)),
      h('button', { type: 'button', class: 'btn small', onclick: () => go(-1) }, label('up', 'Previous', 15)),
      count,
      canWrite() && !tab.replacing ? h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ws-replace', title: 'Ctrl+H', onclick: () => openFind(tab, true) }, 'Replace') : null,
      h('button', { type: 'button', class: 'btn small ghost', onclick: shut }, 'Done')),
    tab.replacing && canWrite() ? h('div', { class: 'ws-find-line' }, h('label', { class: 'sr-only', for: 'ws-replace-q', text: 'Replace with' }), other,
      h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-replace-one', onclick: () => put(false) }, 'Replace'),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'ws-replace-all', onclick: () => put(true) }, 'Replace all')) : null);
  input.addEventListener('input', () => go(0));
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); go(-1); } });
  form.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); shut(); } });
  return form;
}

async function goToLine(tab) {
  const line = await modal(done => {
    const input = h('input', { id: 'ws-line', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: 9 });
    const form = h('form', { onsubmit: e => { e.preventDefault(); const n = parseInt(input.value, 10); if (n > 0) done(n); else input.focus(); } },
      h('h2', { id: 'dialog-title', text: 'Go to a line' }),
      h('div', { class: 'field' }, h('label', { for: 'ws-line', text: `Number of the line, from 1 to ${tab.editor.value().split('\n').length}` }), input),
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), h('button', { type: 'submit', class: 'btn primary', text: 'Go there' })));
    queueMicrotask(() => input.focus());
    return form;
  }, { calm: true });
  if (line && curTab() === tab) tab.editor.goTo(line);
}

/** Ctrl+S pressed twice saves once: the second waits for the first, and has nothing to do unless more was typed. */
async function saveTab(tab, btn) {
  if (tab.saving) { await tab.saving; if (tab.saveFailed) return; }
  tab.saving = saveNow(tab, btn);
  try { await tab.saving; } finally { tab.saving = null; }
}
async function saveNow(tab, btn) {
  if (!tab.editor || !canWrite()) return;
  const text = tab.editor.value();
  if (text === tab.saved) return;
  const out = h => (tab.info.lineEnding === 'crlf' ? h.replace(/\n/g, '\r\n') : h);
  if (btn) btn.disabled = true;
  tab.saveFailed = false;
  try {
    const r = await api(`${base()}/file`, { method: 'POST', body: { path: tab.path, text: out(text), expectChangedAt: tab.changedAt }, pinFor: `save the file ${tab.title}` });
    tab.saved = text; tab.changedAt = r.changedAt; tab.draft = undefined;
    markDirty(tab);
    if (onScreen(tab) && tab.mode === 'preview') renderViewer();      // it said that the saved file is shown, not what was typed
    toast(`Saved ${tab.title}.${r.kept ? ' The earlier version is kept.' : ''}`);
    loadGit().then(() => renderSide());
  } catch (e) {
    tab.saveFailed = true;
    if (e.status === 409) await changedOnDisk(tab, text, out);
    else toast(e.cancelled ? `${tab.title} was not saved, because the PIN was not entered. Your changes are still here.` : e.message, true);
  }
  if (btn) btn.disabled = !tab.dirty;
}

async function changedOnDisk(tab, text, out) {
  const pick = await modal(done => [
    h('h2', { id: 'dialog-title', text: 'This file changed on disk' }),
    h('p', { text: `Another program changed "${tab.title}" after you opened it. Nothing was saved, so nothing is lost.` }),
    h('p', { text: 'Reload shows the newer version and drops what you typed. Keep mine as a copy saves what you typed in a new file beside it.' }),
    h('div', { class: 'row end' },
      h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }),
      h('button', { type: 'button', class: 'btn', 'data-key': 'disk-reload', onclick: () => done('reload') }, label('refresh', 'Reload')),
      h('button', { type: 'button', class: 'btn primary', 'data-key': 'disk-copy', onclick: () => done('copy') }, label('save', 'Keep mine as a copy'))),
  ], { calm: true });
  if (pick === 'reload') { await reloadTab(tab, false, true); toast('Showing the newer version from disk.'); }
  if (pick === 'copy') {
    const name = tab.title, dot = name.lastIndexOf('.');
    const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
    const copy = join(dirOf(tab.path), dot > 0 ? `${name.slice(0, dot)} (my copy ${stamp})${name.slice(dot)}` : `${name} (my copy ${stamp})`);
    try {
      await api(`${base()}/file`, { method: 'POST', body: { path: copy, text: out(text), create: true } });
      await reloadTab(tab, false, true);
      await refreshFolder(dirOf(tab.path));
      toast(`Your version is saved as "${nameOf(copy)}".`);
      openFile(copy);
    } catch (e) { if (!e.cancelled) toast(e.message, true); }
  }
}

// ---------------- changes (version history) ----------------

async function loadGit() {
  if (!st.id) return;
  if (st.git && !st.git.installed) { st.status = null; return; }
  try {
    st.status = await api(`${base()}/git`); st.statusError = '';
    if (st.status.repo) [st.log, st.branches] = await Promise.all([api(`${base()}/git/log`).catch(() => []), api(`${base()}/git/branches`).catch(() => [])]);
  } catch (e) { st.status = null; st.statusError = e.cancelled ? '' : e.message; }
}

const fileState = f => (f.unstaged === '?' || f.staged === 'A' ? 'New' : f.staged === 'D' || f.unstaged === 'D' ? 'Deleted' : f.staged === 'R' ? 'Renamed' : f.staged === 'U' ? 'Changed in two places' : 'Changed');

const REMOTE_ACTIONS = ['push', 'pull', 'fetch'];

/** Saves a version. Git writes a name and an email address into each, so they are asked for when it has none. */
async function gitSave(btn, body, done) {
  const id = st.id, who = st.status?.who;
  if (who && !(who.name && who.email)) {
    const kept = await askWho(who, async w => { const now = await api(`/api/workspaces/${id}/git`, { method: 'POST', body: { action: 'who', ...w }, pinFor: 'save a version' }); if (id === st.id) st.status = now; });
    if (!kept || id !== st.id) return false;
  }
  return gitDo(btn, body, done);
}

async function gitDo(btn, body, done) {
  // A message from the last Send or Get the latest stays until the next action.
  if (st.gitFail) { st.gitFail = ''; for (const n of els.side.querySelectorAll('.ws-git-fail')) n.remove(); }
  return act(btn, async () => {
    try { st.status = await api(`${base()}/git`, { method: 'POST', body }); }
    catch (e) {
      // These messages can be long (what git said, and a sentence about the saved sign-in): they stay in the Changes tab.
      if (!REMOTE_ACTIONS.includes(body?.action) || e.cancelled) throw e;
      st.gitFail = e.message;
      if (st.side === 'changes') renderChanges();
      return false;
    }
    if (st.status.repo) [st.log, st.branches] = await Promise.all([api(`${base()}/git/log`).catch(() => []), api(`${base()}/git/branches`).catch(() => [])]);
    if (body.action === 'save') st.note = '';
    if (body.action === 'connect') st.connect = '';
    if (done) toast(done);
    st.tree = new Map([['', st.tree.get('')]]); await loadFolder(''); for (const p of st.open) if (p) await loadFolder(p);
    for (const t of [...st.tabs]) { if (t.type === 'diff' || (t.type === 'version' && body.action === 'switch')) { st.tabs.splice(st.tabs.indexOf(t), 1); if (st.cur === t.key) st.cur = st.tabs[0]?.key || ''; } else if (t.type === 'file' && !t.dirty && t.info.kind === 'text') await reloadTab(t, true); }
    renderSide(); renderTabs(); renderViewer();
    return true;
  });
}

function renderChanges() {
  const g = st.git, s2 = st.status, write = canWrite();
  if (g && !g.installed) { swap(els.side, h('p', { class: 'note', role: 'status' }, icon('info', 17), h('span', { text: g.message }))); return; }
  if (st.statusError) { swap(els.side, h('p', { class: 'note bad', text: st.statusError })); return; }
  if (!s2) { swap(els.side, h('p', { class: 'working', text: 'Looking at the history...' })); return; }
  if (!s2.repo) {
    swap(els.side,
      h('p', { class: 'ws-ch-lead', text: s2.message }),
      h('p', { class: 'hint', text: 'With history, you can save a version whenever you like and go back to it later.' }),
      write ? h('button', { type: 'button', class: 'btn primary ws-wide', 'data-key': 'git-start', onclick: e => gitDo(e.currentTarget, { action: 'start' }, 'History is being kept for this folder now.') }, label('history', 'Start keeping history'))
        : h('p', { class: 'ws-foot-note' }, icon('eye', 16), h('span', { text: 'Atlas may only read here. Allow changes to start keeping history.' })));
    return;
  }
  const off = g && g.remoteAllowed === false;
  const offLine = off ? need('github', 'Atlas may not reach GitHub now.', { then: () => loadGit().then(() => renderSide()) }) : null;
  const files = s2.files;
  const fileRow = (f, staged) => h('li', {},
    h('button', { type: 'button', class: `ws-ch-file${st.cur === diffKey(f.path, staged) ? ' on' : ''}`, 'data-key': `ch:${staged ? 's' : 'u'}:${f.path}`, title: 'Show before and after', onclick: () => openDiff(f, staged) },
      icon('file', 15), h('span', { class: 'ws-name', text: f.path }), h('span', { class: `ws-state ${fileState(f).split(' ')[0].toLowerCase()}`, text: fileState(f) })));

  // ---- Simple: plain words ----
  // What is typed stays when the list is drawn again, and Ctrl+Enter presses the button under it.
  const typing = key => ({ value: st.note, 'data-key': key, oninput: e => { st.note = e.target.value; for (const n of els.side.querySelectorAll('#ws-note-s, #ws-note-d')) if (n !== e.target) n.value = st.note; },
    onkeydown: e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); els.side.querySelector(`[data-key="${key.replace('note', 'save')}"]`)?.click(); } } });
  const noteS = h('textarea', { ...typing('git-note-s'), rows: 2, id: 'ws-note-s', placeholder: 'A short note, for example: added the summer picnic' });
  const simple = h('div', { class: 'simple-only ws-ch' },
    h('h3', { class: 'ws-h', text: files.length ? `Your changes (${files.length})` : 'Your changes' }),
    files.length ? h('ul', { class: 'ws-ch-list' }, files.map(f => fileRow(f, f.unstaged === '.' ))) : h('p', { class: 'empty', text: 'Nothing has changed since the last saved version.' }),
    files.length ? h('p', { class: 'hint', text: 'Press a file to see it before and after.' }) : null,
    write ? [h('div', { class: 'field' }, h('label', { for: 'ws-note-s', text: 'What did you change?' }), noteS),
      h('button', { type: 'button', class: 'btn primary ws-wide', 'data-key': 'git-save-s', disabled: !files.length, onclick: e => gitSave(e.currentTarget, { action: 'save', message: noteS.value, all: true }, 'Saved a version.') }, label('save', 'Save a version'))] : null,
    logPart(5, 'Saved versions'),
    h('h3', { class: 'ws-h', text: 'GitHub' }),
    githubPart(s2, off, write, true), offLine);

  // ---- Detailed: git's own words ----
  const stagedFiles = files.filter(f => f.staged !== '.' && f.unstaged !== '?'), unstaged = files.filter(f => f.unstaged !== '.');
  const noteD = h('textarea', { ...typing('git-note-d'), rows: 2, id: 'ws-note-d', placeholder: 'Commit message' });
  const branchSel = h('select', { 'aria-label': 'Branch', 'data-key': 'git-branch', disabled: !write, onchange: async e => { const sel = e.target; if (!(await gitDo(null, { action: 'switch', name: sel.value }, `Switched to ${sel.value}.`)) && sel.isConnected) renderChanges(); } },
    (st.branches.length ? st.branches : [{ name: s2.branch, current: true }]).map(b => h('option', { value: b.name, selected: b.current, text: b.name })));
  const stageBtn = (f, staged) => (write ? h('button', { type: 'button', class: 'btn small ws-stage', 'data-key': `stage:${staged ? 's' : 'u'}:${f.path}`, onclick: e => gitDo(e.currentTarget, { action: staged ? 'unstage' : 'stage', files: [f.path] }) }, staged ? 'Unstage' : 'Stage') : null);
  const group = (title, list, staged) => [h('h3', { class: 'ws-h', text: `${title} (${list.length})` }),
    list.length ? h('ul', { class: 'ws-ch-list' }, list.map(f => { const li = fileRow(f, staged); li.classList.add('with-btn'); li.append(stageBtn(f, staged) || ''); return li; })) : h('p', { class: 'empty', text: 'None.' })];
  const detailed = h('div', { class: 'detail-only ws-ch' },
    h('div', { class: 'ws-branch' }, icon('branch', 17), h('span', { class: 'ws-label', text: 'Branch' }), branchSel,
      write ? h('button', { type: 'button', class: 'btn small', 'data-key': 'git-newbranch', onclick: async e => { const btn = e.currentTarget; const n = await askName('New branch', 'A branch is a separate line of versions. Letters, numbers, dashes, dots and slashes.', '', 'Make the branch', true); if (n) gitDo(btn, { action: 'branch', name: n }, `Now on the new branch ${n}.`); } }, label('plus', 'New branch', 15)) : null),
    group('Staged', stagedFiles, true),
    group('Not staged', unstaged, false),
    write ? [unstaged.length ? h('button', { type: 'button', class: 'btn small', 'data-key': 'git-stage-all', onclick: e => gitDo(e.currentTarget, { action: 'stage-all' }) }, 'Stage all') : null,
      h('div', { class: 'field' }, h('label', { for: 'ws-note-d', text: 'Commit message' }), noteD),
      h('button', { type: 'button', class: 'btn primary ws-wide', 'data-key': 'git-save-d', disabled: !files.length, onclick: e => gitSave(e.currentTarget, { action: 'save', message: noteD.value, all: !stagedFiles.length }, 'Committed.') }, label('save', stagedFiles.length ? 'Commit staged files' : 'Commit all changes'))] : null,
    h('h3', { class: 'ws-h', text: 'Remote' }),
    githubPart(s2, off, write, false), offLine,
    logPart(20, 'History'));

  swap(els.side, simple, detailed,
    !write ? h('p', { class: 'ws-foot-note' }, icon('eye', 16), h('span', { text: 'Atlas may only read here. Versions cannot be saved or sent until changes are allowed.' })) : null);
}

function githubPart(s2, off, write, simple) {
  const signIn = st.git?.signIn ? h('p', { class: 'hint', text: st.git.signIn }) : null;
  const known = typeof s2.sendsTo === 'string';          // the core says where Send goes
  const failed = st.gitFail ? h('p', { class: 'note bad ws-git-fail', role: 'alert' }, icon('warn', 17), h('span', { text: st.gitFail })) : null;
  const sendsNote = s2.sendsToNote ? h('p', { class: 'note warn ws-sends-note', role: 'status' }, icon('warn', 17), h('span', { text: s2.sendsToNote })) : null;
  // Signing in, making the project on GitHub, and its issues and pull requests (ws-github.js).
  const extra = githubExtra({ id: st.id, name: ws()?.name || '', status: s2, write, off, simple, onStatus: (now, send) => { st.status = now; renderChanges(); if (send) gitDo(null, { action: 'push' }, 'Sent to GitHub.'); } });
  // Where reduced-rights commands have run, Send uses only the address Atlas remembered. None yet: say so, and offer to set it.
  if (known && !s2.sendsTo && s2.sendsToNote) return [addressPart(s2, write, simple), sendsNote, failed, signIn];
  if (!s2.remote && !(known && s2.sendsTo)) {
    const key = `git-connect-${simple ? 's' : 'd'}`;
    const url = h('input', { type: 'url', 'data-key': `${key}-url`, value: st.connect, oninput: e => { st.connect = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); els.side.querySelector(`[data-key="${key}"]`)?.click(); } }, placeholder: 'https://github.com/name/project', 'aria-label': 'The address of the project on GitHub', autocomplete: 'off', spellcheck: 'false' });
    return [h('p', { class: 'ws-ch-lead', text: simple ? 'This project is not connected to GitHub yet.' : 'No remote named origin.' }), extra,
      write ? [h('p', { class: 'hint', text: simple ? 'Or paste the address of an empty project you made on GitHub.' : 'Or paste an https address to add one.' }), h('div', { class: 'field' }, url), h('button', { type: 'button', class: 'btn small', 'data-key': key, disabled: off, onclick: e => gitDo(e.currentTarget, { action: 'connect', url: url.value }, 'Connected.') }, label('plug', simple ? 'Connect to GitHub' : 'Add remote', 15))] : null,
      signIn];
  }
  const state = s2.ahead || s2.behind
    ? [s2.ahead ? (simple ? `${plural(s2.ahead, 'saved version')} not sent yet` : `${s2.ahead} ahead`) : '', s2.behind ? (simple ? `${plural(s2.behind, 'newer version')} to get` : `${s2.behind} behind`) : ''].filter(Boolean).join(', ')
    : s2.upstream ? (simple ? 'Everything is sent and up to date, as far as Atlas knows.' : 'Up to date with ' + s2.upstream) : (simple ? 'Nothing has been sent yet.' : 'No upstream branch yet.');
  return [known && s2.sendsTo ? addressPart(s2, write, simple) : h('p', { class: 'ws-remote', title: s2.remote }, icon('plug', 15), h('span', { text: s2.github || s2.remote })),
    h('p', { class: 'ws-ch-lead', role: 'status', text: state + '.'.repeat(/[.!]$/.test(state) ? 0 : 1) }),
    h('div', { class: 'ws-gh-go' },
      h('button', { type: 'button', class: 'btn small', disabled: off || !write, 'data-key': 'git-push' + (simple ? 's' : 'd'), onclick: e => gitDo(e.currentTarget, { action: 'push' }, simple ? 'Sent to GitHub.' : 'Pushed.') }, label('upload', simple ? 'Send to GitHub' : 'Push', 15)),
      h('button', { type: 'button', class: 'btn small', disabled: off || !write, 'data-key': 'git-pull' + (simple ? 's' : 'd'), onclick: e => gitDo(e.currentTarget, { action: 'pull' }, simple ? 'You have the latest.' : 'Pulled.') }, label('download', simple ? 'Get latest' : 'Pull', 15)),
      simple ? null : h('button', { type: 'button', class: 'btn small', disabled: off || !write, 'data-key': 'git-fetchd', onclick: e => gitDo(e.currentTarget, { action: 'fetch' }, 'Fetched.') }, label('refresh', 'Fetch', 15))),
    failed, sendsNote, extra, signIn];
}

/** "Sends to: <address>" with Change, or "No address to send to yet." with Set the address; and the small form for it. */
function addressPart(s2, write, simple) {
  const k = simple ? 's' : 'd', a = st.addr;
  const openForm = () => { st.addr = { open: true, draft: s2.sendsTo || '', error: '' }; renderChanges(); els.side.querySelector(`#ws-addr-${k}`)?.focus(); };
  const line = h('div', { class: 'ws-sends' }, icon('plug', 15), h('div', { class: 'ws-sends-body' },
    s2.sendsTo
      ? h('p', { class: 'ws-sends-what' }, h('span', { text: 'Sends to: ' }), h('span', { class: 'ws-sends-addr', text: s2.sendsTo }))
      : h('p', { class: 'ws-sends-what', text: 'No address to send to yet.' }),
    write && !a.open ? h('button', { type: 'button', class: 'btn small', 'data-key': `git-addr-${s2.sendsTo ? 'change' : 'set'}-${k}`, onclick: openForm }, s2.sendsTo ? 'Change' : 'Set the address') : null));
  if (!write || !a.open) return line;
  const input = h('input', { type: 'text', id: `ws-addr-${k}`, 'data-key': `git-addr-${k}`, value: a.draft, maxlength: 300, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': `ws-addr-help-${k}` });
  input.addEventListener('input', () => { st.addr.draft = input.value; });
  const close = () => { st.addr = { open: false, draft: '', error: '' }; renderChanges(); els.side.querySelector(`[data-key="git-addr-${s2.sendsTo ? 'change' : 'set'}-${k}"]`)?.focus(); };
  const save = h('button', { type: 'button', class: 'btn primary small', 'data-key': `git-addr-save-${k}` }, label('check', 'Save', 15));
  const doSave = async () => {
    const url = input.value.trim();
    if (!url) { st.addr.error = 'Type the address first.'; renderChanges(); els.side.querySelector(`#ws-addr-${k}`)?.focus(); return; }
    save.disabled = true;
    st.gitFail = '';
    try {
      st.status = await api(`${base()}/remote`, { method: 'POST', body: { url }, pinFor: 'save the address to send to' });
      st.addr = { open: false, draft: '', error: '' };
      toast('Saved the address to send to.');
    } catch (e) {
      if (e.cancelled) { toast(e.message); save.disabled = false; return; }
      st.addr.error = e.message;      // the core's own words, for example why the address is not accepted
    }
    if (st.side !== 'changes') return;
    renderChanges();
    els.side.querySelector(st.addr.open ? `#ws-addr-${k}` : `[data-key="git-addr-change-${k}"], [data-key="git-addr-set-${k}"]`)?.focus();
  };
  save.addEventListener('click', doSave);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); doSave(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  return [line, h('div', { class: 'fc-new-box ws-addr-box' },
    h('label', { for: `ws-addr-${k}`, text: 'Address to send to' }),
    h('div', { class: 'fc-new-row' }, input, save, h('button', { type: 'button', class: 'btn small', 'data-key': `git-addr-cancel-${k}`, onclick: close }, 'Cancel')),
    h('span', { class: 'hint', id: `ws-addr-help-${k}`, text: 'For example: https://github.com/your-name/your-project.git' }),
    a.error ? h('p', { class: 'note bad', role: 'alert' }, icon('warn', 17), h('span', { text: a.error })) : null)];
}

function logPart(limit, title) {
  return [h('h3', { class: 'ws-h', text: title }),
    st.log.length ? h('ol', { class: 'ws-log' }, st.log.slice(0, limit).map(c => h('li', {}, h('button', { type: 'button', class: `ws-log-go${st.cur === `version:${c.hash}` ? ' on' : ''}`, 'data-key': `version:${c.hash}`, title: 'Show what this version changed', onclick: () => openVersion(c) },
      h('span', { class: 'ws-log-what', text: c.subject }),
      h('span', { class: 'row-sub' }, when(c.at), h('span', { class: 'detail-only', text: `, ${c.author}, ${c.short}` }))))))
      : h('p', { class: 'empty', text: 'No version has been saved yet.' })];
}

async function openVersion(c) {
  const key = `version:${c.hash}`, id = st.id;
  if (!st.tabs.some(t => t.key === key)) {
    let version; try { version = await api(`${base()}/git/version?version=${c.hash}`); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
    if (id !== st.id) return;
    special({ key, type: 'version', title: `Version: ${c.subject.length > 24 ? c.subject.slice(0, 22) + '...' : c.subject}`, commit: c, version, unfolded: new Set(version.files.slice(0, 5).map(f => f.path)) });
  } else special({ key });
  if (st.side === 'changes') renderChanges();
}
function renderVersionTab(tab) {
  const c = tab.commit, newest = st.log[0]?.hash === c.hash, same = newest && !st.status?.files?.length;
  swap(els.bar, h('span', { class: 'ws-path wi-what', text: 'What this version changed' }), h('span', { class: 'grow' }));
  swap(els.view, h('div', { class: 'ws-diff-sum' }, h('div', { class: 'grow' }, h('p', { class: 'ws-ver-what', translate: 'no', text: c.subject }), h('p', { class: 'wi-sub', text: when(c.at) })),
    same ? h('span', { class: 'hint', text: 'This is how the files are now.' }) : canWrite() ? h('button', { type: 'button', class: 'btn small', 'data-key': 'version-back', onclick: e => goBackTo(c, e.currentTarget) }, label('history', 'Go back to this version', 15)) : null),
  versionView(tab.version, { stacked: narrowView(), open: tab.unfolded }));
}
async function goBackTo(c, btn) {
  if (st.ask.jobId) { toast('Wait for the answer to finish first.', true); return; }
  const dirty = st.tabs.filter(t => t.dirty), id = st.id;
  if (!(await confirmBox(`Go back to "${c.subject}"?`, ['All files become as they were in this version.', 'How they are now is saved as a version first, and no version is lost. So you can go forward again the same way.',
    ...(dirty.length ? [`Your unsaved changes in ${dirty.map(t => t.title).join(', ')} stay open and are not saved.`] : [])], 'Go back', false)) || id !== st.id) return;
  await gitSave(btn, { action: 'back', hash: c.hash }, 'The files are as they were in that version. How they were before is saved too.');
}

/** Side by side needs room: in a narrow middle pane the lines are stacked instead. */
const narrowView = () => (els.view?.clientWidth || 0) < 860;
const diffKey = (path, staged) => `diff:${staged ? 's' : 'u'}:${path}`;

async function openDiff(f, staged) {
  const key = diffKey(f.path, staged);
  let tab = st.tabs.find(t => t.key === key);
  if (!tab) {
    let out;
    try { out = await api(`${base()}/git/diff?path=${q(f.path)}${staged ? '&staged=1' : ''}`); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
    tab = { key, type: 'diff', path: f.path, title: `Changes: ${nameOf(f.path)}`, rows: rowsFromUnified(out.diff), cut: out.cut, state: fileState(f), staged, binary: /^Binary files /m.test(out.diff) };
    st.tabs.push(tab);
  }
  st.cur = key;
  renderTabs(); renderViewer(); if (st.side === 'changes') renderChanges();
}

function renderDiffTab(tab) {
  const n = countChanges(tab.rows);
  const sum = linesWords(n);
  if (tab.type === 'diff') {
    swap(els.bar, h('span', { class: 'ws-path', title: tab.path }, tab.path), h('span', { class: `ws-state ${tab.state.split(' ')[0].toLowerCase()}`, text: tab.state }), h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'btn small', onclick: () => openFile(tab.path) }, label('file', 'Open the file', 15)));
    const undo = canWrite() && tab.state !== 'New' ? h('button', { type: 'button', class: 'btn small quiet-danger', 'data-key': 'git-undo', onclick: async e => {
      const btn = e.currentTarget;
      if (await confirmBox(`Undo your changes to "${nameOf(tab.path)}"?`, ['The file goes back to the last saved version.', 'A copy of how it is now is kept, so you can put it back from "Older copies of files".'], 'Undo my changes')) gitDo(btn, { action: 'undo-file', files: [tab.path] }, `"${nameOf(tab.path)}" is back to the last saved version.`);
    } }, label('history', 'Undo my changes to this file', 15)) : null;
    swap(els.view,
      h('div', { class: 'ws-diff-sum' }, h('span', { class: 'grow', text: tab.binary ? 'This is not a text file, so the change cannot be shown line by line.' : `${tab.state === 'New' ? 'A new file. ' : ''}${sum}, compared with the last saved version.` }), undo),
      tab.binary ? null : diffTable(tab.rows, { before: 'Before (last saved version)', after: 'After (now)', stacked: narrowView() }),
      tab.cut ? h('p', { class: 'hint', text: 'This change is very long. Only the first part is shown.' }) : null);
    return;
  }
  // a change a brain suggested
  swap(els.bar, h('span', { class: 'ws-path', title: tab.path }, tab.path), h('span', { class: 'ws-state changed', text: 'Suggested by a brain' }), h('span', { class: 'grow' }),
    canWrite() ? h('button', { type: 'button', class: 'btn small primary', 'data-key': 'prop-apply', onclick: e => applyProposal(tab.turn, e.currentTarget) }, label('check', 'Apply to file', 15)) : null);
  swap(els.view,
    h('p', { class: 'ws-diff-sum', text: `What the brain suggests for ${nameOf(tab.path)}: ${sum}. Nothing is changed until you press Apply to file.` }),
    diffTable(tab.rows, { before: 'Before (the file now)', after: 'After (suggested)', stacked: narrowView() }));
}

// ---------------- finding the way, the tests, and what an answer changed ----------------

let tests = null, pictures = null;
const inView = () => loaded && !!st.id && !isShut(ws()) && !!root.offsetParent;
const openText = () => { const t = curTab(); return t?.type === 'file' && t.info.kind === 'text' && t.mode === 'edit' && t.editor ? t : null; };
/** The newest answer of this conversation that changed files, if there is one. */
const lastChanged = () => st.ask.turns.findLast(t => t.done && t.jobId && t.canUndo && (!t.undone || t.undone.again));

/** The buttons at the end of the tabs. */
function renderTools() {
  if (!els.tools) return;
  const shut = isShut(ws()), last = lastChanged(), state = tests.state();
  const b = (key, ico, text, title, onclick, cls = '') => h('button', { type: 'button', class: `btn small ghost ${cls}`, 'data-key': key, title, 'aria-label': text, disabled: shut, onclick }, icon(ico, 16), h('span', { class: 'wi-word', text }));
  swap(els.tools,
    last ? b('wi-review', 'eye', 'Review changes', 'Look at what the last answer changed, file by file', () => openReview(last.jobId)) : null,
    tests.none() ? null : b('wi-tests', state === 'failed' ? 'cross' : 'check', state === 'asking' ? 'Tests wait for your yes' : tests.busy() ? 'Tests are running' : 'Run tests', state === 'failed' ? 'Some tests failed when they last ran. Press to run them again.' : state === 'passed' ? 'The tests passed when they last ran. Press to run them again.' : 'Run the tests of this project', () => showTests(true), state === 'failed' ? 'wi-red' : state === 'passed' ? 'wi-green' : ''),
    b('wi-pictures', 'picture', 'Pictures', 'Look at the pictures of this project, or have one made anew', () => pictures.open()),
    b('wi-open', 'search', 'Open a file', 'Open a file by a few letters of its name (Ctrl+P)', () => showFiles()),
    b('wi-more', 'tools', 'All actions', 'Everything you can do here (Ctrl+Shift+P)', () => showCommands()));
}

/** Where the parts stand under each other, what was just opened may be out of sight. */
function intoSight() { if (els.ws?.isConnected && !sideBySide()) els.view.closest('.ws-main').scrollIntoView({ block: 'start' }); }

/** Brings one of the special tabs to the front, and makes it when it is not there. */
function special(tab) {
  if (!st.tabs.some(t => t.key === tab.key)) st.tabs.push({ path: '', dirty: false, ...tab });
  st.cur = tab.key;
  if (cols.askWide) setCols({ askWide: false });
  renderTabs(); renderViewer();
  intoSight();
}

async function showTests(run) {
  special({ key: 'tests', type: 'tests', title: 'Tests' });
  if (run) await tests.run(); else await tests.load();
}

/** What one answer changed, file by file, with "Put this file back". The Ask Atlas column opens it under an answer. */
export function openReview(answer, path) {
  const key = `review:${answer}`, had = st.tabs.find(t => t.key === key);
  const review = had?.review || makeReview({ answer, ws: st.id, narrow: narrowReview, openFile, unsaved: p => st.tabs.some(t => t.dirty && t.path === p), changed: () => { lookAtDisk(0); loadGit().then(() => renderSide()); } });
  special({ key, type: 'review', title: 'Review', review });
  return review.load(path);
}
const narrowReview = () => (els.view?.clientWidth || 0) < 1180;

let diskTimer = 0;
/** Reads the open files and folders again, a moment after something may have changed them. What the person typed and has not saved is never touched. */
function lookAtDisk(wait = 350) {
  if (!loaded || !st.id) return;
  clearTimeout(diskTimer);
  diskTimer = setTimeout(async () => {
    const id = st.id; let gone = false;
    for (const tab of st.tabs.filter(t => t.type === 'file' && !t.dirty)) {
      let info;
      try { info = await api(`${base()}/file?path=${q(tab.path)}`, { noPin: true }); } catch (e) { if (e.status === 404 && id === st.id && !tab.dirty && st.tabs.includes(tab)) { st.tabs.splice(st.tabs.indexOf(tab), 1); if (st.cur === tab.key) st.cur = st.tabs.at(-1)?.key || ''; gone = true; } continue; }
      if (id !== st.id) return;
      if (info.changedAt === tab.info.changedAt || tab.dirty) continue;
      setText(tab, info);
      if (onScreen(tab) && !(tab.mode === 'edit' && tab.editor)) renderViewer();
    }
    if (gone) { renderTabs(); renderViewer(); }
    const before = JSON.stringify([...st.tree]);
    for (const dir of [...st.tree.keys()]) { if (id !== st.id) return; await loadFolder(dir, true); }
    if (id === st.id) sayNotes();
    // Not while something is typed there. A row that has the keyboard gets it back.
    if (id === st.id && st.side === 'files' && !st.search && before !== JSON.stringify([...st.tree]) && !els.side.querySelector('input:focus')) renderFiles();
  }, wait);
}

// ---- lists over the screen

/** Opens a file and puts the keyboard in its text. */
async function openAndGo(path) {
  await openFile(path);
  const tab = curTab();
  if (tab?.path === path) (tab.mode === 'edit' && tab.editor ? tab.editor : els.view.querySelector('.ws-preview'))?.focus({ preventScroll: true });
}

const FILES_HINT = 'Type > for commands';
function showFiles(query = '') {
  if (!inView()) return;
  const id = st.id, recent = st.tabs.filter(t => t.type === 'file').map(t => t.path);
  openList({ title: 'Open a file: type a few letters of its name', ico: 'file', query, hint: FILES_HINT, empty: 'This folder has no files.', turn: v => (v.startsWith('>') ? () => showCommands(v.slice(1)) : null),
    items: api(`/api/ide/${id}/files`).then(({ files }) => {
      const item = f => ({ text: f.path, file: true, ico: 'file', tag: f.private ? 'private' : '', run: () => openAndGo(f.path) }), open = new Set(recent);
      return [...files.filter(f => open.has(f.path)), ...files.filter(f => !open.has(f.path))].map(item);
    }) });
}

function showCommands(query = '') {
  if (!inView()) return;
  const text = openText(), tab = curTab(), c = text?.editor.chosen(), write = canWrite(), last = lastChanged(), press = key => () => root.querySelector(`[data-key="${key}"]`)?.click();
  const cmd = (when, words, ico, run, keys) => (when ? { text: words, ico, run, keys } : null);
  const asks = c?.text.trim() && !text.info.sensitive;
  openList({ title: 'What do you want to do?', ico: 'tools', query, items: [
    cmd(asks, 'Explain the selected code', 'info', () => askChosen(text, c, 'explain')),
    cmd(asks && write, 'Change the selected code...', 'pencil', () => askChosen(text, c, 'change')),
    cmd(asks, 'Find mistakes in the selected code', 'search', () => askChosen(text, c, 'mistakes')),
    cmd(true, 'Open a file', 'file', () => showFiles(), 'Ctrl+P'),
    cmd(true, 'Run the tests', 'check', () => showTests(true)),
    cmd(tests.state(), 'Show the last test result', 'check', () => showTests()),
    cmd(true, 'Look at the pictures of this project', 'picture', () => pictures.open()),
    cmd(last, 'Review what the last answer changed', 'eye', () => openReview(last?.jobId)),
    cmd(text && c.name, `Go to where "${c?.name}" is made`, 'right', () => goToName(c.name, text.path, c.line), 'F12'),
    cmd(text && c.name, `Find where "${c?.name}" is used`, 'search', () => showUses(c.name, text.path, c.line), 'Shift+F12'),
    cmd(text, 'Jump to a part of this file', 'trend', () => showOutline(), 'Ctrl+Shift+O'),
    cmd(text, 'Find in this file', 'search', () => openFind(text), 'Ctrl+F'),
    cmd(text && write, 'Replace in this file', 'pencil', () => openFind(text, true), 'Ctrl+H'),
    cmd(text, 'Go to a line', 'right', () => goToLine(text), 'Ctrl+G'),
    cmd(text?.dirty && write, 'Save this file', 'save', () => saveTab(text), 'Ctrl+S'),
    cmd(tab && !st.other && st.tabs.length > 1, 'Open to the side', 'window', () => toSide(tab)),
    cmd(tab, 'Close this tab', 'cross', () => closeTab(tab), 'Ctrl+W'),
    cmd(st.closed.length, 'Open the last closed file', 'history', () => openLastClosed(), 'Ctrl+Shift+T'),
    cmd(true, 'Search in all files', 'search', () => { if (cols.sideShut) setCols({ sideShut: false }); st.side = 'files'; st.search = null; renderSide(); els.side.querySelector('#ws-q')?.focus(); }),
    cmd(true, 'Show what changed since the last saved version', 'history', () => { if (cols.sideShut) setCols({ sideShut: false }); st.side = 'changes'; renderSide(); loadGit().then(renderSide); }),
    cmd(write, 'New file', 'plus', () => newItem(null, newPlace(), false)),
    cmd(write, 'New folder', 'folder', () => newItem(null, newPlace(), true)),
    cmd(true, 'Project notes, which Atlas reads before every task', 'pencil', () => openNotes(null)),
    cmd(true, 'Older copies of files', 'history', () => keptVersions()),
    cmd(true, 'Ask Atlas something', 'try', () => askAbout({ words: '' })),
    cmd(true, term.isOpen() ? 'Hide the command window' : 'Show the command window', 'terminal', () => term.el.querySelector('[data-key="term-toggle"]')?.click()),
    cmd(true, cols.sideShut ? 'Show the files column' : 'Hide the files column', 'left', () => setCols({ sideShut: !cols.sideShut })),
    cmd(true, cols.askShut ? 'Show the Ask Atlas column' : 'Hide the Ask Atlas column', 'right', () => setCols({ askShut: !cols.askShut })),
    cmd(true, 'Change what Atlas may do in this folder', 'lock', press('ws-mode')),
    cmd(true, 'What Atlas learned', 'info', () => learned()),
    cmd(true, 'Add another folder', 'folder', press('ws-add')),
  ].filter(Boolean) });
}

const KIND_WORD = { function: 'function', method: 'function', class: 'class', type: 'type', constant: 'constant', variable: 'variable', module: 'module', property: 'property', macro: 'macro' };

function showOutline() {
  const tab = openText(); if (!tab || !inView()) return;
  openList({ title: `The parts of ${tab.title}`, ico: 'trend', empty: 'Atlas found no parts to jump to in this file.', items: api(`/api/ide/${st.id}/outline?path=${q(tab.path)}`).then(o => {
    if (!o.known) throw new Error('Atlas does not know the parts of this file. It may not be code, or it may be too large.');
    return o.names.map(n => ({ text: n.name, code: true, ico: n.kind === 'class' || n.kind === 'type' ? 'store' : 'right', deep: !!n.in, sub: `${KIND_WORD[n.kind] || n.kind}, line ${n.line}`, run: () => openFile(tab.path, n.line) }));
  }) });
}

const asPlace = p => ({ text: p.text || `line ${p.line}`, find: `${p.path} ${p.text}`, code: true, ico: 'file', sub: `${p.path}, line ${p.line}`, run: () => openFile(p.path, p.line) });
const lookUp = (name, path, line) => api(`/api/ide/${st.id}/name?name=${q(name)}&path=${q(path)}&line=${line}`);

/** Goes to where a name is made. More than one place it can be: they are listed. */
async function goToName(name, path, line) {
  let got; try { got = await lookUp(name, path, line); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
  if (!got.made.length) { toast(`"${name}" is not made in this project. It may come from a package, or it is a word of the language.`); return; }
  // Pressed at the very place it is made: then where it is used is what helps.
  if (got.made.length === 1 && got.made[0].path === path && got.made[0].line === line) { placesOf(name, got); return; }
  if (got.made.length === 1) { await openFile(got.made[0].path, got.made[0].line); return; }
  openList({ title: `"${name}" is made in ${plural(got.made.length, 'place')}`, ico: 'right', items: got.made.map(asPlace) });
}
async function showUses(name, path, line) {
  try { placesOf(name, await lookUp(name, path, line)); } catch (e) { if (!e.cancelled) toast(e.message, true); }
}
function placesOf(name, got) {
  const l = got.uses.map(u => ({ ...asPlace(u), tag: u.maybe ? 'maybe' : '' }));
  openList({ title: got.uses.length ? `"${name}" is used in ${plural(got.uses.length + got.more, 'place')}` : `Where "${name}" is used`, ico: 'search', empty: got.made.length ? `"${name}" is not used anywhere else in this project.` : `"${name}" is not made in this project, so Atlas does not follow it.`, items: l });
}

// ---- the small bar on chosen code

const ASK = { explain: l => `Explain ${l} in plain words.`, change: l => `In ${l}, change this: `, mistakes: l => `Look for mistakes in ${l}. Say what is wrong and how to put it right.` };
function askChosen(tab, c, what) { const l = `${c.from === c.to ? `line ${c.from}` : `lines ${c.from} to ${c.to}`} of ${tab.path}`; askAbout({ path: tab.path, from: c.from, to: c.to, text: c.text, words: ASK[what](l) }); }
/** Nothing of a private file goes to a model, so there the bar only finds the way. */
function choices(tab, c) {
  const b = (key, ico, text, run) => h('button', { type: 'button', class: 'wi-bar-btn', 'data-key': key, onclick: run }, icon(ico, 15), h('span', { text }));
  return [
    ...(tab.info.sensitive ? [] : [b('sel-explain', 'info', 'Explain', () => askChosen(tab, c, 'explain')), canWrite() ? b('sel-change', 'pencil', 'Change this...', () => askChosen(tab, c, 'change')) : null, b('sel-mistakes', 'search', 'Find mistakes', () => askChosen(tab, c, 'mistakes'))]),
    ...(c.name && !tab.info.sensitive ? [b('sel-made', 'right', 'Where it is made', () => goToName(c.name, tab.path, c.line)), b('sel-uses', 'trend', 'Where it is used', () => showUses(c.name, tab.path, c.line))] : []),
  ].filter(Boolean);
}

/** In a box that does not belong to the open file, for example the question to Atlas. */
const typingElsewhere = at => !!at?.closest?.('input, textarea, select, [contenteditable]') && !els.view?.contains(at);
/** Save, find and close, also when the keyboard is not in the text of the open file. */
function fileKey(k) {
  const tab = curTab(), text = openText();
  if (k === 's' && tab?.editor && canWrite()) return () => saveTab(tab);
  const words = text || (tab?.type === 'file' && tab.info.kind === 'text' && tab.info.language === 'markdown' ? tab : null);
  if (k === 'f' && words) return () => openFind(words);
  if (k === 'f' && tab?.mode !== 'edit' && tab?.live?.el.isConnected && inApp() && canFind()) return () => findInPage(tab.live.finder);
  if (k === 'h' && words && canWrite()) return () => openFind(words, true);
  if (k === 'g' && text) return () => goToLine(text);
  if (k === 'w' && tab) return () => closeTab(tab).then(() => { if (document.activeElement === document.body) openText()?.editor.focus(); });
  return null;
}
/** The keys of the Workspace. They count only while it is on screen and no box is open. */
function shortcut(e) {
  if (e.defaultPrevented || e.altKey || e.isComposing) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const tabs = ctrl && e.key === 'Tab' ? () => nextTab(e.shiftKey ? -1 : 1) : ctrl && e.shiftKey && k === 't' ? () => openLastClosed() : null;
  const does = tabs ?? (ctrl && k === 'p' ? (e.shiftKey ? () => showCommands() : () => showFiles()) : ctrl && e.shiftKey && k === 'o' ? showOutline : e.key === 'F12' && !ctrl ? () => {
    const tab = openText(), c = tab?.editor.chosen(); if (!c?.name) return;
    if (e.shiftKey) showUses(c.name, tab.path, c.line); else goToName(c.name, tab.path, c.line);
  } : ctrl && !e.shiftKey && !typingElsewhere(e.target) ? fileKey(k) : null);
  if (!does || !inView() || (e.key === 'F12' && !openText())) return;
  if (document.querySelector('dialog[open]') && !listOpen()) return;
  e.preventDefault(); does();
}

/**
 * Puts a request about a piece of code in the question box, ready to be sent or finished. Nothing is sent by itself.
 * path, from, to, text: the file, the lines and the code it is about. words: what stands in the box.
 */
export function askAbout({ path = '', from = 0, to = 0, text = '', words = '', kind = '' }) {
  if (cols.askShut && !cols.askWide) setCols({ askShut: false });
  if (words || text) fillAsk({ path, from, to, text, words, kind }); else els.askForm?.querySelector('textarea')?.focus();
}

// ---------------- Ask Atlas ----------------

// Tools and checking are on until the person switches them off.
let askTools = !['', '0'].includes(window.atlasKeep.get('atlas.tools.ws'));
let askCheck = window.atlasKeep.get('atlas.check.ws') !== '0';      // have changed code checked before an answer is finished
let optionsOpen = false;
const waysUi = { more: false };
const texters = () => { const l = (live.state?.brains || []).filter(b => b.caps?.text); return [...l.filter(b => !b.pool), ...l.filter(b => b.pool)]; };
// Letting Atlas choose comes first, and is used until the person picks a brain. That pick is remembered on this PC.
const askChoices = () => { const l = texters(); return l.length && live.state?.auto?.text !== false ? [AUTO, ...l] : l; };
const ASK_BRAIN = 'atlas.ws.brain';
const keptBrain = () => window.atlasKeep.get(ASK_BRAIN) || '';
// The primary model for coding answers from the moment Atlas is opened. Another pick after that counts until Atlas is opened anew.
let brainPicked = false;
function usePrimary(id, first) {
  if (!id || (first && (brainPicked || st.ask.jobId))) return;
  brainPicked = true;
  st.ask.brainId = id; window.atlasKeep.set(ASK_BRAIN, id);
}

// ---- work in steps (ws-flow.js) and who does what (ws-team.js) ----

const FRESH = 'atlas.ws.fresh';      // when the conversation of a workspace was last begun anew: what was done before that is not brought back
const freshAt = () => { try { return JSON.parse(window.atlasKeep.get(FRESH) || '{}') || {}; } catch { return {}; } };
let flows = null, team = null, tasks = null, second = null, kept = null, askFor = '';

function startAsk() {
  const redraw = id => { if (id !== st.id || !els.askForm) return; renderAskHead(); renderAskLog(); renderAskForm(); };
  team = teamDesk({ redraw });
  flows = flowDesk({ live, redraw, told: (id, state) => { if (id === st.id && ['waiting', 'done', 'failed'].includes(state)) tellAloud(state); }, here: () => st.id, talk: id => id === st.id ? st.ask : talks.get(id), waitFor, answered: onAnswer, follow: id => { els.pace?.start(); els.pace?.follow(id); },
    fresh: id => freshAt()[id] || 0, newTurn: flow => ({ question: flow.goal, sent: flow.goal, kind: flow.kind, text: '', jobId: null, done: false, brain: 'Atlas' }) });
  tasks = taskDesk({ live, redraw, here: () => st.id, talk: id => id === st.id ? st.ask : talks.get(id), waitFor, answered: onAnswer, follow: id => { els.pace?.start(); els.pace?.follow(id); },
    reload: () => loaded ? loadList() : null, reveal: () => { if (cols.askShut) setCols({ askShut: false }); },
    write: canWrite, model: () => st.ask.brainId, review: openReview, changed: () => { lookAtDisk(0); loadGit().then(() => renderSide()); }, unsaved: paths => st.tabs.filter(t => t.dirty && paths.includes(t.path)).map(t => t.title) });
  els.body.before(tasks.notice);
  kept = talksDesk({ live, redraw, here: () => st.id, talk: id => id === st.id ? st.ask : talks.get(id), places: () => [st.id, ...talks.keys()].filter(Boolean), waitFor, answered: onAnswer, follow: id => { els.pace?.start(); els.pace?.follow(id); }, jump: () => askFollow?.jump() });
  second = secondDesk({ live, redraw, here: () => st.id, talk: id => id === st.id ? st.ask : talks.get(id), waitFor, answered: onAnswer, follow: id => { els.pace?.start(); els.pace?.follow(id); }, write: canWrite, model: () => st.ask.brainId, primary: usePrimary, open: openFile, jump: () => askFollow.jump() });
}

let tips = null, tipTimer = 0;
/** Looks for a tip a moment later, when what was opened or answered has settled. */
function tipSoon() { clearTimeout(tipTimer); tipTimer = setTimeout(() => tips.check(), 1200); }
const isPreview = t => t?.type === 'file' && isPage(t.path) && t.mode === 'preview';
/** A page of the project to show: the open one, one that an answer made, or one in the top folder. */
const somePage = () => { const t = curTab(); return t?.type === 'file' && isPage(t.path) ? t.path : st.ask.turns.flatMap(x => (x.undone ? [] : x.files || [])).findLast(f => f.change !== 'deleted' && isPage(f.path))?.path || st.tree.get('')?.entries.find(e => !e.dir && isPage(e.path))?.path || ''; };
/** The features that are easy to miss (ws-features.js), and the card that shows one at the right moment (tips.js). */
function startTips() {
  const name = () => ws()?.name || '', showAsk = () => { if (cols.askShut) setCols({ askShut: false }); };
  workspaceFeatures({
    open: () => !!ws() && !isShut(ws()), write: canWrite, free: () => !!ws()?.free, turns: () => st.ask.turns, looks: () => second.looks(st.id), pair: () => second.pair(st.id, name()), second: () => second.setup(st.id, name()), team: () => team.open(st.id, name()),
    checks: () => askCheck && askTools, check: () => { askCheck = askTools = true; window.atlasKeep.set('atlas.check.ws', '1'); window.atlasKeep.set('atlas.tools.ws', '1'); optionsOpen = true; showAsk(); renderAskForm(); els.askForm.querySelector('#ws-ask-check')?.focus(); },
    plans: () => flows.ready() && !st.ask.jobId && !flows.waiting(st.ask), plan: () => { showAsk(); pickWay('build'); }, hears: canRecord, talk: () => { showAsk(); askLive.button.click(); },
    page: somePage, pageOpen: () => isPreview(curTab()), point: pointAtPage, notes: () => !!notesNow(), openNotes: () => openNotes(null),
    wide: () => cols.askWide, roomy: () => sideBySide(), widen: () => setCols({ askWide: true, askShut: false }), mode: () => changeMode(null), tests: () => showTests(true), terminal: () => { if (!term.isOpen()) term.el.querySelector('[data-key="term-toggle"]')?.click(); }, find: () => showFiles(),
  });
  tips = tipBox('workspace', { calm: () => inView() && !st.ask.jobId && !flows.waiting(st.ask) && (!cols.askShut || cols.askWide) && !els.askForm.hidden && !els.askForm.querySelector('textarea')?.value.trim() && !(live.state?.approvals || []).length && !document.querySelector('dialog[open]') });
}
/** Opens the preview of a page and begins pointing, as soon as the page is there. */
async function pointAtPage() {
  const path = somePage(); if (!path) return;
  if (cols.askWide) setCols({ askWide: false });
  await openPreview(path);
  for (let i = 0; i < 30; i++) {
    const b = els.view.querySelector('[data-key="ws-point"]');
    if (b && !b.disabled) { if (!b.classList.contains('is-on')) b.click(); return; }
    await new Promise(r => setTimeout(r, 100));
  }
}

/** What the column asks the core when a workspace comes on the screen. */
function loadAsk(id) {
  if (askFor !== id) { askFor = id; st.ask.way = ''; st.ask.part = null; waysUi.more = false; }
  flows.load(id); team.load(id); tasks.load(id); second.load(id); pictures.load(); tipSoon();
}

const companyOf = name => (live.state?.brains || []).find(b => b.name === name || b.id === name)?.company || team.company(name);
const brainNow = () => (live.state?.brains || []).find(b => b.id === st.ask.brainId);
const pickWay = kind => { st.ask.way = kind; waysUi.more = false; renderAskForm(); els.askForm.querySelector('textarea')?.focus(); };
const typeInto = text => { const box = els.askForm?.querySelector('textarea'); if (!box) return; box.value = text; box.focus(); box.setSelectionRange(text.length, text.length); };

/** Code in a fence that is longer than any in it. */
const fenced = (text, lang = '') => { const f = '`'.repeat(Math.max(3, ...[...text.matchAll(/`{3,}/g)].map(m => m[0].length + 1))); return `${f}${lang}\n${text}\n${f}`; };
const partName = p => `${p.from ? (p.to > p.from ? `lines ${p.from} to ${p.to} of ` : `line ${p.from} of `) : ''}${nameOf(p.path || 'the results')}`;
const partNote = p => `This is about ${p.from ? partName(p).replace(nameOf(p.path), p.path) : p.path || 'this'}:\n\n${fenced(p.text)}`;

/**
 * Puts a request in the box, with the piece of code it is about: "Explain", "Change this..." or a test that failed.
 * It is only sent when the person presses Send. words: what stands in the box; kind: a way of working to choose with it.
 */
export function fillAsk({ path = '', from = 0, to = 0, text = '', words = '', kind = '' } = {}) {
  if (!els.askForm) return false;
  if (st.tabs.some(t => t.path === path && t.info?.sensitive)) { toast(`"${nameOf(path)}" is marked private, so it is never sent to a brain.`, true); return false; }
  if (text.length > MAX_SEND) { toast('That is too long to send in one go. Select a smaller part.', true); return false; }
  if (cols.askShut) setCols({ askShut: false });
  st.ask.part = text ? { path, from, to, text } : null;
  st.ask.way = flows.ready() && wayOf(kind) && (canWrite() || !wayOf(kind).change) ? kind : '';
  const typed = els.askForm.querySelector('textarea')?.value.trim();
  renderAskForm();
  typeInto(typed && typed !== words.trim() ? `${words.trimEnd()}\n${typed}` : words);
  return true;
}

/** What goes along with a request that is worked on in steps: the core reads the files itself, so only where to look is said. */
function flowContext(seen) {
  const tab = curTab(), last = st.ask.turns.findLast(t => t.done && !t.error && t.text);
  return [
    tab?.type === 'file' && !tab.info.sensitive ? `The file ${tab.path} is open on the screen.` : '',
    st.ask.part ? partNote(st.ask.part) : '', seen.note,
    last ? `Before this I asked: ${last.question.slice(0, 1000)}\nThe answer was: ${last.text.slice(0, 3000)}` : '',
  ].filter(Boolean).join('\n\n');
}

/** Sends the request as work in steps. */
async function startWay(words, aloud = false) {
  const way = wayOf(st.ask.way), goal = words || way.goal, here = st.id, brainId = st.ask.brainId;
  used('ws-plan');
  if (!goal) { toast(`${way.hint} Type it first, then press Start.`); return; }
  if (live.state?.toolsOn === false) return ask(goal, true, aloud, true);      // Atlas asks for them in the conversation
  handsOpen = true;
  try { if (!(await toolsAllowed())) { toast('Models on that PC may not work on your files. Choose another model under "Ask Atlas".', true); return; } } finally { handsOpen = false; }
  if (st.id !== here || st.ask.brainId !== brainId || st.ask.jobId) return changed(here, aloud, () => startWay(words, aloud));
  const seen = pointTake(), part = st.ask.part, context = flowContext(seen), lastSpoken = !!st.ask.turns.findLast(t => t.done && !t.error && t.text)?.spoken;      // its question goes along in the context
  const after = st.ask.turns.filter(t => t.done && t.jobId).map(t => t.jobId).slice(-4);      // so that a review knows what the last answers changed
  const turn = { question: goal, sent: goal, kind: way.kind, text: '', jobId: null, done: false, brain: 'Atlas', ...(aloud ? { spoken: true } : {}), seen: [...seen.labels, ...(part ? [partName(part)] : [])] };
  st.ask.turns.push(turn); st.ask.jobId = 'starting'; st.ask.stopSince = Date.now(); st.ask.way = ''; st.ask.part = null;
  const box = els.askForm.querySelector('textarea'); if (box && !aloud) box.value = '';
  renderAskHead(); renderAskLog(); renderAskForm();
  askFollow.start(); els.pace.start();
  try { await flows.start(turn, { workspaceId: here, kind: way.kind, goal, brainId, after, ...(context ? { context } : {}), ...(aloud ? { live: true } : lastSpoken ? { aloud: true } : {}) }); }
  catch (e) {
    // Not taken: everything goes back where it was, and the reason is said.
    const talk = here === st.id ? st.ask : talks.get(here);
    if (talk) talk.turns = talk.turns.filter(t => t !== turn);
    waitFor(here, null); seen.back();
    if (!aloud) toast(e.message, true);
    if (here !== st.id) { if (aloud) throw e; return; }
    st.ask.way = way.kind; st.ask.part = part; els.pace.clear();
    renderAskHead(); renderAskLog(); renderAskForm(); if (aloud) throw e; typeInto(words);
  }
}

const MAX_SEND = 60_000;
// Pictures that go with the next request: pasted, dropped, chosen, or the picture that is open (ask-pictures.js).
const askPics = askPictures(() => renderAskForm());
const openPicture = () => { const t = curTab(); return t?.type === 'file' && t.info.kind === 'image' && t.info.raw ? { name: t.title, raw: t.info.raw } : null; };

function renderAskHead() {
  if (!els.askHead) return;
  tasks.draw();
  const list = askChoices();
  if (!list.some(b => b.id === st.ask.brainId)) st.ask.brainId = list.find(b => b.id === keptBrain())?.id || list[0]?.id || '';
  swap(els.askHead,
    h('div', { class: 'panel-head ws-ask-top' }, h('h2', { text: 'Ask Atlas' }),
      st.ask.turns.length ? h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ask-new', onclick: () => { if (st.ask.jobId) { toast('Wait for the answer to finish first.', true); return; } startAgain(); els.pace.clear(); renderAskHead(); renderAskLog(); } }, 'Start again') : null,
      h('button', { type: 'button', class: 'btn small ws-wide-btn', 'data-key': 'ws-ask-wide', 'aria-pressed': String(cols.askWide), title: cols.askWide ? 'Show the open file again' : 'Give the answers the room of the open file', onclick: () => setCols({ askWide: !cols.askWide, askShut: false }) },
        label(cols.askWide ? 'right' : 'left', cols.askWide ? 'Make narrower' : 'Make wider', 15)),
      els.askFold),
    list.length ? h('div', { class: 'field inline ws-ask-brain' }, h('label', { for: 'ws-brain', text: 'Answered by' }),
      h('select', { id: 'ws-brain', title: 'The model that answers', 'data-key': 'ws-brain', onchange: e => { brainPicked = true; st.ask.brainId = e.target.value; window.atlasKeep.set(ASK_BRAIN, st.ask.brainId); renderAskHead(); renderAskForm(); } }, list.map(b => h('option', { value: b.id, selected: b.id === st.ask.brainId, text: b.online ? `${b.name} (online${b.company ? `, ${b.company}` : ''})` : b.name }))))
      : h('p', { class: 'note' }, icon('info', 17), h('span', {}, 'There is no brain that writes answers yet. ', h('a', { href: '#/brains', text: 'Add one on the Brains screen.' }))),
    planLine(list.find(b => b.id === st.ask.brainId)), list.length ? [team.line(st.id, ws()?.name || ''), second.line(st.id, ws()?.name || ''), second.who(st.id)] : null);
}

/** An empty conversation. A plan that still waited for a yes is let go. */
function startAgain() {
  for (const t of st.ask.turns) if (t.flow?.state === 'waiting') flows.stop(t);
  window.atlasKeep.set(FRESH, JSON.stringify(Object.fromEntries([...Object.entries(freshAt()).filter(([id]) => id !== st.id).slice(-30), [st.id, Date.now()]])));
  const talk = st.ask, gone = talk.turns, from = st.id; talk.turns = [];
  // Held here only, and only as long as the message with Undo stands there.
  if (gone.length) toast('A new conversation.', { undo: () => { const t = from === st.id ? st.ask : talks.get(from); if (!t) return; t.turns = [...gone, ...t.turns]; if (t === st.ask) { renderAskHead(); renderAskLog(); renderAskForm(); } } });
  renderAskForm(); tipSoon();
}

function askContext() {
  const tab = curTab();
  if (!tab || tab.type !== 'file') return { line: '' };
  if (tab.info.kind !== 'text') return { line: `"${tab.title}" is not a text file, so only your question is sent.` };
  if (tab.info.sensitive) return { line: `"${tab.title}" is marked private because files like it usually hold passwords or keys. Atlas never sends it to a brain, so only your question is sent.`, private: true };
  const text = tab.editor ? tab.editor.value() : (tab.draft ?? tab.saved);
  if (text.length > MAX_SEND) return { line: `"${tab.title}" is too long to send whole, so only your question is sent.` };
  return { tab, text, line: `Your question is sent with the text of "${tab.title}" to ${st.ask.brainId === AUTO.id ? 'the brain Atlas chooses' : brainNow()?.online ? `${brainNow().name}, over the internet` : 'the brain you chose'}.` };
}

/** What stands over the box: what goes along with the next request. While Atlas works or waits, the box itself says what typing does. */
function formLine(ctx, plan) {
  if (st.ask.jobId || plan) return { line: '' };
  if (!st.ask.way || askPics.count) return askPics.count && st.ask.way ? { line: 'With a picture, Atlas starts at once, without a plan first.' } : ctx;
  const tab = curTab();
  return { line: tab?.dirty ? `"${tab.title}" has changes that are not saved. Atlas works with the saved file.` : '' };
}

/** The microphone begins a live conversation (home-live.js). For whoever wants it only to write, it puts words in the box: the person reads them and presses Send (home-voice.js). */
let askVoice = null, askLive = null;
const MOVED = 'Another workspace is open now.';
/** Spoken words that could not be sent go into the box of the workspace they were said in, after what stands there. They stay marked as spoken. */
function keepWords(words, where = st.id) {
  const more = old => [String(old ?? '').trimEnd(), words].filter(Boolean).join('\n');
  if (where !== st.id) { const t = talks.get(where); if (t) Object.assign(t, { typed: more(t.typed), heard: true }); return; }
  const box = els.askForm?.querySelector('textarea'); if (box) { box.value = more(box.value); askVoice.mark(true); }
}
const typeInto4 = words => { const box = els.askForm?.querySelector('textarea'); if (box && !box.value.trim()) box.value = words; };
function renderAskForm() {
  if (!els.askForm) return;
  const ctx = askContext();
  const old = els.askForm.querySelector('textarea');
  const typed = old?.value || '';
  const inside = els.askForm.contains(document.activeElement);
  const had = old && document.activeElement === old ? [old.selectionStart, old.selectionEnd] : null;      // typing carries on after a redraw
  const running = st.ask.jobId && st.ask.jobId !== 'starting' ? st.ask.jobId : '';
  const flow = flows.running(st.ask), plan = flows.waiting(st.ask), way = !plan && !st.ask.jobId ? wayOf(st.ask.way) : null;
  const say = formLine(ctx, plan);
  if (plan) els.pace?.clear();      // the room goes to the plan
  const input = h('textarea', { id: 'ws-ask-q', rows: 2, value: typed, 'data-key': 'ws-ask-q', 'aria-label': 'Your question or request',
    placeholder: st.ask.jobId === 'starting' ? 'You can already type what comes next' : running ? 'Add something while Atlas works. For example: make the title bigger too' : plan ? 'What should be different in the plan?' : way ? way.hint : ctx.tab ? 'For example: explain this file' : 'Ask something, or say what you want' });
  const send = h('button', { type: 'submit', class: `btn${plan ? '' : ' primary'}`, 'data-key': 'ws-ask-send', disabled: !st.ask.brainId || !!st.ask.jobId }, h('span', { text: plan ? 'Plan again' : way ? 'Start' : 'Send' }), icon('send', 16));
  // While an answer is being written, Stop stands where Send was: always in sight, however far the answers are scrolled.
  const stop = running || flow ? h('button', { type: 'button', class: 'btn danger-outline', 'data-key': 'ask-stop', onclick: e => tooSoon(st.ask.stopSince) ? toast(EARLY_WORDS) : flow ? flows.stop(flow, e.currentTarget) : act(e.currentTarget, () => api(`/api/jobs/${q(running)}/stop`, { method: 'POST' })) }, label('stop', 'Stop', 15)) : null;
  const add = running ? h('button', { type: 'submit', class: 'btn', 'data-key': 'ask-add', title: 'The model reads it at its next step. Nothing is stopped.' }, label('plus', 'Add', 15)) : null;
  const idle = !st.ask.jobId && !plan;
  const quick = idle && !flows.ready() && ctx.tab ? h('div', { class: 'ws-quick' }, ['Explain this file', 'Find mistakes', canWrite() ? 'Tidy it up' : null].filter(Boolean).map(t => h('button', { type: 'button', class: 'btn small', onclick: () => { input.value = t; input.focus(); } }, t))) : null;
  const ways = !idle || !flows.ready() ? null : way ? wayChosen(way.kind, () => { st.ask.way = ''; renderAskForm(); els.askForm.querySelector('textarea').focus(); })
    : st.ask.turns.length ? waysRow(canWrite(), waysUi, pickWay, renderAskForm) : null;      // before the first question they stand in the empty conversation
  const part = st.ask.part && !plan ? h('div', { class: 'ws-point-chips' }, h('span', { class: 'ws-point-chip' }, icon('file', 14), h('span', { class: 'ws-point-word', text: `with ${partName(st.ask.part)}` }),
    h('button', { type: 'button', class: 'ws-point-off', 'data-key': 'part-off', 'aria-label': 'Leave this part out', title: 'Leave this part out', onclick: () => { st.ask.part = null; renderAskForm(); } }, icon('cross', 13)))) : null;
  // A plan that waits is answered in words, so pictures and options have no place there.
  const pics = plan ? null : askPics.buttons(openPicture());
  swap(els.askForm, ways, say.line ? h('p', { class: `ws-ask-ctx${say.private ? ' private' : ''}`, role: 'note' }, icon(say.private ? 'lock' : 'file', 15), h('span', { text: say.line })) : null,
    // The choices are for the next question, so while an answer is written the room goes to the answer.
    quick, pointChips(), part, askPics.strip(), st.ask.jobId ? null : askPics.word(live.state?.brains || [], st.ask.brainId, AUTO.id, id => { brainPicked = true; st.ask.brainId = id; window.atlasKeep.set(ASK_BRAIN, id); renderAskHead(); renderAskForm(); }),
    askVoice.bar, input, idle && optionsOpen ? askOptions() : null, h('div', { class: 'ws-ask-go' }, pics, idle ? optionsButton() : null, h('span', { class: 'ws-ask-end' }, askLive.button, askVoice.button, add, stop || send)));
  if (had) { input.focus({ preventScroll: true }); try { input.setSelectionRange(had[0], had[1]); } catch { /* the caret goes to the end */ } }
  else if (inside && !els.askForm.contains(document.activeElement)) input.focus({ preventScroll: true });      // the button that was pressed is not there any more
  els.askForm.onsubmit = e => { e.preventDefault(); sendAsk(input); };
  askPics.bind(els.askForm, input);
  // Enter sends and Shift+Enter begins a new line, as in the other conversations. An empty box is only sent on purpose.
  input.addEventListener('keydown', e => { if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing) return; e.preventDefault(); if (e.ctrlKey || e.metaKey || input.value.trim()) sendAsk(input); });
}
/** Words a microphone wrote down are a request like any other, but never the yes to a plan: they may have been misheard. */
async function sendAsk(input) {
  if (askVoice.heard() && flows.waiting(st.ask) && saysGo(input.value)) { toast('A spoken yes does not start a plan. Press "Go ahead" under the plan.'); return; }
  await ask(input.value); if (!els.askForm.querySelector('textarea')?.value.trim()) askVoice.sent();
}

/**
 * What was said in the live conversation: a request like any other, which begins when the person pauses. Gives the turn that is answered
 * aloud, or only what Atlas says to it. A spoken yes starts no plan and answers no question, because it may have been misheard.
 */
async function sayAloud(words, where) {
  if (where !== st.id) throw new Error(MOVED);
  used('ws-live');
  if (!st.ask.brainId) throw new Error('Choose a model first. It is at the top of this column.');
  if (st.ask.jobId === 'starting' || handsOpen) throw new Error('The last request is just beginning. Say it again in a moment.');
  if (st.ask.jobId) {
    try { await addRemark(words, true); return { note: 'I take that along.' }; }
    // It ends at this moment: then this is the next request.
    catch (e) { if (e.status !== 409) throw e; for (let i = 0; i < 20 && where === st.id && st.ask.jobId; i++) await new Promise(r => setTimeout(r, 150)); if (where !== st.id) throw new Error(MOVED); if (st.ask.jobId) throw e; }
  }
  const plan = flows.waiting(st.ask);
  if (plan) {
    if (saysGo(words) || isNod(words)) return { note: 'A spoken yes does not start a plan. Press "Go ahead" under the plan.' };
    if (!(await flows.again(plan, words, true))) throw new Error('The plan was not changed. You can read why on the screen.'); return { note: 'I change the plan. You will see it on the screen.' };
  }
  if (st.ask.way && !askPics.count) { const begun = await startWay(words, true); if (where !== st.id) return {}; if (begun) return { turn: begun }; if (!st.ask.jobId) throw new Error('That was not started. You can read why on the screen.'); return { note: 'I am on it.' }; }
  const turn = await ask(words, false, true); if (!turn) throw new Error('That was not sent. You can read why on the screen.'); return { turn };
}
/** "Stop" was said, or the button for it pressed, and this is not work that the conversation began. */
async function haltAloud() {
  const where = st.id; for (let i = 0; i < 20 && st.ask.jobId === 'starting' && st.id === where; i++) await new Promise(r => setTimeout(r, 150)); if (st.id !== where) return false;
  const flow = flows.running(st.ask), id = st.ask.jobId; if (flow) return flows.stop(flow); if (!id || id === 'starting') return false;
  await api(`/api/jobs/${q(id)}/stop`, { method: 'POST' }); return true;
}
/** What becomes of work that the conversation did not begin is said too. */
const tellAloud = result => askLive?.tell(result === 'failed' ? 'That did not work. You can read why on the screen.' : result === 'waiting' ? 'The plan is on the screen. Press "Go ahead" when it is right, or tell me what should be different.' : 'I am done. The answer is on the screen.');

const optionsButton = () => h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ws-options', 'aria-expanded': String(optionsOpen), onclick: () => { optionsOpen = !optionsOpen; renderAskForm(); } },
  label(optionsOpen ? 'up' : 'down', live.state?.toolsOn === false || !askTools ? 'Options (tools are off)' : 'Options', 15));

/** The two ticks, and the notes a model reads first. */
function askOptions() {
  const off = live.state?.toolsOn === false;
  const tick = (id, on, words, sub, set, disabled = false) => h('label', { class: `check-line use-tools${disabled ? ' is-off' : ''}`, for: id },
    h('input', { type: 'checkbox', id, 'data-key': id, checked: on, disabled, onchange: e => { set(e.target.checked); renderAskForm(); } }), h('span', {}, words, h('span', { class: 'check-sub', text: sub })));
  return h('div', { class: 'ws-ask-options' },
    tick('ws-ask-tools', askTools && !off, 'Let Atlas use tools', off ? 'Tools are off for this PC.' : !canWrite() ? 'It can look through this folder itself. It cannot change anything here, because Atlas may only read here.'
      : ws()?.free ? 'It can change files, run commands and test its work in this folder without asking you each time.' : 'It can look through this folder itself, and make or change files. It asks you first.',
    v => { askTools = v; window.atlasKeep.set('atlas.tools.ws', v ? '1' : '0'); }, off),
    off ? need('tools', 'Atlas needs tools to read and change your files.', { then: () => { askTools = true; window.atlasKeep.set('atlas.tools.ws', '1'); renderAskForm(); } }) : null,
    canWrite() && askTools && !off ? tick('ws-ask-check', askCheck, 'Have changed code checked', 'A second look before the answer is finished. It takes longer.', v => { askCheck = v; window.atlasKeep.set('atlas.check.ws', v ? '1' : '0'); }) : null,
    st.id ? h('button', { type: 'button', class: 'linkish', 'data-key': 'ask-notes', title: 'What Atlas reads about this project before every task', onclick: e => openNotes(e.currentTarget) }, 'Project notes') : null, tasks.link());
}

/** Under a question: what from the live preview went along with it. */
const seenLines = seen => (seen || []).map(l => h('div', { class: 'ws-turn-file ws-turn-seen' }, icon('hand', 13), h('span', { text: `with: ${l}` })));

/** The PCs the owner was asked about since this screen was opened: one question for each is enough. */
const handsAsked = new Set();
let handsOpen = false;

/** A brain on another PC works on files here only when the owner allows that PC. Asked right before the first question to it; answers whether tools may be used. */
async function toolsAllowed() {
  const b = (live.state?.brains || []).find(x => x.id === st.ask.brainId);
  if (!b?.pool || !b.hands?.able || b.hands.on) return true;
  if (handsAsked.has(b.pool.peerId)) return false;
  handsAsked.add(b.pool.peerId);
  return handsBox(b.pool.peerId, b.pool.peerName);
}

/** What stands under a question until the first words arrive: why nothing is written yet. */
function startWords(s, j) {
  if (!j) return 'Sending...';
  if (s.switch?.state !== 'open' && j.state !== 'running') return 'Atlas is paused, so this waits. Press Open on the Dashboard to carry on.';
  if ((s.loaded || []).some(l => l.brainId === j.brainId && l.state === 'loading')) return 'Starting the model. This can take a minute the first time...';
  if (j.state === 'queued') return plainReason((s.queue || []).find(x => x.id === j.id)?.reason) + '...';
  return 'Thinking...';
}

/** Something more for the answer that is being worked on. Nothing is stopped: the model reads it at its next step. */
async function addRemark(words, aloud = false) {
  const id = st.ask.jobId, turn = st.ask.turns.find(t => t.jobId === id), box = els.askForm.querySelector('textarea');
  if (!turn || adding) { if (aloud) throw new Error('That was not taken along. Say it again in a moment.'); notYet(false, 'That was not added yet. Send it again in a moment.'); return; }
  adding = true;
  const seen = pointTake(), shots = askPics.take(), part = st.ask.part, said = withShots({ text: words, read: false, seen: [...seen.labels, ...(part ? [partName(part)] : [])] }, shots);      // what was pointed at in the preview goes along
  (turn.added ||= []).push(said); st.ask.part = null;
  if (box && !aloud) box.value = '';
  renderAskLog(); if (part) renderAskForm();
  try { await api(`/api/jobs/${q(id)}/remark`, { method: 'POST', body: { text: [words, seen.note, part ? partNote(part) : ''].filter(Boolean).join('\n\n'), ...(shots.length ? { images: shots } : {}), ...(aloud ? { live: true } : {}) } }); }
  catch (e) {
    // Not taken: the words go back where they were typed.
    turn.added = turn.added.filter(a => a !== said); seen.back(); st.ask.part = part; renderAskForm();
    if (!aloud) typeInto4(words);
    askPics.put(shots);
    renderAskLog(); if (aloud) throw e; toast(e.message, true);
  } finally { adding = false; }
}
let adding = false;

/** Puts back every file one answer changed. */
async function undoAnswer(turn, btn) {
  if (!canWrite() || !turn.jobId) return;
  const dirty = st.tabs.filter(t => t.dirty && turn.files.some(f => f.path === t.path));
  if (!(await confirmBox('Undo everything this answer changed?', ['Files it changed or deleted go back to how they were before, and files it made are taken away. That counts for files its commands changed in the project too.', 'Atlas keeps a copy of how they are now. Files you changed after the answer are left alone. Folders such as node_modules and build, and things outside the project, do not go back.', ...(dirty.length ? [`Your unsaved changes in ${dirty.map(t => t.title).join(', ')} stay open and are not saved.`] : [])], 'Undo the changes', false))) return;
  await act(btn, async () => {
    const out = await api(`${base()}/undo-answer`, { method: 'POST', body: { answer: turn.jobId }, pinFor: 'undo the changes of this answer' });
    turn.undone = { ...out, undone: [...new Set([...(turn.undone?.undone || []), ...out.undone])] }; turn.undoneKey = JSON.stringify(turn.undone);
    for (const dir of [...st.tree.keys()]) await loadFolder(dir);
    renderFiles(); loadGit().then(() => renderSide());
    for (const p of new Set([...out.undone, ...turn.files.map(f => f.path)])) { const tab = st.tabs.find(x => x.key === 'file:' + p); if (tab && !tab.dirty) reloadTab(tab, true).catch(() => {}); }
    st.tabs.find(t => t.key === `review:${turn.jobId}`)?.review.load();
    renderAskLog(); renderTools();
    toast(out.left.length ? 'Some files were left as they are. See the list under the answer.' : `Undone: ${plural(out.undone.length, 'file')}.`, !!out.left.length);
  });
}

/** plain: a question of its own, whatever way of working is chosen. aloud: it was spoken, and is answered aloud. Gives the turn of the conversation then. */
/** Nothing is ever not sent without a word: whoever speaks hears it from sayAloud, everybody else reads it here. What was typed stays in the box. */
function notYet(aloud, why = 'The last request is just beginning. Send it again in a moment.') { if (!aloud) toast(why); }
/** Right after the start the list of models may still be on its way: then a question waits for it a moment. */
async function modelThere(aloud) {
  const where = st.id; handsOpen = true;
  try { for (let i = 0; i < 50 && where === st.id && !st.ask.brainId && !(live.state && !askChoices().length); i++) { renderAskHead(); if (!st.ask.brainId) await new Promise(r => setTimeout(r, 200)); } } finally { handsOpen = false; }
  if (where === st.id && st.ask.brainId) { renderAskForm(); return true; }
  notYet(aloud, where !== st.id ? MOVED : 'No model can answer yet. Add one on the Brains screen, then send it again.'); return false;
}
/** While something was looked up the model, the workspace or the conversation became another one. again: what to do when only the model did. */
function changed(where, aloud, again) {
  if (st.id !== where) { notYet(aloud, 'Another workspace is open now. What you typed waits in the other one.'); return; }
  if (st.ask.jobId) { notYet(aloud); return; }
  return again();
}

async function ask(text, plain = false, aloud = false, needsTools = false) {
  const words = text.trim(), again = () => ask(text, plain, aloud, needsTools);
  if (words && st.ask.jobId && st.ask.jobId !== 'starting') return addRemark(words);
  if (words && (st.ask.jobId || handsOpen)) { notYet(aloud); return; }
  if (words && !st.ask.brainId) { if (await modelThere(aloud)) return again(); return; }
  if (!plain && !st.ask.jobId && st.ask.brainId && !handsOpen) {
    const plan = flows.waiting(st.ask);
    if (plan) {
      if (!words) { toast('Type what should be different, or press "Go ahead" under the plan.'); return; }
      const box = els.askForm.querySelector('textarea'); if (box) box.value = '';
      if (!(await (saysGo(words) ? flows.go(plan) : flows.again(plan, words)))) { const now = els.askForm.querySelector('textarea'); if (now && !now.value) now.value = words; }
      return;
    }
    if (st.ask.way && !askPics.count) { await startWay(words); return; }
  }
  if (!words && askPics.count && !st.ask.jobId) { toast('Type what Atlas should do with the picture, then send.'); return; }
  if (!words) return;
  if (askPics.count) {
    const brain = st.ask.brainId, where = st.id;
    handsOpen = true;
    try { if (!(await askPics.ready(live.state?.brains || [], brain, AUTO.id))) return; } finally { handsOpen = false; }
    if (st.ask.brainId !== brain || st.id !== where || st.ask.jobId) return changed(where, aloud, again);
  }
  let useTools = askTools && live.state?.toolsOn !== false, noHands = false;
  if (useTools) {
    const brain = st.ask.brainId, where = st.id;
    handsOpen = true;
    try { noHands = !(await toolsAllowed()); } finally { handsOpen = false; }
    if (st.ask.brainId !== brain || st.id !== where || st.ask.jobId) return changed(where, aloud, again);
    if (noHands) useTools = false;
  }
  const ctx = askContext();
  const lang = ctx.tab?.info.language || '';
  let content = ctx.tab
    ? `${words}\n\nThis is the file ${ctx.tab.path}:\n\n\`\`\`${lang === 'text' ? '' : lang}\n${ctx.text}\n\`\`\`\n\n${useTools && canWrite() && !ctx.tab.dirty ? 'If you change the file, change it in the workspace with your file tools. Do not paste the whole file into your answer. Then say in a sentence what you changed.' : 'If you change the file, give the complete new file in one code block, and say in a sentence what you changed.'}`
    : words;
  const seen = pointTake();      // what was pointed at in the preview, or its faults: marked there as reported by the page
  if (seen.note) content += `\n\n${seen.note}`;
  const part = st.ask.part; st.ask.part = null; st.ask.way = '';
  if (part) content += `\n\n${partNote(part)}`;
  const messages = earlier(st.ask.turns, ctx.tab?.path), after = st.ask.turns.filter(t => t.done && t.jobId).map(t => t.jobId).slice(-4);
  const shots = askPics.take();
  const turn = withShots({ question: words, sent: content, text: '', jobId: null, done: false, filePath: ctx.tab?.path || '', fileText: ctx.text, withFile: ctx.tab?.title || '', seen: [...seen.labels, ...(part ? [partName(part)] : [])], auto: st.ask.brainId === AUTO.id, brain: st.ask.brainId === AUTO.id ? 'Atlas' : texters().find(b => b.id === st.ask.brainId)?.name || 'Brain' }, shots);
  if (noHands) turn.note = 'Sent as a plain question, because models on that PC may not work on your files.';
  st.ask.turns.push(turn);
  st.ask.jobId = 'starting'; const here = st.id;
  const box = els.askForm.querySelector('textarea'); if (box && box.value.trim() === words) box.value = '';      // "Finish these" leaves alone what is being typed
  renderAskHead(); renderAskLog(); renderAskForm();
  askFollow.start();
  els.pace.start();
  try {
    const job = await api('/api/chat', { method: 'POST', body: { brainId: st.ask.brainId, messages: [...messages, { role: 'user', content, ...(shots.length ? { images: shots } : {}) }], ...(outsideOf(st.ask.turns) ? { heard: true } : {}), ...(st.id && !noHands ? { workspaceId: st.id } : {}), space: 'workspace', check: askCheck, after, ...(useTools ? { tools: true } : {}), ...(noHands ? {} : { mayAsk: true, needsTools }), ...(aloud ? { live: true } : {}) } });
    turn.jobId = job.id; turn.aloud = aloud; if (aloud) turn.spoken = true; waitFor(here, job.id);
    if (st.id === here) els.pace.follow(job.id);
    renderAskForm(); return job.turn;
  } catch (e) { turn.done = true; turn.error = e.message; seen.back(); if (st.id === here) st.ask.part = part; waitFor(here, null); if (st.id === here) els.pace.clear();
    // It was not sent: the words and pictures go back where they were typed.
    if (st.id === here && !aloud && !plain) { typeInto4(words); askPics.put(shots); }
    renderAskLog(); renderAskForm(); if (aloud) throw e; }
}

/** An answer made a web page, and nothing is open: the page is shown. Where the parts stand under each other the person stays where they read. */
function showMade(turn, j) {
  if (j.result !== 'ok' || !st.ask.turns.includes(turn) || st.ask.turns.at(-1) !== turn || st.tabs.length || !sideBySide()) return;
  const page = startPage((turn.files || []).filter(f => f.change === 'made' && isPage(f.path)).map(f => f.path));
  if (page) openPreview(page).catch(() => {});
}

function onAnswer(j) {
  const turn = turnOf(j.id);
  if (!turn || flows.planEnded(turn, j)) return;
  const fresh = !turn.done && !(Date.now() - j.finishedAt > 60_000);
  if (j.granted) { askTools = true; window.atlasKeep.set('atlas.tools.ws', '1'); }      // the person said yes to it in the conversation
  turn.text = j.text ?? turn.text;
  turn.done = true; turn.tool = null; turn.toolKey = '';
  turn.ranOn = j.ranOn || '';
  turn.notes = j.notes || []; turn.report = j.report || null;
  if (j.plan) turn.plan = j.plan;
  // The core knows every file it changed, also in folders that are not open here. What a command changed was found by looking.
  if (j.changes) { turn.canUndo = j.changes.length > 0; const known = new Set(j.changes.map(f => f.path)); turn.files = [...j.changes, ...(turn.files || []).filter(f => !known.has(f.path) && !f.path.endsWith('/'))]; }
  if (j.helpers) { turn.helpers = j.helpers; turn.teamKey = JSON.stringify(j.helpers); }
  if (turn.auto && j.brainName) turn.brain = j.brainName;
  turn.route = j.route || null;
  turn.vote = j.vote ?? null;
  if (j.result === 'failed') turn.error = j.detail || 'The brain could not answer.';
  else if (j.result === 'stopped' && !turn.flow) turn.note = turn.text ? 'Stopped before the end.' : 'Stopped with the Stop button before anything was written.';
  if (!turn.aloud && !turn.flow && j.result !== 'stopped' && st.ask.jobId === j.id) tellAloud(j.result);
  for (const t of [st.ask, ...talks.values()]) if (t.jobId === j.id) t.jobId = null;
  renderAskLog(); renderAskForm(); renderTools(); tipSoon();
  if (fresh) showMade(turn, j);
}

/** The words so far, a few times a second. Only the pieces that changed are made anew, so a selection and the scroll place are kept. */
function writeAnswer(turn) {
  if (turn.writing) return;
  const wait = 120 - (Date.now() - (turn.wroteAt || 0));
  if (wait > 0) { turn.writing = setTimeout(() => { turn.writing = 0; if (turn.node?.isConnected) { writeAnswer(turn); askFollow.wrote(); } }, wait); return; }
  turn.wroteAt = Date.now();
  const now = [...renderMarkdown(turn.text).el.childNodes], was = [...turn.node.childNodes];
  for (const [i, el] of now.entries()) { if (!was[i]) turn.node.append(el); else if (!was[i].isEqualNode(el)) was[i].replaceWith(el); }
  for (const el of was.slice(now.length)) el.remove();
}
function paintAnswer(turn) {
  if (!turn.node || !turn.node.isConnected) { renderAskLog(); return; }
  writeAnswer(turn);
  turn.bodyEl.querySelector('.working')?.remove();
  askFollow.wrote();
}

/**
 * After a tool worked: read the open folders again and say which files were made or changed.
 * The core's own word is used when it sends one (path, change); otherwise the folders are compared.
 */
async function filesAfterTool(turn, u) {
  const before = new Map();
  for (const out of st.tree.values()) for (const e of out.entries || []) if (!e.dir) before.set(e.path, e.changedAt);
  for (const dir of [...st.tree.keys()]) await loadFolder(dir);
  renderFiles(); loadGit().then(() => renderSide());
  const found = [];
  if (u.path) found.push({ path: String(u.path), change: u.change === 'made' || u.change === 'deleted' ? u.change : 'changed' });
  else for (const out of st.tree.values()) for (const e of out.entries || []) {
    if (e.dir) continue;
    if (!before.has(e.path)) found.push({ path: e.path, change: 'made' });
    else if (before.get(e.path) !== e.changedAt) found.push({ path: e.path, change: 'changed' });
  }
  // What was there and is not any more. Only where the folder could be read again: otherwise nothing is known.
  if (!u.path) for (const p of before.keys()) { const out = st.tree.get(dirOf(p)); if (out?.entries && !out.error && !out.entries.some(e => e.path === p)) found.push({ path: p, change: 'deleted' }); }
  if (!found.length) return;
  turn.files ||= [];
  for (const f of found) { const old = turn.files.find(x => x.path === f.path); if (old) { if (old.change !== 'made' || f.change === 'deleted') old.change = f.change === 'made' && old.change === 'deleted' ? 'changed' : f.change; } else turn.files.push(f); }
  // A file that is open and has no unsaved changes shows the new text at once.
  for (const f of found) { const tab = st.tabs.find(x => x.key === 'file:' + f.path); if (tab && !tab.dirty && f.change !== 'deleted') reloadTab(tab).catch(() => {}); }
  renderAskLog();
}

/** "Save as a file..." above a piece of code in an answer. */
async function saveBlock(block, btn, said) {
  if (!ws()) return;
  if (!canWrite()) {
    if (!(await confirmBox('Atlas may only read here', ['Allow changes to save files here?', 'Atlas keeps a copy of anything it changes or deletes, so you can put it back.'], 'Allow changes', false))) return;
    try { await api(base(), { method: 'PATCH', body: { write: true }, pinFor: 'allow changes in this workspace' }); }
    catch (e) { if (!e.cancelled) toast(e.message, true); return; }
    toast('Saved. Files in this workspace can now be changed.');
    await loadList();
    for (const t of st.tabs) if (t.editor) t.editor.setReadOnly(false);
    renderSide(); renderViewer(); renderAskLog(); term.refresh();
  }
  const dir = st.sel ? (st.sel.dir ? st.sel.path : dirOf(st.sel.path)) : '';
  const name = await askName('Save as a file', dir ? `It will be saved in the folder "${dir}" of the workspace "${ws().name}".` : `It will be saved in the top folder of the workspace "${ws().name}".`, suggestName(block.language, block.before), 'Save the file');
  if (!name) return;
  const path = join(dir, name);
  const text = block.text.endsWith('\n') ? block.text : block.text + '\n';
  await act(btn, async () => {
    try { await api(`${base()}/file`, { method: 'POST', body: { path, text, create: true }, pinFor: `save the file ${name}` }); }
    catch (e) {
      if (e.status !== 409) throw e;
      if (!(await confirmBox(`Replace "${name}"?`, ['A file with that name is already there.', 'Atlas keeps the earlier version, so you can put it back with "Older copies of files" under the file list.'], 'Replace it', false))) return;
      await api(`${base()}/file`, { method: 'POST', body: { path, text }, pinFor: `replace the file ${name}` });
    }
    st.sel = { path, dir: false };
    await refreshFolder(dir);
    const tab = st.tabs.find(x => x.key === 'file:' + path); if (tab && !tab.dirty) await reloadTab(tab);
    swap(said, icon('check', 15), h('span', { text: `Saved as ${path}.` }), h('button', { type: 'button', class: 'linkish', 'data-key': 'code-open', onclick: () => openFile(path) }, 'Open it'));
    toast(`Saved ${name} in ${dir ? `"${dir}"` : 'the top folder'}.`);
  });
}
const SAVE_BLOCK = { words: 'Save as a file...', run: saveBlock };

/** The complete new file in an answer, if there is one: the longest code block. */
function proposalOf(turn) {
  if (!turn.done || turn.error || !turn.filePath || turn.fileText === undefined) return null;
  const blocks = renderMarkdown(turn.text).blocks.filter(b => b.text.trim());
  if (!blocks.length) return null;
  const best = blocks.reduce((a, b) => (b.text.length > a.text.length ? b : a));
  const lines = best.text.split('\n').length, was = turn.fileText.split('\n').length;
  if (lines < Math.min(3, was) || lines < was * 0.4) return null;      // a snippet, not a whole file
  return best.text.endsWith('\n') || !turn.fileText.endsWith('\n') ? best.text : best.text + '\n';
}

function renderAskLog() {
  kept?.save();
  if (!els.askLog) return;
  if (!st.ask.turns.length) {
    const steps = flows.ready();
    swap(els.askLog, h('div', { class: 'ws-ask-empty' },
      h('p', { class: 'ws-ask-empty-title', text: steps ? 'What do you want to do?' : 'Ask about your files' }),
      steps ? waysList(canWrite(), pickWay) : null,
      h('p', { text: steps ? canWrite() ? 'Or type a question below.' : 'Atlas may only read here. To let it build here, press Permissions at the top.'
        : canWrite() ? 'Ask what something does, what is wrong with it, or say what you want made. For example: Make a web page called index.html that shows our opening hours.' : 'Open a file and ask what it does or what is wrong with it. Atlas may only read here, so nothing is changed.' }),
      team.online(st.id) === false ? noOnline() : null, kept.link(st.id), tasks.link()));
    return;
  }
  // Each turn's element is made once and then only brought up to date, so selected text stays selected
  // and the place the person scrolled to is not lost when a tool line or a button changes.
  let begin = null, again = false, doneTurn = null;
  keepNodes(els.askLog, st.ask.turns.flatMap(t => {
    t.meEl ||= h('div', { class: 'ws-turn me' }, h('div', { class: 'who', text: 'You' }), h('div', { class: 'text', text: t.question }),
      t.kind ? h('div', { class: 'ws-turn-file' }, icon(wayOf(t.kind)?.ico || 'try', 13), h('span', { text: wayOf(t.kind)?.name || '' })) : null,
      t.withFile ? h('div', { class: 'ws-turn-file' }, icon('file', 13), h('span', { text: `with ${t.withFile}` })) : null, seenLines(t.seen), thumbs(t.shots), lostLine(t));
    if (!t.el) { t.whoEl = h('div', { class: 'who' }); t.bodyEl = h('div', { class: 'ws-turn-body' }); t.extraEl = h('div', { class: 'ws-turn-extra' }); t.askEl = h('div', { class: 'approval-slot' }); second.draw(t); pictures.draw(t); t.flowEl = t.kind ? h('div', { class: 'ws-turn-flow' }) : null; t.el = h('div', { class: 'ws-turn' }, t.whoEl, t.flowEl, t.bodyEl, t.picEl, t.extraEl, t.secondEl, t.askEl); }
    const whoKey = t.brain + '|' + (t.ranOn || '');
    if (t.whoKey !== whoKey) { t.whoKey = whoKey; swap(t.whoEl, h('span', { text: plainBrain(t.brain, t.ranOn) }), t.ranOn ? h('span', { class: 'ran-on' }, icon('server', 13), h('span', { text: `Ran on ${t.ranOn}` })) : null); }
    if (t.flow) flows.draw(t, companyOf, () => { st.ask.way = t.flow.kind; renderAskForm(); typeInto(t.flow.goal === wayOf(t.flow.kind)?.goal ? '' : t.flow.goal); });
    // the words
    const bodyKey = isResting(t.flow) ? 'waiting' : t.error ? 'error:' + t.error : t.done ? 'done:' + t.text : 'writing';
    if (t.bodyKey !== bodyKey) {
      t.bodyKey = bodyKey;
      if (bodyKey === 'waiting') swap(t.bodyEl);
      else if (t.error) swap(t.bodyEl, h('p', { class: 'note bad', text: t.error }));
      else if (!t.done) { t.node = renderMarkdown(t.text).el; t.node.classList.add('ws-writing'); swap(t.bodyEl, t.node, h('p', { class: 'working', role: 'status', text: t.startWords || 'Sending...' })); }
      else { t.node = null; swap(t.bodyEl, renderMarkdown(t.text, { code: (block, pre) => codeBar(block, pre, { save: SAVE_BLOCK }) }).el); }
    }
    if (!t.done && !t.error) { const w = t.bodyEl.querySelector('.working'); if (w && (t.text || t.tool)) w.remove(); }
    const addKey = JSON.stringify(t.added || []);
    if (t.addKey !== addKey) {
      t.addKey = addKey; t.addEl ||= h('div', { class: 'ws-turn-added' });
      swap(t.addEl, (t.added || []).map(a => h('div', { class: 'ws-turn me' }, h('div', { class: 'who', text: 'You added' }), h('div', { class: 'text', text: a.text }), seenLines(a.seen), thumbs(a.shots), h('div', { class: 'ws-turn-file', text: a.read ? 'Atlas has read it.' : t.done ? 'The answer ended before it was read.' : 'Atlas reads it at its next step.' }))));
    }
    // what stands under the words
    const prop = proposalOf(t), open = t.done && !t.undone && !st.ask.jobId && canWrite() ? openOf(st.ask.turns, t) : [];
    const extraKey = JSON.stringify([pictures.covers(t), t.done, t.jobId, t.toolKey || '', (t.used || []).length, t.files || [], t.note || '', prop !== null, canWrite(), t.notes || [], (t.pics || []).length, t.route?.why || '', t.teamKey || '', t.done || t.partsKey || '', t.plan || [], t.undoneKey || '', open, t.report || null, !!st.ask.jobId]);
    if (t.extraKey !== extraKey) {
      t.extraKey = extraKey;
      const rep = t.done ? t.report : null, pageOf = rep && !t.undone ? rep.changed.find(f => f.change !== 'deleted' && isPage(f.path))?.path : '';
      const finish = open.length ? h('button', { type: 'button', class: 'btn small plan-finish', 'data-key': 'ask-finish', onclick: () => ask(finishWords(open), true) }, label('check', 'Finish these', 15)) : null;
      swap(t.extraEl,
        rep ? null : planLines(t.plan, t.done, finish), t.done || (t.flow && t.helpers?.length && t.tool?.name === 'use_helpers' && t.tool.state !== 'asking') || (t.tool?.state !== 'asking' && pictures.covers(t)) ? null : toolLine(t.tool), t.done ? null : partLines(t.parts), t.flow ? null : helperLines(rep ? t.helpers?.filter(p => !checkTold(p)) : t.parts && !t.done ? t.helpers?.filter(p => p.state !== 'done') : t.helpers, companyOf), usedLine(t.used),
        // Files, checks and the list stand together in the report. Without one, each stands for itself.
        rep ? reportCard(rep, { ui: (t.repUi ||= {}), list: planLines(t.plan, true), finish, extra: (t.files || []).map(f => f.path).filter(p => !rep.changed.some(f => f.path === p || p === f.path + '/')), review: t.canUndo && (!t.undone || t.undone.again) ? p => openReview(t.jobId, p) : null }) : null,
        !rep && t.files?.length ? h('ul', { class: 'ws-made', 'aria-label': 'Files this answer made or changed' }, t.files.map(f => h('li', {}, icon(f.change === 'deleted' ? 'remove' : f.change === 'made' ? 'plus' : 'pencil', 15),
          h('span', {}, f.change === 'made' ? 'Made ' : f.change === 'deleted' ? 'Deleted ' : 'Changed ', h('strong', { text: f.path })),
          f.change === 'deleted' || t.undone || f.path.endsWith('/') ? null : h('button', { type: 'button', class: 'linkish', 'data-key': 'made-open', onclick: () => openFile(f.path) }, 'Open'),
          isPage(f.path) && f.change !== 'deleted' && !t.undone ? h('button', { type: 'button', class: 'linkish', 'data-key': 'made-preview', onclick: () => openPreview(f.path) }, 'Preview') : null))) : null,
        t.done && t.canUndo && (!t.undone || t.undone.again) && canWrite() ? h('div', { class: 'row wrap ws-turn-go' }, h('button', { type: 'button', class: 'btn small', 'data-key': 'review-answer', onclick: () => openReview(t.jobId) }, label('eye', 'Review changes', 15)), pageOf ? h('button', { type: 'button', class: 'btn small', 'data-key': 'made-preview', title: pageOf, onclick: () => openPreview(pageOf) }, label('window', 'Preview', 15)) : null, h('button', { type: 'button', class: 'btn small', 'data-key': 'undo-answer', disabled: !!st.ask.jobId, title: st.ask.jobId ? 'Atlas is at work right now. You can undo this when it has finished.' : null, onclick: e => undoAnswer(t, e.currentTarget) }, label('history', t.undone ? 'Try to undo the rest' : 'Undo these changes', 15))) : null,
        t.undone ? h('p', { class: 'hint', role: 'status', text: [t.undone.undone.length ? `Undone: ${t.undone.undone.join(', ')}.` : '', ...t.undone.left.map(l => `Left as it is: ${l.path}, because ${l.why}.`)].filter(Boolean).join(' ') }) : null,
        (t.pics || []).map(p => p.el),
        t.done ? notesLines(t.notes, !!rep) : null,
        t.note ? h('p', { class: 'hint', text: t.note }) : null,
        t.done ? routeLine(t.route) : null,
        t.done && !t.error && t.text ? h('div', { class: 'answer-foot' }, copyAnswer(t.text), t.jobId && !t.old ? voteButtons(t.jobId, t.vote, v => { t.vote = v; }) : null) : null,
        prop !== null ? h('div', { class: 'ws-prop' },
          h('p', { class: 'ws-prop-line', text: `This answer has a new version of ${nameOf(t.filePath)}. Look at the change before you use it.` }),
          h('div', { class: 'row wrap' },
            h('button', { type: 'button', class: 'btn small', 'data-key': 'prop-show', onclick: () => showProposal(t) }, label('eye', 'Show the change', 15)),
            canWrite() ? h('button', { type: 'button', class: 'btn small primary', 'data-key': 'prop-apply-side', onclick: e => applyProposal(t, e.currentTarget) }, label('check', 'Apply to file', 15))
              : h('span', { class: 'hint', text: 'Atlas may only read here, so this cannot be applied.' }))) : null);
    }
    pictures.draw(t);
    if (second.draw(t, !t.error && !!t.canUndo && (!t.undone || t.undone.again), ws()?.name || '') && t === st.ask.turns.at(-1)) begin = t.secondEl;
    // A plan that waits, or work that has just ended, is read from its beginning.
    const stage = t.flow?.state === 'waiting' ? 'waiting' : t.flow && t.done ? 'done' : '';
    if ((t.stage || '') !== stage) { again ||= t.stage === 'waiting'; t.stage = stage; if (stage) { begin = stage === 'waiting' ? t.flowEl.lastElementChild : t.el; doneTurn = stage === 'done' ? t : null; } }
    return [t.meEl, t.addEl, t.el].filter(Boolean);
  }));
  // Of work that is done, the buttons to look at it, try it and undo it are in sight, also when its beginning then is not.
  if (begin) askFollow.show(begin, doneTurn && begin === doneTurn.el ? () => doneTurn.extraEl.querySelector('.ws-turn-go') : undefined); else if (again) askFollow.start(); else askFollow.wrote();
}

function currentTextOf(path, fallback) {
  const tab = st.tabs.find(x => x.key === 'file:' + path);
  return tab && tab.info.kind === 'text' ? (tab.editor ? tab.editor.value() : (tab.draft ?? tab.saved)) : fallback;
}

function showProposal(turn) {
  const text = proposalOf(turn); if (text === null) return;
  const key = 'proposal:' + st.ask.turns.indexOf(turn);
  st.tabs = st.tabs.filter(t => t.key !== key);
  st.tabs.push({ key, type: 'proposal', path: turn.filePath, title: `Suggested: ${nameOf(turn.filePath)}`, rows: rowsFromTexts(currentTextOf(turn.filePath, turn.fileText), text), turn });
  st.cur = key;
  renderTabs(); renderViewer();
}

async function applyProposal(turn, btn) {
  const text = proposalOf(turn); if (text === null || !canWrite()) return;
  await openFile(turn.filePath);
  const tab = st.tabs.find(x => x.key === 'file:' + turn.filePath);
  if (!tab || tab.info.kind !== 'text') return;
  const now = currentTextOf(turn.filePath, tab.saved);
  if (now !== turn.fileText && !(await confirmBox('The file has changed since you asked', 'The brain worked from an earlier version of this file. Applying its answer replaces what is there now.', 'Apply anyway', false))) return;
  tab.mode = 'edit';
  renderViewer();
  tab.editor.setValue(text);
  markDirty(tab);
  await saveTab(tab, btn);
  st.tabs = st.tabs.filter(t => !(t.type === 'proposal' && t.turn === turn));
  if (!st.tabs.some(t => t.key === st.cur)) st.cur = tab.key;
  renderTabs(); renderViewer();
}
