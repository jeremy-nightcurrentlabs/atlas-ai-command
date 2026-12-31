// The notes of a project: the screen names the file that Atlas really reads, says when a part of it is not read, and saves it like any file.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { MOST_NOTES, NOTES as READ, briefOf } from '../src/core/brief.ts';
import { MOST, NEW, NOTES, notesFile, notesSay } from '../src/ui/ws-notes.js';

const bench = async (write = true) => { const rig = await makeRig({ delay: 5 }), dir = tmpDir('notes'); return { rig, dir, ws: rig.core.workspaces, w: rig.core.workspaces.add(dir, write, 'shop'), put: (f: string, t: string) => fs.writeFileSync(path.join(dir, f), t), gone: (f: string) => fs.rmSync(path.join(dir, f)) }; };

test('the screen names the file that the model is given, and knows the same length', async () => {
  assert.deepEqual(NOTES, READ); assert.equal(MOST, MOST_NOTES); assert.ok(READ.includes(NEW));
  const b = await bench();
  try {
    const file = () => notesFile(b.ws.tree(b.w.id, '').entries), told = () => /The project's notes, from (\S+)\./.exec(briefOf(b.ws, b.w.id))?.[1] ?? '';
    assert.deepEqual([file(), told()], ['', '']);
    fs.mkdirSync(path.join(b.dir, 'AGENTS.md')); assert.equal(file(), '', 'a folder with that name is no file'); fs.rmdirSync(path.join(b.dir, 'AGENTS.md'));
    for (const f of ['CLAUDE.md', 'ATLAS.md', 'AGENTS.md']) { b.put(f, `From ${f}`); assert.deepEqual([file(), told()], [f, f]); }
    b.gone('AGENTS.md'); b.put('agents.md', 'small'); assert.deepEqual([file(), told()], ['agents.md', 'AGENTS.md'], 'small letters count too');
    // At the edge, with both kinds of line ends, the screen warns exactly when something is left out.
    for (const crlf of [false, true]) for (const n of [MOST - 1, MOST, MOST + 1]) {
      const end = crlf ? '\r\n' : '\n', disk = `a${end}${'b'.repeat(n - 1 - end.length)}`; assert.equal(disk.length, n);
      b.put('agents.md', `${disk}${end}`);
      const say = notesSay({ path: 'agents.md', used: 'agents.md', text: `${disk}${end}`.replace(/\r\n/g, '\n'), write: true, crlf })!;
      assert.equal(say.kind === 'long', /There is more in/.test(briefOf(b.ws, b.w.id)), `${n} ${crlf}`); assert.equal(say.kind === 'long', n > MOST);
    }
  } finally { await b.rig.close(); }
});

test('what is said over a file for notes, and nothing over any other file', () => {
  const say = (path: string, text = 'x', write = true, used = 'AGENTS.md') => notesSay({ path, used, text, write });
  assert.equal(say('README.md'), null); assert.equal(say('docs/AGENTS.md'), null, 'only the one in the top folder is read'); assert.equal(say('ATLAS.md', 'x', true, ''), null);
  assert.match(say('AGENTS.md')!.words, /reads these notes before every task in this project\. Change or delete/); assert.doesNotMatch(say('AGENTS.md', 'x', false)!.words, /Change/);
  assert.match(say('CLAUDE.md')!.words, /does not read this file before a task\. It reads AGENTS\.md/);
  assert.equal(say('AGENTS.md', ' \n')!.kind, 'empty'); assert.match(say('AGENTS.md', '')!.words, /For example:/); assert.doesNotMatch(say('AGENTS.md', '', false)!.words, /Write/);
  assert.match(say('AGENTS.md', 'x'.repeat(8214))!.more!, /8,214 letters, and Atlas reads at most the first 6,000/);
});

test('notes are begun and saved the safe way: a copy is kept, a newer version is not written over, look only stays look only, and the door has none of it', async () => {
  const b = await bench(), { core } = b.rig;
  const call = async (method: string, at: string, body?: unknown) => { const r = await fetch(`${core.url}/api/workspaces/${b.w.id}/${at}`, { method, headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() as any }; };
  try {
    const made = await call('POST', 'file', { path: NEW, text: '', create: true }); assert.equal(made.status, 200);
    assert.doesNotMatch(briefOf(b.ws, b.w.id), /project_notes/, 'an empty file tells nothing');
    const first = await call('POST', 'file', { path: NEW, text: 'All prices are in dollars.', expectChangedAt: made.body.changedAt }); assert.equal(first.status, 200); assert.ok(first.body.kept);
    assert.match(briefOf(b.ws, b.w.id), /All prices are in dollars\./, 'the very next task has it');
    b.put(NEW, 'Written by something else.'); fs.utimesSync(path.join(b.dir, NEW), 1, 1);
    assert.equal((await call('POST', 'file', { path: NEW, text: 'mine', expectChangedAt: first.body.changedAt })).status, 409);
    core.workspaces.update(b.w.id, { write: false });
    assert.equal((await call('POST', 'file', { path: NEW, text: 'mine' })).status, 403); assert.equal(fs.readFileSync(path.join(b.dir, NEW), 'utf8'), 'Written by something else.');
    // An invited person, signed in at the door, finds neither the file nor a way to write it.
    core.workspaces.update(b.w.id, { write: true }); core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
    const set = await fetch(core.url + '/api/door', { method: 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ mode: 'tailscale', port: await freePort() }) }), link = (await set.json() as any).link.replace(/\/$/, '');
    const invited = await fetch(core.url + '/api/people/invite', { method: 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Maya' }) }), { code } = await invited.json() as any;
    const join = await fetch(link + '/api/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, device: 'phone' }) }), key = { Authorization: 'Bearer ' + (await join.json() as any).key }; assert.equal(join.status, 200);
    assert.equal((await fetch(link + '/api/me', { headers: key })).status, 200, 'signed in');
    for (const method of ['GET', 'POST']) { const r = await fetch(`${link}/api/workspaces/${b.w.id}/file${method === 'GET' ? `?path=${NEW}` : ''}`, { method, headers: { ...key, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: JSON.stringify({ path: NEW, text: 'theirs' }) } : {}) }); assert.equal(r.status, 404); }
    assert.equal(fs.readFileSync(path.join(b.dir, NEW), 'utf8'), 'Written by something else.');
  } finally { await b.rig.close(); }
});
