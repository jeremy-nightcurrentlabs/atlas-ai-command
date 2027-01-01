// Brains: how much each brain keeps in mind and how much room its answers get. Atlas sets both by itself; the owner can test a brain
// on this PC or choose the sizes. The rules are in the core (core/parts/tuning.ts).
import { h, api, act, toast, num, mem, stepBar, wordsOf } from './util.js';
import { icon } from './icons.js';

const ANSWERS = [1024, 2048, 4096, 8192, 12_288, 16_384, 20_480, 32_768];
const SMALLER = 'A bigger size did not work well on this PC, so Atlas uses this one.';
const TIGHT = { failed: 'It stopped working at this size. Choose a smaller one, or Automatic.', ram: 'Little memory was left for other programs. Closing some of them helps.' };
const HEAVY = 'This size is slow or tight on this PC. A smaller one is safer.';
let live, changed = () => {}, data = null, choosing = new Set(), error = '', asked = 0;

/** The list of brains (brains.js) draws each brain's part in its own row, and is told when there is something new. */
export function init(l, redraw) {
  live = l; changed = redraw;
  live.on('tuning', load);
}
export async function load() {
  const mine = ++asked;
  try { const d = await api('/api/tuning'); if (mine !== asked) return; data = d; error = ''; } catch (e) { error = e.message; }
  render();
}
const render = () => changed();
export const problem = () => error;
/** What is known of one brain, or undefined when there is nothing to set for it. */
export const of = id => data?.brains.find(b => b.id === id);
/** Whether what is drawn for this brain is still right. */
export const stamp = id => JSON.stringify([of(id), data?.running, choosing.has(id)]);
const send = (btn, path, body, done) => act(btn, async () => { data = await api(`/api/tuning${path}`, { method: 'POST', body }); asked++; render(); if (done) toast(done); });

function pick(id, label, list, value, words, change) {
  const sel = h('select', { id, 'data-key': id }, list.map(v => h('option', { value: String(v), text: words(v), selected: v === value })));
  sel.addEventListener('change', () => change(sel, sel.value === 'auto' ? 'auto' : Number(sel.value)));
  return h('div', { class: 'field' }, h('label', { for: id, text: label }), sel);
}

function tested(b) {
  const t = b.tested;
  if (!t) return b.tests ? h('p', { class: 'row-sub', text: 'Not tested on this PC yet.' }) : null;
  const out = [];
  if (!t.stands) out.push(h('p', { class: 'row-sub', text: 'This PC or the model changed since the last test. Test it again.' }));
  if (t.late) out.push(h('p', { class: 'row-sub', text: 'The test took too long and was cut short. This PC is slow with this model, or other programs were busy.' }));
  if (t.write && t.writeFull && !t.late) out.push(h('p', { class: 'row-sub', text: `When tested it wrote ${num(Math.round(t.write))} tokens a second, and ${num(Math.round(t.writeFull))} with its memory nearly full.` }));
  if (t.ramFreeMb && b.sets) out.push(h('p', { class: 'row-sub', text: `${mem(t.ramFreeMb)} of this PC's memory stayed free for other programs.` }));
  const why = b.problem || t.reason === 'good' ? '' : t.use < t.ctx ? SMALLER : TIGHT[t.reason] ?? (b.auto && b.sets ? '' : HEAVY);
  if (why) out.push(h('p', { class: 'row-sub strong', text: why }));
  return out;
}

/** All of a big model locked in memory: faster, and the owner is told what it costs. */
function fast(b, id, off) {
  if (!b.fastest) return null;
  const box = h('input', { type: 'checkbox', id: `tune-fast-${b.id}`, checked: b.fastest.on, disabled: off, 'data-key': `tune-fast-${b.id}`, 'aria-describedby': `tune-fast-why-${b.id}` });
  box.addEventListener('change', async () => { if (await send(box, `/${id}`, { fastest: box.checked }, 'Saved. It counts from the next time this brain is loaded.') === undefined) render(); });
  return h('div', { class: 'tune-fast' },
    h('label', { class: 'tune-itself', for: `tune-fast-${b.id}` }, box, h('span', { text: 'Load it the fastest way' })),
    h('p', { class: `row-sub${b.fastest.on ? ' strong' : ''}`, id: `tune-fast-why-${b.id}`, text: `It writes faster, but about ${mem(b.fastest.lockMb)} of this PC's memory stays locked while it is loaded, and very little is left for other programs. They can show errors or close, and unsaved work in them can be lost. Close big programs first. When there is too little memory for it, Atlas loads it the normal way.` }));
}

