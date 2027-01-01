// Working freely in a workspace, trying a site with its own server, opening websites, and the separate Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeRig, tmpDir, until } from './helpers.ts';
import { parseSteps, roomCommand, tryPage } from '../src/core/try-page.ts';
import { browserTest } from '../src/core/parts/browser.ts';
import { Chromium, CHROMIUM } from '../src/core/chromium.ts';

const room = roomCommand();
const canTry = !!room && (process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY);
const command = room && process.getuid?.() === 0 ? [room[0], '--no-sandbox', ...room.slice(1)] : room;
browserTest.command = command;
const skip = canTry ? false : 'no window can be opened here';
const signal = () => new AbortController().signal;
const freePort = () => new Promise<number>(done => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as any).port; s.close(() => done(p)); }); });

async function rigWith(free: boolean) {
  const rig = await makeRig(), dir = tmpDir('free'), t = rig.core.parts.terminal;
  const w = rig.core.workspaces.add(dir, true, 'site'); t.allow(w.id);
  if (free) rig.core.workspaces.update(w.id, { free: true });
  const asked: string[] = []; let say = true;
  rig.core.tools.on('ask', (id: string) => { asked.push(rig.core.tools.approvals().find(a => a.id === id)!.summary); setImmediate(() => rig.core.tools.answer(id, say)); });
  const ctx = (more = {}) => ({ userId: 'owner', isOwner: true, space: 'workspace', signal: signal(), workspaceId: w.id, jobId: 'job1', ...more });
  const use = (name: string, args: any, more = {}) => rig.core.tools.call({ id: '1', name, args }, ctx(more));
  return { rig, dir, w, asked, use, ctx, t, answer: (v: boolean) => { say = v; } };
}

test('"work freely here": files and careful commands are not asked about, and everything beyond that still is', async () => {
  const { rig, w, asked, use, t, answer } = await rigWith(true);
  try {
    assert.ok((await use('write_file', { path: 'a.txt', content: 'x' })).ok); assert.ok((await use('delete_file', { path: 'a.txt' })).ok);
    assert.equal(asked.length, 0);
    // A command goes without a question only while it gets reduced rights.
    t.term.rightsFor = () => ({ rights: 'reduced' });
    const def = rig.core.tools.get('run_command')!, real = def.run; def.run = async () => 'ran';
    assert.ok((await use('run_command', { command: 'npm test' })).ok); assert.equal(asked.length, 0);
    t.term.rightsFor = () => ({ rights: 'full' });
    await use('run_command', { command: 'npm test' }); assert.equal(asked.length, 1);
    t.term.rightsFor = () => ({ rights: 'reduced' });
    // Planned for later, from a chat room, from another PC's model: asked as before.
    answer(false);
    for (const more of [{ later: true }, { space: 'room-1' }, { remote: 'other-pc' }]) { const n = asked.length; assert.equal((await use('run_command', { command: 'npm run x' }, { ...more, jobId: JSON.stringify(more) })).ok, false); assert.equal(asked.length, n + 1); }
    // Another workspace is another choice.
    const other = rig.core.workspaces.add(tmpDir('other'), true, 'other'); const n = asked.length;
    await use('write_file', { workspace: other.id, path: 'b.txt', content: 'x' }); assert.equal(asked.length, n + 1);
    def.run = real;
    // Look only ends it, and it does not come back by itself.
    rig.core.workspaces.update(w.id, { write: false }); rig.core.workspaces.update(w.id, { write: true });
    assert.equal(rig.core.workspaces.get(w.id).free, undefined);
    assert.throws(() => { rig.core.workspaces.update(w.id, { write: false }); rig.core.workspaces.update(w.id, { free: true }); }, /Allow changes/);
  } finally { await rig.close(); }
});

test('a question that got no yes is not asked twice in one answer', async () => {
  const { rig, asked, use, answer } = await rigWith(false);
  try {
    answer(false);
    assert.match((await use('write_file', { path: 'a.txt', content: 'x' })).text, /did not approve/);
    assert.match((await use('write_file', { path: 'a.txt', content: 'x' })).text, /already asked/); assert.equal(asked.length, 1);
    await use('write_file', { path: 'a.txt', content: 'other' }); assert.equal(asked.length, 2);
    rig.core.tools.jobEnded('job1'); await use('write_file', { path: 'a.txt', content: 'x' }); assert.equal(asked.length, 3);
  } finally { await rig.close(); }
});

