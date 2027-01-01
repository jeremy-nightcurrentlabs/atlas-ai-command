// Real pictures in a project: the card under the answer that waits for them, and the Pictures tab, where the person looks at them,
// has one made anew in other words, takes the earlier one back, or puts a photo of their own there.
// The pictures are made by the core (src/core/parts/project-pictures.ts). What a picture shows is only ever written here as text.
import { h, swap, api, act, toast, plural, bytes } from './util.js';
import { icon } from './icons.js';
import { label } from './ws-learned.js';

const OVER = new Set(['done', 'stopped', 'failed']);
/** Words of a model stay as it wrote them, in their own direction. */
const SAID = { translate: 'no', dir: 'auto' };
const made = b => b.items.filter(i => i.state === 'done').length;
const photos = b => b.items.filter(i => i.state === 'photo').length;
const due = b => b.items.filter(i => i.state !== 'photo').length;

/** Is this still going on? */
export const isBusy = b => !OVER.has(b.phase);

/** What is happening, in one line. */
export function phaseWords(b) {
  const all = due(b),
    good = made(b);
  switch (b.phase) {
    case 'later':
      return all ? `${plural(all, 'picture')} to be made when the work is built` : `${plural(photos(b), 'place')} for your photos`;
    case 'download':
      return 'Downloading a picture model';
    case 'load':
      return `Loading ${b.model}, which makes the pictures`;
    case 'make':
      return all === 1 ? `${b.model} is making the picture` : `Making picture ${Math.min(all, b.items.filter(i => i.state === 'done' || i.state === 'failed').length + 1)} of ${all}`;
    case 'back':
      return `${plural(good, 'picture')} ready. Loading ${b.writer} again`;
    case 'stopped':
      return good ? `Stopped after ${plural(good, 'picture')}` : 'No pictures were made, because this was stopped';
    case 'failed':
      return 'The pictures could not be made';
    default:
      if (!all) return `${plural(photos(b), 'place')} for your photos`;
      return good < all ? `${good} of ${all} pictures made` : `${plural(good, 'picture')} made with ${b.model}`;
  }
}

/** How long it is likely to take still. */
export function leftWords(b, now = Date.now()) {
  if (b.phase === 'download') return b.download?.total ? `${bytes(b.download.done)} of ${bytes(b.download.total)}` : 'Starting';
  if (!isBusy(b) || b.phase === 'back' || b.phase === 'later') return '';
  if (b.until === undefined) return 'The first time, so Atlas does not know yet how long it takes';
  const s = Math.ceil((b.until - now) / 1000);
  if (s <= 0) return 'Almost ready';
  return s < 90 ? `About ${Math.max(5, Math.ceil(s / 5) * 5)} seconds left` : `About ${Math.ceil(s / 60)} minutes left`;
}

/** Why the model that writes is not writing just now. */
export function roomWords(b) {
  if (b.phase === 'later') return due(b) ? 'They are made together at the end, so that the models change places only once. Until then plain grey pictures stand in for them.' : '';
  if (b.phase === 'download') return 'This happens once. The model stays on this PC for the next pictures.';
  if (!b.writer) return '';
  if (b.phase === 'load') return `${b.writer} leaves the graphics card for a moment, to make room. It comes back when all pictures are there.`;
  return b.phase === 'make' ? `${b.writer} goes on when all pictures are there.` : '';
}

/** How far it is, from 0 to 100, or nothing when that is not known. */
export function farPercent(b) {
  if (b.phase === 'download') return b.download?.total ? Math.round((b.download.done / b.download.total) * 100) : undefined;
  if (b.phase !== 'make') return b.phase === 'back' ? 100 : undefined;
  const parts = b.items.filter(i => i.state !== 'photo').map(i => (i.state === 'done' || i.state === 'failed' ? 1 : i.of ? i.step / i.of : 0));
  return Math.round((parts.reduce((a, x) => a + x, 0) / parts.length) * 100);
}

/** Which part of a photo is used, so that it fills its place. Faces are mostly above the middle, so less is cut off at the top. */
export function cropOf(w, hi, width, height) {
  const k = Math.min(w / width, hi / height),
    cw = width * k,
    ch = height * k;
  return { x: (w - cw) / 2, y: (hi - ch) * 0.35, w: cw, h: ch };
}

const stateWords = i => ({ waiting: 'Waits', making: i.of ? `Step ${i.step} of ${i.of}` : 'Being made', failed: 'Not made', photo: 'Your photo goes here' })[i.state] || '';
const fileName = p => p.split('/').at(-1);
/** The words for somebody who cannot see the picture: what was asked for. */
const altOf = p => (p.photo || p.due ? 'A plain grey picture that keeps the place' : p.own ? 'Your own picture' : p.shows);

