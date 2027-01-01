// A model that is being downloaded, seen from every screen: one line in the menu with how far it is, and a quiet message when it is done.
import { h, toast } from './util.js';
import { icon } from './icons.js';

const BUSY = ['waiting', 'downloading', 'checking'];
/** All downloads that go on, as one: how many, and how far in whole percent. Null when there is none. */
export function together(list) {
  const on = (list ?? []).filter(d => BUSY.includes(d.state)); if (!on.length) return null;
  const sum = k => on.reduce((n, d) => n + (Number(d[k]) || 0), 0), total = sum('totalBytes');
  return { n: on.length, name: on[0].name, pct: total > 0 ? Math.min(100, Math.floor(sum('doneBytes') / total * 100)) : 0, checking: on.every(d => d.state === 'checking') };
}
/** What ended since the last look. Only what was seen going on counts, so nothing old is told after a start. */
export function ended(list, was) {
  const out = (list ?? []).filter(d => was.has(d.key) && (d.state === 'done' || d.state === 'failed'));
  was.clear(); for (const d of list ?? []) if (BUSY.includes(d.state)) was.add(d.key);
  return out;
}

export function init(live) {
  const line = h('a', { id: 'dl-line', class: 'side-btn', href: '#/brains/models', 'data-key': 'dl-line', hidden: true }), far = h('b', {}), words = h('span', {}), was = new Set();
  line.append(icon('download', 18), words, far);
  document.getElementById('look-toggle').before(line);
  live.on('state', st => {
    for (const d of ended(st?.downloads, was)) {
      if (d.state === 'done') toast(`${d.name} is downloaded. It is in your brains.`);
      else toast(`The download of ${d.name} did not finish. Open Models to try again.`, true);
    }
    const t = together(st?.downloads); line.hidden = !t; if (!t) return;
    const say = t.checking ? 'Checking' : 'Downloading';
    if (words.textContent !== say) words.textContent = say;
    far.textContent = `${t.pct}%`;
    line.title = t.n > 1 ? `${t.n} downloads. Press to see them.` : `${t.name}. Press to see it.`;
    line.setAttribute('aria-label', `${say} ${t.n > 1 ? `${t.n} models` : t.name}: ${t.pct}%. Go to Models.`);
  });
}
