// The live preview of web pages in a workspace: what it gives, what it never gives, and when it refreshes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { makeRig, tmpDir, sleep, until } from './helpers.ts';
import { PACE } from '../src/core/parts/preview.ts';

/** A request as raw as it gets: the address is not tidied, and nothing is added. */
const ask = (base: string, p: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((ok, no) => {
  const u = new URL(base);
  const r = http.request({ host: u.hostname, port: u.port, path: p, method, headers }, res => { const all: Buffer[] = []; res.on('data', d => all.push(d)); res.on('end', () => ok({ status: res.statusCode!, headers: res.headers, text: Buffer.concat(all).toString() })); });
  r.on('error', no); r.end();
});
const put = (dir: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const GAME = '<!DOCTYPE html>\n<html lang="en"><head><link rel="stylesheet" href="css/look.css"></head><body><script type="module" src="js/game.js"></script></body></html>\n';

async function setup(files: Record<string, string> = {}) {
  const rig = await makeRig(), dir = tmpDir('preview');
  put(dir, { 'game/index.html': GAME, 'game/css/look.css': 'body{color:red}', 'game/js/game.js': 'export let a = 1;', ...files });
  const w = rig.core.workspaces.add(dir, true), url = rig.core.url;
  const call = async (p: string, body?: unknown, method = 'POST', auth: Record<string, string> = { Authorization: 'Bearer ' + rig.core.token }) => {
    const r = await fetch(url + p, { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const open = async (p = 'game/index.html') => { const r = await call(`/api/workspaces/${w.id}/preview`, { path: p }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as { id: string; root: string; at: string }; };
  return { rig, dir, w, url, call, open };
}
/** Listens for "refresh" on the live stream. */
async function listen(url: string, token: string) {
  const got: any[] = [], stop = new AbortController();
  const r = await fetch(url + '/api/events', { headers: { Authorization: 'Bearer ' + token }, signal: stop.signal });
  void (async () => { let s = ''; try { for await (const c of r.body!) { s += Buffer.from(c).toString(); let i; while ((i = s.indexOf('\n\n')) >= 0) { const m = /^event: preview\ndata: (.*)$/.exec(s.slice(0, i)); s = s.slice(i + 2); if (m) got.push(JSON.parse(m[1])); } } } catch { /* stopped */ } })();
  return { got, stop: () => stop.abort() };
}

test('a page of several files is served as it is, with the stand-in in front, to a frame without an origin', async () => {
  const { rig, url, open } = await setup();
  try {
    const p = await open(), frame = { 'Sec-Fetch-Site': 'cross-site', Origin: 'null' };
    assert.match(p.root, /^\/preview\/[\w-]{43}\/$/);
    const page = await ask(url, p.root + p.at, { 'Sec-Fetch-Dest': 'iframe' });
    assert.equal(page.status, 200);
    assert.ok(page.text.startsWith('<!DOCTYPE html><script>('), 'behind the doctype, so the page is not drawn the old-fashioned way');
    assert.ok(page.text.endsWith(GAME.slice('<!DOCTYPE html>'.length)));
    const css = await ask(url, p.root + 'game/css/look.css', frame), js = await ask(url, p.root + 'game/js/game.js', frame);
    assert.deepEqual([css.status, css.headers['content-type'], js.status, js.headers['content-type'], js.text], [200, 'text/css; charset=utf-8', 200, 'text/javascript; charset=utf-8', 'export let a = 1;']);
    assert.equal(js.headers['access-control-allow-origin'], 'null');
    assert.equal((await ask(url, p.root + 'game/')).status, 200, 'a folder opens its index.html');
  } finally { await rig.close(); }
});

test('every answer closes the page in: no origin, no internet, nothing but its own address', async () => {
  const { rig, url, open } = await setup();
  try {
    const p = await open();
    for (const a of [p.at, 'game/js/game.js', 'nothing.js']) {
      const r = await ask(url, p.root + a), csp = String(r.headers['content-security-policy']);
      assert.match(csp, /^sandbox allow-scripts allow-forms;/); assert.doesNotMatch(csp, /allow-same-origin|allow-top|allow-popups|allow-downloads|allow-modals/);
      for (const must of ["default-src 'none'", `connect-src ${url}${p.root} data: blob:;`, "frame-src 'none'", "form-action 'none'", "object-src 'none'", `frame-ancestors ${url};`, "webrtc 'block'"]) assert.ok(csp.includes(must), must);
      assert.doesNotMatch(csp, /'self'|\*|https:/);
      assert.equal(r.headers['set-cookie'], undefined); assert.equal(r.headers['referrer-policy'], 'no-referrer');
    }
  } finally { await rig.close(); }
});

test('the address works for nothing else, and a page cannot use it to reach Atlas', async () => {
  const { rig, url, open, call, w } = await setup();
  try {
    const p = await open(), token = p.root.split('/')[2];
    for (const a of ['../../api/state', '%2e%2e/%2e%2e/api/state', '..%2f..%2fapi%2fstate']) {
      const r = await ask(url, p.root + a); assert.ok([401, 404].includes(r.status), `${a}: ${r.status}`); assert.doesNotMatch(r.text, /"brains"/);
    }
    // What a page in the frame sends: no origin, from elsewhere. Not even with the address, or with the owner's cookie on it.
    const cookie = String((await fetch(url + '/?token=' + rig.core.token, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    assert.equal((await ask(url, '/api/state', { Cookie: cookie })).status, 200, 'the cookie itself is good');
    assert.equal((await ask(url, '/api/state', { Cookie: cookie, Origin: 'null' })).status, 403);
    assert.equal((await ask(url, '/api/state', { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    for (const h of [{ Cookie: 'atlas=' + token }, { Authorization: 'Bearer ' + token }]) assert.equal((await ask(url, '/api/state', h)).status, 401);
    assert.equal((await ask(url, `/?token=${token}`)).status, 401);
    // Reading only, from this machine only, and a preview can only be made by the owner.
    for (const m of ['POST', 'PUT', 'DELETE']) assert.equal((await ask(url, p.root + p.at, {}, m)).status, 405);
    assert.equal((await ask(url, p.root + p.at, { Host: 'evil.example' })).status, 403);
    assert.equal((await call(`/api/workspaces/${w.id}/preview`, { path: p.at }, 'POST', {})).status, 401);
    assert.equal((await call('/api/previews/' + p.id, undefined, 'POST', {})).status, 401);
    // The screens themselves cannot be put in a frame, so the page cannot go there inside its own.
    assert.equal((await ask(url, '/', { Cookie: cookie })).headers['x-frame-options'], 'DENY');
  } finally { await rig.close(); }
});

test('files outside the workspace, private and hidden files and unknown kinds are never sent', async () => {
  const outside = tmpDir('preview-outside'); put(outside, { 'other.js': 'let secret = 1' });
  const { rig, dir, url, open, call, w } = await setup({ '.env': 'KEY=secret', '.git/config': 'secret', '.git/x.js': 'secret', 'credentials.json': '{"a":"secret"}', 'game/.hidden/a.js': 'secret', 'game/secrets.json': '"secret"', 'server.key': 'secret', 'main.py': 'secret', 'secrets.json/a.js': 'secret', '.x/page.html': 'secret' });
  let links = true;
  try { fs.symlinkSync(path.join(outside, 'other.js'), path.join(dir, 'game', 'out.js')); fs.symlinkSync(outside, path.join(dir, 'game', 'away')); fs.symlinkSync(path.join(dir, '.env'), path.join(dir, 'game', 'plain.js')); } catch { links = false; }
  try {
    const p = await open(), here = path.basename(dir), next = path.basename(outside);
    for (const a of ['.env', '.git/config', '.git/x.js', '.GIT/x.js', 'git~1/x.js', 'credentials.json', 'game/.hidden/a.js', 'game/secrets.json', 'server.key', 'main.py', 'secrets.json/a.js', '%2eenv', 'game%2f..%2f.env', '..%5c.env',
      `..%2f${next}%2fother.js`, `..%2f${here}%2fgame%2fjs%2fgame.js`, encodeURIComponent(path.join(outside, 'other.js')), '%2fetc%2fpasswd', 'game/%00.js', '%ff.js', 'game', ...(links ? ['game/out.js', 'game/away/other.js', 'game/plain.js'] : [])]) {
      const r = await ask(url, p.root + a); assert.equal(r.status, 404, a); assert.doesNotMatch(r.text, /secret/, a);
    }
    const none = await ask(url, p.root + 'not-there.js'), hid = await ask(url, p.root + '.env');
    assert.equal(none.text, hid.text, 'a page is not told whether a private file exists');
    const start = async (f: string) => (await call(`/api/workspaces/${w.id}/preview`, { path: f })).status;
    assert.deepEqual([await start('.x/page.html'), await start('game/js/game.js'), await start('nope.html'), await start('../' + next + '/x.html')], [403, 400, 404, 400]);
  } finally { await rig.close(); }
});

test('the address ends with the preview, the session, the workspace and the time', async () => {
  const { rig, url, open, call, w } = await setup();
  const was = PACE.keep;
  try {
    const works = async (p: { root: string; at: string }) => (await ask(url, p.root + p.at)).status;
    const a = await open(), b = await open();
    assert.notEqual(a.root, b.root);
    await call('/api/previews/' + a.id, undefined, 'DELETE');
    assert.deepEqual([await works(a), await works(b)], [404, 200]);
    PACE.keep = 150; const c = await open(); await sleep(80);
    assert.equal((await call('/api/previews/' + c.id)).status, 200, 'the screen still shows it'); await sleep(100);
    assert.equal(await works(c), 200); await sleep(120); assert.equal(await works(c), 404, 'loading it does not keep it alive');
    assert.equal((await call('/api/previews/' + c.id)).status, 404); PACE.keep = was;
    // A session in a browser: signed out, its previews are gone too.
    const cookie = String((await fetch(url + '/?token=' + rig.core.token, { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
    const d = (await call(`/api/workspaces/${w.id}/preview`, { path: 'game/index.html' }, 'POST', { Cookie: cookie })).body;
    assert.equal(await works(d), 200);
    const key = await call('/api/safety/new-key', {}); assert.equal(key.status, 200, JSON.stringify(key.body));
    assert.deepEqual([await works(d), await works(b)], [404, 404]);
    const e = await open(); assert.equal(await works(e), 200);
    rig.core.workspaces.remove(w.id); assert.equal(await works(e), 404);
  } finally { PACE.keep = was; await rig.close(); }
});

test('it refreshes once when changes have settled, only for files the page uses, and not for a page that is half written', async () => {
  const was = { ...PACE }; Object.assign(PACE, { settle: 400, half: 1500 });
  const { rig, dir, url, open } = await setup({ 'notes.txt': 'x' });
  const ear = await listen(url, rig.core.token);
  try {
    const p = await open(), f = (n: string) => path.join(dir, 'game', n);
    const load = async () => { for (const a of [p.at, 'game/js/game.js', 'game/later.js']) await ask(url, p.root + a, a.endsWith('html') ? { 'Sec-Fetch-Dest': 'iframe' } : {}); };
    await load();
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'changed'); await sleep(1100);
    assert.equal(ear.got.length, 0, 'a file the page does not use');
    for (let i = 0; i < 6; i++) { fs.writeFileSync(f('js/game.js'), `export let a = ${'1'.repeat(i + 2)};`); await sleep(120); }
    assert.equal(ear.got.length, 0, 'still being changed');
    await until(() => ear.got.length > 0, 3000, 'a refresh'); await sleep(900);
    assert.deepEqual(ear.got, [{ id: p.id, at: 'game/index.html' }], 'six changes, one refresh, and the address itself is not told around');
    await load();
    fs.writeFileSync(f('later.js'), 'let b = 1;');
    await until(() => ear.got.length > 1, 3000, 'a refresh for a file that was missing before'); await load();
    // Half a page: it waits, and refreshes when the rest is there.
    fs.writeFileSync(f('index.html'), '<!doctype html><html><body><script>let a'); await sleep(1100);
    assert.equal(ear.got.length, 2, 'half a page is not shown');
    fs.writeFileSync(f('index.html'), GAME + '<!-- new -->'); await until(() => ear.got.length > 2, 3000, 'a refresh for the whole page');
  } finally { ear.stop(); Object.assign(PACE, was); await rig.close(); }
});

test('hints to connect to a site early are blanked out, and every line stays where it was', async () => {
  const { rig, url, open } = await setup({ 'fonts.html': '<!doctype html>\n<link rel="preconnect"\n href="https://fonts.example">\n<LINK href=//x.example rel=dns-prefetch>\n<link rel="stylesheet" href="css/look.css">\n<p>4</p>' });
  try {
    const p = await open('fonts.html'), text = (await ask(url, p.root + p.at)).text;
    assert.doesNotMatch(text, /example|dns-prefetch"/); assert.match(text, /css\/look\.css/);
    assert.equal(text.split('\n').length - text.split('</script>')[0].split('\n').length, 5);
  } finally { await rig.close(); }
});

test('the stand-in: a game that saves its score, asks a question or shows a message still runs', async () => {
  const { rig, url, open } = await setup();
  try {
    const p = await open(), text = (await ask(url, p.root + p.at)).text;
    const script = /^<!DOCTYPE html><script>([\s\S]*?)<\/script>/.exec(text)![1];
    const element = () => ({ style: {}, append() {}, remove() {}, childElementCount: 0, isConnected: true });
    const denied = () => { throw new Error('SecurityError'); };
    class Element { attachShadow() {} } class MutationObserver { observe() {} }
    const box: any = { Element, MutationObserver, RTCPeerConnection: class {}, document: { createElement: element, body: element(), get cookie() { return denied(); } }, navigator: {}, setTimeout: () => 0 };
    box.window = box; for (const n of ['localStorage', 'sessionStorage']) Object.defineProperty(box, n, { get: denied, configurable: true });
    vm.createContext(box); vm.runInContext(script, box);
    const run = (s: string) => vm.runInContext(`JSON.stringify(${s})`, box);
    assert.equal(run(`(localStorage.setItem('best', 12), localStorage.level = 3, [localStorage.getItem('best'), localStorage.best, localStorage.level, localStorage.getItem('no'), localStorage.length, 'level' in localStorage, Object.keys(localStorage), sessionStorage.length])`), '["12","12","3",null,2,true,["best","level"],0]');
    assert.equal(run(`(localStorage.removeItem('best'), delete localStorage.level, localStorage.length)`), '0');
    assert.equal(run(`(document.cookie = 'a=1; path=/', document.cookie)`), '"a=1"');
    assert.equal(run(`[confirm('New game?'), prompt('Name?', 'Ada'), alert('Game over') === undefined, typeof navigator.serviceWorker.register, typeof RTCPeerConnection]`), '[true,"Ada",true,"function","undefined"]');
  } finally { await rig.close(); }
});
