// What the owner's phone may use of the PC's own screens (src/core/phone-desk/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deskList } from '../src/core/phone-desk/desk.ts';
import { makeRig, tmpDir, type Rig } from './helpers.ts';

/** A phone that was let in, asking through the same code as at the door. */
async function phoneOf(rig: Rig) {
  const phones = rig.core.parts.phones, phone = { id: 'a'.repeat(12), name: 'My phone', addedAt: 0, lastUsed: 0 };
  return (ask: string, body?: unknown, ticket?: string) => {
    const [method, at] = ask.split(' '), u = new URL('http://x' + at);
    return phones.answer(method, u.pathname, async () => body ?? {}, phone, ticket, u.searchParams);
  };
}
async function open(t: { after(fn: () => unknown): void }) { const rig = await makeRig(); t.after(() => rig.close()); return rig; }
const no = (status: number) => (e: any) => e.status === status;
function folder(rig: Rig, write = true) {
  const dir = tmpDir('desk'); fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n'); fs.writeFileSync(path.join(dir, 'page.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(dir, 'p.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  return { dir, ...rig.core.workspaces.add(dir, write, 'Garden') };
}

test('a phone gets only the addresses on the list, and none that changes who may do what', async t => {
  const rig = await open(t), ask = await phoneOf(rig);
  for (const a of ['GET /pc/safety', 'GET /pc/state', 'GET /pc/people', 'GET /pc/door', 'GET /pc/workspaces', 'GET /pc/folders', 'GET /pc/connectors', 'GET /pc/terminal', 'POST /pc/workspaces', 'POST /pc/safety/pin',
    'POST /pc/guards', 'POST /pc/terminal/run', 'POST /pc/phones/code', 'POST /pc/home/key', 'POST /pc/home-devices/people', 'POST /pc/home-devices/connect', 'GET /pc/../safety', 'GET /pc/reminders/../safety', 'GET /pc/'])
    await assert.rejects(ask(a), no(404), a);
  await assert.rejects(ask('GET /pc/reminders?as=delete'), no(400)); await assert.rejects(ask('POST /pc/reminders?as=get'), no(400));
  const never = /safety|guards|people|phones|door|folders|connectors|terminal|link|pool|key|code$|accounts|clone|remote|policy|apps|channels/;
  for (const a of deskList()) assert.ok(!never.test(a) && /^(?:GET|POST|PATCH|PUT|DELETE) \/[\w/<>.-]+$/.test(a), a);
});

test('files of a workspace: seen, changed and put back, and the place of the folder is never told', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { dir, id } = folder(rig), W = `/pc/workspaces/${id}`;
  const tree = await ask(`GET ${W}/tree`); assert.match(JSON.stringify(tree), /a\.txt/); assert.ok(!JSON.stringify(tree).includes(dir));
  const f = await ask(`GET ${W}/file?path=a.txt`); assert.equal(f.text, 'one\ntwo\n');
  await ask(`POST ${W}/file`, { path: 'a.txt', text: `three ${dir}\n`, expectChangedAt: f.changedAt });
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), `three ${dir}\n`);
  assert.equal((await ask(`GET ${W}/file?path=a.txt`)).text, `three ${dir}\n`, 'a text that is changed and sent back stays as it is');
  await assert.rejects(ask(`POST ${W}/file`, { path: 'a.txt', text: 'x', expectChangedAt: f.changedAt }), (e: any) => e.status >= 400 && !e.message.includes(dir));
  for (const p of ['../x', dir, '/etc/passwd']) await assert.rejects(ask(`GET ${W}/file?path=${encodeURIComponent(p)}`), (e: any) => !e.message.includes(dir));
  const pic = await ask(`GET ${W}/raw?path=p.png`); assert.equal(pic.type, 'image/png'); assert.ok(pic.bytes.length > 50);
  await assert.rejects(ask(`GET ${W}/raw?path=page.svg`), no(415), 'a drawing could hold a script');
});

test('a workspace that is not there, or reads only, stays shut. Names and addresses for saving are set on the PC', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { id } = folder(rig, false);
  await assert.rejects(ask('GET /pc/workspaces/0123456789ab/tree'), no(404));
  await assert.rejects(ask(`POST /pc/workspaces/${id}/file`, { path: 'b.txt', text: 'x', create: true }), (e: any) => e.status >= 400);
  for (const action of ['who', 'start', 'back', 'else', undefined]) await assert.rejects(ask(`POST /pc/workspaces/${id}/git`, { action }), no(403));
});

test('the PIN is asked for where the PC asks for it', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { id } = folder(rig);
  await assert.rejects(ask('POST /pc/home-setup/internet', {}), no(403), 'without a PIN this is for the PC only');
  rig.core.safety.setPin('4071'); await ask(`GET /pc/workspaces/${id}/tree`);
  const write = { path: 'b.txt', text: 'x', create: true };
  await assert.rejects(ask(`POST /pc/workspaces/${id}/file`, write), no(423)); await assert.rejects(ask('POST /pc/home-setup/internet', {}), no(423));
  const { ticket } = await ask('POST /unlock', { pin: '4071' }); await ask(`POST /pc/workspaces/${id}/file`, write, ticket);
});

