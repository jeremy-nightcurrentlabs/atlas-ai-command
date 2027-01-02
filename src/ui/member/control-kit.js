// What the pages under Control share: a page that reads something from the PC and keeps it fresh, and a few words for sizes and times.
import { make, box, button, icon, own, ask, put, calmly, say, open, empty, named } from './kit.js';

/** Bytes as the PC's screens say them. */
export const size = n => (n >= 1e9 ? `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.ceil(n / 1e3)} KB`);
export const mem = mb => (mb >= 1024 ? `${(mb / 1024).toFixed(1).replace(/\.0$/, '')} GB` : `${Math.round(mb)} MB`);
const clock = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** A day as people say it. */
export function day(at) {
  const d = new Date(at), today = new Date(), before = new Date(); before.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === before.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}
export const when = at => { const d = new Date(at), w = day(at); return w === 'Today' ? clock(d) : w === 'Yesterday' ? `Yesterday, ${clock(d)}` : w; };
export const exactly = at => new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
/** How long something took. */
export const took = ms => (ms < 1000 ? 'under 1 s' : ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.floor(ms / 3_600_000)} h ${Math.round(ms % 3_600_000 / 60_000)} min`);

/** The box for a failed reading. */
export const failed = (e, again) => empty('close', 'This could not be read', e.message, button('Try again', 'mg-btn', again));
export const note = (words, cls = '') => make('p', `small ct-note ${cls}`.trim(), words);
/** A small button with a picture, for the bar at the top. */
export function tool(path, label, run) { const b = button(undefined, 'icon-btn', run); b.setAttribute('aria-label', label); b.append(icon(path)); return named(b, label); }
/** A word with a dot of a colour before it: never the colour alone. */
export const lamp = (words, tone = '') => make('span', `ct-lamp ${tone}`.trim(), words);
export const ownText = (tag, cls, text) => own(make(tag, cls, text));
/** A model, a file or a person in the middle of a list of facts. */
export const name = text => ownText('span', '', text);

/**
 * A page on top that shows what the PC says.
 *   read()              asks the PC
 *   draw(data)          [[key, element], ...] for what is there (see put in kit.js)
 *   every               how many looks of about five seconds lie between two readings. 0: only when asked
 * Gives the page with { el, body, load(), data() }. Old things stay while new ones are on their way.
 */
export function reading(words, { read, draw, every = 0, top, closed }) {
  let data, turn = 0, looks = 0, gone = false;
  const page = open(words, { closed() { gone = true; closed?.(); }, look() { if (every && ++looks % every === 0) void load(true); } });
  const body = box('ct-body'); if (top) { top.classList.add('ct-top'); page.el.append(top); } page.el.append(body); body.setAttribute('aria-live', 'off');
  const paint = () => calmly(body, () => { if (!gone && data !== undefined) put(body, draw(data)); });
  async function load(quiet = false) {
    const mine = ++turn, slow = data === undefined && setTimeout(() => { if (mine === turn && !gone) put(body, [['wait', make('p', 'small ct-wait', 'Loading')]]); }, 300);
    try { const out = await read(); if (mine !== turn || gone) return; data = out; paint(); }
    catch (e) { if (mine !== turn || gone) return; if (data === undefined) put(body, [['failed', failed(e, () => { put(body, []); void load(); })]]); else if (!quiet) say(e.message, true); }
    finally { clearTimeout(slow); }
  }
  void load();
  return Object.assign(page, { body, load, paint, data: () => data, alive: () => !gone });
}

let md = null;
/** Words of a model, drawn as they are meant. Until that code is here they stand as plain text. */
export function prose(text) {
  const el = own(make('div', 'md ct-prose', text));
  const draw = () => { el.textContent = ''; md.render(el, text, { code: (_lang, code) => { const pre = make('pre', 'ct-code'); pre.append(make('code', '', code)); pre.tabIndex = 0; return pre; } }); };
  if (md) draw(); else import('./md.js').then(m => { md = m; draw(); }).catch(() => { /* the words are shown as they are */ });
  return el;
}
/** Stops work of Atlas. Work that has just ended by itself is no mistake. */
export async function stopJob(id) { try { await ask(`/jobs/${encodeURIComponent(id)}/stop`, {}); } catch (e) { if (e.status !== 404) throw e; } }
