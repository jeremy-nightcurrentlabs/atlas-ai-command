// The Tests tab of the Workspace: runs the tests of the project and shows what failed, where, and the lines of code there.
// The run itself is the core's (parts/ide.ts): it asks the same question first as when a model wants to run them.
import { h, swap, api, act, confirmBox, dur, plural, when } from './util.js';
import { icon } from './icons.js';
import { label, selectAll } from './ws-learned.js';

const BUSY = new Set(['asking', 'running']);
/** The sentence at the top, and the colour of it. */
export function resultWords(r) {
  if (r.state === 'asking') return ['Waiting for your yes', 'pause'];
  if (r.state === 'running') return ['The tests are running...', 'star'];
  if (r.state === 'passed') return [r.passed === undefined ? 'The tests passed' : r.passed === 1 ? 'The one test passed' : `All ${r.passed} tests passed`, 'go'];
  if (r.state === 'failed') return [r.failed ? `${plural(r.failed, 'test')} failed` : `${plural(r.failures.length, 'problem')} found`, 'stop'];
  if (r.state === 'refused') return ['The tests did not run', 'grey'];
  if (r.state === 'stopped') return ['Stopped', 'grey'];
  return ['The tests could not be finished', 'pause'];
}
/** What Atlas is asked to do about a failure. */
export const fixWords = f => `A test fails${f.name ? `: "${f.name}"` : ''}${f.file ? ` (${f.file}${f.line ? `, line ${f.line}` : ''})` : ''}.\nIt says: ${f.message.split('\n')[0].slice(0, 400) || 'nothing'}\n\nFind the cause and repair the code. Change the test only if the test itself is wrong. Then run the tests again.`;

