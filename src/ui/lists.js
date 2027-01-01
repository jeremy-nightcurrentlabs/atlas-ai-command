// Lists: things to do, things to buy, and any other by name. What is ticked moves to the bottom of its list.
import { h, swap, api, act, toast, plural, loadFailed } from './util.js';
import { icon } from './icons.js';

const LONGEST = 300;
const p = {}, adds = new Map();      // the box of each list stays the same one, so that what is typed in it is never lost
let view = null, error = '', asked = 0, held = false, late = false;       // held: something is being dragged or changed, so nothing is drawn under the hands

async function load() {
  const mine = ++asked;
  try { const v = await api('/api/home-lists', { noPin: true }); if (mine !== asked) return; view = v; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  draw();
}
/** Sends one change. The answer is every list as it is now. */
async function send(path, opts) { const v = await api(path, opts); asked++; view = v; draw(); return v; }
const back = key => send(`/api/home-lists/undo/${key}`, { method: 'POST' });
/** A list that came with Atlas has a name that is translated. One that the person named stays as it is. */
const named = (tag, l, attrs = {}) => h(tag, { ...attrs, ...(l.own ? { translate: 'no', dir: 'auto' } : {}), text: l.name });
const pic = (key, name, ico, cls, fn) => { const b = h('button', { type: 'button', class: 'btn small ghost ls-pic' + cls, title: name, 'aria-label': name, 'data-key': key }, icon(ico, 16)); b.addEventListener('click', () => fn(b)); return b; };

export function init(el, l) {
  p.root = el;
  p.name = h('input', { type: 'text', id: 'ls-new', maxlength: 40, autocomplete: 'off', 'data-key': 'ls-new', placeholder: 'For example: Packing' });
  const go = h('button', { type: 'submit', class: 'btn', 'data-key': 'ls-new-go' }, icon('plus', 16), h('span', { text: 'Make the list' }));
  p.make = h('form', { class: 'panel ls-make', onsubmit: e => {
    e.preventDefault(); if (!p.name.value.trim()) { p.name.focus(); return; }
    act(go, async () => { const v = await send('/api/home-lists', { method: 'POST', body: { name: p.name.value } }); p.name.value = ''; adds.get(v.made)?.focus(); });
  } }, h('label', { for: 'ls-new', text: 'Another list' }), h('div', { class: 'mem-line' }, p.name, go));
  p.grid = h('div', { class: 'ls-grid' }); p.say = h('p', { class: 'sr-only', role: 'status' });
  el.append(h('div', { class: 'page-head' }, h('h1', { text: 'Lists' }), h('p', { class: 'lead', text: 'Write things down and tick them off. You can also tell the assistant: put milk on the shopping list.' })), p.grid, p.make, p.say);
  let seen = ''; l.on('state', st => { const k = JSON.stringify(st.parts?.lists ?? null); if (k !== seen) { seen = k; if (!root().hidden) load(); } });
  l.on('connection', on => { if (on && !root().hidden) load(); });
}
const root = () => p.root;
export function show() { if (!view) draw(); load(); }

function draw() {
  if (held) { late = true; return; }
  late = false; p.make.hidden = !view;
  if (!view) { swap(p.grid, error ? loadFailed(error, load) : h('p', { class: 'working', text: 'One moment...' })); return; }
  for (const id of adds.keys()) if (!view.lists.some(l => l.id === id)) adds.delete(id);
  // The box somebody types in goes into the new panel, and keeps the keyboard and the place in the words.
  const at = [...adds.values()].find(x => x === document.activeElement), from = at?.selectionStart, to = at?.selectionEnd;
  swap(p.grid, error ? loadFailed(error, load) : null, view.lists.length ? view.lists.map(panel) : h('p', { class: 'empty', text: 'There are no lists. Make one below.' }));
  if (at?.isConnected && at !== document.activeElement) { at.focus({ preventScroll: true }); at.setSelectionRange(from, to); }
}
const free = () => { held = false; if (late) draw(); };

function panel(l) {
  const open = l.items.filter(x => !x.done), done = l.items.filter(x => x.done), ul = h('ul', { class: 'ls-items' }, open.map(x => row(x, l)));
  if (!adds.has(l.id)) adds.set(l.id, h('input', { oncompositionstart: () => { held = true; }, oncompositionend: free, type: 'text', id: 'ls-add-' + l.id, maxlength: LONGEST, autocomplete: 'off', enterkeyhint: 'done', placeholder: 'Write something, then press Enter', 'data-key': 'ls-add-' + l.id }));
  const box = adds.get(l.id), plus = h('button', { type: 'submit', class: 'btn', 'data-key': 'ls-go-' + l.id }, h('span', { text: 'Add' }));
  box.setAttribute('aria-label', `Add to ${l.name}`);
  const clear = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'ls-clear-' + l.id }, h('span', { text: 'Clear the ticked ones' }));
  clear.addEventListener('click', () => act(clear, async () => { const v = await send(`/api/home-lists/${l.id}/clear`, { method: 'POST' }); if (v.undo) toast(`${plural(v.count, 'thing')} taken off the list.`, { undo: () => back(v.undo) }); }));
  return h('section', { class: 'panel ls-list', 'data-list': l.id },
    h('div', { class: 'panel-head' }, named('h2', l), h('span', { class: 'panel-meta', text: open.length ? String(open.length) : '' }),
      pic('ls-name-' + l.id, 'Rename this list', 'pencil', '', b => inPlace(b.closest('.panel-head').querySelector('h2'), l.name, 40, name => send(`/api/home-lists/${l.id}`, { method: 'PATCH', body: { name } }), 'ls-name-' + l.id)),
      pic('ls-drop-' + l.id, 'Delete this list', 'remove', ' ls-del', b => act(b, async () => { const v = await send(`/api/home-lists/${l.id}`, { method: 'DELETE' }); toast('The list is deleted.', { undo: () => back(v.undo) }); }))),
    h('form', { class: 'mem-line', onsubmit: e => {
      e.preventDefault(); const text = box.value.trim(); if (!text) { box.focus(); return; }
      // The next thing can be typed at once: the box is emptied first, and filled again if it did not work.
      box.value = ''; box.focus();
      act(null, async () => { try { const v = await send(`/api/home-lists/${l.id}/items`, { method: 'POST', body: { text } }); if (v.had) toast('That is on the list already.'); } catch (x) { if (!box.value) box.value = text; if (!x.cancelled) throw x; } });
    } }, box, plus),
    l.items.length ? null : h('p', { class: 'empty', text: 'Nothing on it yet.' }),
    open.length ? ul : null,
    done.length ? [h('div', { class: 'ls-done-head' }, h('h3', { text: 'Ticked off' }), clear), h('ul', { class: 'ls-items ls-done' }, done.map(x => row(x, l)))] : null);
}

