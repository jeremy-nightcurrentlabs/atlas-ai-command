// The owner's conversations: what is kept and what never is, the limit, deleting, the off switch, and files that cannot be read.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { dataContentsProblem } from '../src/core/startup.ts';
import { nameFrom, Talks, withoutPrivate } from '../src/core/talks.ts';
import { finished, makeRig, tmpDir, until, type Rig } from './helpers.ts';

const you = (text: string, more = {}) => ({ role: 'you', text, ...more });
const atlas = (text: string, more = {}) => ({ role: 'atlas', text, state: 'done', ...more });
const desk = (o: { on?: () => boolean; most?: number; mostBytes?: number; dir?: string } = {}) => {
  const dir = o.dir ?? path.join(tmpDir('talks'), 'conversations');
  let at = 1000;
  return { dir, talks: new Talks({ dir, on: o.on ?? (() => true), now: () => ++at, most: o.most, mostBytes: o.mostBytes }) };
};
const call = async (rig: Rig, method: string, p: string, body?: unknown, ticket = '') => {
  const r = await fetch(rig.core.url + p, {
    method,
    headers: {
      Authorization: 'Bearer ' + rig.core.token,
      'Content-Type': 'application/json',
      ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { s: r.status, j: (await r.json()) as any };
};
const files = (dir: string) => fs.readdirSync(dir).filter((n) => /^[\da-f]{12}\.json$/.test(n));

test('a conversation is written with a version, found by name and words, renamed, and there again after a restart', async () => {
  const { dir, talks } = desk();
  const a = talks.newId();
  const b = talks.newId();
  assert.ok(talks.put(a, 'try', [you('How does a heat pump work?'), atlas('It moves warmth.')]));
  assert.ok(talks.put(b, 'try', [you('A poem about otters')]));
  assert.ok(talks.put(b, 'try', [atlas('Otters float.')], { from: 1 }));
  const raw = JSON.parse(fs.readFileSync(path.join(dir, `${a}.json`), 'utf8'));
  assert.equal(raw.version, 1);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, `${a}.json`)).mode & 0o077, 0);
  talks.rename(a, '  Heating   at home ');
  const next = desk({ dir }).talks;
  assert.deepEqual(new Set((await next.list('try')).map((t) => t.name)), new Set(['Heating at home', 'A poem about otters']));
  assert.deepEqual((await next.list('home')).length, 0);
  assert.equal((await next.list('try', { find: 'WARMTH' }))[0].id, a);
  assert.match((await next.list('try', { find: 'warmth' }))[0].hit!, /moves warmth/);
  assert.equal(next.current('try'), b);
  next.put(a, 'try', [you('And in winter?')]);
  assert.equal(next.get(a).name, 'Heating at home');
  assert.equal(next.get(a).turns.length, 3);
  assert.throws(() => next.put(a, 'home', [you('x')]), /another screen/);
  assert.throws(() => next.put(a, 'try', [you('x')], { from: 9 }), /whole conversation/);
  assert.throws(() => next.get('../../atlas'), /not there/);
  assert.match(nameFrom([{ role: 'you', text: 'word '.repeat(60) }]), /^(?:word ?){10,16}\.\.\.$/);
});

