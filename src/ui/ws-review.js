// The review of an answer in the Workspace: the files it changed, each before and after, and for each one "Keep" or
// "Put this file back". Putting back is the core's work (answers.ts): it leaves alone what the person changed since.
import { h, swap, api, act, plural, toast } from './util.js';
import { icon } from './icons.js';
import { label } from './ws-learned.js';
import { sumWords } from './ws-words.js';
import { rowsFromTexts, countChanges, diffTable } from './ws-diff.js';

const CHANGE = { made: ['New', 'new'], changed: ['Changed', 'changed'], deleted: ['Deleted', 'deleted'], moved: ['Moved', 'changed'] };
const cut = p => p.lastIndexOf('/') + 1;
/** What the person said "Keep" to, by answer. It only says what has been looked at, so it is kept on the screen alone. */
const kept = new Map();

/** o: { answer, ws, unsaved(path), openFile(path), changed(paths), narrow() } */
export function makeReview(o) {
  const el = h('div', { class: 'wi-review', 'data-key': 'review' }), top = h('div', { class: 'wi-rev-top' });
  const looked = kept.get(o.answer) || kept.set(o.answer, new Set()).get(o.answer), base = `/api/ide/${o.ws}/review`;
  let files = null, write = false, cur = '', error = '', wide = null;
  const texts = new Map();
  const at = () => files?.find(f => f.path === cur);
  const open = f => !f.dir && f.state === 'here' && !looked.has(f.path);

  /** path: the file to show, when it is one of them. */
  async function load(path) {
    try {
      const got = await api(`${base}?answer=${encodeURIComponent(o.answer)}`);
      files = got.files; write = got.write; error = ''; texts.clear();
      if (path && files.some(f => f.path === path)) cur = path;
      if (!at()) cur = (files.find(open) || files.find(f => !f.dir))?.path || '';
    } catch (e) { if (!e.cancelled) error = e.message; }
    draw();
    await text(cur);
  }
  async function text(path) {
    if (!path || texts.has(path)) return;
    try {
      const t = await api(`${base}/file?answer=${encodeURIComponent(o.answer)}&path=${encodeURIComponent(path)}`);
      texts.set(path, t.why ? { why: t.why } : { rows: t.before === null ? whole(t.after, 'new') : t.after === null ? whole(t.before, 'gone') : rowsFromTexts(t.before, t.after), one: t.before === null || t.after === null });
    } catch (e) { texts.set(path, { why: e.message }); }
    if (path === cur) draw();
  }
  /** A file that is only on one side: one column, not an empty half. */
  const whole = (t, kind) => t.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').map((l, i) => (kind === 'new' ? { kind, b: l, bn: i + 1 } : { kind, a: l, an: i + 1 }));

  const show = path => { cur = path; draw(); text(path); };
  const next = () => { const i = files.findIndex(f => f.path === cur), n = [...files.slice(i + 1), ...files.slice(0, i)].find(open); if (n) show(n.path); else draw(); };

  async function put(f, again, btn) {
    if (o.unsaved(f.path) || (f.was && o.unsaved(f.was))) { toast(`"${f.path.slice(cut(f.path))}" is open with changes you have not saved. Save it or close it first.`, true); return; }
    await act(btn, async () => {
      const r = await api(`${base}/back`, { method: 'POST', body: { answer: o.answer, path: f.path, ...(again ? { again: true } : {}) }, pinFor: again ? 'bring the change back' : 'put the file back' });
      files = r.files; looked.delete(f.path); texts.delete(f.path);
      if (!r.done) toast(`${f.path.slice(cut(f.path))} was left as it is, because ${r.why}.`, true);
      else toast(again ? 'The change is back.' : 'Put back. "Bring the change back" undoes this.');
      o.changed([f.path, f.was].filter(Boolean));
      if (!at()) cur = files[0]?.path || '';
      draw(); await text(cur);
    });
  }

  const stateOf = f => (f.state === 'back' ? ['history', 'Put back'] : f.state === 'edited' ? ['pencil', f.later ? 'Atlas changed it since' : 'You changed it since'] : looked.has(f.path) ? ['check', 'Kept'] : null);

  function row(f) {
    const [word, cls] = CHANGE[f.change], s = stateOf(f);
    return h('li', {}, h('button', { type: 'button', class: `ws-ch-file wi-file${f.path === cur ? ' on' : ''}${f.state === 'back' ? ' wi-back' : ''}`, 'aria-current': f.path === cur ? 'true' : null, 'data-key': `rev:${f.path}`, title: f.path, onclick: () => show(f.path) },
      icon(f.dir ? 'folder' : 'file', 16),
      h('span', { class: 'wi-file-name', translate: 'no' }, h('span', { class: 'ws-name', text: f.path.slice(cut(f.path)) }), cut(f.path) ? h('span', { class: 'wi-dir', text: f.path.slice(0, cut(f.path) - 1) }) : null),
      s ? h('span', { class: 'wi-mark' }, icon(s[0], 14), h('span', { text: s[1] })) : h('span', { class: `ws-state ${cls}`, text: word })));
  }

  function draw() {
    if (error) { swap(el, h('p', { class: 'note bad', role: 'alert', text: error })); return; }
    if (!files) { swap(el, h('p', { class: 'working', text: 'Looking what was changed...' })); return; }
    if (!files.length) {
      swap(top); swap(el, h('div', { class: 'ws-blank' }, icon('history', 40), h('p', { class: 'ws-blank-line', text: 'Nothing to look at' }),
        h('p', { text: 'This answer changed no files, its changes were undone, or Atlas was closed since. Earlier versions of files are under "Kept versions".' })));
      return;
    }
    const f = at(), t = texts.get(cur), left = files.filter(open).length, had = el.querySelector('.wi-list')?.scrollTop || 0;
    const btn = (cls, key, ico, words, onclick) => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': key, onclick }, label(ico, words, 15));
    const n = t?.rows ? countChanges(t.rows) : null;
    const what = !n ? '' : f.change === 'made' ? `A new file with ${plural(n.added, 'line')}.` : f.change === 'deleted' ? 'This file was deleted.' : `${[n.gone && `${plural(n.gone, 'line')} taken out`, n.added && `${plural(n.added, 'line')} put in`].filter(Boolean).join(', ') || 'Nothing is different'}.`;
    const note = f?.later ? 'A later answer changed this file again. It is shown as it is now, and Atlas does not put it back from here.'
      : f?.state === 'edited' ? 'You changed this file after the answer. It is shown as it is now, and Atlas does not put it back, so that your work is not lost.'
      : f?.state === 'back' ? 'This file is as it was before the answer. Here is the change that was taken back.' : f?.change === 'moved' ? `Moved here from ${f.was}.` : '';
    swap(top, h('p', { class: 'wi-rev-sum', role: 'status' }, h('strong', { text: plural(files.length, 'file') }), sumWords(files, looked)),
      left > 1 ? btn('ghost', 'rev-keep-all', 'check', 'Keep them all', () => { for (const x of files) if (open(x)) looked.add(x.path); draw(); }) : null);
    const list = h('ul', { class: 'wi-list', 'aria-label': 'Files this answer changed' }, files.map(row));
    swap(el,
      h('div', { class: 'wi-rev-side' }, list),
      f ? h('div', { class: 'wi-rev-main' },
        h('div', { class: 'wi-rev-bar' }, h('div', { class: 'grow' }, h('p', { class: 'wi-rev-path', translate: 'no', text: f.path }), h('p', { class: 'wi-sub', text: [what, note].filter(Boolean).join(' ') })),
          h('div', { class: 'row wrap wi-go' },
            f.dir || f.private || (f.change === 'deleted') !== (f.state === 'back') ? null : btn('ghost', 'rev-open', 'file', 'Open', () => o.openFile(f.state === 'back' && f.was ? f.was : f.path)),
            f.dir ? null : f.state === 'back' ? (write ? btn('', 'rev-again', 'refresh', 'Bring the change back', e => put(f, true, e.currentTarget)) : null)
              : f.state === 'here' ? [write ? btn('quiet-danger', 'rev-back', 'history', 'Put this file back', e => put(f, false, e.currentTarget)) : null,
                looked.has(f.path) ? null : btn('primary', 'rev-keep', 'check', 'Keep', () => { looked.add(f.path); next(); el.querySelector('[data-key="rev-keep"]')?.focus({ preventScroll: true }); })] : null)),
        !t ? (f.dir ? h('p', { class: 'wi-note', text: 'A folder.' }) : h('p', { class: 'working wi-note', text: 'Opening...' })) : t.why ? h('p', { class: 'wi-note', text: t.why })
          : t.rows.length ? diffTable(t.rows, { before: 'Before', after: 'After', stacked: t.one || o.narrow() }) : h('p', { class: 'wi-note', text: 'The text is the same.' })) : null);
    el.querySelector('.wi-list').scrollTop = had;
  }
  // Two columns need room. Dragging a column handle changes that.
  new ResizeObserver(() => { const w = o.narrow(); if (wide !== null && w !== wide && texts.get(cur)?.rows) draw(); wide = w; }).observe(el);

  return { el, top, load };
}