test('reminders are made, changed and taken away from the phone', async t => {
  const rig = await open(t), ask = await phoneOf(rig);
  await ask('POST /pc/reminders', { text: 'Water the plants', inMinutes: 60 });
  const [r] = (await ask('GET /pc/reminders')).reminders; assert.match(JSON.stringify(r), /Water the plants/);
  await ask(`POST /pc/reminders/${r.id}?as=delete`, {}); assert.equal((await ask('GET /pc/reminders')).reminders.length, 0);
});

/** One answer of the PC, in place of its own. */
function instead(rig: Rig, method: string, at: string, answer: (req: any, res: any) => unknown) {
  const real = rig.core.local!; rig.core.local = async (m, url, req, res) => (m === method && url.pathname === `/api${at}` ? { found: true, out: await answer(req, res) } : real(m, url, req, res));
}

test('no place on this PC is told, however it is written, and none in what went wrong', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { dir, id } = folder(rig), list = rig.core.workspaces.list.bind(rig.core.workspaces);
  const win = String.raw`C:\Users\you\Shop`; rig.core.workspaces.list = () => [...list(), { ...list()[0], id: '0123456789ab', path: win, name: "$& $' \"Shop\"" }];
  let say: unknown = ''; instead(rig, 'GET', '/home-lists', () => ({ say })); const told = async (x: unknown) => { say = x; return (await ask('GET /pc/home-lists')).say; };
  for (const p of [win, win.toLowerCase(), win.replaceAll('\\', '/'), win.replaceAll('\\', '\\\\')]) assert.equal(await told(`In ${p} now`), "In $& $' \"Shop\" now");
  assert.equal(await told(`${dir}/a.txt`), 'Garden/a.txt'); assert.deepEqual(await told({ [dir]: [dir] }), { Garden: ['Garden'] });
  assert.equal(await told(`see ${path.join(os.homedir(), 'Letters', 'x.txt')}`), `see ~${path.sep}Letters${path.sep}x.txt`);
  let wrong = ''; instead(rig, 'GET', '/home-lists', () => { throw new Error(wrong); });
  const error = async (x: string) => { wrong = x; try { await ask('GET /pc/home-lists'); } catch (e) { return (e as Error).message; } return assert.fail('it must fail'); };
  assert.equal(await error(`Not in ${win}\\a.txt`), "Not in $& $' \"Shop\"\\a.txt");
  assert.equal(await error("EACCES: permission denied, open '/srv/Ann Secret/x'"), 'EACCES: permission denied, open ...');
  assert.equal(await error(String.raw`fatal: D:\Backup\shop.git is not there, nor file:///srv/b or \\nas\share`), 'fatal: ... is not there, nor ... or ...');
  assert.equal(await error('No src/a.ts at https://github.com/ann/shop and/or 1/2.'), 'No src/a.ts at https://github.com/ann/shop and/or 1/2.');
  assert.ok(id);
});

test('an answer that breaks off ends, and so does one that says nothing', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { id } = folder(rig);
  instead(rig, 'GET', `/workspaces/${id}/raw`, (_req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); fs.createReadStream(path.join(tmpDir('gone'), 'gone.png')).pipe(res); });
  await assert.rejects(ask(`GET /pc/workspaces/${id}/raw?path=p.png`), no(500));
  let from: any; instead(rig, 'GET', `/workspaces/${id}/raw`, (_req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); from = fs.createReadStream('/dev/zero', { highWaterMark: 4_000_000 }); from.pipe(res); });
  if (process.platform !== 'win32') { await assert.rejects(ask(`GET /pc/workspaces/${id}/raw?path=p.png`), no(413)); assert.equal(from.destroyed, true); }
  instead(rig, 'GET', '/home-lists', () => undefined); assert.deepEqual(await ask('GET /pc/home-lists'), { ok: true });
});