/**
 * o: { live, here(): the workspace on screen, talk(id): its conversation, write(): may files be changed, show(): brings the Pictures tab to the front,
 *      wrote(): the conversation has grown, openFile(path), changed(): files were changed, ask(words) }
 */
export function makePictures(o) {
  const batches = new Map(),
    cards = new Map(),
    typed = new Map();
  const el = h('div', { class: 'wi-tests wp-tab', 'data-key': 'pictures' });
  let now = null,
    of = '',
    pick = '',
    error = '',
    drawn = '',
    tick = 0;
  const url = (end = '') => `/api/project-pictures/${encodeURIComponent(o.here())}${end}`;
  const src = (ws, path, at) => `/api/workspaces/${encodeURIComponent(ws)}/raw?path=${encodeURIComponent(path)}&at=${Math.round(at || 0)}`;
  const here = () => [...batches.values()].filter(b => b.ws === o.here());
  const button = (cls, key, ico, text, onclick, more = {}) => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': key, onclick, ...more }, label(ico, text, 15));
  const stopIt = (b, key) => button('', key, 'stop', due(b) === 1 ? 'Stop this picture' : 'Stop the pictures', e => act(e.currentTarget, () => api(`/api/project-pictures/${encodeURIComponent(b.ws)}/stop`, { method: 'POST', body: { id: b.id } })));

  // ---- the card under the answer ----

  function makeCard(id) {
    const title = h('strong', { role: 'status' }),
      left = h('span', { class: 'wp-left' }),
      room = h('p', { class: 'wp-room' }),
      bar = h('span'),
      barBox = h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': 'How far the pictures are' }, bar),
      list = h('ul', { class: 'wp-tiles' }),
      foot = h('div', { class: 'wp-foot' }),
      sign = h('span', { class: 'wp-sign' });
    const tiles = new Map();
    let footKey = '',
      signKey = '';
    const card = h('section', { class: 'wp-card', 'data-key': `pictures:${id}`, 'aria-label': 'Pictures for this project' }, h('div', { class: 'wp-head' }, sign, title, left), barBox, room, list, foot);

    const tile = (b, i) => {
      const t = tiles.get(i.path) || { el: h('li'), key: '', line: h('span', { class: 'wp-tile-line' }) };
      tiles.set(i.path, t);
      const key = `${i.state}|${i.at || 0}`;
      if (t.key !== key) {
        t.key = key;
        const there = i.state === 'done' || i.state === 'photo';
        swap(
          t.el,
          h(
            there ? 'button' : 'div',
            {
              class: `wp-tile ${i.state}`,
              title: i.shows,
              style: { aspectRatio: `${i.width} / ${i.height}` },
              ...(there ? { type: 'button', 'data-key': `pic:${i.path}`, onclick: () => open(i.path) } : {}),
            },
            there ? h('img', { src: src(b.ws, i.path, i.at), alt: i.state === 'photo' ? 'A grey place for your photo' : i.shows, loading: 'lazy' }) : icon(i.state === 'failed' ? 'cross' : 'picture', 20),
            i.state === 'done' ? null : t.line,
          ),
        );
      }
      const words = stateWords(i);
      if (t.line.textContent !== words) t.line.textContent = words;
      if (i.state === 'failed') t.el.firstChild.title = i.why || '';
      return t.el;
    };

    function update(b) {
      const busy = isBusy(b),
        words = phaseWords(b),
        far = farPercent(b),
        why = b.phase === 'failed' ? b.why || '' : roomWords(b);
      const s = busy ? 'picture' : b.phase === 'done' && made(b) === due(b) ? 'check' : b.phase === 'stopped' ? 'stop' : 'warn';
      if (signKey !== s) {
        signKey = s;
        swap(sign, icon(s, 18));
      }
      card.classList.toggle('busy', busy);
      card.classList.toggle('short', s === 'warn' || s === 'stop');
      if (title.textContent !== words) title.textContent = words;
      clock(b);
      barBox.hidden = !busy || b.phase === 'later';
      barBox.classList.toggle('wp-unknown', far === undefined);
      bar.style.width = far === undefined ? '' : `${far}%`;
      if (far === undefined) barBox.removeAttribute('aria-valuenow');
      else barBox.setAttribute('aria-valuenow', String(far));
      room.hidden = !why;
      if (room.textContent !== why) room.textContent = why;
      const kids = b.items.map(i => tile(b, i));
      if (list.children.length !== kids.length) swap(list, kids);
      const notes = [
        b.items.some(i => i.state === 'done' && i.people === 'made_up') ? 'The people in these pictures are made up.' : '',
        photos(b) ? 'The grey ones keep the place for photos of real people. Press one to put your photo there.' : '',
      ].filter(Boolean);
      const key = `${busy}|${b.phase === 'back'}|${notes.join('|')}`;
      if (footKey !== key) {
        footKey = key;
        swap(
          foot,
          notes.map(text => h('p', { class: 'hint', text })),
          busy && b.phase !== 'back' ? stopIt(b, 'pictures-stop') : null,
          !busy && b.items.some(i => i.at) ? button('', 'pictures-look', 'picture', 'Look at the pictures', () => open()) : null,
        );
      }
    }
    function clock(b) {
      const words = leftWords(b);
      if (left.textContent !== words) left.textContent = words;
    }
    return { el: card, update, clock };
  }

  /** The same pictures can be on the screen twice: under the answer and in the tab. */
  const cardOf = (b, place = 'talk') => {
    const key = `${place}:${b.id}`;
    if (!cards.has(key)) cards.set(key, makeCard(b.id));
    const c = cards.get(key);
    c.update(b);
    return c.el;
  };
  /** The pictures of one turn of the conversation. Called whenever the conversation is drawn. */
  function draw(t) {
    t.picEl ||= h('div', { class: 'wp-slot' });
    let list = [...batches.values()].filter(b => b.answer && (b.answer === t.jobId || t.picIds?.has(b.id)));
    // After a pause the same pictures are asked for again: only the newest card stays.
    list = list.filter((b, n) => !list.slice(n + 1).some(x => b.items.every(i => x.items.some(y => y.path === i.path))));
    const kids = list.map(cardOf);
    if (kids.length !== t.picEl.children.length || kids.some((k, n) => t.picEl.children[n] !== k)) swap(t.picEl, kids);
  }
  /** While they are made the card says all there is to say, so the line "Using a tool" is not needed. */
  const covers = t => [...batches.values()].some(b => isBusy(b) && b.phase !== 'later' && b.answer && (b.answer === t.jobId || t.picIds?.has(b.id)));

  function clocks() {
    const busy = [...batches.values()].filter(isBusy);
    for (const b of busy) for (const place of ['talk', 'tab']) cards.get(`${place}:${b.id}`)?.clock(b);
    if (!busy.length) {
      clearInterval(tick);
      tick = 0;
    }
  }
  function take(b) {
    const was = batches.get(b.id);
    batches.set(b.id, b);
    if (isBusy(b)) tick ||= setInterval(clocks, 1000);
    const turns = o.talk(b.ws)?.turns || [];
    const t = b.answer ? turns.find(x => x.jobId === b.answer || x.picIds?.has(b.id)) || (isBusy(b) ? turns.findLast(x => !x.done) : null) : null;
    if (t) {
      (t.picIds ||= new Set()).add(b.id);
      draw(t);
      if (b.ws === o.here() && (!was || was.phase !== b.phase)) o.wrote();
    }
    return was;
  }
  // A picture model that was added or taken away meanwhile belongs in the list at once.
  let models = '';
  o.live.on('state', s => {
    const is = JSON.stringify((s?.brains || []).map(b => [b.id, b.name]));
    if (is === models) return;
    models = is;
    if (now && el.isConnected) load();
  });
  o.live.on('pictures', b => {
    if (!b?.id) return;
    const was = take(b);
    if (b.ws !== o.here()) return;
    const more = made(b) + photos(b) > (was ? made(was) + photos(was) : 0);
    if (more) o.changed();
    if (el.isConnected && (more || (was && isBusy(was) && !isBusy(b)))) load();
    else if (el.isConnected) {
      cards.get(`tab:${b.id}`)?.update(b);
      drawTab();
    }
  });

  // ---- the Pictures tab ----

  async function load() {
    const id = o.here();
    if (!id) return;
    try {
      const got = await api(url());
      if (id !== o.here()) return;
      now = got;
      of = id;
      error = '';
      for (const b of got.batches) take(b);
    } catch (error_) {
      if (!error_.cancelled) error = error_.message;
    }
    drawTab();
  }
  function open(path = '') {
    pick = path;
    o.show();
    if (of !== o.here()) now = null;
    drawTab(true);
    load();
  }
  const keep = (got, words) => {
    now = got;
    o.changed();
    drawTab();
    if (words) toast(words);
  };

  const putBack = (p, btn) =>
    act(btn, async () => {
      typed.delete(p.path);
      keep(await api(url('/back'), { method: 'POST', body: { path: p.path }, pinFor: 'put the earlier picture back' }), 'The earlier picture is back.');
    });
  const again = (p, btn) => {
    const shows = (typed.get(p.path) ?? p.shows).trim();
    return act(btn, async () => {
      take(await api(url('/again'), { method: 'POST', body: { path: p.path, shows }, pinFor: 'make a new picture' }));
      drawTab();
    });
  };
  /** A photo from the person's own disk, cut to the shape of its place. */
  const own = (p, btn) => {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      act(btn, async () => {
        let bmp;
        try {
          bmp = await createImageBitmap(file);
        } catch {
          throw new Error('Atlas cannot open that picture. Choose a JPG, PNG or WebP file.');
        }
        const canvas = h('canvas', { width: p.width, height: p.height }),
          c = cropOf(bmp.width, bmp.height, p.width, p.height);
        canvas.getContext('2d').drawImage(bmp, c.x, c.y, c.w, c.h, 0, 0, p.width, p.height);
        bmp.close();
        const blob = await new Promise(resolve => {
          canvas.toBlob(resolve, 'image/png');
        });
        keep(await api(`/api/project-pictures/own/${encodeURIComponent(o.here())}?path=${encodeURIComponent(p.path)}`, { method: 'POST', file: blob, pinFor: 'put your picture into the project' }), 'Your picture is in the project now.');
      });
    });
    input.click();
  };

  const busyOf = p => here().find(b => isBusy(b) && b.items.some(i => i.path === p.path && (i.state === 'waiting' || i.state === 'making')));
  const tagOf = p => (p.photo ? 'Your photo goes here' : p.due ? 'Not made yet' : p.own ? 'Your own' : p.people === 'made_up' ? 'Made-up people' : '');

  function chooser() {
    const m = now.models;
    if (!m.length) return null;
    const chosen = m.find(x => x.id === now.model);
    const sel = h(
      'select',
      {
        id: 'wp-model',
        'data-key': 'pictures-model',
        onchange: e => act(null, async () => keep(await api(url(), { method: 'PUT', body: { model: e.target.value }, pinFor: 'choose the picture model' }))),
      },
      h('option', { value: '', selected: !now.chosen }, now.chosen ? 'Atlas chooses' : `Atlas chooses (${chosen.name})`),
      m.map(x => h('option', { value: x.id, selected: now.chosen === x.id, text: x.name })),
    );
    return h(
      'div',
      { class: 'field wp-model' },
      h('label', { for: 'wp-model', text: 'Made with' }),
      sel,
      chosen ? h('p', { class: 'hint', text: chosen.open ? 'Open source, free for private use and business.' : chosen.terms || 'Read the terms of this model before you use its pictures in public.' }) : null,
    );
  }

  const blank = (ico, line, text, ...more) => h('div', { class: 'ws-blank' }, icon(ico, 40), h('p', { class: 'ws-blank-line', text: line }), h('p', { text }), more);

  function grid() {
    return [
      h('div', { class: 'wp-top' }, h('h3', { class: 'wi-title', text: plural(now.pictures.length, 'picture') }), chooser()),
      h(
        'ul',
        { class: 'wp-grid' },
        now.pictures.map(p =>
          h(
            'li',
            {},
            h(
              'button',
              { type: 'button', class: 'wp-cell', 'data-key': `pick:${p.path}`, onclick: () => choose(p.path) },
              h('img', { src: src(o.here(), p.path, p.changedAt), alt: altOf(p), loading: 'lazy' }),
              h('span', { class: 'wp-name', translate: 'no', text: fileName(p.path) }),
              busyOf(p) ? h('span', { class: 'wp-tag busy', text: p.due ? 'Made at the end' : 'Being made anew' }) : tagOf(p) ? h('span', { class: `wp-tag${p.photo || p.due ? ' due' : ''}`, text: tagOf(p) }) : null,
            ),
          ),
        ),
      ),
    ];
  }

  function one(p) {
    const b = busyOf(p),
      write = o.write(),
      real = p.people === 'real',
      text = typed.get(p.path) ?? p.shows;
    const area = h('textarea', {
      id: 'wp-shows',
      'data-key': 'pictures-shows',
      rows: 5,
      ...SAID,
      disabled: !write || !!b,
      oninput: e => typed.set(p.path, e.target.value),
    });
    area.value = text;
    const remake = button(p.photo ? '' : 'primary', 'pictures-again', 'refresh', b ? 'Being made...' : p.due ? 'Make this picture' : 'Make a new one', e => again(p, e.currentTarget), { disabled: !!b || !now.model });
    const mine = button(p.photo ? 'primary' : '', 'pictures-own', 'upload', 'Use my own photo...', e => own(p, e.currentTarget), { disabled: !!b });
    return [
      h(
        'div',
        { class: 'wp-top' },
        button('ghost', 'pictures-all', 'left', 'All pictures', () => choose('')),
        h('span', { class: 'ws-path', translate: 'no', title: p.path, text: fileName(p.path) }),
        tagOf(p) ? h('span', { class: `wp-tag${p.photo || p.due ? ' due' : ''}`, text: tagOf(p) }) : null,
      ),
      h(
        'div',
        { class: 'wp-one' },
        h('div', { class: 'wp-big' }, h('img', { src: src(o.here(), p.path, p.changedAt), alt: altOf(p) }), b ? cardOf(b, 'tab') : null),
        h(
          'div',
          { class: 'wp-side' },
          p.photo ? h('p', { text: 'This picture is of a real person, so Atlas does not make up a face. Put their own photo here.' }) : null,
          write
            ? null
            : h('p', { class: 'note', text: 'Atlas may only read here. To change files, press Permissions above.' }),
          write && p.photo ? h('div', { class: 'row wrap' }, mine) : null,
          h('div', { class: 'field' }, h('label', { for: 'wp-shows', text: real ? 'What belongs here' : 'What the picture shows' }), area),
          write
            ? h('p', {
                class: 'hint',
                text: real
                  ? 'If you have a picture made here, it shows a made-up person. Do not present it as somebody real.'
                  : 'Change the words, or leave them as they are to get another try. The earlier picture is kept.',
              })
            : null,
          write && !now.models.length ? h('p', { class: 'hint' }, 'There is no model on this PC that can make pictures. ', h('a', { href: '#/models', text: 'Get one on the Models screen' }), '.') : null,
          write ? h('div', { class: 'row wrap' }, remake, p.photo ? null : mine, p.back ? button('', 'pictures-back', 'history', 'Put the earlier one back', e => putBack(p, e.currentTarget), { disabled: !!b }) : null) : null,
          write && now.models.length ? chooser() : null,
          h('p', { class: 'meta' }, `${p.width} x ${p.height}`, p.model && !p.own && !p.photo && !p.due ? ` · ${p.model}` : ''),
        ),
      ),
    ];
  }

  function choose(path) {
    const was = pick;
    pick = path;
    drawTab(true);
    el.scrollTop = 0;
    const key = path ? 'pictures-all' : `pick:${was}`;
    [...el.querySelectorAll('[data-key]')].find(x => x.dataset.key === key)?.focus();
  }

  function drawTab(force) {
    if (of !== o.here()) {
      if (error) swap(el, h('p', { class: 'note bad', text: error }));
      else swap(el, h('p', { class: 'hint', role: 'status', text: 'Looking for the pictures...' }));
      drawn = '';
      return;
    }
    const p = now.pictures.find(x => x.path === pick);
    const key = JSON.stringify([of, pick, now.pictures, now.models, now.model, now.chosen, o.write(), error, here().filter(isBusy).map(b => [b.id, b.items.map(i => i.state)])]);
    if (!force && key === drawn) return;
    drawn = key;
    const at = el.contains(document.activeElement) ? document.activeElement : null,
      sel = at?.tagName === 'TEXTAREA' ? [at.selectionStart, at.selectionEnd] : null;
    if (error) swap(el, h('p', { class: 'note bad', text: error }));
    else if (p) swap(el, one(p));
    else if (now.pictures.length) swap(el, grid());
    else if (now.models.length)
      swap(el, blank('picture', 'No pictures yet', o.write() ? 'When you ask for a page or an app, Atlas has its pictures made here on your PC and shows them in this tab.' : 'Atlas may only read here. To let it build here, press Permissions at the top.', o.write() ? button('primary', 'pictures-ask', 'wand', 'Ask for pictures', () => o.ask('Give this project fitting pictures, and put them where they belong.')) : null));
    else
      swap(el, blank('picture', 'No picture model yet', 'There is no model on this PC that can make pictures. Atlas offers you one when a project needs pictures, or you can choose one yourself.', h('a', { class: 'btn small primary', href: '#/models' }, label('models', 'Open the Models screen', 15))));
    if (at?.dataset.key) {
      const same = [...el.querySelectorAll('[data-key]')].find(x => x.dataset.key === at.dataset.key && !x.disabled);
      same?.focus({ preventScroll: true });
      if (sel && same) same.setSelectionRange(...sel);
    }
  }

  return { el, draw, covers, open, load, busy: () => here().some(isBusy), reset: () => { now = null; of = ''; pick = ''; error = ''; drawn = ''; typed.clear(); } };
}