function row(x, l) {
  const box = h('input', { type: 'checkbox', checked: x.done, 'data-key': 'ls-tick-' + x.id, 'aria-label': x.text });
  box.addEventListener('change', async () => {
    const on = box.checked, tick = done => send(`/api/home-list-items/${x.id}`, { method: 'PATCH', body: { done } });
    if (!(await act(box, () => tick(on)))) box.checked = !on;
  });
  const words = h('button', { type: 'button', class: 'ls-text', translate: 'no', dir: 'auto', title: 'Press to change the words', 'data-key': 'ls-text-' + x.id, text: x.text });
  words.addEventListener('click', () => inPlace(words, x.text, LONGEST, text => send(`/api/home-list-items/${x.id}`, { method: 'PATCH', body: { text } }), 'ls-text-' + x.id));
  const li = h('li', { class: 'ls-item', 'data-id': x.id }, x.done ? null : grip(x, l), h('label', { class: 'ls-tick' }, box), words,
    pic('ls-off-' + x.id, 'Take it off the list', 'cross', ' ls-del', b => act(b, async () => { const v = await send(`/api/home-list-items/${x.id}`, { method: 'DELETE' }); toast('Taken off the list.', { undo: () => back(v.undo) }); adds.get(l.id)?.focus({ preventScroll: true }); })));
  return li;
}

/** Puts a box in the place of some words. Enter or going elsewhere keeps what is typed, Escape leaves it as it was. */
function inPlace(el, was, most, save, key) {
  const box = h('input', { type: 'text', class: 'ls-box', maxlength: most, value: was, autocomplete: 'off', 'aria-label': 'Change the words' }); let over = false;
  const end = async keep => {
    if (over) return; over = true; const to = box.value.trim(), here = document.activeElement === box;
    box.replaceWith(el); free();
    if (keep && to && to !== was) await act(null, () => save(to));
    if (here || document.activeElement === document.body) p.root.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  };
  box.addEventListener('keydown', e => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } });
  box.addEventListener('blur', () => end(true));
  held = true; el.replaceWith(box); box.focus(); box.select();
}

// ---------------- another order: by the handle with the mouse or a finger, or with the arrow keys on it ----------------

/** Sends where it stands now. It is put back when that does not work. */
async function put(li, x, l) {
  const before = li.nextElementSibling?.dataset.id ?? null, all = [...li.parentNode.children];
  const v = await act(null, () => send(`/api/home-list-items/${x.id}`, { method: 'PATCH', body: { before } }));
  if (v) p.say.textContent = `Number ${all.indexOf(li) + 1} of ${all.length} on ${l.name}`; else draw();
}
function grip(x, l) {
  const el = h('button', { type: 'button', class: 'ls-grip', title: 'Drag to move. With the keyboard, use the up and down arrows.', 'aria-label': `Move ${x.text}`, 'data-key': 'ls-grip-' + x.id }, h('span', { 'aria-hidden': 'true' }));
  el.addEventListener('keydown', e => {
    const li = el.closest('li'), to = e.key === 'ArrowUp' ? li.previousElementSibling : e.key === 'ArrowDown' ? li.nextElementSibling : null; if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault(); if (!to || held) return;
    if (e.key === 'ArrowUp') to.before(li); else to.after(li); el.focus(); put(li, x, l);
  });
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0 || held) return; e.preventDefault(); el.focus({ preventScroll: true });
    const li = el.closest('li'), ul = li.parentNode, from = li.nextElementSibling; held = true; li.classList.add('moving');
    const move = m => {
      if (m.pointerId !== e.pointerId) return;
      const after = [...ul.children].filter(y => y !== li).find(y => { const r = y.getBoundingClientRect(); return m.clientY < r.top + r.height / 2; }) ?? null;
      if (after !== li.nextElementSibling) ul.insertBefore(li, after);
    };
    const end = keep => {
      for (const [ev, fn] of on) window.removeEventListener(ev, fn, true);
      li.classList.remove('moving'); const moved = li.nextElementSibling !== from;
      if (!keep && moved) ul.insertBefore(li, from);
      held = false; if (keep && moved) put(li, x, l); else if (late) draw();
    };
    const on = [['pointermove', move], ['pointerup', m => { if (m.pointerId === e.pointerId) end(true); }], ['pointercancel', () => end(false)], ['blur', b => { if (b.target === window) end(false); }], ['keydown', k => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false); } }]];
    for (const [ev, fn] of on) window.addEventListener(ev, fn, true);
  });
  return el;
}