test('where Atlas may work freely, or a safeguard is lifted, a phone cannot start work that would not ask', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { id } = folder(rig), core = rig.core as any, did: string[] = [];
  const flow = { id: 'f1', workspaceId: id, kind: 'build', goal: 'g', state: 'waiting', plan: 'p', steps: [] }, job = (space: string, flowId?: string) => ({ id: 'j1', userId: 'owner', workspaceId: id, space, flowId });
  instead(rig, 'GET', '/flows', () => ({ flows: [flow] }));
  for (const does of ['go', 'again', 'stop']) instead(rig, 'POST', `/flows/f1/${does}`, () => { did.push(does); return flow; });
  instead(rig, 'POST', '/tasks/j1/resume', () => { did.push('resume'); return {}; }); instead(rig, 'POST', `/ide/${id}/tests`, () => { did.push('tests'); return {}; });
  instead(rig, 'GET', `/ide/${id}/tests`, () => ({ can: true, last: null }));
  const all = [...['go', 'again'].map(x => `POST /pc/flows/f1/${x}`), 'POST /pc/tasks/j1/resume', `POST /pc/ide/${id}/tests`]; core.jobs.held.set('j1', job('workspace'));
  const refused = async () => { for (const a of all) await assert.rejects(ask(a), no(403), a); assert.equal((await ask(`GET /pc/ide/${id}/tests`)).can, false); assert.deepEqual(did.splice(0), []); };
  for (const a of all) await ask(a); assert.deepEqual(did.splice(0), ['go', 'again', 'resume', 'tests']); assert.equal((await ask(`GET /pc/ide/${id}/tests`)).can, true);
  rig.core.workspaces.update(id, { free: true }); await refused(); rig.core.workspaces.update(id, { free: false });
  for (const g of ['ask', 'askRun', 'careful', 'apart', 'private', 'remote']) { rig.core.guards.set({ id: g, lift: true, minutes: 15 }); await refused(); rig.core.guards.set({ id: g, lift: false }); }
  rig.core.guards.set({ id: 'content', lift: true, minutes: 15 }); await ask(all[0]); rig.core.workspaces.update(id, { free: true }); did.length = 0;
  await ask('POST /pc/flows/f1/stop'); core.jobs.held.set('j1', job('phone')); await ask(all[2]); assert.deepEqual(did.splice(0), ['stop', 'resume'], 'what the phone asked for is asked about anyway');
  core.jobs.held.set('j1', job('phone', 'f1')); await assert.rejects(ask(all[2]), no(403)); core.jobs.held.delete('j1');
});

test('files that hold keys: what git keeps stays shut, and private files need the PIN', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { dir, id } = folder(rig), W = `/pc/workspaces/${id}`, git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...a], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=one\n'); git('init', '-b', 'main'); git('add', '-A'); git('commit', '-m', 'First');
  for (const a of ['file?path=.git/config', 'file?path=.GIT%5Cconfig', 'tree?path=.git', 'raw?path=.git/x.png', 'git/diff?path=.git/config']) await assert.rejects(ask(`GET ${W}/${a}`), no(403), a);
  assert.equal((await ask(`GET ${W}/file?path=.env`)).text, 'KEY=one\n', 'without a PIN there is none to ask for');
  const { kept } = await ask(`POST ${W}/file`, { path: '.env', text: 'KEY=two\n' }), [v] = await ask(`GET ${W}/git/log`), version = `${W}/git/version?version=${v.hash}`, one = async (ticket?: string) => (await ask(`GET ${version}`, undefined, ticket)).files;
  rig.core.safety.setPin('4071'); const asks = ['file?path=.env', `kept/text?kept=${kept}`, 'git/diff?path=.env'];
  for (const a of asks) await assert.rejects(ask(`GET ${W}/${a}`), no(423), a);
  assert.ok(!JSON.stringify(await one()).includes('KEY=')); assert.match(JSON.stringify(await one()), /\+three|\+one/, 'the other files are shown');
  await ask(`GET ${W}/file?path=a.txt`); const { ticket } = await ask('POST /unlock', { pin: '4071' });
  for (const a of asks) assert.match(JSON.stringify(await ask(`GET ${W}/${a}`, undefined, ticket)), /KEY=/, a); assert.match(JSON.stringify(await one(ticket)), /KEY=one/);
});

test('a note about the address for saving holds no place on this PC', async t => {
  const rig = await open(t), ask = await phoneOf(rig), { id } = folder(rig);
  instead(rig, 'GET', `/workspaces/${id}/git`, () => ({ repo: true, files: [], remote: 'D:/Ann/backup.git', sendsTo: 'https://github.com/ann/shop', sendsToNote: 'A different address (D:/Ann/backup.git): it sends to https://github.com/ann/shop.' }));
  const g = await ask(`GET /pc/workspaces/${id}/git`); assert.equal(g.sendsToNote, 'A different address (...): it sends to https://github.com/ann/shop.'); assert.ok(!JSON.stringify(g).includes('backup'));
});

test('a phone cannot look for words of other people, nor make the PC speak', async t => {
  const rig = await open(t), ask = await phoneOf(rig); let asked = '';
  const real = rig.core.local!; rig.core.local = async (m, url, req, res) => { asked = url.search; return real(m, url, req, res); };
  await ask('GET /pc/activity?counts=1&find=secret'); assert.equal(asked, '?counts=1');
  // That words were spoken may be said: they can then be less, never a command and never a yes (phone-voice.test.ts).
  for (const b of [{ text: 'Hi', live: true }, { text: 'Hi', voice: true, live: true }]) await assert.rejects(ask('POST /pc/home/say', b), no(403));
});
