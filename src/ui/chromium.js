// The separate Chromium for the browser tests of projects: what it is, a button to install it, and one to remove it.
// Shown on the Tools screen and in the Commands panel of the Workspace screen. Nothing is downloaded without a yes.
import { h, swap, api, act, toast, confirmBox } from './util.js';
import { icon } from './icons.js';

let view = null, error = '', hooked = false;
const places = new Set();
const redraw = () => { for (const p of places) if (p.el.isConnected || !p.shown) p.draw(); else places.delete(p); };
async function load() { try { view = await api('/api/chromium', { noPin: true }); error = ''; } catch (e) { if (!e.cancelled) error = e.message; } redraw(); }

const send = (path, btn, done) => act(btn, async () => { view = await api(`/api/chromium/${path}`, { method: 'POST', pinFor: path === 'install' ? 'install Chromium' : 'remove Chromium' }); redraw(); if (done) toast(done); });

async function install(btn) {
  const yes = await confirmBox('Download and install Chromium?', [
    `This downloads Chromium ${view.version} from Google (${view.megabytes} MB). Atlas checks that it is exactly the right file before it is used.`,
    `It goes into ${view.folder}. Your own browser is not touched, and you can remove it here at any time.`,
    'Test programs in your workspaces can then start it. They still run under the rules you chose for commands.'], 'Yes, download and install', false);
  if (yes) await send('install', btn);
}
async function remove(btn) {
  if (await confirmBox('Remove Chromium?', ['Tests that start a browser of their own stop working until you install it again. Atlas can still try out pages and sites.'], 'Remove it', false)) await send('remove', btn, 'Chromium was removed.');
}

/** One block with the words and the buttons, for a screen to put where it likes. */
export function chromiumBlock(live, titled = 'h2') {
  if (!hooked) { hooked = true; live.on('chromium', v => { const was = view?.doing; view = v; redraw(); if (was && !v.doing) toast(v.installed ? 'Chromium is installed.' : v.problem || 'Chromium was not installed.', !v.installed); }); }
  const el = h('div', { class: 'chromium' }), place = { el, shown: false, draw };
  function draw() {
    if (el.isConnected) place.shown = true;
    const button = (key, ico, words, fn, cls = 'btn') => { const b = h('button', { type: 'button', class: cls, 'data-key': key }, icon(ico, 16), h('span', { text: words })); b.addEventListener('click', () => fn(b)); return b; };
    const v = view;
    const act = !v || !v.possible || v.doing ? null : v.installed ? button('chromium-remove', 'remove', 'Remove it', remove, 'btn small ghost') : button('chromium-install', 'download', `Download and install (${v.megabytes} MB)`, install, 'btn small');
    swap(el, h('div', { class: 'ask-row' },
      h('div', { class: 'grow' }, h(titled, { class: 'question', text: 'A browser for tests' }),
        h('p', { class: 'question-sub', text: 'Atlas can already open and use the pages and sites it makes. Some projects have tests that start a browser of their own. For those, Atlas can install a separate Chromium.' }),
        v?.installed && !v.doing ? h('p', { class: 'chromium-there' }, icon('check', 16), h('span', { text: ` Chromium ${v.version} is installed.` })) : null), act),
    !v ? h('p', { class: error ? 'note bad' : 'working', text: error || 'Looking...' })
      : !v.possible ? h('p', { class: 'hint', text: 'There is no Chromium for this kind of PC.' })
      : v.doing ? h('div', { class: 'chromium-busy' },
        h('p', { role: 'status', text: v.percent === null ? `${v.doing}...` : `${v.doing}: ${v.percent}% of ${v.megabytes} MB` }),
        h('div', { class: 'bar', 'aria-hidden': 'true' }, h('span', { style: `width:${v.percent ?? 100}%` })),
        button('chromium-stop', 'stop', 'Stop', b => send('stop', b), 'btn small'))
      : v.problem && !v.installed ? h('p', { class: 'note bad', role: 'alert', text: v.problem }) : null);
  }
  places.add(place); draw(); if (!view) load();
  return el;
}
