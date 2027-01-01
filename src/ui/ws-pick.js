// Choosing several files in the Workspace with Shift and Ctrl (Cmd on a Mac), as a file window does. No screen in here.
// A row is { path, dir }. A choice is { items, from }: what is chosen, and the row that the next Shift starts at.

const within = (path, folder) => path.startsWith(folder + '/');

/** The rows that are in sight, from top to bottom: what Shift goes along. A closed folder hides what is in it. */
export function rowsInSight(tree, open, path = '') {
  return (tree.get(path)?.entries ?? []).flatMap(e => [{ path: e.path, dir: !!e.dir }, ...(e.dir && open.has(e.path) ? rowsInSight(tree, open, e.path) : [])]);
}

/** The choice after a click on a row. add: Ctrl or Cmd was held. range: Shift was held. */
export function pick(rows, was, path, { add = false, range = false } = {}) {
  const at = rows.findIndex(r => r.path === path), start = rows.findIndex(r => r.path === was.from);
  if (at < 0) return was;
  const chosen = new Set(was.items.map(i => i.path));
  if (range && start >= 0) {
    if (!add) chosen.clear();
    for (const r of rows.slice(Math.min(at, start), Math.max(at, start) + 1)) chosen.add(r.path);
    return { items: rows.filter(r => chosen.has(r.path)), from: was.from };
  }
  if (add && chosen.has(path)) chosen.delete(path); else { if (!add) chosen.clear(); chosen.add(path); }
  return { items: rows.filter(r => chosen.has(r.path)), from: path };
}

/** What has to be deleted for these to be gone: what lies in a chosen folder goes with that folder. */
export const outermost = items => items.filter(i => !items.some(o => o.dir && within(i.path, o.path)));

/** Whether a path is gone once these are deleted. */
export const goneWith = (items, path) => items.some(i => i.path === path || within(path, i.path));

/** The key that deletes what is chosen: Delete, and on a Mac also Cmd with Backspace. Holding it down asks once. */
export const asksDelete = e => !e.repeat && !e.altKey && !e.ctrlKey && !e.shiftKey && (e.metaKey ? e.key === 'Backspace' : e.key === 'Delete');

/**
 * What the Delete key means: what is chosen. The row that has the keyboard counts instead only when the person went to it with Tab.
 * out: the row that Ctrl took out of the choice last. The keyboard is still on it, and it is the one thing that must stay.
 */
export function meantBy(chosen, row, out) {
  if (!row || row.path === out || chosen.some(i => i.path === row.path)) return chosen;
  return [row];
}

/** What the list shows of a folder: git's own folder is the version history, which the Changes tab is for, and nothing in it can be changed by hand. */
export const shownOf = entries => entries.filter(e => !/^\.git$/i.test(e.name));
/** The web page that is shown by itself when an answer made one: the start page of a site, or else the first. */
export const startPage = pages => pages.filter(p => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0] ?? pages[0] ?? '';

const BY = { date: (a, b) => (b.changedAt ?? 0) - (a.changedAt ?? 0), kind: (a, b) => ending(a.name).localeCompare(ending(b.name)), name: () => 0 };
const ending = name => (name.lastIndexOf('.') > 0 ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');
/** What is in a folder by 'name', 'date' (the newest first) or 'kind'. Folders stay on top, and what is alike stays in the order of the names. */
export const sorted = (entries, by) => [...entries].sort((a, b) => Number(b.dir) - Number(a.dir)
  || (a.dir && by === 'kind' ? 0 : (BY[by] ?? BY.name)(a, b)) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

const NO_ENDING = /^(?:\.|dockerfile$|makefile$|license$|procfile$|gemfile$|rakefile$|justfile$|jenkinsfile$|vagrantfile$|codeowners$|cname$)/i;
/** The name for a new file: without an ending it becomes a .md, but for the few names that have none. */
export const newName = name => (name.includes('.') || NO_ENDING.test(name) ? name : `${name}.md`);

/** The file in the workspace that a link in a file of this folder leads to, or null when it leads out of it. */
export function linkedFile(dir, href) {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(href)) return null;
  let to; try { to = decodeURIComponent(href.replace(/[?#].*$/, '')); } catch { return null; }
  if (!to) return null;
  const at = to.startsWith('/') || !dir ? [] : dir.split('/');
  for (const part of to.split(/[\\/]/)) {
    if (part === '..') { if (!at.length) return null; at.pop(); } else if (part && part !== '.') at.push(part);
  }
  return at.join('/') || null;
}

/** Where a path is once `from` has become `to`: its own new path, or the same when it does not lie there. */
export const movedPath = (path, from, to) => (path === from || within(path, from) ? to + path.slice(from.length) : path);

/** Where these may be put: not a folder into itself, and not what is in that folder already, unless it is a copy. */
export const mayGoInto = (items, into, copy) => items.length > 0 && !items.some(i => i.dir && (i.path === into || within(into, i.path)))
  && (copy || items.some(i => i.path.slice(0, Math.max(0, i.path.lastIndexOf('/'))) !== into));

/** The list with the one that has this key put before or after another one. */
export function reorder(list, key, target, after) {
  const one = list.find(t => t.key === key), rest = list.filter(t => t !== one), at = rest.findIndex(t => t.key === target);
  if (!one || at < 0) return list;
  rest.splice(at + Number(after), 0, one);
  return rest;
}
