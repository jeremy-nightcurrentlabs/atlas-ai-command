// Real coding tasks: starting a comparison, watching it, and what came out of it. The rules and all sums are in the core
// (core/parts/real-tasks.ts and core/bench/stats.ts): this screen only shows what was measured, and says when it is not enough.
import { h, swap, api, act, toast, confirmBox, dur, mem, num, when, stepBar } from './util.js';
import { icon } from './icons.js';

export const ready = true;
const SETUPS = [['stock', 'As it is'], ['runtime', 'With code repair'], ['adapter', 'With the adapter'], ['both', 'With both']], WORDS = Object.fromEntries(SETUPS);
const SIZES = [['quick', 'Short: 6 tasks, once each'], ['standard', 'Standard: 24 tasks, once each'], ['thorough', 'Thorough: 24 tasks, three times each']];
const SIZE_SAYS = { quick: 'Shows that everything works. It is too short to recommend anything.', standard: 'Finds a large difference. A small one stays unclear.', thorough: 'Evens out good and bad luck. Best before you use something every day.' };
const VERDICT = { better: ['go', 'Better'], worse: ['stop', 'Worse'], unclear: ['finish', 'No clear difference'], 'too-small': ['finish', 'Too few tasks to tell'], 'not-used': ['finish', 'It hardly ever stepped in'] };
const SAYS = {
  better: 'It solved clearly more tasks, and that is very unlikely to be chance. There is enough evidence to recommend it for work like this.',
  worse: 'It solved clearly fewer tasks, and that is very unlikely to be chance. It is not recommended.',
  unclear: 'The difference could be chance, so nothing is recommended.',
  'too-small': 'At least 20 different tasks are needed before anything can be recommended.',
  'not-used': 'Code repair only steps in when tests fail, and here that was too seldom to say anything about it.',
};
let el, data = null, error = '', isOn = false, asked = 0;
const pick = { brain: '', size: 'quick', adapter: '', strength: 1, off: new Set() }, open = new Set(), details = new Map();       // kept, so that drawing the screen again does not lose what is chosen and unfolded

export function init(box, live) {
  el = box; const again = () => { if (isOn && el.offsetParent) load(); };
  live.on('benchmark', again); let seen = '';
  live.on('state', st => { const k = JSON.stringify([st.parts?.codeforge?.on, (st.brains || []).map(b => [b.id, b.name])]); if (k !== seen) { seen = k; again(); } });
}
/** Called when the tab is opened and when the switch was used. */
export function show(on) { isOn = on; if (on) load(); else { data = null; swap(el); } }

async function load() {
  const mine = ++asked;
  try {
    const d = await api('/api/real-tasks'), l = d.runs.filter(r => open.has(r.id) || r.id === d.now?.id || r === d.runs[0]);
    const got = await Promise.all(l.map(r => { const had = details.get(r.id); return had && had.done === r.done && had.state === r.state ? had : api(`/api/real-tasks/${r.id}`); }));
    if (mine !== asked) return; data = d; error = ''; for (const r of got) details.set(r.id, r);
  } catch (e) { if (mine !== asked) return; error = e.message; }
  render();
}
const send = (btn, path, opts, done) => act(btn, async () => { await api(`/api/real-tasks${path}`, { method: 'POST', ...opts }); if (done) toast(done); await load(); });
const percent = n => `${num(n * 100)}%`, of = (n, all) => `${num(n)}/${num(all)}`;
const button = (key, ico, text, cls = '') => h('button', { type: 'button', class: `btn ${cls}`.trim(), 'data-key': key }, icon(ico, 15), h('span', { text }));

function select(id, label, list, value, set) {
  const sel = h('select', { id, 'data-key': id }, list.map(([v, text]) => h('option', { value: String(v), selected: v === value, text })));
  sel.addEventListener('change', () => { set(list[sel.selectedIndex][0]); render(); });
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), sel);
}
function check(key, text, sub, may) {
  const box = h('input', { type: 'checkbox', id: `tasks-with-${key}`, 'data-key': `tasks-with-${key}`, checked: may && !pick.off.has(key), disabled: !may });
  box.addEventListener('change', () => { if (box.checked) pick.off.delete(key); else pick.off.add(key); render(); });
  return h('label', { class: 'check-line', for: box.id }, box, h('span', {}, h('span', { text }), sub ? h('span', { class: 'check-sub', text: sub }) : null));
}

