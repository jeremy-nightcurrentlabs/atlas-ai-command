// The list of files in the Workspace as a file window: a menu with the right mouse button, cut, copy and paste, dragging to another
// folder, and files that come from outside. What may be done is decided by the core (workspace.ts); nothing that is there is replaced.
import { h, api, toast, act, plural, num, confirmBox } from './util.js';
import { openMenu } from './ws-menu.js';
import { outermost, mayGoInto } from './ws-pick.js';

const INSIDE = 'application/x-atlas-files', TAB = 'application/x-atlas-tab';
const MOST = 1000, MOST_BYTES = 200 * 1024 * 1024;
const nameOf = p => p.split('/').pop();
const dirOf = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const join = (dir, name) => (dir ? `${dir}/${name}` : name);
const where = dir => (dir ? `"${nameOf(dir)}"` : 'the top folder');
const fromOutside = e => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

/** Everything in what was dropped or chosen: { files: [{ file, path }], folders: [path] }. Git's own folders stay behind. */
async function gather(entries) {
  const files = [], folders = [];
  const go = async (e, path) => {
    if (files.length > MOST) return;
    if (e.isFile) { files.push({ path, file: await new Promise((ok, no) => { e.file(ok, no); }) }); return; }
    if (/^\.git$/i.test(e.name)) return;
    folders.push(path);
    const reader = e.createReader();
    for (;;) {
      const some = await new Promise((ok, no) => { reader.readEntries(ok, no); });
      if (!some.length) return;
      for (const x of some) await go(x, `${path}/${x.name}`);
    }
  };
  for (const e of entries) await go(e, e.name);
  return { files, folders };
}

/**
 * o: { id(), base(), write(), folder(): the full path of the workspace, row(path), picked(), choose(items), followed(from, to), gone(items), lost(items),
 *      there(items, dirs), place(), open(path), beside(path), toggle(row), rename(row), remove(items), make(dir, folder), show(path, how) }
 */
