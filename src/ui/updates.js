// New versions of Atlas: the button at the bottom of every screen, the line at the top when there is one, and the box that
// says what changed, downloads it and installs it. The core does the work (src/core/updates.ts); each step needs a press.
import { h, swap, api, modal, toast } from './util.js';
import { icon } from './icons.js';

const LATER = 'atlas-update-later';               // the version the owner put away
let live, line, lineKey = '', put = '', redraw = null, was = null;

export function init(l) {
  live = l;
  put = window.atlasKeep.get(LATER) || '';
  line = h('div', { id: 'update-line', class: 'guards-line update-line', role: 'status', hidden: true });
  document.getElementById('top-lines').append(line);
  live.on('state', st => {
    const v = st?.parts?.updates; if (!v) return;
    renderLine(v, st);
    if (redraw) redraw(v);
    else if (was?.doing && !v.doing) { if (v.problem) toast(v.problem, true); else if (v.ready && !was.ready) toast(`Atlas ${v.found} is downloaded.`); }
    was = v;
  });
}

const gb = v => (v.megabytes >= 1000 ? `${(v.megabytes / 1000).toFixed(1)} GB` : `${v.megabytes} MB`);
/** What the line at the top says, or null. */
export function lineWords(v, setupDone, away) {
  if (!v.found || !setupDone || away === v.found) return null;
  if (v.doing) return { title: `Atlas ${v.found}: `, text: `${v.doing}${v.percent === null ? '' : `, ${v.percent}%`}`, go: 'Show' };
  if (v.ready) return { title: `Atlas ${v.found} is downloaded.`, text: 'Install it when it suits you.', go: 'Install' };
  return { title: `Atlas ${v.found} is out.`, text: `You have ${v.version}.`, go: 'See what is new' };
}
function renderLine(v, st) {
  const w = lineWords(v, st.setupDone, put), key = w ? JSON.stringify(w) : '';
  if (key === lineKey) return;
  lineKey = key; line.hidden = !w;
  if (!w) return;
  swap(line, icon('download', 19), h('p', { class: 'guards-line-words' }, h('strong', { text: w.title }), ' ', w.text),
    h('div', { class: 'heat-line-acts' },
      h('button', { type: 'button', class: 'btn small', 'data-key': 'update-open', onclick: () => open(), text: w.go }),
      h('button', { type: 'button', class: 'btn small', 'data-key': 'update-later', onclick: () => { put = v.found; window.atlasKeep.set(LATER, put); renderLine(live.state.parts.updates, live.state); }, text: 'Later' })));
}

/** The button for the bottom of every screen. */
export function footButton() {
  const b = h('button', { type: 'button', class: 'foot-item foot-setup', 'data-key': 'update-look' }, icon('download', 16), h('span', { text: 'Look for a new version' }));
  b.addEventListener('click', () => open(true));
  return b;
}

