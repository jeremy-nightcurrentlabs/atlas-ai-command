// Holes found by the independent security review, each kept closed by a test.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig as makeRigFirst, finished, until, tmpDir as tmpDirFirst } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { privateAddresses } from '../src/core/door.ts';

// A brain's commands run with reduced rights (see confine.test.ts). On Windows that marks the test folders; the marks are taken off again here.
const marked: string[] = [];
const makeRig = async (o?: Parameters<typeof makeRigFirst>[0]) => { const r = await makeRigFirst(o); marked.push(r.dir); return r; };
const tmpDir = (name: string) => { const d = tmpDirFirst(name); marked.unshift(d); return d; };
after(() => {
  if (process.platform !== 'win32') return;
  const exe = marked.map(d => path.join(d, 'confine', 'atlas-low.exe')).find(f => fs.existsSync(f));
  if (!exe) return;
  const home = path.dirname(path.dirname(exe));
  for (const d of [...marked.filter(x => x !== home), home]) if (fs.existsSync(d)) { try { execFileSync(exe, ['--close', d], { windowsHide: true }); } catch { /* already gone */ } }
});

const J = { 'Content-Type': 'application/json' };
const owner = () => ({ userId: 'owner', isOwner: true, space: 'test', signal: new AbortController().signal });
let n = 0;
const use = (rig: any, name: string, args: Record<string, unknown>) => rig.core.tools.call({ id: String(++n), name, args }, owner());
const yes = (rig: any) => rig.core.tools.on('ask', (id: string) => setImmediate(() => rig.core.tools.answer(id, true)));

test('git\'s own folder cannot be written, renamed or read by a brain under any spelling, and private files stay private', async () => {
  const rig = await makeRig(); yes(rig);
  try {
    const dir = tmpDir('review-ws');
    fs.mkdirSync(path.join(dir, '.git', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.git', 'config'), '[remote "origin"]\n\turl = https://someone:ghp_TOKEN123@example.com/x.git\n');
    fs.writeFileSync(path.join(dir, 'prod.env'), 'API_KEY=topsecret\n'); fs.writeFileSync(path.join(dir, '.envrc'), 'export API_KEY=topsecret\n');
    fs.writeFileSync(path.join(dir, '.git-credentials'), 'https://u:topsecret@example.com\n'); fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello\n');
    const w = rig.core.workspaces.add(dir, true, 'review');
    const before = fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8');
    for (const p of ['.git/config', '.GIT/config', '.Git/hooks/pre-commit', 'GIT~1/config', '.git/hooks/x', '.GIT/new/file']) {
      const r = await use(rig, 'write_file', { workspace: w.id, path: p, content: '[filter "x"]\n\tclean = calc\n' });
      assert.equal(r.ok, false, p);
    }
    assert.equal(fs.readFileSync(path.join(dir, '.git', 'config'), 'utf8'), before);
    assert.deepEqual(fs.readdirSync(path.join(dir, '.git', 'hooks')), []);
    for (const from of ['.git', '.GIT']) assert.equal((await use(rig, 'rename_file', { workspace: w.id, from, to: 'gitmoved' })).ok, false, from);
    for (const p of ['.git', '.GIT', '.GIT/config']) assert.equal((await use(rig, 'delete_file', { workspace: w.id, path: p })).ok, false, p);
    assert.ok(fs.existsSync(path.join(dir, '.git', 'config')) && !fs.existsSync(path.join(dir, 'gitmoved')));
    // Reading: sign-in details in git's settings, and files that hold keys, never reach a brain.
    for (const p of ['.git/config', '.GIT/config', 'prod.env', '.envrc', '.git-credentials']) {
      const r = await use(rig, 'read_file', { workspace: w.id, path: p });
      assert.equal(r.ok, false, p); assert.ok(!/ghp_TOKEN123|topsecret/.test(r.text), p);
    }
    const found = await use(rig, 'search_files', { workspace: w.id, text: 'topsecret' });
    assert.ok(!/topsecret@|API_KEY=/.test(found.text), found.text);
    assert.equal((await use(rig, 'read_file', { workspace: w.id, path: 'notes.txt' })).ok, true);
  } finally { await rig.close(); }
});

test('the daily limit and a cap on requests under way hold when many are sent at once', async () => {
  const rig = await makeRig({ delay: 40 }); const port = await freePort();
  try {
    rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const st = await rig.core.door.set({ mode: 'tailscale', port });
    const g = rig.core.people.groups()[0]; rig.core.people.updateGroup(g.id, { dailyJobs: 3 });
    const inv = rig.core.people.invite({ name: 'Ann' });
    const key = (await (await fetch(st.link + 'api/join', { method: 'POST', headers: J, body: JSON.stringify({ code: inv.code }) })).json() as any).key;
    const H = { Authorization: 'Bearer ' + key, ...J };
    const all = await Promise.all([
      ...Array.from({ length: 12 }, () => fetch(st.link + 'api/chat', { method: 'POST', headers: H, body: JSON.stringify({ brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }] }) })),
      ...Array.from({ length: 6 }, () => fetch(st.link + 'api/picture', { method: 'POST', headers: H, body: JSON.stringify({ brainId: rig.pic, prompt: 'x', width: 4096, height: 4096 }) })),
    ]);
    const ok = all.filter(r => r.status === 200);
    assert.equal(ok.length, 3, 'only as many as the daily limit are taken: ' + all.map(r => r.status).join(' '));
    assert.ok(all.filter(r => r.status === 429).length === 15);
    // A person's picture is never larger than the brain's own size.
    for (const j of rig.core.jobs.live.values()) if (j.image) assert.ok(j.image.width <= 1024 && j.image.height <= 1024, `${j.image.width}x${j.image.height}`);
    for (const r of ok) await finished(rig.core, (await r.json() as any).id, 30000);
    assert.equal((await fetch(st.link + 'api/chat', { method: 'POST', headers: H, body: JSON.stringify({ brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }] }) })).status, 429);
  } finally { await rig.close(); }
});