test('texts of files, pictures and what is private are not written', () => {
  const { dir, talks } = desk();
  const id = talks.newId();
  talks.put(id, 'try', [
    you('My password is hunter2zebra, write to bob@home.org', {
      files: ['letter.txt'],
      file: 'WALRUS',
      shots: ['data:image/png;base64,WALRUS'],
      lost: 1,
      content: 'WALRUS',
    }),
    atlas('Fine.', { pictures: ['job-1', '../x'], error: '', fileText: 'WALRUS', sent: 'WALRUS' }),
  ]);
  const raw = fs.readFileSync(path.join(dir, `${id}.json`), 'utf8');
  assert.doesNotMatch(raw, /hunter2zebra|bob@home|WALRUS/);
  assert.deepEqual(talks.get(id).turns[0].files, ['letter.txt']);
  assert.deepEqual(talks.get(id).turns[1].pictures, ['job-1']);
  talks.rename(id, 'password is hunter2zebra');
  assert.doesNotMatch(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'), /hunter2zebra/);
  const key = `-----BEGIN PRIVATE KEY-----\n${'abc\n'.repeat(3000)}-----END PRIVATE KEY-----`;
  assert.equal(withoutPrivate(`a\n${key}\nb`), 'a\n[hidden]\nb');
  const long = 'The quick brown fox.\n'.repeat(5000);
  assert.equal(withoutPrivate(long), long);
  for (const s of ['\n', ' ', '\n ', 'a']) {
    const t = Date.now();
    withoutPrivate(s.repeat(200_000));
    assert.ok(Date.now() - t < 5000, JSON.stringify(s));
  }
});

test('only beyond the limit the oldest go, and never one that is open', () => {
  const { talks } = desk({ most: 3 });
  const ids = Array.from({ length: 5 }, () => talks.newId());
  talks.put(ids[0], 'home', [you('open at home')]);
  for (const id of ids.slice(1, 3)) talks.put(id, 'try', [you('x')]);
  assert.equal(talks.count(), 3);
  for (const id of ids.slice(3)) talks.put(id, 'try', [you('x')]);
  assert.equal(talks.count(), 3);
  assert.equal(talks.get(ids[0]).name, 'open at home');
  assert.throws(() => talks.get(ids[1]), /not there/);
  const small = desk({ mostBytes: 3000 }).talks;
  for (let i = 0; i < 5; i++) small.put(small.newId(), 'try', [you('otter '.repeat(170))]);
  assert.equal(small.count(), 2);
});

test('deleting, taking it back, and deleting all', () => {
  const { dir, talks } = desk();
  const id = talks.newId();
  const told: unknown[] = [];
  talks.onGone((x) => told.push(x));
  talks.put(id, 'try', [you('Otters')]);
  talks.remove(id);
  assert.deepEqual(files(dir), []);
  assert.equal(talks.current('try'), '');
  assert.equal(talks.restore(id), true);
  assert.equal(talks.get(id).turns[0].text, 'Otters');
  assert.throws(() => talks.restore(id), /cannot be undone/);
  talks.remove(id);
  talks.put(talks.newId(), 'home', [you('x')]);
  assert.equal(talks.clear(), 1);
  assert.ok(!fs.existsSync(dir));
  assert.throws(() => talks.restore(id), /cannot be undone/, 'all means all');
  assert.deepEqual(told, [[id], [id], 'all']);
});

test('a broken file and one of a later version are left alone, and the others work', async () => {
  const first = desk();
  const ids = [1, 2, 3].map(() => first.talks.newId());
  for (const id of ids) first.talks.put(id, 'try', [you('hello ' + id)]);
  const at = (i: number) => path.join(first.dir, `${ids[i]}.json`);
  fs.writeFileSync(at(0), '{"version":1,"id":');
  const later = fs.readFileSync(at(1), 'utf8').replace('"version":1', '"version":2');
  fs.writeFileSync(at(1), later);
  fs.writeFileSync(path.join(first.dir, 'current.json'), 'not json');
  const { talks } = desk({ dir: first.dir });
  assert.deepEqual(
    (await talks.list('try')).map((t) => t.id),
    [ids[2]],
  );
  assert.equal(talks.unreadable(), 2);
  assert.equal(talks.current('try'), '');
  assert.throws(() => talks.put(ids[1], 'try', [you('x')], { from: 0 }), /left as it is/);
  assert.equal(fs.readFileSync(at(1), 'utf8'), later);
  assert.equal(talks.clear(), 3);
});

test('Try it: the answer is added by the core, the PIN guards deleting, other people are not kept, and off means off', async () => {
  const rig = await makeRig();
  const { core } = rig;
  const dir = path.join(core.paths.spaces, 'conversations');
  try {
    const id = 'a1b2c3d4e5f6';
    const ask = async (userId?: string) =>
      (
        await call(rig, 'POST', '/api/chat', {
          brainId: rig.text2,
          messages: [{ role: 'user', content: 'Otters?' }],
          ...(userId ? { userId } : {}),
        })
      ).j.id as string;
    const job = await ask();
    assert.equal(
      (await call(rig, 'PUT', `/api/talks/${id}`, { place: 'try', from: 0, turns: [you('Otters?'), atlas('', { job, state: 'running' })] }))
        .j.kept,
      true,
    );
    if (core.jobs.live.has(job)) await finished(core, job);
    await until(async () => (await call(rig, 'GET', '/api/talks/now?place=try')).j.talk.turns[1].state === 'done');
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8')).turns[1].text, /w1/);
    // Somebody who was invited.
    const sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
    const theirs = core.jobs.submitText({ userId: sam.id, brainId: rig.text2, messages: [{ role: 'user', content: 'Walrus?' }] });
    await finished(core, theirs.id);
    assert.equal(files(dir).length, 1);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, files(dir)[0]), 'utf8'), /Walrus/);
    assert.equal((await call(rig, 'GET', '/api/talks?place=ws:nowhere')).s, 400);
    assert.equal((await call(rig, 'PUT', `/api/talks/${id}`, { place: 'home', from: 0, turns: [you('x')] })).s, 400);
    // An earlier Atlas that looks at the top of this folder finds nothing it does not know.
    assert.ok(!/conversations/.test(dataContentsProblem(rig.dir) ?? ''));
    // The PIN, as for the neighbours.
    core.safety.setPin('7391');
    for (const [m, p, b] of [
      ['DELETE', `/api/talks/${id}`],
      ['PATCH', `/api/talks/${id}`, { name: 'x' }],
      ['POST', '/api/talks/delete-all', {}],
      ['POST', '/api/talks/keep', { on: false }],
    ] as const)
      assert.equal((await call(rig, m, p, b)).s, 423, p);
    const { ticket } = (await call(rig, 'POST', '/api/safety/unlock', { pin: '7391' })).j;
    assert.equal((await call(rig, 'POST', '/api/talks/keep', { on: false }, ticket)).j.count, 1);
    assert.equal((await call(rig, 'PUT', '/api/talks/a1b2c3d4e5f7', { place: 'try', from: 0, turns: [you('Secretly')] })).j.kept, false);
    await call(rig, 'POST', '/api/home/say', { text: 'Secretly at home' }, ticket);
    await until(async () => (await call(rig, 'GET', '/api/home')).j.talk.length >= 2);
    assert.deepEqual(files(dir), [`${id}.json`], 'what was there stays until the owner says so');
    assert.equal((await call(rig, 'POST', '/api/talks/delete-all', {}, ticket)).j.deleted, 1);
    assert.ok(!fs.existsSync(dir));
    assert.equal(core.parts.talks.on(), false);
  } finally {
    await rig.close();
  }
});

