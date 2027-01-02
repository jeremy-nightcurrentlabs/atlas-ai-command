// The desktop app: a window showing the screens the core serves, and a tray icon with the
// owner switch. It starts the core if it is not already running. Closing the window does not
// stop the core; Quit in the tray menu does.
// Started a second time by the core to try out a page a model made: only the closed room, and nothing of what follows.
if (process.argv.includes('--try-page')) { require('./try-page.cjs'); return; }
// The same for the test room of Atlas Proof, in the packed app, which can only start itself.
if (process.argv.includes('--proof-room')) { require('../marker/room.cjs'); return; }
const crypto = require('node:crypto');
const { app, BrowserWindow, Tray, Menu, nativeImage, nativeTheme, shell, dialog, Notification, systemPreferences, clipboard, powerMonitor } = require('electron');
const { editMenu } = require('./edit-menu.cjs');
const { placeFor, placeToKeep, isAway, makeTries, makeNews, NEWS, leaveQuestion, sessionOf, startingPage } = require('./window.cjs');
const { spawn } = require('node:child_process');
const { lockArgs } = require('../core/lock.cjs');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');

const APP_NAME = 'Atlas AI Command';
const ROOT = path.join(__dirname, '..', '..');
// Started by the computer when the owner signs in: everything as normal, but the window stays closed (the tray opens it).
const HIDDEN = process.argv.includes('--hidden');
// How to start this same app again. The core writes it into the sign-in start-up list when the owner asks for that.
// In a Flatpak a window is opened by its start script (src/core/startup.ts says more).
const FLATPAK = app.isPackaged && process.platform === 'linux' && ROOT.startsWith('/app/') && fs.existsSync('/.flatpak-info');
const APP_COMMAND = app.isPackaged
  ? [(process.platform === 'linux' && process.env.APPIMAGE) || (FLATPAK ? '/app/bin/atlas-ai-command' : process.execPath), '--hidden']
  : [process.execPath, ROOT, '--hidden'];
// What both ways of starting by itself share with the core and the command-line tool (src/core/startup.ts).
let startupLib = null;
async function startup() { if (!startupLib) startupLib = await import(pathToFileURL(path.join(ROOT, 'src', 'core', 'startup.ts')).href); return startupLib; }

// While this is run from the project folder (not yet an installed application), keep its data
// inside the project folder too.
function dataDir() {
  if (process.env.ATLAS_DATA_DIR) return path.resolve(process.env.ATLAS_DATA_DIR);
  if (!app.isPackaged) return path.join(ROOT, '.data');
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), APP_NAME);
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', APP_NAME);
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'atlas-ai-command');
}

let win = null, tray = null, coreChild = null, core = null, quitting = false, lastState = null, poll = null;
let down = '';      // the core has stopped: 'trying' while it is started again, 'stopped' when that did not help
let wanted = false; // the owner asked for the window before there was a core to show
let DATA = null;   // the data folder in use: the owner's own, or the shared folder of the background service

// ---------- the tray and window pictures
// The tray shows the Atlas arc and star over the sign of the owner switch position (play, two
// bars, play to a bar, square, dash), so the position is told by shape as well as colour. The
// pictures are in src/ui/brand. If they are missing, a plain coloured dot drawn here is used.

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function png(size, rgb) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const mid = (size - 1) / 2, r = size / 2 - 1;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - mid, y - mid), o = y * (size * 4 + 1) + 1 + x * 4;
      const a = Math.max(0, Math.min(1, r - d + 0.5));                 // soft edge
      const ring = d > r - size * 0.16 ? 0.72 : 1;                      // darker rim so it reads on any background
      raw[o] = rgb[0] * ring; raw[o + 1] = rgb[1] * ring; raw[o + 2] = rgb[2] * ring; raw[o + 3] = Math.round(a * 255);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const COLOURS = { open: [52, 199, 89], paused: [255, 179, 0], draining: [64, 156, 255], held: [255, 69, 58], off: [142, 142, 147] };
const WORDS = { open: 'Running normally', paused: 'Paused: the graphics card is free', draining: 'Finishing, then stopping', held: 'Stopped: nothing is running', off: 'Not running' };
const BRAND = path.join(ROOT, 'src', 'ui', 'brand');
const iconCache = new Map();
function pictures(key, files, fallback) {
  if (iconCache.has(key)) return iconCache.get(key);
  let img = nativeImage.createEmpty();
  try {
    for (const [scaleFactor, file] of files) img.addRepresentation({ scaleFactor, buffer: fs.readFileSync(path.join(BRAND, file)) });
  } catch { img = fallback(); }
  if (img.isEmpty()) img = fallback();
  iconCache.set(key, img);
  return img;
}
function icon(state) {
  const s = COLOURS[state] ? state : 'off';
  return pictures('tray-' + s, [[1, `tray/${s}-16.png`], [1.25, `tray/${s}-20.png`], [1.5, `tray/${s}-24.png`], [2, `tray/${s}-32.png`], [3, `tray/${s}-48.png`]],
    () => nativeImage.createFromBuffer(png(32, COLOURS[s]), { scaleFactor: 2 }));
}
function appIcon() {
  return pictures('app', [[1, 'app-icon-32.png'], [1.5, 'app-icon-48.png'], [2, 'app-icon-64.png'], [4, 'app-icon-128.png'], [8, 'app-icon-256.png']], () => icon('open'));
}
// The window is filled with the Night or Day page colour before the screens load, so there is no flash.
const pageColour = () => (nativeTheme.shouldUseDarkColors ? '#080d1a' : '#f3eee2');