test('with a PIN set, saying yes to a tool that changes or runs something needs the PIN; saying no does not', async () => {
  const rig = await makeRig();
  try {
    let ran = 0;
    rig.core.tools.register({ name: 'change_thing', title: 'Change', description: 'Changes.', group: 'Test', risk: 'change', parameters: { type: 'object', properties: {} }, run: async () => { ran++; return 'done'; } });
    const call = async (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(rig.core.url + p, { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...headers }, body: JSON.stringify(body) });
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    const first = use(rig, 'change_thing', {});
    await until(() => rig.core.tools.approvals().length === 1);
    const id = rig.core.tools.approvals()[0].id;
    assert.equal((await call('/api/approvals/' + id, { allow: true })).status, 423);
    assert.equal(ran, 0); assert.equal(rig.core.tools.approvals().length, 1, 'the question is still waiting');
    assert.equal((await call('/api/approvals/' + id, { allow: false })).status, 200);
    assert.equal((await first).ok, false); assert.equal(ran, 0);
    const second = use(rig, 'change_thing', {});
    await until(() => rig.core.tools.approvals().length === 1);
    const ticket = (await (await call('/api/safety/unlock', { pin: '4071' })).json() as any).ticket;
    assert.ok(ticket, 'a ticket for the PIN');
    assert.equal((await call('/api/approvals/' + rig.core.tools.approvals()[0].id, { allow: true }, { 'X-Atlas-Unlock': ticket })).status, 200);
    assert.equal((await second).ok, true); assert.equal(ran, 1);
  } finally { await rig.close(); }
});

