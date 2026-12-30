// A list that opens over the Workspace screen: type a few letters, press Enter. It opens files by name, runs the commands of the
// screen, and shows the names in a file and the places where a name is used. Written for Atlas: no library.
import {h, swap} from './util.js';
import {icon} from './icons.js';

const MOST = 60; // Rows shown at once

const START = /[/\\._\- ]/;

/**
 * How well some letters fit a text, or null. The letters stand in the text in their order. A piece in a row, the beginning
 * of a word and the file's own name count more. at: the places of the letters, for marking them.
 */
export function fit(query, text) {
  const q = query.toLowerCase().replaceAll('\\', '/').replaceAll(/\s+/g, '');
  const t = text.toLowerCase();
  if (!q) {
    return {score: 0, at: []};
  }

  const name = t.lastIndexOf('/') + 1;
  const span = (from, bonus) => ({score: bonus - text.length / 100, at: Array.from({length: q.length}, (_, i) => from + i)});
  const whole = t.indexOf(q, name);
  if (whole !== -1) {
    return span(whole, whole === name ? 1000 : 800);
  }

  const somewhere = t.lastIndexOf(q);
  if (somewhere !== -1) {
    return span(somewhere, 600);
  }

  // From the back, so that the file's own name is used before its folders.
  const at = [];
  let score = 0;
  let k = t.length;
  for (let i = q.length - 1; i >= 0; i--) {
    k = t.lastIndexOf(q[i], k - 1);
    if (k === -1 || (k === 0 && i > 0)) {
      return null;
    }

    score += (at[0] === k + 1 ? 8 : 0) + (k === 0 || START.test(t[k - 1]) || (text[k] !== t[k] && text[k - 1] === t[k - 1]) ? 6 : 0) + (k >= name ? 3 : 0);
    at.unshift(k);
  }

  return {score: score - (at.at(-1) - at[0]) / 10 - text.length / 100, at};
}

/** The items that fit, the best first. With nothing typed all of them, in the order they came in. */
export function rank(query, items) {
  if (!query.trim()) {
    return items.map(item => ({item, at: []}));
  }

  return items.map(item => ({item, ...fit(query, item.find ?? item.text)}))
    .filter(r => r.at)
    .sort((a, b) => b.score - a.score || (a.item.find ?? a.item.text).localeCompare(b.item.find ?? b.item.text));
}

/** The letters that were typed stand out, by weight and an underline. */
function marked(text, from, at) {
  const on = new Set(at);
  const out = [];
  let plain = '';
  for (const [i, c] of [...text].entries()) {
    if (on.has(from + i)) {
      out.push(plain, h('b', {text: c}));
      plain = '';
    } else {
      plain += c;
    }
  }

  return [...out, plain].filter(Boolean);
}

let open = null;
export const isOpen = () => Boolean(open);

/**
 * Opens the list. o: { title, hint, items: [] or a promise of them, empty, query, turn(query) }.
 * An item: { text, find?, ico, sub?, keys?, tag?, deep?, run() }. A path as text is shown as name and folder when `file` is set.
 * turn: called with what is typed; when it answers with another list to open, that one takes over (">" for commands).
 */
export function openList(o) {
  open?.close();
  let items = null;
  let shown = [];
  let on = 0;
  const back = document.activeElement;
  const input = h('input', {
    type: 'text', class: 'wi-pal-q', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'wi-pal-list', 'aria-autocomplete': 'list', 'aria-label': o.title,
    placeholder: o.title, autocomplete: 'off', spellcheck: 'false', value: o.query || '', 'data-key': 'pal-q',
  });
  const list = h('ul', {class: 'wi-pal-list', id: 'wi-pal-list', role: 'listbox', 'aria-label': o.title});
  const said = h('p', {class: 'wi-pal-said', role: 'status'});
  const box = h('dialog', {class: 'wi-pal', 'aria-label': o.title}, h('div', {class: 'wi-pal-top'}, icon(o.ico || 'search', 20), input), list, said,
    h('p', {class: 'wi-pal-foot'}, h('span', {}, h('kbd', {text: '↑'}), h('kbd', {text: '↓'}), ' choose'), h('span', {}, h('kbd', {text: 'Enter'}), ' open'), h('span', {}, h('kbd', {text: 'Esc'}), ' close'), o.hint ? h('span', {class: 'wi-pal-hint', text: o.hint}) : null));
  const close = run => {
    if (open?.box !== box) {
      return;
    }

    open = null;
    box.close();
    box.remove();
    if (back?.isConnected) {
      back.focus({preventScroll: true});
    }

    run?.();
  };

  const point = (to, scroll = true) => {
    on = Math.max(0, Math.min(shown.length - 1, to));
    for (const [i, li] of [...list.children].entries()) {
      li.setAttribute('aria-selected', String(i === on));
      if (i === on && scroll) {
        li.scrollIntoView({block: 'nearest'});
      }
    }

    if (shown.length > 0) {
      input.setAttribute('aria-activedescendant', `wi-pal-${on}`);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const row = ({item, at}, i) => {
    const cut = item.file ? item.text.lastIndexOf('/') + 1 : 0;
    return h('li', {
      id: `wi-pal-${i}`, role: 'option', class: 'wi-pal-row', style: item.deep ? 'padding-inline-start: 34px' : null,
      onclick: () => close(item.run),
      onpointermove: () => i !== on && point(i, false),
    }, icon(item.ico || 'file', 17), h('span', {class: `wi-pal-main${item.code ? ' code' : ''}`}, marked(item.text.slice(cut), cut, item.find ? [] : at)),
    item.tag ? h('span', {class: 'ws-private', text: item.tag}) : null,
    h('span', {class: 'wi-pal-sub'}, cut ? marked(item.text.slice(0, cut - 1), 0, at) : item.sub || ''),
    item.keys ? h('kbd', {text: item.keys}) : null);
  };

  const draw = () => {
    if (!items) {
      said.textContent = 'Looking...';
      return;
    }

    const all = rank(input.value, items);
    shown = all.slice(0, MOST);
    swap(list, shown.map((r, i) => row(r, i)));
    said.textContent = shown.length === 0 ? (input.value.trim() && items.length > 0 ? `Nothing fits "${input.value.trim()}".` : o.empty || 'There is nothing here.') : all.length > MOST ? `The first ${MOST} of ${all.length}. Type more letters to find the right one.` : '';
    said.classList.toggle('wi-none', shown.length === 0);
    point(0);
  };

  input.addEventListener('input', () => {
    const next = o.turn?.(input.value);
    if (next) {
      next();
      return;
    }

    draw();
  });
  input.addEventListener('keydown', e => {
    const step = {ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8}[e.key];
    if (step) {
      e.preventDefault();
      point(Math.abs(step) === 1 && shown.length > 0 ? (on + step + shown.length) % shown.length : on + step);
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (shown[on]) {
        close(shown[on].item.run);
      }
    }
  });
  box.addEventListener('cancel', e => {
    e.preventDefault();
    close();
  });
  box.addEventListener('close', () => close());
  box.addEventListener('pointerdown', e => {
    if (e.target === box) {
      close();
    }
  });
  open = {box, close};
  document.body.append(box);
  box.showModal();
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  draw();
  Promise.resolve(o.items).then(got => {
    items = got;
    draw();
  }, error => {
    items = [];
    draw();
    said.textContent = error.message;
  });
}