export function fileDesk(o) {
  let clip = null, dragged = null, over = null;
  const canPaste = () => o.write() && clip?.id === o.id();
  const isCut = path => !!clip?.cut && clip.id === o.id() && clip.items.some(i => i.path === path);

  function take(items, cut) {
    clip = { id: o.id(), items: outermost(items), cut };
    navigator.clipboard?.writeText(items.map(i => full(i.path)).join('\n')).catch(() => {});
    o.choose(items);
  }
  const full = path => { const at = o.folder(), sep = at.includes('\\') ? '\\' : '/'; return path ? at.replace(/[\\/]$/, '') + sep + path.replaceAll('/', sep) : at; };
  async function copyPath(items) {
    try { await navigator.clipboard.writeText(items.map(i => full(i.path)).join('\n')); toast('Copied.'); } catch { toast('Copying did not work.', true); }
  }

  /** What was made or moved shows in the list, with a word about it and a way back. */
  async function tell(words, problem, undo) {
    const text = [words, problem].filter(Boolean).join(' ');
    if (text) toast(text, { bad: !!problem, undo });
  }
  /** Takes back what was just put there. A copy of each is kept, as with everything that is deleted. */
  const takeAway = (base, id, items) => async () => {
    const lost = o.id() === id ? o.lost(items) : [];
    if (lost.length && !(await confirmBox('Undo this?', `Your changes to these files have not been saved. They will be lost: ${lost.map(t => t.title).join(', ')}.`, 'Undo'))) return;
    const gone = [];
    try { for (const i of items) { await api(`${base}/delete`, { method: 'POST', body: { path: i.path } }); gone.push(i); } } finally { if (o.id() === id) { o.gone(gone); await o.there([], gone.map(i => dirOf(i.path))); } }
  };

  async function put(items, into, copy) {
    const id = o.id(), base = o.base(), done = []; let first = null;
    await act(null, async () => {
      for (const i of outermost(items)) {
        try {
          const r = await api(`${base}/${copy ? 'copy' : 'move'}`, { method: 'POST', body: { from: i.path, into } });
          if (r.path !== i.path) { done.push({ from: i.path, path: r.path, dir: i.dir, left: r.left }); if (!copy && o.id() === id) o.followed(i.path, r.path); }
        } catch (e) { first ??= { path: i.path, why: e.message }; if (e.cancelled || !e.status) break; }
      }
      if (o.id() === id && done.length) await o.there(done.map(({ path, dir }) => ({ path, dir })), [into, ...done.map(d => dirOf(d.from))]);
      const one = done.length === 1 ? `"${nameOf(done[0].path)}"` : plural(done.length, 'item');
      await tell([done.length ? `${copy ? 'Copied' : 'Moved'} ${one} to ${where(into)}.` : '', done.some(d => d.left) ? 'Links and version history in it were left out.' : ''].filter(Boolean).join(' '),
        first ? `"${nameOf(first.path)}" was left as it is: ${first.why}` : '',
        !done.length ? null : copy ? takeAway(base, id, done) : async () => {
          const back = [];
          try { for (const d of [...done].reverse()) { await api(`${base}/rename`, { method: 'POST', body: { from: d.path, to: d.from } }); back.push({ path: d.from, dir: d.dir }); if (o.id() === id) o.followed(d.path, d.from); } } finally { if (o.id() === id) await o.there(back, [into, ...done.map(d => dirOf(d.from))]); }
        });
    });
  }
  /** Where the keyboard puts it: in the chosen folder, or beside what is chosen. A folder that was just copied is not put into itself. */
  async function paste(into) {
    if (!canPaste()) return;
    const { items, cut } = clip, dir = into ?? o.place(items);
    if (cut) clip = null;
    await put(items, dir, !cut);
  }
  const duplicate = async items => { for (const dir of new Set(outermost(items).map(i => dirOf(i.path)))) await put(items.filter(i => dirOf(i.path) === dir), dir, true); };

  /** Files from outside. entries: of a drop, or null; list: files without folders. */
  async function add(into, entries, list = []) {
    const id = o.id(), base = o.base();
    await act(null, async () => {
      const { files, folders } = entries ? await gather(entries) : { files: list.map(file => ({ file, path: file.name })), folders: [] };
      if (!files.length && !folders.length) return;
      if (files.length > MOST) { toast(`That is more than ${num(MOST)} files. Use "Show in folder" and copy them there.`, true); return; }
      if (files.length > 3) toast(`Adding ${plural(files.length, 'file')}...`);
      // An equal name of a whole folder gets a number too, and then everything in it goes along.
      const tops = new Map(), made = [], full = files.reduce((set, f) => { for (let d = dirOf(f.path); d; d = dirOf(d)) set.add(d); return set; }, new Set()); let first = null;
      const at = path => { const top = path.split('/')[0]; return join(into, (tops.get(top) ?? top) + path.slice(top.length)); };
      const tried = async (path, run) => { try { await run(); return true; } catch (e) { first ??= { path, why: e.message, stop: e.cancelled || !e.status }; return !first.stop; } };
      const all = async () => {
        for (const f of folders) {
          const top = !f.includes('/'); if (!top && full.has(f)) continue;      // made with the files in it
          if (!await tried(f, async () => { const r = await api(`${base}/folder`, { method: 'POST', body: { path: at(f), other: top } }); if (top) { tops.set(f, nameOf(r.path)); made.push({ path: r.path, dir: true }); } })) return;
        }
        for (const { file, path } of files) {
          const top = !path.includes('/'); if (!top && !tops.has(path.split('/')[0])) continue;
          if (file.size > MOST_BYTES) { first ??= { path, why: 'It is over 200 MB. Use "Show in folder" and copy it there.' }; continue; }
          if (!await tried(path, async () => {
            const { id: key } = await api(`${base}/add`, { method: 'POST', body: { path: at(path), bytes: file.size } });
            const r = await api(`${base}/add/${key}`, { method: 'POST', file }); if (top) made.push({ path: r.path, dir: false });
          })) return;
        }
      };
      await all();
      if (o.id() === id && made.length) await o.there(made, [into]);
      await tell(made.length ? `Added ${made.length === 1 ? `"${nameOf(made[0].path)}"` : plural(made.length, 'item')} to ${where(into)}.` : '', first ? `"${nameOf(first.path)}" was not added: ${first.why}` : '', made.length ? takeAway(base, id, made) : null);
    });
  }
  function choose(into) {
    const input = h('input', { type: 'file', multiple: true });
    input.addEventListener('change', () => add(into, null, [...input.files]));
    input.click();
  }

  // ---- the menu

  function menu(e) {
    const btn = e.target.closest('.ws-row[data-key^="tree:"]'), row = btn && o.row(btn.dataset.key.slice(5)), write = o.write();
    if (e.target.closest('input, select, a, .ws-side-foot, .ws-side-tools')) return;
    e.preventDefault();
    const at = { clientX: e.clientX, clientY: e.clientY, button: e.button, preventDefault() {}, currentTarget: btn || e.currentTarget };
    if (!row) {
      openMenu(at, [
        write && { text: 'New file', run: () => o.make('', false) }, write && { text: 'New folder', run: () => o.make('', true) },
        write && { text: 'Add files', run: () => choose('') }, write && { text: 'Paste', keys: 'Ctrl+V', off: !canPaste(), run: () => paste('') },
        { text: 'Show in folder', run: () => o.show('', 'show') },
      ], 'Files');
      return;
    }
    if (!o.picked().some(i => i.path === row.path)) o.choose([row]);
    at.currentTarget = e.currentTarget.querySelector(`[data-key="${CSS.escape(`tree:${row.path}`)}"]`) ?? at.currentTarget;
    at.currentTarget.focus?.({ preventScroll: true });
    const items = o.picked(), one = items.length === 1, file = one && !row.dir, into = row.dir ? row.path : dirOf(row.path);
    openMenu(at, [
      one && { text: 'Open', run: () => (row.dir ? o.toggle(row) : o.open(row.path)) },
      file && { text: 'Open to the side', run: () => o.beside(row.path) },
      file && /\.html?$/i.test(row.path) && { text: 'Open in your browser', run: () => o.show(row.path, 'open') },
      '-',
      write && { text: 'Cut', keys: 'Ctrl+X', run: () => take(items, true) },
      write && { text: 'Copy', keys: 'Ctrl+C', run: () => take(items, false) },
      write && { text: 'Paste', keys: 'Ctrl+V', off: !canPaste(), run: () => paste(into) },
      write && { text: 'Duplicate', keys: 'Ctrl+D', run: () => duplicate(items) },
      write && row.dir && one && { text: 'Add files', run: () => choose(into) },
      '-',
      { text: 'Copy the path', run: () => copyPath(items) },
      one && { text: 'Show in folder', run: () => o.show(row.path, 'show') },
      '-',
      write && one && { text: 'Rename', keys: 'F2', run: () => o.rename(row) },
      write && { text: 'Delete', keys: 'Del', run: () => o.remove(items) },
    ], one ? nameOf(row.path) : plural(items.length, 'item'));
  }

  // ---- the keys

  function keys(e) {
    const btn = e.target.closest?.('.ws-row[data-key^="tree:"]');
    if (!btn || e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || !o.write()) return;
    const row = o.row(btn.dataset.key.slice(5)), key = e.key.toLowerCase(); if (!row || !['c', 'x', 'd'].includes(key)) return;
    e.preventDefault(); if (e.repeat) return;
    const now = o.picked(), items = now.some(i => i.path === row.path) ? now : [row];
    if (key === 'd') duplicate(items); else take(items, key === 'x');
  }
  /** Ctrl+V: what was copied here, or files that were copied in the computer's own file window. */
  function pasted(e) {
    if (!o.write() || e.target.closest?.('input, textarea')) return;
    const files = [...(e.clipboardData?.files ?? [])]; if (!files.length && !canPaste()) return;
    e.preventDefault();
    if (files.length) { const entries = entriesOf(e.clipboardData); add(o.place([]), entries, files); } else paste();
  }
  const entriesOf = data => { const all = [...data.items].filter(i => i.kind === 'file').map(i => i.webkitGetAsEntry?.()); return all.length && all.every(Boolean) ? all : null; };

  // ---- dragging

  const target = e => { const row = o.row(e.target.closest?.('.ws-row[data-key^="tree:"]')?.dataset.key.slice(5)); return row ? (row.dir ? row.path : dirOf(row.path)) : ''; };
  function light(el) { if (over === el) return; over?.classList.remove('ws-over'); over = el; over?.classList.add('ws-over'); }
  const may = e => o.write() && (fromOutside(e) || (dragged?.id === o.id() && [...e.dataTransfer.types].includes(INSIDE) && mayGoInto(dragged.items, target(e), e.ctrlKey)));
  /** Joins the column with the list of files. */
  function attach(side) {
    side.addEventListener('contextmenu', e => { if (o.here()) menu(e); });
    side.addEventListener('keydown', e => { if (o.here()) keys(e); });
    side.addEventListener('paste', e => { if (o.here()) pasted(e); });
    side.addEventListener('dragstart', e => {
      const row = o.row(e.target.closest?.('.ws-row')?.dataset.key.slice(5)); if (!row || !o.write()) return;
      const now = o.picked(); dragged = { id: o.id(), items: now.some(i => i.path === row.path) ? now : [row] };
      e.dataTransfer.setData(INSIDE, ''); e.dataTransfer.effectAllowed = 'copyMove';
    });
    side.addEventListener('dragover', e => {
      if (!o.here() || !may(e)) { light(null); return; }
      e.preventDefault(); e.dataTransfer.dropEffect = fromOutside(e) || e.ctrlKey ? 'copy' : 'move';
      const dir = target(e); light(dir ? side.querySelector(`[data-key="${CSS.escape(`tree:${dir}`)}"]`) : side);
    });
    side.addEventListener('dragleave', e => { if (!side.contains(e.relatedTarget)) light(null); });
    side.addEventListener('dragend', () => { light(null); dragged = null; });
    side.addEventListener('drop', e => {
      light(null); if (!o.here() || !may(e)) return;
      e.preventDefault();
      const into = target(e), items = dragged?.items; dragged = null;
      if (fromOutside(e)) add(into, entriesOf(e.dataTransfer), [...e.dataTransfer.files]); else put(items, into, e.ctrlKey);
    });
  }
  return { attach, choose, copyPath, isCut };
}