/** o: { live, id(), openFile(path, line), ask(part), changeMode(btn), allowed(), changed() }. changed: the tab wants its title or sign drawn anew. */
export function makeTests(o) {
  const el = h('div', { class: 'wi-tests', 'data-key': 'tests' });
  let now = null, error = '', wsId = '', tick = 0;
  const busy = () => BUSY.has(now?.last?.state);

  /** quiet: only to know whether there are tests. Nothing is asked and no fault is shown for it. */
  async function load(quiet) {
    const id = o.id();
    if (!id) return;
    try { const got = await api(`/api/ide/${id}/tests`, { noPin: !!quiet }); if (id !== o.id()) return; now = got; wsId = id; error = ''; } catch (e) { if (quiet) return; if (!e.cancelled) error = e.message; }
    draw(); o.changed();
  }
  o.live.on('tests', e => { if (e.workspaceId === o.id()) load(); });

  async function run(body = {}, btn = null) {
    if (busy()) return;
    if (!now || wsId !== o.id()) { now = null; await load(); }
    if (!now?.can) { draw(); return; }
    await act(btn, async () => { now.last = await api(`/api/ide/${o.id()}/tests`, { method: 'POST', body, pinFor: 'run the tests' }); draw(); o.changed(); });
  }

  const button = (cls, key, ico, text, onclick) => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': key, onclick }, label(ico, text, 15));

  function cannot() {
    const go = {
      changes: () => button('primary', 'tests-changes', 'pencil', 'Allow changes...', e => o.changeMode(e.currentTarget)),
      commands: () => button('primary', 'tests-allow', 'terminal', 'Allow commands here...', async e => {
        const btn = e.currentTarget;
        if (!(await confirmBox('Allow commands in this workspace?', ['You, and a model you say yes to, will be able to run programs in this folder. A program can do anything you can do on this PC.', 'Atlas still shows you each command first. You can stop allowing it in the command window.'], 'Yes, allow commands', false))) return;
        await act(btn, async () => { await api('/api/terminal/allow', { method: 'POST', body: { workspaceId: o.id(), allow: true }, pinFor: 'allow commands in this workspace' }); o.allowed(); await load(); });
      }),
      tests: () => button('primary', 'tests-write', 'wand', 'Ask Atlas to write some', () => o.ask({ words: 'This project has no tests yet. Write a few small ones for its most important parts, with what is already installed, and run them.' })),
    }[now.need];
    return h('div', { class: 'ws-blank' }, icon(now.need === 'tests' ? 'check' : 'lock', 40), h('p', { class: 'ws-blank-line', text: now.need === 'tests' ? 'There are no tests here yet' : 'The tests cannot run yet' }), h('p', { text: now.why }),
      h('div', { class: 'row wrap wi-mid' }, go?.(), button('', 'tests-look', 'refresh', 'Refresh', () => load())));
  }

  const place = f => (f.file ? h('button', { type: 'button', class: 'linkish wi-place', onclick: () => o.openFile(f.file, f.line) }, `${f.file}${f.line ? `, line ${f.line}` : ''}`) : null);
  const failure = f => h('li', { class: 'wi-fail' },
    h('div', { class: 'wi-fail-head' }, icon('cross', 18, 'wi-bad'), h('div', { class: 'grow' }, h('strong', { class: 'wi-name', translate: 'no', text: f.name || 'A problem' }), place(f)),
      button('', 'test-fix', 'wand', 'Fix this', () => o.ask({ path: f.file || '', from: f.line, to: f.line, text: f.message, words: fixWords(f) }))),
    h('p', { class: 'wi-says', translate: 'no', text: f.message || 'It gave no reason.' }),
    f.code?.length ? h('div', { class: 'wi-code', translate: 'no', role: 'group', 'aria-label': 'The code there' }, f.code.map(l => h('div', { class: `wi-line${l.here ? ' here' : ''}` }, h('span', { class: 'wi-n', text: l.n }), h('span', { text: l.text || ' ' })))) : null);

  function draw() {
    clearInterval(tick);
    if (error) { swap(el, h('p', { class: 'note bad', role: 'alert', text: error }), h('div', { class: 'row' }, button('', 'tests-look', 'refresh', 'Try again', () => load()))); return; }
    if (!now) { swap(el, h('p', { class: 'working', text: 'Looking how this project is tested...' })); return; }
    const r = now.last;
    if (!now.can && !busy()) { swap(el, cannot()); return; }
    const again = !busy();
    const buttons = h('div', { class: 'row wrap wi-go' },
      again ? button(r ? '' : 'primary', 'tests-run', 'refresh', r ? 'Run all again' : 'Run the tests', e => run({}, e.currentTarget)) : button('danger-outline', 'tests-stop', 'stop', 'Stop', e => act(e.currentTarget, () => api(`/api/ide/${o.id()}/tests/stop`, { method: 'POST' }))),
      again && r?.state === 'failed' ? button('', 'tests-failed', 'refresh', 'Only what failed', e => run({ failed: true }, e.currentTarget)) : null);
    if (!r) {
      swap(el, h('div', { class: 'ws-blank' }, icon('check', 40), h('p', { class: 'ws-blank-line', text: 'Check that the project still works' }),
        h('p', {}, 'Atlas runs the tests of this project with ', h('code', { translate: 'no', text: now.command }), ' and shows what passed and what did not. It asks you first.'), h('div', { class: 'wi-mid' }, buttons)));
      return;
    }
    const [words, tone] = resultWords(r), took = h('span', { text: r.endedAt ? `${when(r.endedAt)}, took ${dur(r.endedAt - r.startedAt)}.` : r.state === 'running' ? dur(Date.now() - r.startedAt) : '' });
    if (r.state === 'running') tick = setInterval(() => { if (!el.isConnected) return; took.textContent = dur(Date.now() - r.startedAt); }, 1000);
    const sums = [r.passed && r.state !== 'passed' ? `${r.passed} passed` : '', r.skipped ? `${r.skipped} left out` : ''].filter(Boolean).join(', ');
    swap(el,
      h('div', { class: `wi-head ${tone}` }, busy() ? h('span', { class: 'working', 'aria-hidden': 'true' }) : icon(r.state === 'passed' ? 'check' : r.state === 'failed' ? 'cross' : 'info', 26),
        h('div', { class: 'grow', role: 'status' }, h('p', { class: 'wi-title', text: words }),
          h('p', { class: 'wi-sub' }, sums ? `${sums}. ` : '', r.part ? `${r.part === 'failed' ? 'Only what had failed was run.' : `Only "${r.part}" was run.`} ` : '', took)),
        buttons),
      r.state === 'asking' ? h('p', { class: 'wi-note', text: 'Tests are programs, so Atlas shows you the command first. Answer the question to start them.' }) : null,
      r.say ? h('p', { class: 'wi-note', text: r.say }) : null,
      r.failures.length ? h('ul', { class: 'wi-fails', 'aria-label': 'What failed' }, r.failures.map(failure)) : null,
      r.good.length && !busy() ? h('details', { class: 'wi-more', open: r.state === 'passed' && r.good.length <= 30 }, h('summary', { text: `What passed (${r.good.length})` }),
        h('ul', { class: 'wi-good' }, r.good.map(n => h('li', {}, icon('check', 15), h('span', { translate: 'no', text: n }))))) : null,
      r.output && !busy() ? h('details', { class: 'wi-more', open: r.state === 'broken' }, h('summary', { text: 'What the test program printed' }), h('pre', { class: 'wi-out', translate: 'no', tabindex: 0, onkeydown: selectAll, text: r.output })) : null,
      r.command ? h('p', { class: 'wi-cmd detail-only' }, 'Command: ', h('code', { translate: 'no', text: r.command })) : null);
  }

  return { el, load, run, busy, state: () => (wsId === o.id() ? now?.last?.state || '' : ''), 
    /** No tests that could be run here, as far as is known: then there is no button for them. */
    none: () => wsId !== o.id() || !now || (!now.can && !now.last && (now.need === 'tests' || now.need === 'changes')), reset() { now = null; error = ''; } };
}
