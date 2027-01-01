// The Mesh screen in a window of its own: a live connection to the core and nothing else.
import { conn } from './util.js';
import * as mesh from './mesh.js';
import { startWords } from './words.js';
import { textKeys } from './text-keys.js';

const handlers = {};
const live = {
  state: null,
  connected: null,          // not known until the core has been heard, or has failed to answer
  on(ev, fn) { (handlers[ev] ||= []).push(fn); },
  emit(ev, data) { for (const fn of handlers[ev] || []) { try { fn(data); } catch (e) { console.warn(e); } } },
};

function setConnected(on) {
  if (live.connected === on) return;
  live.connected = on; conn.online = on;
  document.body.classList.toggle('offline', !on);
  document.getElementById('offline').hidden = on;
  live.emit('connection', on);
}

let es = null, lastHeard = Date.now();
function connect() {
  es = new EventSource('/api/events');
  es.addEventListener('error', () => { setConnected(false); if (es.readyState === EventSource.CLOSED) setTimeout(connect, 3000); });
  es.addEventListener('state', e => { lastHeard = Date.now(); live.state = JSON.parse(e.data); setConnected(true); live.emit('state', live.state); });
  es.addEventListener('mesh', e => { lastHeard = Date.now(); live.emit('mesh', JSON.parse(e.data)); });
}

await startWords({ choice: window.atlasKeep.get('atlas-lang') || 'auto' });
mesh.init(document.getElementById('screen-mesh'), live, { windowed: true });
mesh.show();
textKeys();
connect();
// The core sends its state at least every 5 seconds. Silence for longer means it is gone.
setInterval(() => { if (live.connected && Date.now() - lastHeard > 12000) { setConnected(false); es.close(); connect(); } }, 3000);
// The look (colours, text size, view) is chosen in the main window: follow it at once.
window.addEventListener('storage', e => { if (/^atlas-(theme|size|view)$/.test(e.key || '')) window.atlasTheme.set(window.atlasTheme.get()); });
window.addEventListener('atlas-look', () => live.emit('look'));