// ---------- the language: the one chosen in the window, or the one of this computer (src/ui/words.js)

let say = t => t, spoken = '', choice = 'auto', choiceAt = 0, quiet = false;      // quiet: no messages outside the window (Settings, This PC)
async function speak() {
  try {
    // The choice is kept by the core, with the other looks of the screens.
    if (core && Date.now() - choiceAt > 5000) {
      choiceAt = Date.now();
      const r = await fetch(core.url + '/kept.js', { headers: { Authorization: 'Bearer ' + core.token } });
      if (r.ok) { const kept = await r.text(); choice = /"atlas-lang":"([a-z]{2})"/.exec(kept)?.[1] ?? 'auto'; quiet = kept.includes('"atlas-notices":"off"'); }
    }
    const { LANGS, bestLang, translator } = await import(pathToFileURL(path.join(ROOT, 'src', 'ui', 'words.js')).href);
    const lang = LANGS.some(l => l.code === choice) ? choice : bestLang(app.getPreferredSystemLanguages());
    if (lang === spoken) return;
    spoken = lang;
    const words = lang === 'en' ? null : translator(readJson(path.join(ROOT, 'src', 'ui', 'words', lang + '.json')) ?? {}, lang);
    say = t => words?.(t) ?? t;
    refreshTray();
  } catch (e) { console.error('the words:', e); }
}
const messageBox = o => dialog.showMessageBox({ ...o, message: say(o.message), ...(o.detail ? { detail: say(o.detail) } : {}), buttons: o.buttons.map(b => say(b)) });
const errorBox = text => dialog.showErrorBox(APP_NAME, say(text));
const notification = o => new Notification({ title: say(o.title), body: say(o.body) });

// ---------- the core

function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

// Before the sign-in key is sent anywhere, whatever answers at that address must prove it already knows the key.
async function knowsKey(url, token) {
  try {
    const nonce = crypto.randomBytes(24).toString('base64url');
    const r = await fetch(`${url}/api/hello?nonce=${nonce}`, { signal: AbortSignal.timeout(1500) });
    const want = crypto.createHmac('sha256', token).update(nonce).digest('hex');
    return r.ok && (await r.json()).proof === want;
  } catch { return false; }
}

// When this PC runs Atlas as a background service (set up with "npm run service -- install"), the window
// attaches to it and never starts a core of its own. The service's marker file is believed only if no
// ordinary account could have put it there (src/core/startup.ts, readMarker).
async function serviceMarker() {
  if (process.env.ATLAS_DATA_DIR) return { state: 'none' };      // a data folder chosen by hand always wins
  try { return await (await startup()).readMarker(); }
  catch (e) { console.error('the service check could not be made:', e); return { state: 'none' }; }
}

const SERVICE_START = {
  win32: 'To start it: open the Start menu, type Services, open it, find "Atlas AI Command" in the list and press Start. That needs an administrator. Or, in a PowerShell window opened with "Run as administrator", type: sc.exe start AtlasAICommand',
  linux: 'To start it, type this in a terminal: sudo systemctl start atlas-ai-command',
  darwin: 'To start it, type this in Terminal: sudo launchctl kickstart system/com.atlas-ai-command.service',
};

async function attachToService(dir) {
  for (;;) {
    const running = readJson(path.join(dir, 'runtime.json'));
    let token = '';
    try { token = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim(); } catch { /* not readable yet */ }
    if (running && /^http:\/\/127\.0\.0\.1:\d+$/.test(running.url || '') && token.length >= 32 && await knowsKey(running.url, token)) return { url: running.url, token, ours: false, service: true };
    const { response } = await messageBox({
      type: 'warning', buttons: ['Try again', 'Quit'], defaultId: 0, cancelId: 1, title: APP_NAME,
      message: 'The Atlas service is not running.',
      detail: `Atlas on this PC runs as a background service, and it is not answering.\n\n${SERVICE_START[process.platform] || SERVICE_START.linux}\n\nIt can take a minute to start after the computer starts. If it keeps stopping, an administrator can read what happened in ${path.join(dir, 'logs', 'service.log')}.`,
    });
    if (response !== 0) { app.exit(0); return new Promise(() => {}); }
  }
}