test('what the owner is asked to approve is shown whole or not done, odd setting names are refused, and only real Tailscale counts as Tailscale', async () => {
  const rig = await makeRig(); yes(rig);
  try {
    const long = await use(rig, 'read_web_page', { address: 'http://127.0.0.1:9/?q=' + 'a'.repeat(400) });
    assert.equal(long.ok, false); assert.match(long.text, /too long to show the owner in full/);
    for (const k of ['constructor', '__proto__', 'toString']) assert.equal((await use(rig, 'calculate', JSON.parse(`{"expression":"1+1","${k}":"x"}`))).ok, false, k);
    const net = (address: string) => [{ address, family: 'IPv4', internal: false } as any];
    assert.deepEqual(privateAddresses({ Cellular: net('100.72.14.9'), 'My Tailscale-like adapter': net('8.8.4.4'), wwan0: net('100.100.1.1') }), []);
    assert.equal(privateAddresses({ Tailscale: net('100.72.14.9') })[0].kind, 'tailscale');
    assert.equal(privateAddresses({ utun4: net('100.72.14.9') })[0].kind, 'tailscale');
  } finally { await rig.close(); }
});

test('with a PIN set, files and version history cannot be changed from the screens without it; one group always stays; a link from an email opens the door page', async () => {
  const rig = await makeRig(); const port = await freePort();
  try {
    const dir = tmpDir('review-pin'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
    const w = rig.core.workspaces.add(dir, true, 'pin');
    const call = async (p: string, body: unknown, headers: Record<string, string> = {}) => fetch(rig.core.url + p, { method: 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...headers }, body: JSON.stringify(body) });
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    const W = `/api/workspaces/${w.id}`;
    for (const [p, body] of [['/file', { path: 'a.txt', text: 'two\n' }], ['/folder', { path: 'new' }], ['/rename', { from: 'a.txt', to: 'b.txt' }], ['/delete', { path: 'a.txt' }], ['/restore', { kept: 'x' }], ['/git', { action: 'start' }], ['/git', { action: 'who', name: 'A', email: 'a@b.c' }], ['/git', { action: 'back', hash: 'a'.repeat(40) }], ['/show', {}], ['/open', { path: 'a.html' }]] as [string, unknown][])
      assert.equal((await call(W + p, body)).status, 423, p);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\n');
    assert.deepEqual(fs.readdirSync(dir).filter(f => !f.startsWith('.')), ['a.txt']);
    const ticket = (await (await call('/api/safety/unlock', { pin: '4071' })).json() as any).ticket;
    assert.equal((await call(W + '/file', { path: 'a.txt', text: 'two\n' }, { 'X-Atlas-Unlock': ticket })).status, 200);
    assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'two\n');

    const only = rig.core.people.groups();
    assert.equal(only.length, 1);
    assert.throws(() => rig.core.people.removeGroup(only[0].id), /One group always stays/);

    rig.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const st = await rig.core.door.set({ mode: 'tailscale', port });
    // Asked with plain http, because fetch sets these headers itself.
    const http = await import('node:http');
    const ask = (p: string, headers: Record<string, string>, method = 'GET') => new Promise<number>((done, fail) => { const r = http.request(st.link + p, { method, headers }, res => { res.resume(); done(res.statusCode ?? 0); }); r.on('error', fail); r.end(method === 'POST' ? '{}' : undefined); });
    const link = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
    assert.equal(await ask('', link), 200, 'the page opens from a link elsewhere');
    assert.equal(await ask('api/hello', link), 403, 'but nothing behind it answers another site');
    assert.equal(await ask('', { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' }), 403);
    assert.equal(await ask('api/join', { ...J, ...link }, 'POST'), 403);
  } finally { await rig.close(); }
});

test('the owner can stop being asked about one exact command, and about an own tool they marked as trusted; nothing wider than that', async () => {
  const rig = await makeRig();
  try {
    const dir = tmpDir('review-trust'); const w = rig.core.workspaces.add(dir, true, 'trust');
    const call = async (p: string, body: unknown, method = 'POST', headers: Record<string, string> = {}) => fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, ...J, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    assert.equal((await call('/api/terminal/allow', { workspaceId: w.id, allow: true })).status, 200);
    const cmd = `"${process.execPath}" --version`;
    let asked = 0; let trustNext = false;
    rig.core.tools.on('ask', (id: string) => { asked++; const a = rig.core.tools.approvals().find((x: any) => x.id === id)!; assert.equal(a.canTrust, a.tool === 'run_command'); assert.ok(!('trustKey' in a)); setImmediate(() => rig.core.tools.answer(id, true, false, trustNext)); });
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd })).ok, true); assert.equal(asked, 1);
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd })).ok, true); assert.equal(asked, 2, 'a plain yes is for once');
    trustNext = true;
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd })).ok, true); assert.equal(asked, 3);
    trustNext = false;
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd })).ok, true); assert.equal(asked, 3, 'exactly this command is not asked about again');
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd + ' ' })).ok, true); assert.equal(asked, 4, 'one character more is a different command');
    const other = rig.core.workspaces.add(tmpDir('review-trust2'), true, 'elsewhere');
    await call('/api/terminal/allow', { workspaceId: other.id, allow: true });
    assert.equal((await use(rig, 'run_command', { workspace: other.id, command: cmd })).ok, true); assert.equal(asked, 5, 'the same command in another workspace asks');
    // Another person never benefits from what the owner trusted.
    const guest = { userId: 'p-x', isOwner: false, space: 'test', signal: new AbortController().signal };
    assert.equal((await rig.core.tools.call({ id: 'g', name: 'run_command', args: { workspace: w.id, command: cmd } }, guest)).ok, false);
    // The list shows the words, never a fingerprint, and removing an entry brings the question back.
    const list = (await (await call('/api/tools', undefined, 'GET')).json() as any).trusted;
    assert.equal(list.length, 1); assert.match(list[0].words, /--version/); assert.ok(!('print' in list[0]));
    assert.equal(rig.core.tools.list().tools.find((t: any) => t.name === 'run_command').alwaysAsk, true);
    assert.throws(() => rig.core.tools.setPolicy('run_command', 'allow'));
    assert.equal((await call('/api/tools/trusted/' + list[0].id, undefined, 'DELETE')).status, 200);
    assert.equal((await use(rig, 'run_command', { workspace: w.id, command: cmd })).ok, true); assert.equal(asked, 6);
    // With a PIN set, "do not ask again for exactly this" needs it.
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    rig.core.tools.removeAllListeners('ask');
    const waiting = use(rig, 'run_command', { workspace: w.id, command: cmd });
    await until(() => rig.core.tools.approvals().length === 1);
    assert.equal((await call('/api/approvals/' + rig.core.tools.approvals()[0].id, { allow: true, trust: true })).status, 423);
    assert.equal((await call('/api/approvals/' + rig.core.tools.approvals()[0].id, { allow: false })).status, 200);
    assert.equal((await waiting).ok, false); assert.equal(rig.core.tools.list().trusted.length, 0);
  } finally { await rig.close(); }
});