const SERVER = `const http = require('http'); http.createServer((q, r) => { if (q.url === '/api') return r.end('from the server'); r.setHeader('content-type', 'text/html'); r.end('<p id=o>empty</p><button onclick="fetch(\\'/api\\').then(x => x.text()).then(t => o.textContent = t)">Load</button>'); }).listen(+process.argv[2], '127.0.0.1', () => console.log('listening now'));`;

test('try_site starts the server, uses the site, shows what was printed and stops the server', { skip }, async () => {
  const { rig, dir, asked, use, t } = await rigWith(false);
  try {
    fs.writeFileSync(path.join(dir, 'server.js'), SERVER); const port = await freePort(), node = JSON.stringify(process.execPath);
    t.term.rightsFor = () => ({ rights: 'full' });
    const start = `${process.platform === 'win32' ? '& ' : ''}${node} server.js ${port}`;
    const out = await use('try_site', { start, address: `http://localhost:${port}/`, steps: ['click Load', 'wait 300'] });
    assert.match(out.text, /from the server/); assert.match(out.text, /listening now/); assert.equal(asked.length, 1); assert.match(asked[0], /server\.js/);
    await until(async () => { try { await fetch(`http://127.0.0.1:${port}/`); return false; } catch { return true; } }, 8000, 'the server to stop');
    // Something that was already there is never opened.
    const s = http.createServer((_q, r) => r.end('private')); await new Promise<void>(r => s.listen(port, '127.0.0.1', r));
    try { const no = await use('try_site', { start, address: `http://localhost:${port}/` }); assert.equal(no.ok, false); assert.match(no.text, /already used by another program/); } finally { s.close(); s.closeAllConnections(); }
    assert.match((await use('try_site', { start: `${process.platform === 'win32' ? '& ' : ''}${node} -e "console.log(41+1)"`, address: `http://localhost:${port}/` })).text, /ended before anything answered[\s\S]*42/);
    for (const address of ['https://example.com/', 'http://192.168.1.1:80/', 'http://localhost/']) assert.equal((await use('try_site', { start, address })).ok, false);
  } finally { await rig.close(); }
});

test('a site on this PC reaches its own ports only, and a website reaches nothing on this PC', { skip }, async () => {
  let hits = 0; const other = http.createServer((_q, r) => { hits++; r.setHeader('Access-Control-Allow-Origin', '*'); r.end('secret'); });
  other.on('upgrade', (_q, s) => { hits++; s.destroy(); }); await new Promise<void>(r => other.listen(0, '127.0.0.1', r)); const far = `127.0.0.1:${(other.address() as any).port}`;
  const html = `<p id=o>waiting</p><a href="http://${far}/leave">Leave</a><script>fetch('http://${far}/x').then(r => r.text()).then(t => o.textContent = t, () => o.textContent = 'refused'); try { new WebSocket('ws://${far}/s'); } catch {} fetch('https://example.com/').catch(() => {});
    try { const p = new RTCPeerConnection({ iceServers: [{ urls: 'stun:${far}' }] }); p.createDataChannel('x'); p.createOffer().then(d => p.setLocalDescription(d)); } catch {}</script>`;
  const site = http.createServer((q, r) => { if (q.url === '/go') { r.writeHead(302, { location: `http://${far}/moved` }); r.end(); return; } r.setHeader('content-type', 'text/html'); r.end(html); });
  await new Promise<void>(r => site.listen(0, '127.0.0.1', r)); const port = (site.address() as any).port;
  try {
    const t = await tryPage({ start: '', site: { url: `http://localhost:${port}/`, kind: 'here', ports: [port] }, steps: parseSteps(['wait 500', 'click Leave', 'js fetch("/go").then(() => "moved", () => "stopped")']), signal: signal(), command });
    assert.match(t.seen[1].text, /refused/); assert.match(t.seen[2].text, /refused/); assert.match(t.seen[3].said!, /stopped/);
    assert.equal(hits, 0); assert.ok(t.outside.some(u => u.includes('example.com')));
    for (const url of [`http://${far}/`, `http://localhost:${port}/`, 'http://[::1]:80/', 'http://192.168.0.1/']) await assert.rejects(tryPage({ start: '', site: { url, kind: 'web' }, steps: [], signal: signal(), command }), /could not be opened/);
    assert.equal(hits, 0);
  } finally { for (const s of [other, site]) { s.close(); s.closeAllConnections(); } }
});

