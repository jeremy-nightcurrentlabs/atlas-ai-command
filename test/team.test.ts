// The team of a workspace: which model does which part, and that nothing reaches a model on the internet without the owner's yes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, finished, until, sleep, textCfg, tmpDir } from './helpers.ts';
const BENCH_SPACE = 'benchmark';      // of an earlier version of Atlas

type Say = { text?: string; call?: { name: string; args: object }; status?: number };
/** A stand-in for a model on the internet: an Ollama whose model is one it passes on to its cloud. It keeps all it was ever sent. */
async function cloud(answer: (body: any, n: number) => Say | Promise<Say> = () => ({ text: 'Look at line 3.\nRESULT: GOOD' })) {
  const got: any[] = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url !== '/api/chat') { res.end('{}'); return; }
    got.push(JSON.parse(body));
    const a = await answer(got.at(-1), got.length);
    if (a.status) { res.writeHead(a.status); res.end('{}'); return; }
    res.end(JSON.stringify({ message: { content: a.text ?? '', ...(a.call ? { tool_calls: [{ function: { name: a.call.name, arguments: a.call.args } }] } : {}) }, done: true, done_reason: 'stop' }) + '\n');
  });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', () => r()); });
  return { got, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

async function bench(answer?: Parameters<typeof cloud>[0]) {
  const far = await cloud(answer), rig = await makeRig({ delay: 5 }), { core } = rig, dir = fs.realpathSync(tmpDir('team'));
  core.tools.unregister('try_page');
  core.safety.set({ reach: 'internet' });
  const main = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '5', '--words', '10']), ctx: 32_768 } }).row.id;
  const big = core.brains.add({ name: 'Big', kind: 'ollama', config: { url: far.url, model: 'big:cloud' } }).row.id;
  fs.writeFileSync(path.join(dir, 'a.js'), 'const a = 1;\n'); fs.writeFileSync(path.join(dir, '.env'), 'KEY=very-secret\n');
  const ws = core.workspaces.add(dir, true).id, { team } = core.parts;
  const send = async (method: string, body?: object, ticket?: string, id = ws) => { const r = await fetch(`${core.url}/api/team/${id}`, { method, headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json', ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const set = async (body: object) => { const r = await send('PUT', body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const asked: any[] = []; let reply: ((q: any) => boolean | null | void) | null = null;
  core.tools.on('ask', (id: string) => { const q = core.tools.approvals().find(x => x.id === id)!; if (q.tool === 'use_online_model') asked.push(q); const r = q.tool === 'use_online_model' ? reply?.(q) : true; if (typeof r === 'boolean') setImmediate(() => { core.tools.answer(id, r, false, false, true); }); });
  const ask = (content: string, more: object = {}) => core.jobs.submitText({ brainId: main, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace', ...more });
  const ctx = (more: object = {}): any => ({ userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: ws, ...more });
  return { far, rig, core, dir, ws, main, big, team, send, set, asked, ask, ctx, answers: (f: typeof reply) => { reply = f; }, close: async () => { await rig.close(); far.close(); } };
}
const heard = (j: any) => j.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content).join('\n');
const expert = (question = 'why does this fail every time', files?: string[]) => `use ask_expert ${JSON.stringify({ question, files })}`;
let files = 0;
/** A new file of code each time, so that there is something to check. */
const write = () => `use write_file {"path":"w${files++}.js","content":"1"}`;

test('the choices are kept for each workspace, what does not fit is refused, and a removed model is no choice any more', async () => {
  const b = await bench();
  try {
    const first = await b.send('GET');
    assert.deepEqual(first.body.team, { plan: '', build: '', check: '', expert: '', online: 'ask' });
    assert.deepEqual(first.body.choices.find((c: any) => c.id === b.big), { id: b.big, name: 'Big', online: true, company: 'Ollama' });
    assert.deepEqual(first.body.choices.find((c: any) => c.id === b.main), { id: b.main, name: 'Coder', online: false, company: '' });
    assert.ok(!first.body.choices.some((c: any) => c.id === b.rig.pic), 'a picture model does no part');
    assert.equal((await b.set({ check: b.big, plan: b.rig.text2 })).team.check, b.big);
    assert.equal(b.team.brainFor('plan', b.ws, b.main), b.rig.text2); assert.equal(b.team.brainFor('build', b.ws, b.main), b.main); assert.equal(b.team.brainFor('build', b.ws, 'auto'), 'auto');
    const other = b.core.workspaces.add(fs.realpathSync(tmpDir('team-other')), true).id;
    assert.equal(b.team.get(other).check, '');
    for (const bad of [{ check: 'nope' }, { check: b.rig.pic }, { check: 5 }, { online: 'maybe' }, { online: true }, []]) assert.equal((await b.send('PUT', bad)).status, 400, JSON.stringify(bad));
    assert.equal((await b.send('GET', undefined, undefined, 'ffffffffffff')).status, 404); assert.equal((await b.send('PUT', { online: 'never' }, undefined, '__proto__')).status, 404);
    // Never: the online model steps back at once, one on this PC does not.
    await b.set({ online: 'never' }); assert.equal(b.team.brainFor('check', b.ws, b.main), b.main); assert.equal(b.team.brainFor('plan', b.ws, b.main), b.rig.text2);
    await b.set({ online: 'ask' }); b.core.brains.remove(b.big);
    assert.equal(b.team.brainFor('check', b.ws, b.main), b.main); assert.equal((await b.send('GET')).body.team.check, ''); assert.equal(await b.team.allowed(b.ws, b.big, b.ctx()), false);
    // A damaged setting never means "always".
    b.core.store.setSetting('team.workspaces', { [b.ws]: { online: 'ALWAYS', check: { x: 1 } } }); assert.deepEqual(b.team.get(b.ws), { plan: '', build: '', check: '', expert: '', online: 'ask' });
  } finally { await b.close(); }
});

test('"always" needs the PIN, and so does every change while it holds; the record says it without more', async () => {
  const b = await bench();
  try {
    const { ticket } = b.core.safety.setPin('4826');
    assert.equal((await b.send('PUT', { online: 'always' })).status, 423); assert.equal(b.team.get(b.ws).online, 'ask');
    assert.equal((await b.send('PUT', { check: b.big })).status, 200, 'with "ask" the question comes each time');
    assert.equal((await b.send('PUT', { online: 'always' }, ticket)).status, 200); b.core.safety.lock();
    assert.equal((await b.send('PUT', { expert: b.big })).status, 423); assert.equal(b.team.get(b.ws).expert, '');
    const log = b.core.store.all<any>('SELECT what FROM change_log').map((r: any) => r.what); assert.ok(log.some((w: string) => /Online models in the project ".*": always allowed/.test(w)), JSON.stringify(log));
    assert.equal((await fetch(`${b.core.url}/api/team/${b.ws}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"online":"always"}' })).status, 401, 'no key, no change');
  } finally { await b.close(); }
});

test('ask: the question names the model, the company and what is sent, a yes covers this one answer, and the helper says who did it', async () => {
  const b = await bench();
  try {
    await b.set({ check: b.big, expert: b.big }); b.answers(() => { assert.equal(b.far.got.length, 0, 'nothing is sent before the yes'); return true; });
    const done = await finished(b.core, b.ask(`${expert('why does this fail every time', ['a.js'])} then ${write()}`, { check: true }).id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(b.asked.length, 1, 'one yes for the expert and the checker');
    const q = b.asked[0]; assert.match(q.summary, /"Big".*files of the project ".*", such as its code and README, are sent to Ollama over the internet/); assert.match(q.detail, /why does this fail[\s\S]*a\.js/);
    assert.deepEqual(q.scopes, []); assert.equal(q.canTrust, false); assert.equal(q.canJob, false); assert.equal(q.jobId, done.id);
    assert.match(heard(done), /The expert answers\.[\s\S]*Look at line 3/); assert.match(JSON.stringify(b.far.got[0]), /const a = 1/); assert.equal(b.far.got[0].tools, undefined);
    assert.deepEqual(done.helpers.map((h: any) => [h.role, h.model, h.online]), [['looker', 'Big', true], ['checker', 'Big', true]]);
    // The yes ended with the answer.
    const n = b.far.got.length; b.answers(() => false);
    const next = await finished(b.core, b.ask(write(), { check: true }).id);
    assert.equal(b.asked.length, 2); assert.equal(b.far.got.length, n, 'a no sends nothing'); assert.equal(next.result, 'ok');
    assert.deepEqual(next.helpers.map((h: any) => [h.role, h.model, h.online, h.found]), [['checker', 'Coder', false, 'good']]);
    assert.ok(next.notes.some((x: string) => /"Big" was not used because you did not agree to it, so that part was done without it/.test(x)), JSON.stringify(next.notes));
  } finally { await b.close(); }
});

test('a no holds for the whole answer, also when the question to the expert is another one', async () => {
  const b = await bench();
  try {
    await b.set({ check: b.big, expert: b.big }); b.answers(() => false);
    const done = await finished(b.core, b.ask(`${expert('the first question about this')} then ${expert('a second and different question')} then ${write()}`, { check: true }).id);
    assert.equal(done.result, 'ok'); assert.equal(b.asked.length, 1); assert.equal(b.far.got.length, 0); assert.match(heard(done), /may not be used in this answer/);
  } finally { await b.close(); }
});

test('nobody there: the usual model checks, and the answer says why', async () => {
  const b = await bench(); (b.core.tools as any).d.askTimeoutMs = 60;
  try {
    await b.set({ check: b.big });
    const done = await finished(b.core, b.ask(write(), { check: true }).id);
    assert.equal(done.result, 'ok'); assert.equal(b.far.got.length, 0); assert.deepEqual(done.helpers.map((h: any) => h.model), ['Coder']);
    assert.ok(done.notes.some((x: string) => /nobody was there/.test(x)), JSON.stringify(done.notes)); assert.ok(done.notes.includes('a checker read the work and found nothing wrong'));
  } finally { await b.close(); }
});

test('no lifted safeguard, no yes of another kind and no way of answering makes a yes that lasts or skips the question', async () => {
  const b = await bench();
  try {
    for (const id of ['ask', 'askRun', 'private', 'remote']) b.core.guards.set({ id, lift: true, minutes: 15 });
    b.core.workspaces.update?.(b.ws, { free: true });
    assert.throws(() => { b.core.tools.setPolicy('use_online_model', 'allow'); }, /always asks/);
    b.answers(q => { for (const scope of ['session', 'always']) assert.throws(() => b.core.tools.answer(q.id, true, false, false, false, { scope }), /not possible/); return null; });
    for (let i = 0; i < 2; i++) {
      const may = b.team.allowed(b.ws, b.big, b.ctx({ jobId: `x${i}` })); await until(() => b.asked.length === i + 1, 3000, 'a question');
      // Every kind of lasting yes at once: it is still only a yes to this one.
      b.core.tools.answer(b.asked[i].id, true, true, true, true); assert.equal(await may, true);
    }
    assert.deepEqual(b.core.tools.allowedNow(), []); assert.deepEqual(b.core.tools.trusted(), []); assert.deepEqual(b.core.tools.allowedTools(), []);
    // Two that ask at the same moment without an answer they belong to ask twice.
    b.answers(() => true); await Promise.all([b.team.allowed(b.ws, b.big, null), b.team.allowed(b.ws, b.big, null)]); assert.equal(b.asked.length, 4);
    // Switched off on the Tools screen is off, also for "always".
    b.core.tools.setPolicy('use_online_model', 'off'); await b.set({ online: 'always' }); assert.equal(await b.team.allowed(b.ws, b.big, b.ctx()), false);
  } finally { await b.close(); }
});

test('where the owner is not at a screen, an online model is not used, also with "always"', async () => {
  const b = await bench(); b.answers(() => true);
  try {
    for (const online of ['ask', 'always']) {
      await b.set({ online, expert: b.big }); const n = b.asked.length;
      for (const more of [{ later: true }, { remote: 'other-pc' }, { space: 'room-1' }, { space: BENCH_SPACE }, { space: 'app' }, { isOwner: false, userId: 'maya' }, { userId: 'maya' }]) assert.equal(await b.team.allowed(b.ws, b.big, b.ctx(more)), false, `${online} ${JSON.stringify(more)}`);
      assert.equal(b.asked.length, n, 'and it is not even asked about');
      const offered = (more: object) => b.core.tools.offer(b.ctx({ aside: async (f: any) => f(), ...more })).some(t => t.name === 'ask_expert');
      assert.equal(offered({}), true); for (const more of [{ remote: 'other-pc' }, { space: BENCH_SPACE }, { isOwner: false, userId: 'maya' }, { root: 'x' }]) assert.equal(offered(more), false, JSON.stringify(more));
    }
    // "Always" asks nothing at a screen or on the phone. A model on this PC never needs a yes.
    const n = b.asked.length; assert.equal(await b.team.allowed(b.ws, b.big, b.ctx({ space: 'phone' })), true); assert.equal(await b.team.allowed(b.ws, b.main, b.ctx({ later: true })), true); assert.equal(b.asked.length, n);
    // Whole answers: planned for later, and a benchmark. The checker Atlas starts by itself is the usual one.
    await b.set({ check: b.big });
    for (const more of [{ later: true }, { space: BENCH_SPACE }]) {
      const done = await finished(b.core, b.ask(write(), { check: true, ...more }).id);
      assert.equal(done.result, 'ok', done.detail); assert.deepEqual(done.helpers.map((h: any) => h.model), ['Coder'], JSON.stringify(more));
    }
    assert.equal(b.far.got.length, 0); assert.equal(b.asked.length, n);
  } finally { await b.close(); }
});

test('"never" and a safety setting that keeps work at home hold against everything', async () => {
  const b = await bench(); b.answers(() => true);
  try {
    await b.set({ check: b.big, expert: b.big, online: 'never' });
    assert.equal(await b.team.allowed(b.ws, b.big, b.ctx()), false); assert.equal(await b.team.allowed(b.ws, b.big, null), false);
    const one = await finished(b.core, b.ask(`${expert()} then ${write()}`, { check: true }).id); assert.match(heard(one), /no tool called "ask_expert"/); assert.deepEqual(one.helpers.map((h: any) => h.model), ['Coder']);
    await b.set({ online: 'always' }); b.core.safety.set({ reach: 'home' });
    const two = await finished(b.core, b.ask(write(), { check: true }).id); assert.equal(two.result, 'ok'); assert.ok(two.notes.some((x: string) => /safety setting does not allow the internet/.test(x)));
    assert.equal(b.far.got.length, 0); assert.equal(b.asked.length, 0);
  } finally { await b.close(); }
});

test('what changes while the question waits counts: the yes comes too late', async () => {
  const b = await bench();
  try {
    let n = 0;
    const late = async (change: () => unknown, back: () => unknown) => {
      let change1: unknown; b.answers(() => { change1 = change(); return null; });
      const may = b.team.allowed(b.ws, b.big, b.ctx({ jobId: `late${n++}` })); await until(() => b.asked.length === n, 3000, 'a question'); await change1;
      b.core.tools.answer(b.asked.at(-1).id, true); assert.equal(await may, false); await back();
    };
    await late(() => b.core.safety.set({ reach: 'pc' }), () => { b.core.safety.set({ reach: 'internet' }); });
    await late(() => b.set({ online: 'never' }), () => b.set({ online: 'ask' }));
    await late(() => b.core.brains.update(b.big, { config: { model: 'another:cloud' } }), () => b.core.brains.update(b.big, { config: { model: 'big:cloud' } }));
    await late(() => b.core.brains.remove(b.big), () => {});
    assert.equal(b.far.got.length, 0);
  } finally { await b.close(); }
});

test('a stricter choice in the middle of the work of an online checker ends it at once, and the usual model checks', async () => {
  for (const how of ['reach', 'never']) {
    let b!: Awaited<ReturnType<typeof bench>>;
    b = await bench(async () => { if (how === 'reach') b.core.safety.set({ reach: 'pc' }); else await b.set({ online: 'never' }); return { call: { name: 'list_files', args: {} } }; });
    try {
      await b.set({ check: b.big }); b.answers(() => true);
      const done = await finished(b.core, b.ask(write(), { check: true }).id);
      assert.equal(done.result, 'ok', done.detail); assert.equal(b.far.got.length, 1, `${how}: what the tool said was not sent any more`);
      assert.deepEqual(done.helpers.map((h: any) => [h.model, h.state]), [['Big', 'stopped'], ['Coder', 'done']]); assert.ok(done.notes.includes('a checker read the work and found nothing wrong'));
    } finally { await b.close(); }
  }
});

test('an online model that fails costs nothing but a note', async () => {
  const b = await bench(() => ({ status: 401 })); b.answers(() => true);
  try {
    await b.set({ check: b.big, expert: b.big });
    const done = await finished(b.core, b.ask(`${expert()} then ${write()}`, { check: true }).id);
    assert.equal(done.result, 'ok', done.detail); assert.match(heard(done), /The expert gave no answer/); assert.equal(done.helpers.at(-1).found, 'good');
    assert.ok(done.notes.some((x: string) => /"Big" could not finish its part/.test(x)), JSON.stringify(done.notes));
  } finally { await b.close(); }
});

test('the expert: three questions at most, never a private file, not one the model picks itself, and one on this PC needs no question', async () => {
  const b = await bench(); b.answers(() => true);
  try {
    await b.set({ expert: b.big });
    const many = await finished(b.core, b.ask(Array.from({ length: 4 }, (_, i) => expert(`question number ${i} about this`)).join(' then ')).id);
    assert.equal(b.far.got.length, 3); assert.equal(b.asked.length, 1); assert.match(heard(many), /was asked 3 times in this answer/);
    b.core.guards.set({ id: 'private', lift: true, minutes: 15 });
    for (const f of ['.env', '../outside.txt', 'nothing.js']) { const j = await finished(b.core, b.ask(expert('what is in this file here', ['a.js', f])).id); assert.match(heard(j), /could not be sent, so nothing was asked/); }
    assert.equal(b.far.got.length, 3); assert.equal(b.asked.length, 1, 'and the owner is not asked for nothing');
    const pick = await finished(b.core, b.ask(`use ask_expert {"question":"please ask the big one","model":"${b.big}"}`).id); assert.match(heard(pick), /no setting called "model"/);
    // The tool the question is asked with does not exist for a model.
    const own = await finished(b.core, b.ask('use use_online_model {"model":"Big","company":"x","part":"y","project":"z"}').id); assert.match(heard(own), /no tool called "use_online_model"/);
    assert.ok(!b.core.tools.offer(b.ctx({ aside: async (f: any) => f() })).some(t => t.name === 'use_online_model'));
    // A model that is asked for help cannot be the one that asks.
    await b.set({ expert: b.main }); const self = await finished(b.core, b.ask(expert()).id); assert.match(heard(self), /no tool called "ask_expert"/);
    await b.set({ expert: b.rig.text2 }); const n = b.asked.length, near = await finished(b.core, b.ask(expert('what is wrong in this file', ['a.js'])).id);
    assert.match(heard(near), /The expert answers\./); assert.equal(b.asked.length, n); assert.deepEqual(near.helpers.map((h: any) => [h.model, h.online]), [['Text 1GB', false]]);
    assert.equal(b.far.got.length, 3);
  } finally { await b.close(); }
});

test('where the owner wants to be asked before a file is read, the expert is no way around it', async () => {
  const b = await bench(); b.answers(() => true);
  try {
    await b.set({ expert: b.big, online: 'always' }); b.core.tools.setPolicy('read_file', 'off');
    const done = await finished(b.core, b.ask(expert('what is wrong in this file', ['a.js'])).id);
    assert.match(heard(done), /Files cannot be read here/); assert.equal(b.far.got.length, 0);
  } finally { await b.close(); }
});

test('stopped while the question waits: nothing is sent, and the question goes away', async () => {
  const b = await bench();
  try {
    await b.set({ check: b.big }); const job = b.ask(write(), { check: true });
    await until(() => b.asked.length === 1, 8000, 'the question'); await b.core.jobs.stopJob(job.id);
    assert.equal(b.core.jobs.get(job.id)!.result, 'stopped'); await sleep(50); assert.equal(b.core.tools.approvals().length, 0); assert.equal(b.core.jobs.live.size, 0); assert.equal(b.far.got.length, 0);
  } finally { await b.close(); }
});

test('a model server at an address on the internet counts as online, whatever kind it is', async () => {
  const b = await bench();
  try {
    const out = b.core.brains.add({ name: 'Out', kind: 'openai', config: { url: 'https://8.8.8.8/v1', model: 'm' } }).row.id, home = b.core.brains.add({ name: 'Home', kind: 'openai', config: { url: 'http://192.168.1.9:1234/v1', model: 'm' } }).row.id;
    const { choices } = (await b.send('GET')).body; assert.deepEqual(choices.filter((c: any) => c.id === out || c.id === home).map((c: any) => [c.name, c.online, c.company]), [['Out', true, '8.8.8.8'], ['Home', false, '']]);
    b.answers(() => false); assert.equal(await b.team.allowed(b.ws, out, b.ctx()), false); assert.equal(b.asked.length, 1); assert.equal(await b.team.allowed(b.ws, home, b.ctx()), true);
    b.core.safety.set({ reach: 'pc' }); assert.equal(await b.team.allowed(b.ws, home, b.ctx()), false);
  } finally { await b.close(); }
});

// ---------- work in steps (parts/flows.ts): several answers, one piece of work

async function flowBench(answer?: Parameters<typeof cloud>[0]) {
  const b = await bench(answer), api = async (p: string, body?: object) => { const r = await fetch(b.core.url + p, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + b.core.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }), v = await r.json() as any; assert.equal(r.status, 200, v.error); return v; };
  const get = async (id: string) => (await api(`/api/flows?workspaceId=${b.ws}`)).flows.find((f: any) => f.id === id);
  return { ...b, api, get, start: () => api('/api/flows', { workspaceId: b.ws, kind: 'build', goal: `A page that counts my steps for each day of the week then ${write()}`, brainId: b.main }),
    at: async (id: string, state: string) => { await until(async () => (await get(id)).state === state, 15_000, `${state}, and not ${JSON.stringify(await get(id))}`); return get(id); } };
}

test('one yes covers the plan and the check of one piece of work, and is over with it', async () => {
  const b = await flowBench((_b, n) => ({ text: n === 1 ? `The plan: one file then ${write()}` : 'I read it all.\nRESULT: GOOD' }));
  try {
    await b.set({ plan: b.big, check: b.big }); b.answers(() => true);
    const f = await b.start(), planned = await b.at(f.id, 'waiting'); assert.equal(planned.steps[0].model, 'Big'); assert.equal(planned.steps[0].online, true);
    await b.api(`/api/flows/${f.id}/go`, {}); const done = await b.at(f.id, 'done');
    assert.equal(b.asked.length, 1, JSON.stringify(b.asked.map(q => q.summary))); assert.match(b.asked[0].summary, /plan the work/);
    assert.equal(done.steps.find((s: any) => s.id === 'check').model, 'Big'); assert.ok(b.far.got.length >= 2);
    const g = await b.start(); await b.at(g.id, 'waiting'); assert.equal(b.asked.length, 2, 'the next work asks for itself');
  } finally { await b.close(); }
});

test('after a no the person can ask for the plan anew, and is asked again', async () => {
  const b = await flowBench();
  try {
    await b.set({ plan: b.big }); b.answers(() => false);
    const f = await b.start(), first = await b.at(f.id, 'waiting'); assert.equal(first.steps[0].model, 'Coder'); assert.equal(b.far.got.length, 0);
    b.answers(() => true); await b.api(`/api/flows/${f.id}/again`, { say: 'use the strong one' }); const second = await b.at(f.id, 'waiting');
    assert.equal(b.asked.length, 2); assert.equal(second.steps[0].model, 'Big');
  } finally { await b.close(); }
});

test('taking the permission back ends a step an online model is at work on', async () => {
  let let_go!: () => void; const wait = new Promise<void>(r => { let_go = r; });
  const b = await flowBench(async () => { await wait; return { text: 'late' }; });
  try {
    await b.set({ plan: b.big, online: 'ask' }); b.answers(() => true);
    const f = await b.start(); await until(() => b.far.got.length === 1, 8000, 'the model to be at work');
    await b.set({ online: 'never' }); const ended = await b.at(f.id, 'stopped');
    assert.match(ended.steps[0].note, /"Big" may not be used here any more/); assert.equal(ended.plan, undefined);
    await until(() => b.core.jobs.live.size === 0, 3000, 'the job to end');
  } finally { let_go(); await b.close(); }
});

test('a model that Ollama passes on to its cloud needs the internet setting, although its address is this PC', async () => {
  const b = await bench();
  try {
    b.core.safety.set({ reach: 'home' }); const j = await finished(b.core, b.core.jobs.submitText({ brainId: b.big, messages: [{ role: 'user', content: 'hello' }], space: 'workspace' }).id);
    assert.equal(j.result, 'failed'); assert.match(j.detail, /to the internet/); assert.equal(b.far.got.length, 0);
  } finally { await b.close(); }
});