async function findOrStartCore() {
  const marker = await serviceMarker();
  if (marker.state === 'ok') { DATA = marker.marker.dataDir; return attachToService(DATA); }
  if (marker.state === 'unsafe') {
    await messageBox({ type: 'warning', buttons: ['OK'], title: APP_NAME, message: 'A file says Atlas runs as a background service on this PC, but it was not trusted, so it was ignored.',
      detail: `${marker.why}\n\nAtlas will run for your account alone, as usual. If nobody set up the Atlas service on this PC, ask for help: someone else using this PC may have put that file there.` });
  }
  const dir = DATA = dataDir();
  const running = readJson(path.join(dir, 'runtime.json'));
  // Only a core on this machine is ever trusted with the sign-in token.
  if (running && /^http:\/\/127\.0\.0\.1:\d+$/.test(running.url || '') && pidAlive(running.pid)) {
    let token = '';
    try { token = fs.readFileSync(path.join(dir, 'token'), 'utf8').trim(); } catch { /* no key yet */ }
    if (token.length >= 32 && await knowsKey(running.url, token)) return { url: running.url, token, ours: false };
  }
  return startCore(dir);
}

// port: the one the window is open on already, when the core is started again.
function startCore(dir, port) {
  return new Promise((resolve, reject) => {
    // The core is run by the copy of Node.js that is inside this application.
    // An installed copy on Windows brings Microsoft's C++ libraries, beside the program: the engines and chat encryption find them by this.
    const PATH = [process.env.PATH, ...(app.isPackaged && process.platform === 'win32' ? [path.dirname(process.execPath)] : [])].filter(Boolean).join(path.delimiter);
    // What a Flatpak puts into a window's program (zypak) has no place in the core and in the commands it runs.
    const inherited = FLATPAK ? Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'LD_PRELOAD' && k !== 'SBX_USER_NS' && !k.startsWith('ZYPAK_'))) : process.env;
    // zypak also catches a direct start of this same program, and fails without its settings: there the core starts by the Flatpak's own small script.
    const child = spawn(FLATPAK ? '/app/bin/atlas-ai-command' : process.execPath, [...lockArgs({ program: ROOT, data: dir, env: { ...inherited, PATH } }), path.join(ROOT, 'src', 'core', 'main.ts')], {
      cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...inherited, PATH, ELECTRON_RUN_AS_NODE: '1', ATLAS_DATA_DIR: dir, NODE_NO_WARNINGS: '1', ATLAS_APP_COMMAND: JSON.stringify(APP_COMMAND), ATLAS_DESKTOP: '1', ...(port ? { ATLAS_PORT: String(port) } : {}) },
    });
    coreChild = child;
    let out = '', err = '', ready = false;
    const timer = setTimeout(() => { reject(new Error('The core did not start in time.\n' + err.slice(-600))); child.kill(); }, 30000);
    child.stdout.on('data', d => {
      out += d;
      const m = /ATLAS_READY (\{.*\})/.exec(out);
      if (m && !ready) { ready = true; clearTimeout(timer); const j = JSON.parse(m[1]); resolve({ url: j.url, token: fs.readFileSync(j.tokenFile, 'utf8').trim(), ours: true }); }
    });
    child.stderr.on('data', d => { err += d; });
    child.on('message', afterUpdate);
    child.on('exit', code => {
      clearTimeout(timer);
      if (coreChild === child) coreChild = null;
      if (!ready) reject(new Error(`The core stopped while starting (code ${code}).\n` + (err || out).slice(-600)));
      else if (!quitting) { console.error(`the core stopped (code ${code}):`, err.slice(-600)); revive(); }
    });
  });
}