/** The notes of a release: lines that begin with "- ", with **words** in bold. Shown as text, never as a page. */
export function notesOf(text) {
  const items = [];
  for (const l of String(text).split('\n')) { if (/^\s*[-*] /.test(l)) items.push(l.replace(/^\s*[-*] /, '')); else if (l.trim()) { if (items.length && /^\s/.test(l)) items[items.length - 1] += ' ' + l.trim(); else items.push(l.trim()); } }
  return items.map(t => t.split(/\*\*(.+?)\*\*/).map((x, i) => ({ text: x.replace(/`([^`]*)`/g, '$1'), bold: i % 2 === 1 })).filter(x => x.text));
}

const HOW = {
  deb: 'Your computer asks for your password, because Atlas is installed for the whole computer.',
  setup: 'Windows shows how far it is. This beta is not signed yet, so Windows may ask if you trust it.',
  appimage: 'The new version takes the place of the file you started Atlas with.',
};
const HAND = {
  snap: 'This copy came as a snap, and your system updates it by itself, mostly within a day. To do it now, close Atlas, then type this in a terminal: sudo snap refresh atlas-ai-command. If you installed it from a file, install the new file the same way.',
  flatpak: 'This copy came as a Flatpak. Press Releases page, download the .flatpak file for your computer, close Atlas, and open the file, or type this in a terminal in the folder it is in: flatpak install --user ./Atlas-*.flatpak. Your models and chats stay.',
  mac: 'On a Mac the new version is installed the way you installed this one: press Releases page, download the .dmg file for your Mac, quit Atlas, and drag the new Atlas over the old one. Your models and chats stay.',
  source: 'This copy runs from the source code. To update it, close Atlas, then type this in its folder: git pull && npm install',
  npm: 'This copy came from npm. Close Atlas with Ctrl+C in the terminal it runs in, then type this line there:',
  service: 'Atlas runs as a background service here, so it cannot replace itself. An administrator installs the new version by hand.',
  other: 'This copy of Atlas cannot replace itself. Download the new version from the releases page and install it over this one.',
};

let opened = false;
async function open(look = false) {
  if (opened) return;
  opened = true;
  let v = live.state?.parts?.updates, full = null, error = '';
  // The notes stay the same list while the rest changes: made anew, a list that is being read jumps back to its first line.
  const head = h('div', {}), news = h('div', {}), rest = h('div', {}), body = h('div', { class: 'update-box' }, head, news, rest);
  const send = async (path, opts = {}) => {
    error = '';
    try { full = await api('/api/updates' + path, { method: 'POST', pinFor: 'update Atlas', ...opts }); v = full; } catch (e) { if (!e.cancelled) error = e.message; }
    draw();
  };
  const btn = (key, words, fn, cls = 'btn') => h('button', { type: 'button', class: cls, 'data-key': key, onclick: fn, text: words });
  const words = () => (v.percent === null ? `${v.doing}...` : `${v.doing}: ${v.percent}% of ${gb(v)}`);
  let shown = '', told = '';
  function draw(now) {
    if (now) v = { ...full, ...now, daily: full?.daily ?? null };
    if (!v) return;
    // One percent more changes a line and a bar, and nothing else in the box.
    const key = JSON.stringify([{ ...v, percent: v.percent === null }, error, !!full]);
    if (key === shown) {
      const line = rest.querySelector('.update-far'), bar = rest.querySelector('.update-bar');
      if (line && line.textContent !== words()) line.textContent = words();
      if (bar) bar.style.width = `${v.percent}%`;
      return;
    }
    shown = key;
    const text = full && full.found === v.found ? full.notes || '' : '', can = v.kind in HOW, server = v.kind === 'server';
    const title = v.found ? `Atlas ${v.found} is out` : v.doing ? 'Looking for a new version' : v.lookedAt ? (v.problem ? 'Atlas could not look' : 'You have the newest version') : 'New versions of Atlas';
    document.getElementById('update-title').textContent = title;
    swap(head, h('p', { text: `You have ${v.version}.${v.found && v.megabytes ? ` The new one is ${gb(v)}.` : ''}` }));
    if (text !== told) {
      told = text; const notes = notesOf(text);
      swap(news, notes.length ? h('ul', { class: 'update-notes', tabindex: '0', 'aria-label': 'What changed' }, notes.map(l => h('li', {}, l.map(x => (x.bold ? h('strong', { text: x.text }) : x.text))))) : null);
    }
    swap(rest,
      v.doing ? h('div', { class: 'chromium-busy' }, h('p', { class: 'update-far', role: 'status', text: words() }), v.percent === null ? null : h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { class: 'update-bar', style: `width:${v.percent}%` }))) : null,
      error || v.problem ? h('p', { class: 'note bad', role: 'alert', text: error || v.problem }) : null,
      v.found && !v.doing ? [
        can && v.megabytes ? h('p', { text: v.ready ? `Atlas closes and opens again by itself. Running work keeps its place, and your models, chats and settings stay. ${HOW[v.kind]}` : 'You can keep working while it downloads. Nothing is installed until you press Install.' }) : null,
        !can && !server ? h('p', { text: HAND[v.kind] || HAND.other }) : null,
        (can || server) && !v.megabytes ? h('p', { text: 'There is no file for this computer in it.' }) : null,
        v.line ? [v.kind === 'npm' ? null : h('p', { text: server ? 'It is downloaded. Stop Atlas with Ctrl+C, type this line on that computer, then start atlas-server again:' : 'You can also install it yourself. Close Atlas, then type this in a terminal:' }), h('pre', { class: 'update-cmd', tabindex: '0', text: v.line })] : null,
      ] : null,
      full && !v.doing ? h('label', { class: 'update-daily' }, h('input', { type: 'checkbox', checked: full.daily === true, 'data-key': 'update-daily', onchange: e => send('/daily', { body: { on: e.target.checked } }) }),
        h('span', {}, 'Look for a new version once a day', h('span', { class: 'hint', text: 'Atlas asks GitHub which versions there are. Nothing about you or your work is sent.' }))) : null,
      h('div', { class: 'row end' },
        v.found ? h('a', { class: 'btn ghost', href: v.page, target: '_blank', rel: 'noopener noreferrer', text: 'Releases page' }) : null,
        v.doing === 'Downloading' ? btn('update-stop', 'Stop', () => send('/stop')) : null,
        !v.doing && !v.found ? btn('update-again', v.lookedAt || v.problem ? 'Look again' : 'Look now', () => send('/look'), 'btn primary') : null,
        !v.doing && v.found && v.megabytes && (can || server) && !v.ready ? btn('update-get', `Download (${gb(v)})`, () => send('/download'), 'btn primary') : null,
        !v.doing && v.found && v.ready && can ? btn('update-install', 'Install and restart', () => send('/install'), 'btn primary') : null));
  }
  redraw = draw;
  const box = modal(() => [h('h2', { id: 'update-title', text: 'New versions of Atlas' }), body], { calm: true, label: 'update-title' });
  draw();
  try { full = await api('/api/updates', { noPin: true }); v = full; } catch (e) { error = e.message; }
  draw();
  if (look && v && !v.doing && !v.found) await send('/look');
  await box;
  redraw = null; opened = false;
}