test('Home: it opens where it was left, goes on with what was said, and an earlier one comes back', async () => {
  const rig = await makeRig();
  let again: Rig | undefined;
  const home = async (r: Rig) => (await call(r, 'GET', '/api/home')).j;
  const answers = (r: Rig, seen: string[]) => {
    r.core.store.setSetting('channels.defaultBrain', r.text2);
    r.core.brains.get(r.text2)!.chat = async (req, ctx) => {
      seen.push(JSON.stringify(req.messages.slice(1)));
      ctx.onDelta?.('The otter is called Zorro.');
      return { tokensIn: 1, tokensOut: 1, finish: 'stop' } as any;
    };
  };
  try {
    answers(rig, []);
    await call(rig, 'POST', '/api/home/say', { text: 'What is the otter called?' });
    await until(async () => (await home(rig)).talk.length === 2);
    const first = (await home(rig)).conversation;
    await rig.close();
    again = await makeRig({ dir: rig.dir });
    const seen: string[] = [];
    answers(again, seen);
    assert.deepEqual(
      (await home(again)).talk.map((t: any) => t.text),
      ['What is the otter called?', 'The otter is called Zorro.'],
    );
    await call(again, 'POST', '/api/home/say', { text: 'Is it a good name?' });
    await until(async () => (await home(again!)).talk.length === 4);
    assert.match(seen[0], /Zorro/, 'the model knows what was said before');
    await call(again, 'POST', '/api/home/clear', {});
    assert.equal((await home(again)).talk.length, 0);
    await call(again, 'POST', '/api/home/say', { text: 'Good morning' });
    await until(async () => (await home(again!)).talk.length === 2);
    assert.doesNotMatch(seen[1], /Zorro/);
    assert.equal((await call(again, 'GET', '/api/talks?place=home')).j.list.length, 2);
    // Taken back: one conversation again.
    await call(again, 'POST', '/api/home/clear/undo', {});
    assert.equal((await call(again, 'GET', '/api/talks?place=home')).j.list.length, 1);
    assert.equal(again.core.parts.talks.get(first).turns.length, 6);
    await call(again, 'POST', '/api/home/clear', {});
    assert.equal((await call(again, 'POST', '/api/home/go-on', { id: first })).s, 200);
    assert.equal((await home(again)).talk.length, 6);
    // Deleted: also from the screen.
    await call(again, 'DELETE', `/api/talks/${first}`);
    await until(async () => (await home(again!)).talk.length === 0);
    await call(again, 'POST', `/api/talks/${first}/undo`, {});
    assert.equal((await call(again, 'GET', '/api/talks?place=home')).j.list.length, 1);
  } finally {
    await (again ?? rig).close();
  }
});