// The core has stopped by itself: it is started again at the same address, so the window goes on where it was and unsaved text stays.
// Not without end: after a few times in a while the window offers to start it (see showWindow), and so does the tray.
const tries = makeTries();
async function revive(byOwner = false) {
  if (quitting || down === 'trying') return;
  down = 'trying'; lastState = 'off'; refreshTray(); tellPage('trying');
  const port = new URL(core.url).port;
  for (let first = byOwner; first || tries.may(Date.now()); first = false) {
    do await new Promise(res => setTimeout(res, first ? 0 : 1500)); while (ending() && !quitting);      // nothing is started while the computer shuts down
    if (quitting) return;
    try { core = await startCore(DATA, port); } catch (e) { console.error('the core could not be started again:', e); continue; }
    await signIn().catch(e => console.error('the window could not be signed in again:', e));
    if (!coreChild) continue;      // it stopped once more in the meantime
    down = '';
    await refreshState(); refreshTray();
    if (wanted) showWindow();
    return;
  }
  if (quitting) return;
  down = 'stopped'; refreshTray(); tellPage('stopped');
  if (away()) tell(NEWS.stopped);
}
/** The core that was started again does not know the window yet. It is signed in as always, with a code that works once. */
async function signIn() {
  if (!win || win.isDestroyed()) return;
  const { code } = await call('/api/safety/browser-code', {});
  const value = sessionOf(await fetch(`${core.url}/?code=${code}`, { redirect: 'manual' }));
  await win.webContents.session.cookies.set({ url: core.url, name: 'atlas', value, path: '/', httpOnly: true, sameSite: 'strict', expirationDate: Date.now() / 1000 + 30 * 86_400 });
}
/** Says to the screens how it stands with the core (src/ui/app.js). Only fixed words are ever sent. */
function tellPage(how) { if (win && !win.isDestroyed()) win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('atlas-core', { detail: '${how}' }))`).catch(() => {}); }

async function call(pathname, body, again = true) {
  const r = await fetch(core.url + pathname, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  // The owner may have made a new sign-in key on the Safety screen: read it again, once.
  if (r.status === 401 && again) { try { core.token = fs.readFileSync(path.join(DATA, 'token'), 'utf8').trim(); } catch { /* keep the old one */ } return call(pathname, body, false); }
  return r.json();
}
// The browser is signed in with a code that works once, for a minute. The real key never reaches a browser's history.
async function openInBrowser() {
  try { const { code } = await call('/api/safety/browser-code', {}); if (code) shell.openExternal(`${core.url}/?code=${code}`); }
  catch (e) { errorBox(String(e.message || e)); }
}

async function doSwitch(action) {
  if (action === 'stop') {
    const { response } = await messageBox({ type: 'warning', buttons: ['Stop now', 'Cancel'], defaultId: 1, cancelId: 1, title: APP_NAME, message: 'Stop all running work now?', detail: 'Running answers and pictures will be lost. Work that is only waiting is kept.' });
    if (response !== 0) return;
  }
  try { await call('/api/switch', { action }); } catch (e) { errorBox(String(e.message || e)); }
  await refreshState();
}

// Atlas is often only an icon near the clock, so heat is also said by the system's own message. Once for each time.
let heatTold = '';
function tellHeat(v) {
  if (!v) return;
  const name = { gpu: 'graphics card', cpu: 'processor' };
  const t = v.tripped, w = ['gpu', 'cpu'].find(k => v[k].level === 'hot') || ['gpu', 'cpu'].find(k => v[k].level === 'warm');
  const key = t ? 'stop' + t.at : w ? w : '';
  if (key === heatTold) return;
  heatTold = key;
  if (!key || !Notification.isSupported()) return;
  const n = notification(t
    ? { title: 'Atlas paused itself to cool down', body: `The ${name[t.which]} reached ${t.c} °C and your limit is ${t.limit} °C. Running work kept its place. Press Open in Atlas to carry on.` }
    : { title: `The ${name[w]} is ${v[w].level === 'hot' ? 'too hot' : 'warm'}: ${v[w].c} °C`, body: `Your warning level is ${v[w].warn} °C.${v[w].auto ? ` Atlas pauses its models at ${v[w].stop} °C.` : ''}` });
  n.on('click', () => showWindow());
  n.show();
}

// Another PC asks to be linked: the question is in the window, so the window comes up. Once for each question.
const linkTold = new Set();
function tellLink(asks) {
  for (const q of Array.isArray(asks) ? asks : []) {
    if (linkTold.has(q.id)) continue;
    linkTold.add(q.id);
    if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.showInactive(); win.flashFrame(true); win.once('focus', () => win.flashFrame(false)); } else showWindow();
    if (!Notification.isSupported()) continue;
    const n = notification({ title: `${q.name} asks to be linked`, body: 'Open Atlas to accept or decline.' });
    n.on('click', () => showWindow());
    n.show();
  }
}

// A linked PC asks this one to share, or has answered. Said once each; the line in the window has the buttons.
const askTold = new Set();
function tellAsks(v) {
  const wants = { card: n => `${n} asks to use this graphics card`, work: n => `${n} asks this PC to take its requests` }, said = { yes: n => `${n} said yes to your request`, no: n => `${n} said no to your request` };
  const list = [...(v?.asks ?? []).map(q => ({ id: q.id, title: wants[q.what](q.name), body: 'Open Atlas to allow or decline.' })), ...(v?.sent ?? []).filter(q => said[q.state]).map(q => ({ id: q.id, title: said[q.state](q.name), body: 'Open Atlas to see it.' }))];
  for (const q of list) {
    if (askTold.has(q.id)) continue;
    askTold.add(q.id);
    if (win && !win.isDestroyed() && !win.isFocused()) { win.flashFrame(true); win.once('focus', () => win.flashFrame(false)); }
    if (!Notification.isSupported()) continue;
    const n = notification({ title: q.title, body: q.body });
    n.on('click', () => showWindow());
    n.show();
  }
}

// What waits for the owner while no window of Atlas is in front: a question, a reminder that is due, a long task that has ended.
// The message says only that, never what it is about. Once for each.
const news = makeNews(), shown = new Set();
let locked = false;            // the screen of this PC
const away = () => isAway(BrowserWindow.getFocusedWindow(), locked);
function tell(what) {
  if (!Notification.isSupported()) return;
  const n = notification(what), gone = () => shown.delete(n);
  shown.add(n);                 // a message that nothing holds on to no longer hears its click
  n.on('close', gone); n.on('click', () => { gone(); openAt(what.hash); });
  n.show();
}
let looks = 0, delivered = [], tellFrom = Infinity;       // while the window is about to open, nothing is told beside it
async function tellNews(s) {
  if (Date.now() < tellFrom) return;
  // The reminders are asked for now and then only: everything else is in the state.
  if (looks++ % 3 === 0) delivered = (await call('/api/reminders').catch(() => null))?.delivered ?? [];
  for (const k of news({ state: s, delivered, away: away(), now: Date.now() })) if (!quiet) tell(NEWS[k]);
}

async function refreshState() {
  await speak();
  try {
    const s = await call('/api/state');
    const state = s.switch.state;
    tellHeat(s.heat);
    tellLink(s.link && s.link.asks);
    tellAsks(s.asks);
    tellNews(s).catch(e => console.error('the messages:', e));
    const summary = `${s.jobs.filter(j => j.state === 'running').length} running, ${s.queue.length} waiting, ${s.loaded.length} model${s.loaded.length === 1 ? '' : 's'} loaded`;
    if (state !== lastState || summary !== refreshState.summary) { lastState = state; refreshState.summary = summary; refreshTray(); }
  } catch { if (lastState !== 'off') { lastState = 'off'; refreshTray(); } }
}

function refreshTray() {
  if (!tray) return;
  const s = lastState || 'off';
  tray.setImage(icon(s));
  tray.setToolTip(`${APP_NAME}\n${say(WORDS[s])}${refreshState.summary ? '\n' + say(refreshState.summary) : ''}`);
  const item = (label, action, on) => ({ label: say(label), type: 'radio', checked: on, click: () => doSwitch(action) });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${APP_NAME}: ${say(WORDS[s])}`, enabled: false },
    { label: say(refreshState.summary || ''), enabled: false, visible: !!refreshState.summary },
    { type: 'separator' },
    item('Open (work normally)', 'resume', s === 'open'),
    item('Pause (stop for now and free the graphics card)', 'pause', s === 'paused'),
    item('Finish this, then stop', 'drain', s === 'draining'),
    item('Stop (end running work now)', 'stop', s === 'held'),
    { type: 'separator' },
    ...(core && core.service ? [{ label: say('Folders waiting for permission'), click: () => checkFolders(true) }] : []),
    ...(down === 'stopped' ? [{ label: say('Start Atlas again'), click: () => revive(true) }] : []),
    { label: say('Show window'), click: () => showWindow() },
    { label: say('Open in browser'), click: openInBrowser },
    { type: 'separator' },
    { label: say('Quit Atlas AI Command'), click: () => quit(null, { ask: true }) },
  ]));
}

