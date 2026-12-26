import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir } from './helpers.ts';

test('Atlas checks itself: the first look is the measure, changes are told once in the morning, and "that was me" settles them', async () => {
  const rig = await makeRig(), { core } = rig, C = core.parts.selfCheck, root = tmpDir('own-files');
  try {
    fs.mkdirSync(path.join(root, 'src', 'a'), { recursive: true }); fs.writeFileSync(path.join(root, 'src', 'a', 'x.ts'), '1'); fs.writeFileSync(path.join(root, 'package.json'), '{}');
    C.root = root; let t = new Date(2027, 0, 5, 1).getTime(); C.now = () => t;
    await C.tick(); assert.equal(C.view().report, null, 'not before three');
    t += 2.5 * 3_600_000; await C.tick(); assert.deepEqual(C.view().report.changed, []); assert.ok(C.view().report.looked > 1);
    // Something in the files, a setting, a person and a key.
    fs.writeFileSync(path.join(root, 'src', 'a', 'x.ts'), '2'); fs.writeFileSync(path.join(root, 'src', 'new.ts'), '3'); core.store.setSetting('others.allowed', false); (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
    fs.writeFileSync(path.join(core.paths.root, 'home-keys.json'), '{"item":"very-secret"}');
    t += 24 * 3_600_000; await C.tick(); const r = C.view().report, names = r.changed.map((c: any) => c.name).join('\n');
    assert.match(names, /Files of Atlas itself, without an update: src\/a\/x\.ts, src\/new\.ts/); assert.match(names, /(?:New|Changed): Whether other people may use Atlas/); assert.match(names, /New: Sam, who may use Atlas/); assert.match(names, /New: The keys for searches/);
    assert.ok(!JSON.stringify(core.store.all('SELECT * FROM self_check')).includes('very-secret') && !JSON.stringify(core.store.all('SELECT * FROM self_state')).includes('very-secret'));
    // One of them, then the rest.
    assert.match(await C.command('fine 1', 'home:pc'), /1 change was yours/); assert.equal(C.view().report.changed.length, r.changed.length - 1);
    await assert.rejects(C.command('fine 99', 'home:pc'), /numbers 1 to/); assert.match(await C.command('fine', 'home:pc'), /were yours/);
    assert.deepEqual((await C.run()).changed, []);
    // An update brings new files, and that is no surprise.
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ sourceCommit: 'a'.repeat(40) })); fs.writeFileSync(path.join(root, 'src', 'a', 'x.ts'), 'new version'); assert.deepEqual((await C.run()).changed, []);
    // What went away is told too.
    fs.rmSync(path.join(core.paths.root, 'home-keys.json')); assert.match((await C.run()).changed[0].name, /Not there any more: The keys for searches/);
    await C.command('off', 'home:pc'); const at = C.view().report.at; t += 48 * 3_600_000; await C.tick(); assert.equal(C.view().report.at, at);
  } finally { await rig.close(); }
});

test('only the owner is told, in private, and saying that it is fine needs the PIN', async () => {
  const rig = await makeRig(), { core } = rig, H = core.parts.home, C = core.parts.selfCheck;
  try {
    const ask = (over: any) => H.command('check', '', { person: core.people.get('owner'), space: 'home:pc', solo: true, encrypted: true, wait: true, say: async () => {}, ...over });
    assert.match(await ask({}), /not checked myself yet/); assert.match(await ask({ space: 'matrix:!room:x', solo: false }), /private/);
    const sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person; assert.match(await ask({ person: core.people.get(sam.id) }), /Only the owner/);
    // Told in a chat only while the owner is alone there.
    const said: string[] = []; let alone = true; core.parts.channels.private = async () => alone; core.parts.channels.speak = async (_: string, t: string) => { said.push(t); return true; };
    C.root = tmpDir('own-files-2'); fs.mkdirSync(path.join(C.root, 'src')); let t = new Date(2027, 0, 5, 9).getTime(); C.now = () => t; C.set({ space: 'matrix:!own:x' });
    await C.tick(); said.length = 0; (await core.people.accept(core.people.invite({ name: 'Kim' }).code)).person; t += 86_400_000; await C.tick(); assert.equal(said.length, 1); assert.match(said[0], /New: Kim, who may use Atlas/); await C.tick(); assert.equal(said.length, 1);
    alone = false; (await core.people.accept(core.people.invite({ name: 'Lee' }).code)).person; t += 86_400_000; await C.tick(); assert.equal(said.length, 1);
    const call = async (p: string, body: unknown) => (await fetch(core.url + p, { method: 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).status;
    assert.equal(await call('/api/safety/pin', { pin: '835264' }), 200);
    for (const text of ['.check fine', '.check off', '.check here']) assert.equal(await call('/api/home/say', { text }), 423, text);
    assert.equal(await call('/api/home/say', { text: '.check' }), 200); assert.equal(await call('/api/self-check/fine', { all: true }), 423); assert.equal(await call('/api/self-check', { on: false }), 423);
  } finally { await rig.close(); }
});