test('after a restart Atlas still asks where words of strangers were read, and a workspace has its own conversation', async () => {
  const rig = await makeRig();
  let again: Rig | undefined;
  try {
    const { talks } = rig.core.parts;
    const id = talks.newId();
    talks.put(id, 'home', [you('Look it up'), atlas('Done.')], { outside: 'read' });
    const folder = tmpDir('talks-ws');
    const w = (await call(rig, 'POST', '/api/workspaces', { path: folder, name: 'P', write: true })).j;
    assert.equal(
      (
        await call(rig, 'PUT', '/api/talks/0123456789ab', {
          place: `ws:${w.id}`,
          from: 0,
          turns: [you('Make it blue'), atlas('Done.', { job: 'gone', changed: [{ path: 'a.css', change: 'changed' }] })],
        })
      ).j.kept,
      true,
    );
    fs.writeFileSync(path.join(folder, 'b.css'), 'new');
    rig.core.answers.wrote('made-it', w.id, { path: 'b.css', created: true });
    await call(rig, 'PUT', '/api/talks/0123456789ab', {
      place: `ws:${w.id}`,
      from: 2,
      turns: [you('And another'), atlas('Made.', { job: 'made-it', changed: [{ path: 'b.css', change: 'made' }] })],
    });
    await rig.close();
    again = await makeRig({ dir: rig.dir });
    const heard: unknown[] = [];
    const jobs = again.core.jobs as any;
    const real = jobs.submitText.bind(jobs);
    jobs.submitText = (a: any) => {
      heard.push(a.heard);
      return real(a);
    };
    again.core.store.setSetting('channels.defaultBrain', again.text2);
    await call(again, 'POST', '/api/home/say', { text: 'And now?' });
    await until(() => heard.length > 0);
    assert.deepEqual(heard, ['earlier']);
    const { talk } = (await call(again, 'GET', `/api/talks/now?place=ws:${w.id}`)).j;
    assert.equal(talk.turns[0].text, 'Make it blue');
    assert.equal(talk.turns[1].canUndo, false, 'nothing to undo is known of it any more');
    assert.equal(talk.turns[3].canUndo, true, 'this one can still be undone');
    assert.deepEqual((await call(again, 'POST', `/api/workspaces/${w.id}/undo-answer`, { answer: 'made-it' })).j.undone, ['b.css']);
  } finally {
    await (again ?? rig).close();
  }
});

test('a second window on a conversation cuts nothing off, and a deleted one does not come back until it is undone', () => {
  const { talks } = desk();
  const id = talks.newId();
  talks.put(id, 'try', [you('One'), atlas('1')], { from: 0, had: 0 });
  talks.put(id, 'try', [you('Two'), atlas('2')], { from: 2, had: 2 });
  const status = (n: number) => (e: any) => e.status === n;
  assert.throws(() => talks.put(id, 'try', [you('Other'), atlas('o')], { from: 2, had: 2 }), status(409));
  assert.throws(() => talks.put(id, 'try', [you('Other')], { from: 0, had: 2 }), status(409));
  assert.equal(talks.get(id).turns.length, 4);
  talks.remove(id);
  for (const had of [0, 4]) assert.throws(() => talks.put(id, 'try', [you('One')], { from: 0, had }), status(410));
  assert.equal(talks.count(), 0);
  talks.restore(id);
  assert.ok(talks.put(id, 'try', [you('Three')], { from: 4, had: 4 }));
  talks.clear();
  assert.throws(() => talks.put(id, 'try', [you('One')], { from: 0, had: 5 }), status(410));
});