test('open_website: asked about, once for a site in one answer, and every time a script is run there', async () => {
  const { rig, asked, use, ctx } = await rigWith(true);
  try {
    if (!room) return;
    const def = rig.core.tools.get('open_website')!, real = def.run;
    // What is asked is looked at here, not the internet: the visit itself fails at once on a stopped request.
    const go = (args: any, more = {}) => use('open_website', args, more);
    browserTest.command = ['/nonexistent-browser'];
    await go({ address: 'https://example.com/a' }); assert.equal(asked.length, 1); assert.match(asked[0], /Your yes counts for example\.com for the rest of this answer\. Only for a script/);
    await go({ address: 'https://example.com/b' }); assert.equal(asked.length, 1);
    await go({ address: 'https://example.com/b', steps: ['js 1'] }); assert.equal(asked.length, 2); assert.match(asked[1], /asks you about each one/); assert.doesNotMatch(asked[1], /Your yes counts/);
    await go({ address: 'https://example.org/' }); assert.equal(asked.length, 3);
    await go({ address: 'https://example.com/a' }, { jobId: 'job2' }); assert.equal(asked.length, 4);
    // Where others' words came into the answer, and on Home, it is asked each time, and the question says so.
    rig.core.tools.heard('job3'); for (let i = 0; i < 2; i++) await go({ address: 'https://example.com/a' }, { jobId: 'job3' }); assert.equal(asked.length, 6); for (const a of asked.slice(4)) assert.match(a, /words that others wrote, so Atlas asks you each time/);
    for (let i = 0; i < 2; i++) await go({ address: 'https://example.com/a' }, { jobId: 'job4', space: 'home:pc' }); assert.equal(asked.length, 8); assert.match(asked[7], /browser\. Atlas asks you each time\.$/);
    assert.equal((await go({ address: 'file:///etc/passwd' })).ok, false); assert.equal((await go({ address: 'https://me:pw@example.com/' })).ok, false);
    assert.equal(rig.core.tools.offer(ctx({ remote: 'other-pc' })).some(t => t.group === 'Browser'), false); assert.equal(def.run, real);
  } finally { browserTest.command = command; await rig.close(); }
});

test('Chromium: installed only after a yes, only the exact file, given to commands, and removed again', async () => {
  const { rig, asked, use, t, answer } = await rigWith(true);
  try {
    answer(false); assert.equal((await use('get_chromium', {})).ok, false); assert.match(asked[0], /Download Chromium/);
    assert.equal(rig.core.parts.chromium.view().installed, false); assert.equal(t.term.browser(), null);
  } finally { await rig.close(); }
  const root = path.join(tmpDir('chromium'), 'data'); fs.mkdirSync(root); let body = Buffer.from('not a zip');
  const s = http.createServer((_q, r) => r.end(body)); await new Promise<void>(r => s.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${(s.address() as any).port}/`;
  try {
    const c = new Chromium(root, () => {}, { name: 'x', url, bytes: body.length, sha256: '0'.repeat(64) });
    await assert.rejects(c.install(), /not the file it should be/); assert.equal(c.exe(), null); assert.match(c.view().problem!, /refused/);
    assert.deepEqual(fs.readdirSync(`${root} browser`), []);
    await assert.rejects(new Chromium(root, () => {}, { name: 'x', url, bytes: 3, sha256: '0'.repeat(64) }).install(), /larger/);
    // A good file: a zip made here with one small program in it.
    const name = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'; body = zip(`b/${name}`, 'hello');
    const good = new Chromium(root, () => {}, { name: 'x', url, bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') });
    await Promise.all([good.install(), good.install()]); const have = good.forCommands()!;
    assert.equal(fs.readFileSync(have.env.CHROME_PATH, 'utf8'), 'hello'); assert.ok(have.dir.endsWith(CHROMIUM)); assert.equal(good.view().installed, true);
    good.remove(); assert.equal(good.exe(), null);
  } finally { s.close(); s.closeAllConnections(); }
});

/** The smallest zip there is: one file, stored as it is. */
function zip(name: string, text: string): Buffer {
  const n = Buffer.from(name), d = Buffer.from(text); let c = ~0; for (const b of d) { c ^= b; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } c = ~c >>> 0;
  const h = Buffer.alloc(26); h.writeUInt16LE(20, 0); h.writeUInt32LE(c, 10); h.writeUInt32LE(d.length, 14); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 22);
  const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), h, n, d]);
  const mid = Buffer.concat([Buffer.from('PK\x01\x02', 'latin1'), Buffer.from([20, 0]), h, Buffer.alloc(14), n]);
  const end = Buffer.alloc(22); end.write('PK\x05\x06', 'latin1'); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(mid.length, 12); end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, mid, end]);
}