// ---------- the window: its place, and what is kept about it between two starts

const keptFile = () => path.join(app.getPath('userData'), 'window.json');
let keptWindow = null;
function keep(more) {
  keptWindow = { ...(keptWindow ?? readJson(keptFile())), ...more };
  try { fs.writeFileSync(keptFile(), JSON.stringify(keptWindow)); } catch (e) { console.error('the place of the window could not be kept:', e); }
}
let askedFor = {};             // the place the window was opened with
function keepPlace() {
  if (!win || win.isDestroyed() || win.isMinimized() || win.isFullScreen() || !win.isVisible()) return;
  keep({ place: { ...placeToKeep(win.getNormalBounds(), askedFor), maximized: win.isMaximized() } });
}
/** F11 fills the whole screen with a window, and gives it back. */
function fullKey(w) {
  w.webContents.on('before-input-event', (e, key) => {
    if (key.type !== 'keyDown' || key.key !== 'F11' || key.isAutoRepeat || key.control || key.alt || key.shift || key.meta) return;
    e.preventDefault(); w.setFullScreen(!w.isFullScreen());
  });
}

// Starting can take a while. A small window says so, and goes when the real one is there.
let starting = null;
function showStarting() {
  wanted = true;
  if (!app.isReady() || quitting) return;
  if (starting && !starting.isDestroyed()) { starting.show(); starting.focus(); return; }
  starting = new BrowserWindow({ width: 360, height: 150, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, title: APP_NAME, backgroundColor: pageColour(), autoHideMenuBar: true, icon: appIcon(), center: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, javascript: false } });
  starting.setMenuBarVisibility(false);
  starting.on('page-title-updated', e => e.preventDefault());
  starting.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(startingPage(say('Starting Atlas...'), nativeTheme.shouldUseDarkColors))).catch(() => {});
}
function endStarting() { if (starting && !starting.isDestroyed()) starting.destroy(); starting = null; }

/** Opens the window on one of its screens. An open box with something typed in it is left alone. */
let goTo = '';
function openAt(hash) { goTo = hash ?? ''; showWindow(); }