test('the mark that words of strangers came in is kept, and only ever grows', async () => {
  const { talks } = desk();
  const id = talks.newId();
  talks.put(id, 'try', [you('a')], { outside: 'given' });
  talks.put(id, 'try', [you('b')], { outside: 'read' });
  talks.put(id, 'try', [you('c')], { outside: '' });
  talks.mark(id, '');
  assert.equal(talks.outside(id), 'given');
  const rig = await makeRig();
  try {
    const { jobs, tools, workspaces, parts } = rig.core;
    const asked: any[] = [];
    const real = jobs.submitText.bind(jobs);
    jobs.submitText = (a: any) => {
      asked.push(a);
      return real(a);
    };
    const heard: string[] = [];
    const hear = tools.heard.bind(tools);
    tools.heard = (job: string, given?: boolean) => {
      heard.push(given === false ? 'earlier' : 'given');
      hear(job, given);
    };
    const chat = async (body: any) => {
      const r = await call(rig, 'POST', '/api/chat', { brainId: rig.text2, ...body });
      if (rig.core.jobs.live.has(r.j.id)) await finished(rig.core, r.j.id);
      return r.j.id as string;
    };
    await chat({ messages: [{ role: 'user', content: 'x' }] });
    assert.deepEqual(heard, []);
    await chat({ messages: [{ role: 'user', content: 'x', theirs: true }] });
    assert.deepEqual(heard, ['given']);
    await chat({ messages: [{ role: 'user', content: 'x', theirs: 'no' }, { role: 'assistant', content: 'y', theirs: true }, { role: 'user', content: 'z' }], heard: true });
    assert.deepEqual(heard, ['given', 'earlier']);
    assert.deepEqual(asked.at(-1).messages.map((m: any) => m.theirs), [undefined, undefined, undefined]);
    // The core marks by itself what it knows, also when the window says nothing.
    const job = asked.length && (jobs.recent()[0].id as string);
    assert.equal(jobs.get(job as string)!.heard, true);
    await call(rig, 'PUT', '/api/talks/0123456789ab', { place: 'try', from: 0, had: 0, turns: [you('x'), atlas('y', { job })] });
    assert.equal((await call(rig, 'GET', '/api/talks/now?place=try')).j.talk.outside, 'read');
    // Work in steps in a workspace follows the conversation that is open there.
    const w = workspaces.add(tmpDir('talks-steps'), true);
    await call(rig, 'PUT', '/api/talks/0123456789ac', { place: `ws:${w.id}`, from: 0, had: 0, outside: 'read', turns: [you('x'), atlas('y')] });
    assert.equal(parts.talks.outside('0123456789ac'), 'read');
    const flow = await call(rig, 'POST', '/api/flows', { kind: 'explain', workspaceId: w.id, brainId: rig.text2 });
    assert.equal(flow.s, 200, JSON.stringify(flow.j));
    await until(() => asked.some((a) => a.flowId));
    assert.equal(asked.find((a) => a.flowId).heard, 'earlier');
  } finally {
    await rig.close();
  }
});

test('two windows: each keeps its own turns, and a window that missed a deletion clears itself', async () => {
  const g = globalThis as any;
  const was = { document: g.document, fetch: g.fetch, window: g.window };
  const node = () => ({ setAttribute() {}, append() {}, addEventListener() {}, style: {}, classList: { add() {} }, dataset: {} });
  const rig = await makeRig();
  try {
    g.document = { ...node(), head: { append() {} }, documentElement: node(), createElement: node, createElementNS: node, querySelector: () => null };
    g.window = { addEventListener() {}, atlasKeep: { get: () => null, set() {} } };
    const { keeper, outsideOf } = await import('../src/ui/talks.js');
    g.fetch = (p: string, o: any) => was.fetch(rig.core.url + p, { ...o, headers: { ...o.headers, Authorization: 'Bearer ' + rig.core.token } });
    const talks = rig.core.parts.talks;
    const windowOf = () => {
      const w: any = { turns: [], cleared: 0 };
      w.keeper = keeper({
        place: 'try',
        turns: () => w.turns,
        begun: () => true,
        rows: (t: any) => [you(t.q), atlas(t.a)],
        gone() {
          w.cleared++;
          w.turns = [];
          w.keeper.save();
        },
      });
      return w;
    };
    const texts = (id: string) => talks.get(id).turns.map((t: any) => t.text);
    const a = windowOf();
    const b = windowOf();
    a.turns = [{ q: 'One', a: '1' }];
    a.keeper.save();
    await until(() => talks.count() === 1);
    const id = a.keeper.id();
    b.turns = [{ q: 'One', a: '1', outside: 'read' }];
    b.keeper.opened(id, b.turns);
    a.turns = [...a.turns, { q: 'Two', a: '2' }];
    a.keeper.save();
    await until(() => talks.get(id).turns.length === 4);
    b.turns = [...b.turns, { q: 'Other', a: 'o' }];
    b.keeper.save();
    await until(() => talks.count() === 2);
    assert.deepEqual(texts(id), ['One', '1', 'Two', '2']);
    assert.notEqual(b.keeper.id(), id);
    assert.deepEqual(texts(b.keeper.id()), ['One', '1', 'Other', 'o']);
    assert.equal(talks.outside(b.keeper.id()), 'read');
    // No message of the deletion reaches window a.
    talks.remove(id);
    a.turns = [...a.turns, { q: 'Three', a: '3' }];
    a.keeper.save();
    await until(() => a.cleared === 1);
    assert.equal(talks.count(), 1);
    talks.restore(id);
    assert.deepEqual(texts(id), ['One', '1', 'Two', '2']);
    assert.equal(outsideOf([{ outside: 'read' }, { outside: 'given' }, {}]), 'given');
    assert.equal(outsideOf([{}]), '');
  } finally {
    Object.assign(g, was);
    await rig.close();
  }
});
