// How the owner likes the screens (text size, colours, view, column widths, the brain last chosen).
// Kept here and not in the browser: a browser keeps such things per web address, and the port changes at every start.
// Looks only. Nothing that guards anything may be kept here, because changing these asks for no PIN.
import type { Part, PartDeps } from '../parts.ts';
import type { Store } from '../store.ts';

const KEY = /^atlas[\w.-]{1,60}$/;
const MAX_KEYS = 100, MAX_LONG = 200_000;

function all(store: Store): Record<string, string> {
  return Object.fromEntries(store.all<{ key: string; value: string }>('SELECT key, value FROM screens').map(r => [r.key, r.value]));
}

/** The small script the pages load first, so the right look is there before anything is drawn. */
export const keptScript = (store: Store) => `window.atlasKept = ${JSON.stringify(all(store))};\n`;

function install({ core, routes, readJson, fail }: PartDeps) {
  const { store } = core;
  // Each choice is a row of its own, so two open windows do not undo each other's choices.
  routes['POST /api/screens'] = async req => {
    const b = await readJson(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail(400, 'A list of choices is needed');
    const choices = Object.entries(b);
    for (const [k, v] of choices) if (!KEY.test(k) || !(v === null || (typeof v === 'string' && v.length <= MAX_LONG))) throw fail(400, 'That choice cannot be kept');
    const names = new Set(Object.keys(all(store)));
    for (const [k, v] of choices) { if (v === null) names.delete(k); else names.add(k); }
    if (names.size > MAX_KEYS) throw fail(400, 'Too many choices to keep');
    for (const [k, v] of choices) {
      if (v === null) store.run('DELETE FROM screens WHERE key = ?', k);
      else store.run('INSERT INTO screens (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v as string);
    }
    return { ok: true };
  };
}

export const part: Part = { name: 'screens', install };