function showWindow() {
  const open = win && !win.isDestroyed();
  // Nothing to show yet: the window comes by itself when the core is there.
  if (!core || (down && !open)) { showStarting(); if (down === 'stopped') revive(true); return; }
  wanted = false;
  const hash = goTo; goTo = '';
  if (open) {
    if (win.isMinimized()) win.restore(); win.show(); win.focus();
    if (hash) win.webContents.executeJavaScript(`if (!document.querySelector('dialog[open]')) location.hash = ${JSON.stringify(hash)}`).catch(() => {});
    return;
  }
  keptWindow ??= readJson(keptFile()) ?? {};
  const { maximized, ...size } = placeFor(keptWindow.place, require('electron').screen.getAllDisplays().map(d => d.workArea));
  askedFor = size;
  win = new BrowserWindow({
    ...size, minWidth: 900, minHeight: 600, title: APP_NAME, backgroundColor: pageColour(), autoHideMenuBar: true, icon: appIcon(), show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  // The window is shown only when its first page is drawn, so a wrong-colour empty window never flashes.
  // If the page cannot be loaded at all, it is shown anyway after a few seconds rather than staying hidden.
  let revealed = false;
  const reveal = () => { endStarting(); if (revealed || !win || win.isDestroyed()) return; revealed = true; const inSight = win.isVisible(); if (maximized) win.maximize(); if (!inSight) win.show(); };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 6000);
  let soon = null;
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, () => { clearTimeout(soon); soon = setTimeout(keepPlace, 500); });
  fullKey(win);
  // Windows signs out or shuts down: nothing is asked any more, and nothing is started again.
  win.on('query-session-end', () => { endingAt = Date.now(); });
  win.on('session-end', () => { endingAt = Infinity; quitting = true; });
  // The screens need the microphone, when the owner presses the button to talk to Atlas (src/ui/home-voice.js). The camera, the location and
  // everything else is refused, and so is every other window and everything that is shown in a frame, such as a page a model made.
  const ours = (wc, perm, kinds, from, d) => perm === 'media' && !!win && wc === win.webContents && d.isMainFrame === true && kinds.length > 0 && kinds.every(k => k === 'audio') && String(from).replace(/\/$/, '').split('/', 3).join('/') === core.url;
  win.webContents.session.setPermissionRequestHandler((wc, perm, cb, d) => {
    if (!ours(wc, perm, d.mediaTypes || [], d.requestingUrl, d)) { cb(false); return; }
    // A Mac asks the person itself, once.
    if (process.platform !== 'darwin') { cb(true); return; }
    systemPreferences.askForMediaAccess('microphone').then(cb, () => cb(false));
  });
  win.webContents.session.setPermissionCheckHandler((wc, perm, from, d) => ours(wc, perm, [d.mediaType], from, d));
  // The window needs this PC only. Everything else is sent to a proxy that is not there, so that a page a model made (it runs in the
  // live preview, see src/core/parts/preview.ts) cannot get anything out either, not by a name that is looked up or a direct link.
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  const closed = win.webContents.session.setProxy({ proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '127.0.0.1;localhost' });
  // Signed in with a code that works once; the key itself is never put in the window's address.
  closed.then(() => call('/api/safety/browser-code', {})).then(({ code }) => win.loadURL(`${core.url}/?code=${code}${hash}`)).catch(e => errorBox(String(e.message || e)));
  // The window only ever shows the core's own screens. Anything else opens in the normal browser.
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(core.url + '/')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  // One page may open in a window of its own: the map of the mesh. It is as closed in as this window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    // The button "Start Atlas again" of the screens. It opens nothing, and does something only while there is no core.
    if (url === core.url + '/start-again') { if (down === 'stopped') revive(true); return { action: 'deny' }; }
    if (url === core.url + '/mesh.html') return { action: 'allow', overrideBrowserWindowOptions: {
      width: 1360, height: 860, minWidth: 420, minHeight: 480, title: `Mesh - ${APP_NAME}`, backgroundColor: pageColour(), autoHideMenuBar: true, icon: appIcon(),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    } };
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  const menu = { Menu, clipboard, say: t => say(t), own: () => core.url + '/' }; editMenu(win, menu);
  win.webContents.on('did-create-window', child => {
    editMenu(child, menu);
    fullKey(child);
    child.setMenuBarVisibility(false);
    child.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(core.url + '/')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
    child.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
    child.on('page-title-updated', e => e.preventDefault());
  });
  win.on('page-title-updated', e => e.preventDefault());
  win.on('close', e => {
    if (quitting) return;
    e.preventDefault(); keepPlace();
    if (win.isFullScreen()) { win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false); } else win.hide();
    // The first time, so that nobody takes it for closed.
    if (tray && !keptWindow?.toldHidden && Notification.isSupported()) { keep({ toldHidden: true }); tell(NEWS.hidden); }
  });
}