function form() {
  if (!data.brains.length) return h('p', { class: 'row-sub', text: 'There is no model yet that Atlas runs on this PC by itself. Add one on the Models screen first.' });
  const b = data.brains.find(x => x.id === pick.brain) ?? data.brains.find(x => /qwen[-_ ]?4(?!b)/i.test(x.name)) ?? data.brains[0], a = b.adapters.find(x => x.id === pick.adapter) ?? b.adapters[0];
  const may = { runtime: data.runtime, adapter: !!a, both: data.runtime && !!a }, setups = Object.keys(may).filter(k => may[k] && !pick.off.has(k)), size = data.sizes[pick.size], n = size.tasks * size.rounds * (setups.length + 1);
  const start = button('tasks-start', 'activity', 'Start the comparison', 'primary'); start.disabled = !setups.length;
  start.addEventListener('click', () => send(start, '', { body: { brainId: b.id, size: pick.size, setups, ...(setups.some(s => s !== 'runtime') ? { adapter: a.id, strength: pick.strength } : {}) } }, 'The comparison has started.'));
  return h('div', { class: 'bench-form' },
    h('div', { class: 'tune-own' }, select('tasks-brain', 'Model', data.brains.map(x => [x.id, x.name]), b.id, v => { pick.brain = v; pick.adapter = ''; }), select('tasks-size', 'How thorough', SIZES, pick.size, v => { pick.size = v; })),
    h('p', { class: 'row-sub', text: SIZE_SAYS[pick.size] }),
    h('fieldset', { class: 'bench-setups' }, h('legend', { text: 'Compare the model as it is with' }),
      check('runtime', 'Code repair', data.runtime ? '' : 'It is off. Turn it on above first.', may.runtime),
      check('adapter', 'Adapter', !data.adaptersOn ? 'It is off. Turn it on above first.' : a ? '' : 'There is no adapter that fits this model.', may.adapter),
      check('both', 'Both together', '', may.both)),
    setups.some(s => s !== 'runtime') ? h('div', { class: 'tune-own' }, select('tasks-adapter', 'Adapter', b.adapters.map(x => [x.id, `${x.name}, version ${x.version}`]), a.id, v => { pick.adapter = v; }), select('tasks-strength', 'Strength', data.strengths.map(s => [s, percent(s)]), pick.strength, v => { pick.strength = v; })) : null,
    h('p', { class: 'row-sub', text: b.seconds ? `${num(n)} tries. With this model a try took ${dur(b.seconds * 1000)} on average so far, so this is about ${dur(b.seconds * n * 1000)} of work.` : `${num(n)} tries, each up to ${num(data.limits.minutes)} minutes. How long this model takes is not known yet.` }),
    h('div', { class: 'row wrap' }, start));
}

function atWork(r) {
  const n = data.now, stop = button('tasks-stop', 'stop', 'Stop'); stop.addEventListener('click', () => send(stop, '/stop', { noPin: true }, 'Stopped. You can go on later.'));
  return h('div', { class: 'bench-now', role: 'status' }, h('div', { class: 'grow' },
    h('div', { class: 'strong', translate: 'no', text: r.brainName }),
    h('p', { class: 'row-sub', text: `${num(r.done)} of ${num(r.of)} tries are done.` }), stepBar({ done: r.done, total: r.of }),
    h('p', { class: 'row-sub' }, n.waiting ? h('span', { text: `Waiting: ${n.waiting}.` }) : n.setup ? [h('span', { text: 'Now:' }), ' ', h('span', { text: data.categories[n.category] }), ', ', h('span', { text: WORDS[n.setup] })] : h('span', { text: 'Getting ready...' }))), stop);
}

const side = list => h('div', { class: 'table-wrap' }, h('table', { class: 'table' }, h('thead', {}, h('tr', {}, list[0].map(t => h('th', { scope: 'col', text: t })))), h('tbody', {}, list.slice(1).map(l => h('tr', {}, l.map((t, i) => h(i ? 'td' : 'th', i ? { class: 'fig', text: t } : { scope: 'row', text: t })))))));
function results(r) {
  const l = SETUPS.filter(([k]) => r.results[k]).map(([k, words]) => [words, r.results[k]]), kinds = Object.keys(data.categories).filter(c => l.some(([, x]) => x.byCategory[c])); if (!l.length) return h('p', { class: 'row-sub', text: 'Nothing was measured yet.' });
  const some = f => l.some(([, x]) => f(x));
  return [
    Object.entries(r.against).map(([k, a]) => h('div', { class: 'bench-said' }, h('p', { class: 'row-sub' }, h('span', { class: 'strong', text: WORDS[k] }), ' ', h('span', { class: `pill ${a.verdict ? VERDICT[a.verdict][0] : 'grey'}`, text: a.verdict ? VERDICT[a.verdict][1] : 'Not finished' })),
      a.tasks ? h('p', { class: 'row-sub', text: `Improvements over the model as it is: ${num(a.gained)}. Tasks it lost: ${num(a.lost)}. Tasks compared: ${num(a.tasks)}.` }) : null,
      a.verdict ? h('p', { class: 'row-sub', text: SAYS[a.verdict] }) : null,
      a.verdict === 'better' && k === 'adapter' ? h('p', { class: 'row-sub', text: 'This does not turn it on. The coding test in the Training Academy decides that.' }) : null)),
    side([['', 'Solved', 'At the first try', 'Time for each try', 'Tokens for each try', 'Tokens written'], ...l.map(([w, x]) => [w, of(x.solved, x.of), of(x.firstTry, x.of), dur(x.seconds * 1000), num(x.tokens), num(x.tokensOut)])]),
    h('h4', { text: 'By kind of task' }), side([['', ...kinds.map(c => data.categories[c])], ...l.map(([w, x]) => [w, ...kinds.map(c => (x.byCategory[c] ? of(x.byCategory[c].solved, x.byCategory[c].of) : ''))])]),
    h('h4', { text: 'What it took from this PC' }), side([['', ...(some(x => x.cardMb !== null) ? ['Graphics memory at most'] : []), 'Memory at most', 'Processor on average'], ...l.map(([w, x]) => [w, ...(some(y => y.cardMb !== null) ? [x.cardMb === null ? '' : mem(x.cardMb)] : []), mem(x.ramMb), percent(x.cpu / 100)])]),
    h('p', { class: 'row-sub', text: 'These are for the whole PC while it worked, other programs included.' }),
    l.map(([w, x]) => [
      x.limits ? h('p', { class: 'row-sub' }, h('span', { class: 'strong', text: w }), ': ', h('span', { text: `Tries that ran out of time or room: ${num(x.limits)}.` })) : null, x.errors ? h('p', { class: 'row-sub' }, h('span', { class: 'strong', text: w }), ': ', h('span', { text: `Tries that ended with an error: ${num(x.errors)}.` })) : null,
      w === WORDS.runtime || w === WORDS.both ? h('p', { class: 'row-sub' }, h('span', { class: 'strong', text: w }), ': ', h('span', { text: `Tries: ${num(x.attempts)}. Times code repair stepped in: ${num(x.steppedIn)}. Times it fixed the code: ${num(x.repaired)}.` })) : null]),
    h('p', { class: 'row-sub', text: `Each try had at most ${num(r.limits.minutes)} minutes and ${num(r.limits.tokens)} tokens to write. Model settings, tools and tasks were the same for all.` }),
    r.second ? h('p', { class: 'row-sub', text: 'The second look was on. It costs time and never solves a task here.' }) : null,
  ];
}

