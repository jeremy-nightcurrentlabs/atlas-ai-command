// The tests of a workspace, and what Atlas did in it lately.
import { make, box, button, own, pc, sure, say, empty, press, open } from './kit.js';
import { S, at, views, changed, plural, when, sign, swap, item, fill, fold, foldedFiles, toChat, named } from './workspace-kit.js';
import { openFile } from './workspace-files.js';

// ---------- the tests. The run is the PC's: it asks the same question first as when a model wants to run them.

const testsAt = () => `/ide/${S.ws.id}/tests`;
export const testsBusy = t => ['asking', 'running'].includes(t?.last?.state);
/** Is there anything about tests to show here? */
export const hasTests = t => !!t && (t.can || !!t.last || !['tests', 'changes'].includes(t.need));
export const readTests = async () => { const ws = S.ws.id, t = await pc(testsAt()); if (ws === S.ws.id) S.tests = t; return t; };
/** What came out, and the colour of it. */
export function resultWords(r) {
  if (r.state === 'asking') return ['Waiting for your yes', 'wait'];
  if (r.state === 'running') return ['The tests are running...', 'work'];
  if (r.state === 'passed') return [r.passed === undefined ? 'The tests passed' : r.passed === 1 ? 'The one test passed' : `All ${r.passed} tests passed`, 'good'];
  if (r.state === 'failed') return [r.failed ? `${plural(r.failed, 'test')} failed` : `${plural(r.failures.length, 'problem')} found`, 'bad'];
  if (r.state === 'refused') return ['The tests did not run', ''];
  if (r.state === 'stopped') return ['Stopped', ''];
  return ['The tests could not be finished', 'wait'];
}
const fixWords = f => `A test fails${f.name ? `: "${f.name}"` : ''}${f.file ? ` (${f.file}${f.line ? `, line ${f.line}` : ''})` : ''}.\nIt says: ${f.message.split('\n')[0].slice(0, 400) || 'nothing'}\n\nFind the cause and repair the code. Change the test only if the test itself is wrong. Then run the tests again.`;
export function openTests() {
  const body = make('div', 'wk-stack'), load = () => fill(body, readTests, draw), p = open('Tests', { look() { if (testsBusy(S.tests)) load(); } }); p.el.append(body); load();
  async function run(b, what = {}) { const r = await press(b, () => pc(testsAt(), what)); if (r) { S.tests = { ...S.tests, last: r }; draw(S.tests); window.dispatchEvent(new CustomEvent('atlas-sent')); setTimeout(load, 1200); } }
  const code = f => box('wk-code wk-fail-code', box('wk-lines', ...f.code.map(l => { const d = make('div', `wk-l${l.here ? ' here' : ''}`, l.text || ' '); d.dataset.n = l.n; return d; })));
  function failure(f) {
    const text = make('span', 'mg-link-text'); text.append(own(make('span', 'mg-link-title', f.name || 'A problem'))); if (f.file) text.append(named(f.line ? `${f.file}:${f.line}` : f.file, 'small'));
    return fold([sign('cross', 20, 'wk-bad'), text], el => {
      const says = own(make('p', 'wk-says', f.message || 'It gave no reason.')); el.append(says); if (f.code?.length) el.append(code(f));
      el.append(box('mg-acts', f.file ? button('Open the file', 'mg-btn', () => openFile(f.file, { line: f.line })) : null, S.ws.write ? button('Fix this', 'mg-btn', () => toChat(fixWords(f))) : null));
    }, true);
  }
  function draw(t) {
    const r = t.last, busy = testsBusy(t);
    if (!t.can && !r) { swap(body, empty('control', t.need === 'tests' ? 'There are no tests here yet' : 'The tests cannot run yet', t.why, t.need === 'tests' && S.ws.write ? button('Ask Atlas to write some', 'mg-btn', () => toChat('This project has no tests yet. Write a few small ones for its most important parts, with what is already installed, and run them.')) : '')); return; }
    const all = button(r ? 'Run all again' : 'Run the tests', r?.state === 'failed' ? 'mg-btn' : 'mg-pill', () => run(all)), stop = button('Stop', 'mg-btn', async () => { await press(stop, () => pc(`${testsAt()}/stop`, {})); load(); }), some = button('Only what failed', 'mg-pill', () => run(some, { failed: true }));
    const buttons = busy ? [stop] : t.can ? [r?.state === 'failed' ? some : null, all] : [];
    if (!r) { swap(body, empty('control', 'Check that the project still works', 'Atlas runs the tests of this project and shows what passed and what did not. It asks you first.', ...buttons)); return; }
    const [words, tone] = resultWords(r), sums = [r.passed && r.state !== 'passed' ? `${r.passed} passed` : '', r.skipped ? `${r.skipped} left out` : '', r.endedAt ? when(r.endedAt) : ''].filter(Boolean).join(' \u00B7 ');
    const title = make('h2', `wk-result ${tone}`, words); title.setAttribute('role', 'status');
    swap(body, box('mg-card wk-top-card', title, sums ? make('p', 'small', sums) : null, r.state === 'asking' ? make('p', '', 'Tests are programs, so Atlas shows you the command first. Answer the question to start them.') : null, r.say ? make('p', '', r.say) : null, buttons.length ? box('mg-acts start', ...buttons) : null),
      !t.can && !busy ? make('p', 'small wk-under', t.why) : null, r.failures.length ? box('mg-card mg-list', ...r.failures.map(failure)) : null,
      !busy && (r.good.length || r.output) ? box('mg-card mg-list', r.good.length ? fold([sign('check', 20, 'wk-good'), make('span', 'mg-link-text', `What passed (${r.good.length})`)], el => el.append(box('wk-passed', ...r.good.map(n => own(make('p', 'small', n)))))) : null,
        r.output ? fold([sign('text'), make('span', 'mg-link-text', 'What the test program printed')], el => { const pre = make('pre', 'wk-out', r.output); pre.tabIndex = 0; pre.setAttribute('translate', 'no'); el.append(pre); }, r.state === 'broken') : null) : null);
  }
}