/** The part of one brain: how much it keeps in mind, who sets that, and the test. */
export function part(id0) {
  const b = of(id0);
  if (!b) return null;
  const id = encodeURIComponent(b.id), on = data.running?.id === b.id ? data.running : null, own = !b.auto || choosing.has(b.id);
  const mode = b.sets ? h('div', { class: 'seg-buttons', role: 'group', 'aria-label': `Who sets the size for ${b.name}` }, [[false, 'Automatic'], [true, 'I choose']].map(([v, word]) => {
    const btn = h('button', { type: 'button', class: `seg-btn${own === v ? ' on' : ''}`, 'aria-pressed': String(own === v), 'data-key': `tune-${v ? 'own' : 'auto'}-${b.id}`, disabled: !!on, text: word });
    btn.addEventListener('click', () => {
      if (own === v) return;
      if (v) { choosing.add(b.id); render(); return; }
      choosing.delete(b.id);
      if (b.auto && !b.answerOwn) render(); else send(btn, `/${id}`, { size: 'auto', answer: 'auto' }, 'Saved.');
    });
    return btn;
  })) : null;
  const test = on ? h('button', { type: 'button', class: 'btn small', 'data-key': `tune-stop-${b.id}`, onclick: e => send(e.currentTarget, '/stop', {}) }, icon('stop', 15), h('span', { text: 'Stop the test' }))
    : b.tests ? h('button', { type: 'button', class: 'btn small', 'data-key': `tune-test-${b.id}`, disabled: !!data.running && !data.running.byItself, onclick: e => { choosing.delete(b.id); send(e.currentTarget, `/${id}/test`, {}); } }, icon('activity', 15), h('span', { text: 'Test on this PC' })) : null;
  const line = b.ctx ? [`Remembers about ${num(wordsOf(b.ctx))} words at a time.`, h('span', { class: 'detail-only', text: ` That is ${num(b.ctx)} tokens. Up to ${num(b.answer)} of them are kept free for its answer.` })] : 'Its server does not say how much it remembers at a time. Choose the size that is set there, so that Atlas never sends too much.';
  return h('div', { class: 'tune', 'data-key': `tune-${b.id}` },
    h('div', { class: 'grow' },
      h('p', {}, line), tested(b),
      b.tools === false ? h('p', { class: 'row-sub', text: 'It did not use a tool when asked to, so it can answer but not work on files. For that, choose a model that can use tools.' }) : null,
      b.problem ? h('p', { class: 'note warn', role: 'status', text: b.problem }) : null,
      on ? h('div', { class: 'tune-run', role: 'status' }, h('p', { class: 'row-sub', text: 'Testing now. This can take some minutes, and this brain cannot answer meanwhile.' }), stepBar({ done: on.done, total: on.of })) : null,
      (own || !b.sets) && !on ? h('div', { class: 'tune-own' },
        pick(`tune-size-${b.id}`, 'How much it remembers at a time', [...(b.ctx ? [] : ['none']), ...(b.sets ? [] : ['auto']), ...b.sizes], b.auto && !b.sets && b.ctx ? 'auto' : b.ctx ?? 'none', v => (v === 'none' ? 'Not known' : v === 'auto' ? 'What its server says' : `${num(v)} tokens`), (s, v) => { if (v === 'auto' || v > 0) send(s, `/${id}`, { size: v }, 'Saved.'); }),
        pick(`tune-answer-${b.id}`, 'Room for each answer', ['auto', ...new Set([...ANSWERS.filter(n => !b.ctx || n <= b.ctx / 2), ...(b.answerOwn && b.answer ? [b.answer] : [])])], b.answerOwn ? b.answer : 'auto', v => (v === 'auto' ? 'Automatic' : `${num(v)} tokens`), (s, v) => send(s, `/${id}`, { answer: v }, 'Saved.'))) : null,
        fast(b, id, !!on)),
    h('div', { class: 'tune-do' }, mode, test));
}

/** What stands beside the name: a size that is not known, and whether the brain can use tools. */
export function pills(id) {
  const b = of(id);
  if (!b) return null;
  return [b.ctx ? null : h('span', { class: 'pill grey', text: 'Size not known' }),
    b.tools === null ? null : h('span', { class: `pill ${b.tools ? 'grey detail-only' : 'finish'}`, text: b.tools ? 'Can use tools' : 'Cannot use tools' })];
}

/** The one choice about every new brain, below the list. */
export function itself() {
  if (!data) return null;
  const box = h('input', { type: 'checkbox', id: 'tune-itself', checked: data.byItself, 'data-key': 'tune-itself' });
  box.addEventListener('change', async () => { if (await send(box, '', { byItself: box.checked }, 'Saved.') === undefined) render(); });
  return h('label', { class: 'tune-itself', for: 'tune-itself' }, box, h('span', { text: 'Check the speed of each new model automatically when this PC is free' }));
}
export const itselfStamp = () => String(data?.byItself);