function run(r) {
  const d = details.get(r.id), id = `tasks-run-${r.id}`, last = r.id === data.runs[0].id, now = data.now?.id === r.id, words = Object.values(d?.against ?? {}).map(a => a.verdict), top = words.includes('better') ? VERDICT.better : words.length === 1 && words[0] ? VERDICT[words[0]] : ['grey', 'Finished'];
  const go = button(`${id}-go`, 'right', 'Go on'), rm = button(`${id}-rm`, 'remove', 'Delete', 'quiet-danger'); go.disabled = !!data.now;
  go.addEventListener('click', () => send(go, `/${r.id}/resume`, {}, 'It goes on where it stopped.'));
  rm.addEventListener('click', async () => { if (await confirmBox('Delete this comparison?', 'Its numbers are deleted.', 'Delete it')) send(rm, `/${r.id}`, { method: 'DELETE' }, 'Deleted.'); });
  const fold = h('details', { class: 'tech', open: open.has(r.id) }, h('summary', { 'data-key': id }, h('span', { text: 'Results' })), d ? results(d) : h('p', { class: 'muted', text: 'Loading...' }));
  fold.addEventListener('toggle', () => { const had = open.has(r.id); if (fold.open) open.add(r.id); else open.delete(r.id); if (fold.open && !had && !d) load(); });
  if (last && !open.has(r.id) && !open.has('seen')) { open.add('seen'); open.add(r.id); fold.open = true; }
  return h('li', { 'data-key': `${id}-row` }, h('div', { class: 'grow' },
    h('div', { class: 'tune-name' }, h('span', { class: 'strong', translate: 'no', text: r.brainName }), now ? null : r.state === 'finished' ? h('span', { class: `pill ${top[0]}`, text: top[1] }) : h('span', { class: 'pill grey', text: 'Stopped' })),
    h('p', { class: 'row-sub' }, h('span', { text: when(r.at) }), ', ', h('span', { text: SIZES.find(([k]) => k === r.size)[1] })), r.lora ? h('p', { class: 'row-sub', text: `Adapter: ${r.lora.name}, version ${r.lora.version}, strength ${percent(r.lora.strength)}` }) : null,
    r.state === 'stopped' ? h('p', { class: 'row-sub', text: `${num(r.done)} of ${num(r.of)} tries are done.` }) : null, r.why ? h('p', { class: 'note warn', text: r.why }) : null,
    r.old ? h('p', { class: 'row-sub', text: 'This was measured with older tasks, so it cannot be put beside newer results.' }) : null, fold),
  now ? null : h('div', { class: 'tune-do' }, r.state === 'stopped' && !r.old ? go : null, rm));
}

function render() {
  if (!isOn) return;
  if (!data) { swap(el, h('p', { class: error ? 'note bad' : 'muted', text: error || 'Loading...' })); return; }
  const r = data.now && data.runs.find(x => x.id === data.now.id);
  swap(el, error ? h('p', { class: 'note bad', text: error }) : null,
    h('p', { class: 'question-sub', text: 'A model on this PC does the same coding tasks in each way, with the same settings and limits. Atlas then checks the work with tests the model never sees. Your own work always comes first: Atlas waits while you use a model.' }),
    r ? atWork(r) : form(), data.runs.length ? [h('h3', { class: 'bench-head', text: 'Comparisons so far' }), h('ul', { class: 'share-rows tune-rows bench-runs' }, data.runs.map(run))] : null);
}