// Service mode: the service's account cannot see the owner's folders. For each workspace it cannot reach,
// the owner is asked, and only a yes gives the service that one folder. The question always shows the real
// folder (never only the text the core sent), and the grant goes to exactly that folder. At most a few
// questions are asked by themselves each time the window starts; the rest wait until the owner asks to see them.
const MAX_QUESTIONS = 5;
const asked = new Set();
let asking = false, questions = 0, held = false;
async function checkFolders(byOwner = false) {
  if (asking || quitting || !core || !core.service) return;
  if (held && !byOwner) return;
  let s;
  try { s = await call('/api/startup'); } catch { return; }
  const all = ((s && s.service && s.service.needs) || []).filter(p => typeof p === 'string');
  const needs = byOwner ? all : all.filter(p => !asked.has(p));
  if (!needs.length) {
    if (byOwner) await messageBox({ type: 'info', buttons: ['OK'], title: APP_NAME, message: 'No folders are waiting for permission.' });
    return;
  }
  asking = true;
  if (byOwner) { held = false; questions = 0; }
  try {
    const lib = await startup();
    for (let i = 0; i < needs.length; i++) {
      const folder = needs[i];
      if (questions >= MAX_QUESTIONS) {
        held = true;
        const left = needs.length - i;
        await messageBox({ type: 'info', buttons: ['OK'], title: APP_NAME,
          message: `${left} more folder${left === 1 ? ' is' : 's are'} waiting for permission.`,
          detail: 'Atlas will not ask about more folders by itself. When you are ready, click the Atlas icon near the clock and choose "Folders waiting for permission".' });
        break;
      }
      questions++;
      asked.add(folder);
      const look = ((s.service.look) || []).includes(folder);
      const ready = lib.prepareGrant(folder, { dataDir: DATA });
      if (!ready.ok) {
        await messageBox({ type: 'info', buttons: ['OK'], title: APP_NAME, message: `Atlas cannot be given the folder ${folder}.`, detail: `${ready.message} You can remove it from your workspaces.` });
        continue;
      }
      const real = ready.id.real;
      const through = lib.passThroughWords(ready.through);
      const { response } = await messageBox({
        type: 'question', buttons: ['Yes, let Atlas use it', 'No'], defaultId: 1, cancelId: 1, title: APP_NAME,
        message: `Let Atlas use the folder ${real}?`,
        detail: (look ? 'This gives the Atlas service permission to read the files in it (not change them).' : 'This gives the Atlas service permission to read and change files in it.') + (through ? '\n\n' + through : ''),
      });
      if (response !== 0) continue;
      const r = await lib.grantFolder(ready.id, !look, { dataDir: DATA });
      await messageBox({ type: r.ok ? 'info' : 'warning', buttons: ['OK'], title: APP_NAME, message: r.ok ? 'Done.' : 'That did not work.', detail: r.message });
    }
  } catch (e) { console.error('folder check:', e); }
  finally { asking = false; }
}
let folderPoll = null;

// A new version is in place, or its Setup file is ready (src/core/updates.ts): close as usual, then go on with the new one.
// Whatever starts next waits until this program is gone, because only one copy may run.
async function afterUpdate(m) {
  if (quitting || !m || (m.do !== 'restart' && m.do !== 'setup')) return;
  const env = { ...process.env };
  if (m.do === 'setup') {
    // The Setup file shows how far it is, waits for this program to end, and opens Atlas when it is done.
    await quit(() => spawn(m.file, ['--updated'], { detached: true, stdio: 'ignore', env }).on('error', e => console.error('the Setup file could not be started:', e)).unref(), { ask: true });
    return;
  }
  // What an AppImage set for itself points into the old file.
  for (const k of ['APPIMAGE', 'APPDIR', 'OWD', 'ARGV0']) delete env[k];
  const [program, ...args] = APP_COMMAND.filter(a => a !== '--hidden');
  await quit(() => spawn('/bin/sh', ['-c', 'n=0; while kill -0 "$1" 2>/dev/null && [ $n -lt 150 ]; do sleep 0.2; n=$((n+1)); done; shift; exec "$@"', 'sh', String(process.pid), program, ...args], { detached: true, stdio: 'ignore', env, cwd: os.homedir() }).unref(), { ask: true });
}

// Before Atlas is closed: is there text that is not saved, or work that is going on? The screens are asked the way a browser asks a
// page that is left (src/ui/workspace.js). Whoever does not answer soon is not waited for.
const inTime = (what, ms, or) => Promise.race([Promise.resolve(what).catch(() => or), new Promise(res => setTimeout(res, ms, or))]);
const hasUnsaved = () => (win && !win.isDestroyed() ? inTime(win.webContents.executeJavaScript(`!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))`), 1500, false) : false);
const hasWork = async () => {
  if (!core || down) return false;
  const [s, t] = await Promise.all([inTime(call('/api/state'), 2000, null), inTime(call('/api/terminal'), 2000, null)]);
  return !!s?.jobs?.some(j => j.state === 'running') || t?.running > 0;
};
let endingAt = 0, asksLeave = false;
const ending = () => Date.now() - endingAt < 60_000;      // a sign-out can still be called off by another program
async function mayLeave(update) {
  if (ending()) return true;
  const [unsaved, working] = await Promise.all([hasUnsaved(), hasWork()]);
  const q = leaveQuestion({ unsaved, working, update });
  if (!q || ending()) return true;
  return (await messageBox({ type: 'warning', defaultId: 1, cancelId: 1, title: APP_NAME, ...q, detail: q.detail.map(t => say(t)).join('\n\n') })).response === 0;
}

