// Lists: what to buy, what to do, and any other by name.
import { make, box, button, choice, dialog, own, open, press, put, link, icon } from './kit.js';
import { got, bad, load, fresh, watch, change, said, undoable, attempt, small, part, plus, failed, askWords, input } from './home-parts.js';

const LONGEST = 300;
/** A list that came with Atlas has a name that is translated. One that the person named stays as it is. */
const named = (l, tag = 'span', cls = '') => { const el = make(tag, cls, l.name); return l.own ? own(el) : el; };
const send = (path, body, more) => change('lists', path, body, { whole: true, ...more });
const back = key => () => send(`/home-lists/undo/${key}`);
/** Every list with this one changed. */
const withList = (id, f) => v => ({ ...v, lists: v.lists.map(l => (l.id === id ? { ...l, items: f(l.items) } : l)) });

const newList = () => askWords('New list', 'Its name', '', 'Make the list', 40, async name => { const v = await send('/home-lists', { name }); openList(v.made); });

export function listsSection() {
  const v = got.lists; if (!v) return null;
  const rows = v.lists.map(l => {
    const todo = l.items.filter(x => !x.done), few = todo.slice(0, 3).map(x => x.text).join(', ');
    const b = link('list', named(l), few ? own(make('span', 'small hm-one', few)) : make('span', 'small', l.items.length ? 'Everything is ticked off.' : 'Nothing on it yet.'), () => openList(l.id), todo.length ? String(todo.length) : ''); b.dataset.k = `list ${l.id}`; return b;
  });
  return part('Lists', plus('New list', newList), ...rows, rows.length ? null : button('New list', 'hm-row-button', newList));
}

export function openList(id) {
  const the = () => got.lists?.lists.find(l => l.id === id); if (!the()) return;
  const text = input('', LONGEST, { enterKeyHint: 'done', placeholder: 'Add something' }), f = make('form', 'hm-add'), go = make('button', 'hm-send'), list = box('hm-rooms'); text.dir = 'auto'; text.setAttribute('aria-label', 'Add something'); go.type = 'submit'; go.setAttribute('aria-label', 'Add'); go.append(icon('add'));
  f.append(text, go);
  f.addEventListener('submit', async e => {
    e.preventDefault(); const words = text.value.trim(); if (!words) { text.focus(); return; }
    // The next thing can be typed at once: the box is emptied first, and filled again if it did not work.
    text.value = ''; text.focus();
    try { const v = await send(`/home-lists/${id}/items`, { text: words }, { guess: withList(id, l => (l.some(x => !x.done && x.text.toLowerCase() === words.toLowerCase()) ? l : [...l, { id: `new ${words}`, text: words, done: false, fresh: true }])) }); if (v.had) said('That is on the list already.'); }
    catch (x) { if (!text.value) text.value = words; said(x.message, true); }
  });
  const o = open(named(the()), { closed: () => stop(), look: () => fresh(10, 'lists') });
  const tick = x => attempt(() => send(`/home-list-items/${x.id}`, { done: !x.done }, { as: 'patch', guess: withList(id, l => l.map(y => (y.id === x.id ? { ...y, done: !x.done } : y))) }));
  const off = async x => { const v = await attempt(() => send(`/home-list-items/${x.id}`, {}, { as: 'delete', guess: withList(id, l => l.filter(y => y.id !== x.id)) })); if (v) undoable('Taken off the list.', back(v.undo)); };
  const more = async x => {
    const first = the()?.items.find(y => !y.done), what = await dialog(end => [own(make('h2', '', x.text)),
      choice('edit', 'Change the words', '', () => end('words')), !x.done && first && first.id !== x.id ? choice('up', 'Move it to the top', '', () => end('top')) : '', choice('close', 'Take it off the list', '', () => end('off'))].filter(Boolean));
    if (what === 'words') askWords('Change the words', 'What it says', x.text, 'Save', LONGEST, words => send(`/home-list-items/${x.id}`, { text: words }, { as: 'patch' }));
    else if (what === 'top') attempt(() => send(`/home-list-items/${x.id}`, { before: first.id }, { as: 'patch' })); else if (what === 'off') off(x);
  };
  const row = x => {
    const b = button(undefined, `hm-tick-row${x.done ? ' done' : ''}`, () => tick(x)); b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(x.done)); b.append(icon(x.done ? 'ringed' : 'ring', 24), own(make('span', '', x.text))); b.dataset.k = `tick ${x.id}`; b.disabled = !!x.fresh;
    const m = small('More', 'dots', () => more(x), 'quiet'); m.dataset.k = `more ${x.id}`; m.disabled = !!x.fresh; return box('hm-item', b, m);
  };
  const card = [box('mg-card mg-list hm-items'), box('mg-card mg-list hm-items')], ticked = make('section');
  const draw = () => {
    if (!o.open()) return; const l = the(); if (!l) { if (got.lists) o.close(); return; }
    o.name(named(l)); const todo = l.items.filter(x => !x.done), done = l.items.filter(x => x.done);
    put(card[0], todo.map(x => [x.id, row(x)])); put(card[1], done.map(x => [x.id, row(x)]));
    const clear = button('Clear the ticked ones', 'hm-text', b => press(b, async () => { const v = await send(`/home-lists/${id}/clear`); if (v.undo) setTimeout(() => undoable(v.count === 1 ? '1 thing taken off the list.' : `${v.count} things taken off the list.`, back(v.undo))); }));
    put(ticked, [['head', box('hm-head', make('h2', 'mg-cap', 'Ticked off'), clear)], ['all', card[1]]]);
    put(list, [['bad', bad.lists ? failed(bad.lists, () => load('lists')) : null], ['todo', todo.length ? card[0] : null], ['none', todo.length ? null : make('p', 'small mg-none', done.length ? 'Everything is ticked off.' : 'Nothing on it yet.')], ['done', done.length ? ticked : null]]);
  };
  const menu = async () => {
    const l = the(); if (!l) return;
    const what = await dialog(end => [named(l, 'h2'), choice('edit', 'Rename this list', '', () => end('name')), choice('trash', 'Delete this list', 'You can undo it for a moment.', () => end('drop'))]);
    if (what === 'name') askWords('Rename this list', 'Its name', l.name, 'Save', 40, name => send(`/home-lists/${id}`, { name }, { as: 'patch' }));
    else if (what === 'drop') { const v = await attempt(() => send(`/home-lists/${id}`, {}, { as: 'delete' })); if (v) undoable('The list is deleted.', back(v.undo)); }
  };
  o.acts(small('Change this list', 'edit', menu, 'hm-bar')); o.el.append(f, list); const stop = watch(draw); draw(); load('lists');
}