// ---------- what Atlas did here

export const readWork = async () => { const ws = S.ws.id, { tasks } = await pc(`/tasks/finished?workspaceId=${ws}`); if (ws === S.ws.id) S.work = tasks; return tasks; };
const title = t => (t.about ? own(make('span', 'wk-two', t.about)) : make('span', '', 'An answer'));
export function openWork() {
  const body = make('div', 'wk-stack'), load = () => { if (body.isConnected) return fill(body, readWork, draw); views.delete(load); }, p = open('What Atlas changed', { closed: () => views.delete(load) }); p.el.append(body); views.add(load); load();
  function draw(list) { swap(body, list.length ? box('mg-card mg-list', ...list.map(t => item(null, title(t), [when(t.at), t.files === 1 ? '1 file changed' : `${t.files} files changed`].join(' \u00B7 '), () => openAnswer(t)))) : empty('chat', 'Nothing here yet.', 'When an answer of Atlas changes files here, you can look at it and take it back.')); }
}
function openAnswer(t) {
  const body = make('div', 'wk-stack'), load = () => { if (body.isConnected) return fill(body, () => pc(at(`/answers/${t.id}`)), draw); views.delete(load); }, p = open('What Atlas changed', { closed: () => views.delete(load) }); p.el.append(body); views.add(load); load(); let left = [];
  function draw(a) {
    const head = make('h2', 'wk-subject'); head.append(title(a.about ? a : t));
    const undo = a.canUndo ? button('Undo these changes', 'mg-btn wk-undo', async () => {
      if (!await sure('Undo everything this answer changed?', 'Files it changed or deleted go back to how they were before, and files it made are taken away. Atlas keeps a copy of how they are now. Files you changed after the answer are left alone.', 'Undo these changes')) return;
      const out = await press(undo, () => pc(at('/undo-answer'), { answer: t.id })); if (out) { left = out.left ?? []; say(left.length ? 'Some files were left as they are.' : 'The changes of this answer were undone.'); changed(); }
    }) : null;
    swap(body, box('wk-stack tight', head, make('p', 'small', when(t.at))), left.length ? box('mg-card wk-draft', make('p', '', 'These were left as they are:'), ...left.map(l => { const one = make('p', 'small'); one.append(named(l.path), ' ', make('span', '', l.why)); return one; })) : null,
      a.files.length ? foldedFiles(a.files) : a.undone ? empty('undo', 'The changes of this answer were undone.', '') : empty('file', 'There is nothing to show of this file.', ''), a.more ? make('p', 'small wk-under', `And ${plural(a.more, 'more file')}.`) : null, undo ? box('mg-acts', undo) : null);
  }
}
/** What runs in this workspace right now. */
export function working(jobs) {
  if (!jobs.length) return null; const s = make('div', 'mg-card mg-list');
  s.append(...jobs.map(j => { const g = box('mg-group', j.about ? own(make('h3', 'wk-two', j.about)) : make('h3', '', 'An answer'), make('p', j.tool?.asking || j.state !== 'running' ? 'mg-state wait' : 'mg-state', j.state === 'queued' ? 'Waiting for its turn' : j.state === 'paused' ? 'Paused' : j.tool ? (j.tool.asking ? `Waiting for your answer: ${j.tool.title}` : `Using a tool: ${j.tool.title}`) : j.thinking ? 'Thinking' : 'Working')); return g; }));
  const all = make('section'); all.append(make('h2', 'mg-cap', 'Working now'), s); return all;
}