test('a picture can be kept in the owner\'s own Pictures folder, shown in its folder, and saved from the screen', async () => {
  const rig = await makeRig(); const keep = tmpDir('kept-pictures');
  process.env.ATLAS_PICTURES_DIR = path.join(keep, 'Atlas'); process.env.ATLAS_NO_OPEN = '1';
  try {
    const call = async (p: string, method = 'POST') => fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: method === 'POST' ? '{}' : undefined });
    const job = rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'a fox' });
    const done = await finished(rig.core, job.id, 30000);
    assert.equal(done.result, 'ok', done.detail);
    const first = await (await call(`/api/pictures/${job.id}/keep`)).json() as any;
    assert.equal(first.already, false); assert.ok(fs.existsSync(first.path)); assert.equal(path.dirname(first.path), path.join(keep, 'Atlas'));
    assert.deepEqual(fs.readFileSync(first.path), fs.readFileSync(done.pictureFile));
    const again = await (await call(`/api/pictures/${job.id}/keep`)).json() as any;
    assert.equal(again.already, true); assert.equal(again.path, first.path); assert.equal(fs.readdirSync(path.join(keep, 'Atlas')).length, 1);
    const shown = await (await call(`/api/pictures/${job.id}/show`)).json() as any;
    assert.equal(shown.path, first.path); assert.equal(shown.kept, true);
    const dl = await call(`/api/pictures/${job.id}.png?download=1`, 'GET');
    assert.match(dl.headers.get('content-disposition') ?? '', /^attachment; filename="Atlas picture /);
    assert.equal((await call('/api/pictures/no-such-picture/keep')).status, 404);
    assert.equal((await call('/api/pictures/..%2F..%2Fx/keep')).status, 404);
    // The kept copy stays when Atlas deletes its own pictures.
    rig.core.safety.deletePictures();
    assert.ok(fs.existsSync(first.path));
    const where = await (await call(`/api/pictures/${job.id}/where`, 'GET')).json() as any;
    assert.deepEqual([where.here, where.kept, where.path], [false, true, first.path]);
    assert.equal((await (await call(`/api/pictures/${job.id}/show`)).json() as any).path, first.path, 'a kept copy can be shown after Atlas deleted its own');
  } finally { delete process.env.ATLAS_PICTURES_DIR; delete process.env.ATLAS_NO_OPEN; await rig.close(); }
});