/** Tabs that can be dragged to another place in their row. move(key, target, after). */
export function dragTabs(strip, move) {
  let held = '', mark = null;
  const clear = () => { mark?.classList.remove('put-before', 'put-after'); mark = null; };
  const side = (tab, e) => { const r = tab.getBoundingClientRect(), right = e.clientX > r.left + r.width / 2; return right !== (getComputedStyle(strip).direction === 'rtl'); };
  strip.addEventListener('dragstart', e => { held = e.target.closest?.('.ws-tab')?.dataset.tab ?? ''; if (!held) return; e.dataTransfer.setData(TAB, ''); e.dataTransfer.effectAllowed = 'move'; });
  strip.addEventListener('dragover', e => {
    if (!held || ![...e.dataTransfer.types].includes(TAB)) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    const box = strip.getBoundingClientRect(); if (e.clientX < box.left + 24) strip.scrollLeft -= 8; else if (e.clientX > box.right - 24) strip.scrollLeft += 8;
    const tab = e.target.closest?.('.ws-tab') ?? strip.lastElementChild; clear(); if (!tab || tab.dataset.tab === held) return;
    mark = tab; tab.classList.add(side(tab, e) ? 'put-after' : 'put-before');
  });
  strip.addEventListener('dragleave', e => { if (!strip.contains(e.relatedTarget)) clear(); });
  strip.addEventListener('dragend', () => { clear(); held = ''; });
  strip.addEventListener('drop', e => {
    if (!held) return;
    e.preventDefault();
    const tab = mark, after = tab?.classList.contains('put-after'), key = held; clear(); held = '';
    if (tab) move(key, tab.dataset.tab, after);
  });
}