// ask: the owner chose to close Atlas, or to start the new version. When the computer ends the program, nothing is asked.
async function quit(last, { ask = false } = {}) {
  if (quitting) return;
  if (ask) {
    if (asksLeave) return;
    asksLeave = true;
    const yes = await mayLeave(typeof last === 'function').catch(() => true);
    asksLeave = false;
    if (!yes || quitting) return;
  }
  quitting = true;
  keepPlace();
  clearInterval(poll);
  clearInterval(folderPoll);
  if (coreChild) {
    const gone = new Promise(res => coreChild.once('exit', res));
    try { coreChild.send('stop'); } catch { coreChild.kill(); }
    await Promise.race([gone, new Promise(res => setTimeout(res, 15000))]);
    if (coreChild) coreChild.kill();
  }
  if (typeof last === 'function') { last(); await new Promise(res => setTimeout(res, 300)); }
  app.exit(0);
}

// ---------- start

if (!app.requestSingleInstanceLock()) {
  app.quit();          // a copy is already running: it will bring its window forward
} else {
  app.setName(APP_NAME);
  if (process.platform === 'win32') app.setAppUserModelId('com.atlas-ai-command.app');
  app.on('second-instance', () => showWindow());
  app.on('activate', () => { if (core) showWindow(); });     // Mac: a click on the icon in the Dock
  app.on('window-all-closed', () => { /* keep running in the tray */ });
  // Only a Mac has a Quit of its own in the menu, which is the owner's choice. Everywhere else this is the computer ending the program.
  app.on('before-quit', e => { if (!quitting) { e.preventDefault(); quit(null, { ask: process.platform === 'darwin' }); } });
  app.whenReady().then(async () => {
    // No built-in menu: no developer tools or reload shortcuts in the window. A Mac needs these three, or copy and paste have no keys.
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
    locked = powerMonitor.getSystemIdleState(3600) === 'locked';
    powerMonitor.on('lock-screen', () => { locked = true; }); powerMonitor.on('unlock-screen', () => { locked = false; });
    if (process.platform !== 'win32') powerMonitor.on('shutdown', () => { endingAt = Date.now(); });
    await speak();       // before anything can go wrong
    if (!HIDDEN && !process.env.ATLAS_DESKTOP_SELFTEST) setTimeout(() => { if (!core) showStarting(); }, 1500);
    try {
      core = await findOrStartCore();
    } catch (e) {
      if (process.env.ATLAS_DESKTOP_SELFTEST) console.error(e);      // nobody is there to read a message box
      else errorBox(String(e.message || e));
      app.exit(1);
      return;
    }
    try { tray = new Tray(icon('off')); tray.on('click', () => showWindow()); } catch { tray = null; /* some Linux desktops have no tray: the window has the switch too */ }
    await refreshState();
    refreshTray();
    tellFrom = Date.now() + (HIDDEN && tray ? 0 : 8000);
    poll = setInterval(refreshState, 2000);
    if (core.service) { folderPoll = setInterval(checkFolders, 10000); setTimeout(checkFolders, 3000); }
    // Started hidden at sign-in: the tray icon opens the window. With no tray the window is shown anyway.
    if (!HIDDEN || !tray || wanted) showWindow();
    if (process.env.ATLAS_DESKTOP_SELFTEST) selfTest();
  });
}

// Used by the automated check only: proves the window loaded the dashboard, saves a screenshot, and quits.
async function selfTest() {
  const out = process.env.ATLAS_DESKTOP_SELFTEST;
  const result = { ok: false };
  try {
    await new Promise(res => win.webContents.once('did-finish-load', res));
    await new Promise(res => setTimeout(res, 2500));
    result.title = await win.webContents.executeJavaScript('document.title');
    result.url = win.webContents.getURL().replace(/\?.*/, '');
    result.bodyChars = await win.webContents.executeJavaScript('document.body.innerText.length');
    result.tray = !!tray;
    result.trayTip = WORDS[lastState];
    result.coreStartedByApp = core.ours;
    result.embeddedNode = process.versions.node;
    // The start-up checks (service file, folder sharing) are shared with the core; prove the app can load them.
    try { result.startupChecks = typeof (await startup()).readMarker === 'function'; } catch (e) { result.startupChecks = String(e.message || e); }
    result.startedHidden = HIDDEN;
    result.appCommand = APP_COMMAND.length;
    try { result.startupHow = (await call('/api/startup')).how; } catch (e) { result.startupHow = String(e.message || e); }
    fs.mkdirSync(path.dirname(out), { recursive: true });
    for (let i = 0; i < 3; i++) {       // taking the screenshot can fail once while the window is still settling
      try { fs.writeFileSync(out, (await win.webContents.capturePage()).toPNG()); result.screenshot = true; break; } catch (e) { result.screenshotError = String(e.message || e); await new Promise(res => setTimeout(res, 800)); }
    }
    fs.writeFileSync(out.replace(/\.png$/, '-tray.png'), icon(lastState).toPNG({ scaleFactor: 2 }));
    result.ok = result.bodyChars > 50;
  } catch (e) { result.error = String(e.message || e); }
  fs.writeFileSync(out.replace(/\.png$/, '.json'), JSON.stringify(result, null, 2));
  quit();
}