test('a tool may show the owner everything it would send, in full, and a long request to a connector is no longer refused', async () => {
  const rig = await makeRig();
  try {
    let got: any;
    rig.core.tools.register({ name: 'send_thing', title: 'Send', description: 'Sends.', group: 'Test', risk: 'outside', parameters: { type: 'object', properties: { text: { type: 'string' } } },
      summary: () => 'Send a thing. What it sends is shown below.', detail: (a: any) => 'text: ' + a.text, run: async (a: any) => { got = a.text; return 'sent'; } });
    rig.core.tools.on('ask', (id: string) => { const a = rig.core.tools.approvals().find((x: any) => x.id === id)!; assert.ok(a.detail!.startsWith('text: long words long words') && a.detail!.endsWith('hidden') && a.detail!.length > 1100 && !a.detail!.includes('\u202e'), a.detail); setImmediate(() => rig.core.tools.answer(id, true)); });
    const text = 'long words '.repeat(100) + '\u202e hidden';
    assert.equal((await use(rig, 'send_thing', { text })).ok, true); assert.equal(got, text);
  } finally { await rig.close(); }
});

test('only as many tools as fit a model\'s memory are offered, the ones that matter here first, and connectors last', async () => {
  const { fitTools } = await import('../src/core/jobs.ts');
  const mk = (name: string, group: string, len: number): any => ({ name, title: name, group, risk: 'look', description: 'd'.repeat(len), parameters: { type: 'object', properties: {} }, run: async () => '' });
  const all = [mk('c_big_one', 'Connectors', 1500), mk('c_big_two', 'Connectors', 1500), mk('read_file', 'Files', 600), mk('write_file', 'Files', 600), mk('calculate', 'Everyday', 300), mk('set_reminder', 'Reminders', 900)];
  const names = (l: any[]) => l.map(t => t.name);
  assert.deepEqual(names(fitTools(all, { workspaceId: 'w' }, 100_000)), names(all), 'with room, everything, in its own order');
  const tight = names(fitTools(all, { workspaceId: 'w' }, 1600));
  assert.ok(tight.includes('read_file') && tight.includes('write_file') && tight.includes('calculate'), tight.join());
  assert.ok(!tight.includes('c_big_two'), 'connectors are the first to go: ' + tight.join());
  assert.deepEqual(names(fitTools(all, { workspaceId: 'w', useTools: ['c_big_one'] }, 500)), ['c_big_one'], 'a tool asked for by name comes first');
  assert.deepEqual(fitTools(all, { workspaceId: 'w', toolShare: 0.001 }, 8192), []);
  // Away from a workspace, everyday tools come before file tools.
  const chat = names(fitTools(all, {}, 700));
  assert.ok(chat.includes('calculate') && !chat.includes('c_big_one'), chat.join());
});
