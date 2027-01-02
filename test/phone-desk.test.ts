// What the owner's phone may use of the PC's own screens (src/core/phone-desk/).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
