// A second opinion on finished work: what goes along and what never does, that nothing goes out without the owner, how the answer is read, and the repair.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, finished, until, sleep, textCfg, tmpDir } from './helpers.ts';
import { ORDER, isData, pack, readOpinion, repairAsk, standsNow, tryEdits, type PackFile } from '../src/core/review.ts';

// ---------- without a running Atlas

const file = (path: string, after: string | null, more: Partial<PackFile> = {}): PackFile => ({ path, why: 'changed', change: 'made', before: null, after, ...more });

test('the package holds the request, the change and the file, and no key or password', () => {
  const key = 'sk-' + 'a1B2c3D4'.repeat(5), p = pack({ goal: `Add a total. password: hunter22x`, room: 50_000, checks: ['No tests were run.'], list: [{ what: 'a total', done: true, seen: '12' }],
    files: [file('a.js', `const key = "${key}";\nlet total = 2;\n`, { change: 'changed', before: 'let total = 1;\n' }), file('lib/b.js', 'export {};\n', { why: 'near', change: undefined }), file('README.md', 'Totals are rounded.', { why: 'notes', change: undefined })] });
  assert.ok(!p.text.includes(key)); assert.ok(!p.text.includes('hunter22x')); assert.ok(p.hidden >= 2);
  assert.match(p.text, /# The request\n\nAdd a total/); assert.match(p.text, /-let total = 1;\n[\s\S]*\+let total = 2;/); assert.match(p.text, /Totals are rounded/); assert.match(p.text, /\[x] a total \(seen: 12\)/); assert.match(p.text, /No tests were run/);
  assert.deepEqual(p.files.map(f => [f.path, f.send]), [['a.js', 'whole'], ['README.md', 'whole'], ['lib/b.js', 'whole']]); assert.ok(p.files[0].hidden! >= 1);
});

test('data stays here unless it is let in, what was taken out is not named with its words, and what does not fit is said', () => {
  for (const f of ['people.csv', 'data/school.json', 'app.log', 'exports/x.xml']) assert.ok(isData(f), f);
  for (const f of ['data.js', 'package.json', 'src/data/load.ts', 'lib/log.mjs']) assert.ok(!isData(f), f);
  const files = [file('a.js', 'aaa'), file('secret-plan.js', 'the hidden plan'), file('data/people.json', '{"name":"Ada"}'), file('big.js', 'let x = 1;\n'.repeat(3000)), file('old.js', 'let y = 1;\n'.repeat(6000) + '\nnew', { change: 'changed', before: 'let y = 1;\n'.repeat(6000) + '\nold' })];
  const p = pack({ goal: 'g', files, off: ['secret-plan.js'], room: 9000 }), by = Object.fromEntries(p.files.map(f => [f.path, f.off ?? f.send]));
  assert.deepEqual(by, { 'a.js': 'whole', 'secret-plan.js': 'you', 'data/people.json': 'data', 'big.js': 'room', 'old.js': 'changes' });
  assert.ok(!p.text.includes('the hidden plan') && !p.text.includes('Ada')); assert.ok(p.text.length <= 9000); assert.match(p.text, /not shown to you[\s\S]*- secret-plan\.js/);
  assert.equal(pack({ goal: 'g', files, on: ['data/people.json'], room: 90_000 }).files.find(f => f.path === 'data/people.json')!.send, 'whole');
  const long = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join('\n'), q = pack({ goal: 'g', files: [file('long.js', long + '\nnew', { change: 'changed', before: long + '\nold' })], room: 90_000 });
  assert.equal(q.files[0].send, 'changes'); assert.ok(q.text.length < 5000);
});

const A = 'function add(a, b) {\n  return a - b;\n}\nadd(1, 2);\n', text = (p: string) => (p === 'a.js' ? A : p === '.env' ? undefined : null), sent = new Set(['a.js']);
const fault = (more: object = {}) => ({ title: 'It subtracts', weight: 'wrong', file: 'a.js', quote: 'return a - b;', why: 'add(1, 2) gives -1', how: 'use +', edits: [{ file: 'a.js', old: '  return a - b;', new: '  return a + b;' }], ...more });

test('an answer is read also with words around it or cut off, and a fault must point at code that is there', () => {
  const o = readOpinion(`Here it is:\n\`\`\`json\n${JSON.stringify({ verdict: 'good', summary: 'One fault.', requests: [{ what: 'adds', ok: false, why: 'no' }], findings: [fault(), fault({ quote: 'return a * b;', edits: [] }), fault({ file: '.env', quote: '' }), fault({ file: 'other.js' })], missing: ['x.js', 5] })}\n\`\`\``, text, sent);
  assert.equal(o.verdict, 'problems', 'its word does not count beside a fault it names'); assert.deepEqual(o.findings.map(f => [f.line, f.placed, f.exact]), [[2, true, true], [undefined, false, false], [undefined, false, true], [undefined, false, true]]); assert.deepEqual(o.missing, ['x.js']);
  const whole = JSON.stringify({ verdict: 'problems', findings: [fault(), fault({ title: 'Another' })] }), cut = readOpinion(whole.slice(0, -40), text, sent);
  assert.equal(cut.cut, true); assert.equal(cut.findings.length, 1);
  const none = readOpinion('It looks fine to me.', text, sent); assert.equal(none.verdict, 'unclear'); assert.equal(none.summary, 'It looks fine to me.');
  assert.equal(readOpinion('{"verdict":"good","findings":[]}', text, sent).verdict, 'good'); assert.equal(readOpinion('{"verdict":"problems","findings":[]}', text, sent).verdict, 'unclear');
  assert.equal(readOpinion('{"findings":"no","requests":{},"missing":7}', text, sent).verdict, 'unclear');
});

test('a change is only made when it fits exactly', () => {
  const no = (e: object) => (tryEdits([{ file: 'a.js', old: 'return a - b;', new: 'x', ...e }], text, sent) as { no: string }).no;
  assert.match(no({ old: 'return a  - b;' }), /not in a\.js/); assert.match(no({ old: 'add(' }), /more than once|not in/); assert.match(no({ old: 'a' }), /more than once/); assert.match(no({ file: '.env', old: 'K' }), /may not be changed/); assert.match(no({ file: 'b.js' }), /not there/); assert.match(no({ old: '' }), /there already/); assert.match(no({ new: '[hidden]' }), /blacked out/); assert.match(no({ new: 'return a - b;' }), /changes nothing/);
  const made = tryEdits([{ file: 'a.js', old: 'a - b', new: 'a + b' }, { file: 'a.js', old: 'a + b;', new: 'b + a;' }, { file: 'new.js', old: '', new: 'hi\n' }], text, sent) as { texts: Map<string, string> };
  assert.match(made.texts.get('a.js')!, /return b \+ a;/); assert.equal(made.texts.get('new.js'), 'hi\n');
  const win = tryEdits([{ file: 'a.js', old: '{\n  return a - b;', new: '{\n  return a + b;' }], () => A.replaceAll('\n', '\r\n'), sent) as { texts: Map<string, string> }; assert.equal(win.texts.get('a.js'), A.replace('a - b', 'a + b').replaceAll('\n', '\r\n'));
  assert.match((tryEdits([{ file: 'c.js', old: 'x', new: 'y' }], () => 'x', sent) as { no: string }).no, /not shown/);
  // Dollar signs in the new text are only text.
  assert.match((tryEdits([{ file: 'a.js', old: 'a - b', new: '$& + $1' }], text, sent) as { texts: Map<string, string> }).texts.get('a.js')!, /return \$& \+ \$1;/);
});

test('the repair keeps the wish first, and how a fault stands is told from the files', () => {
  const [f] = readOpinion(JSON.stringify({ findings: [fault()] }), text, sent).findings, ask = repairAsk('Make add work', [f], [{ ...f, title: 'Second' }]);
  assert.ok(ask.startsWith('Make add work')); assert.match(ask, /already made these changes[\s\S]*It subtracts[\s\S]*Repair these yourself[\s\S]*Second/);
  const fixed = () => A.replace('a - b', 'a + b'); assert.equal(standsNow(f, true, fixed), 'made'); assert.equal(standsNow(f, true, text), 'changed'); assert.equal(standsNow(f, false, text), 'same'); assert.equal(standsNow(f, false, fixed), 'changed'); assert.equal(standsNow({ ...f, line: undefined }, false, text), 'unknown');
});

// ---------- in a running Atlas

/** A stand-in for a model on the internet. It keeps all it was ever sent. */
async function cloud() {
  const got: any[] = [], s = { say: '{"verdict":"good","summary":"Fine.","findings":[]}', wait: 0, status: 200 };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url !== '/api/chat') { res.end('{}'); return; }
    got.push(JSON.parse(body)); await sleep(s.wait);
    if (s.status !== 200) { res.writeHead(s.status); res.end('{}'); return; }
    res.end(JSON.stringify({ message: { content: s.say }, done: true, done_reason: 'stop', prompt_eval_count: 1000, eval_count: 100 }) + '\n');
  });
  await new Promise<void>(r => { server.listen(0, '127.0.0.1', () => r()); });
  return { got, s, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
async function bench() {
  const far = await cloud(), rig = await makeRig({ delay: 5 }), { core } = rig, dir = fs.realpathSync(tmpDir('second'));
  core.tools.unregister('try_page'); core.safety.set({ reach: 'internet' });
  const main = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '5', '--words', '10']), ctx: 32_768 } }).row.id;
  const big = core.brains.add({ name: 'Big', kind: 'ollama', config: { url: far.url, model: 'big:cloud', price: { in: 10, out: 100 } } }).row.id;
  fs.writeFileSync(path.join(dir, '.env'), 'KEY=very-secret\n'); fs.writeFileSync(path.join(dir, 'README.md'), 'Adding is done with add.\n');
  const ws = core.workspaces.add(dir, true).id; core.tools.on('ask', (id: string) => { setImmediate(() => { core.tools.answer(id, true, false, false, true); }); });
  const call = async (method: string, at: string, body?: object, ticket?: string) => { const r = await fetch(`${core.url}/api/second-look/${at}`, { method, headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json', ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const ok = async (method: string, at: string, body?: object) => { const r = await call(method, at, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  const write = (name: string, content: string) => `use write_file ${JSON.stringify({ path: name, content })}`;
  const once = (content: string) => finished(core, core.jobs.submitText({ brainId: main, messages: [{ role: 'user', content }], tools: true, workspaceId: ws, space: 'workspace' }).id);
  // Between choosing a free port and the engine taking it, another program can take it (seen about once in 700 starts with ten tests side by side). Then no work was done, so it is started again.
  const work = async (content = write('a.js', A)) => { let j = await once(content); if (/stopped while starting/.test(j.detail ?? '')) j = await once(content); assert.equal(j.result, 'ok', j.detail); assert.ok(j.touchedAny?.length, 'it wrote no file: ' + j.partial); return j; };
  const reviews = async () => (await ok('GET', ws)).reviews as any[], state = async (id: string) => (await reviews()).find(r => r.id === id);
  const done = async (id: string) => { await until(async () => (await state(id))?.state !== 'sending', 8000, 'the opinion'); return state(id); };
  return { far, core, dir, ws, main, big, call, ok, work, write, reviews, state, done, close: async () => { await rig.close(); far.close(); } };
}

test('from the button to the repaired file: shown first, sent once, one press repairs it, and undo takes it back', async () => {
  const b = await bench();
  try {
    const job = await b.work(); assert.equal((await b.call('POST', b.ws, { answer: job.id })).status, 409, 'nobody was chosen');
    await b.ok('PUT', b.ws, { brain: b.big });
    const r = await b.ok('POST', b.ws, { answer: job.id }); assert.equal(r.state, 'ready'); assert.equal(r.company, 'Ollama'); assert.ok(r.cost > 0); assert.deepEqual(r.files.map((f: any) => f.path), ['a.js', 'README.md']);
    assert.equal(b.far.got.length, 0, 'making the package sends nothing');
    const seen = await b.ok('GET', `of/${r.id}/text`); assert.match(seen.text, /return a - b/);
    assert.equal((await b.call('POST', `of/${r.id}/send`, { print: 'another' })).status, 409); assert.equal((await b.call('POST', `of/${r.id}/send`, {})).status, 400); assert.equal(b.far.got.length, 0);
    b.far.s.say = JSON.stringify({ verdict: 'problems', summary: 'It subtracts.', findings: [fault(), fault({ title: 'Nobody says hello', quote: 'add(1, 2);', edits: [] })] });
    const two = await Promise.all([b.call('POST', `of/${r.id}/send`, { print: r.print }), b.call('POST', `of/${r.id}/send`, { print: r.print })]); assert.deepEqual(two.map(x => x.status).sort(), [200, 409]);
    const o = await b.done(r.id); assert.equal(o.state, 'done', o.note); assert.equal(b.far.got.length, 1);
    // Word for word what was shown, and nothing beside it.
    assert.deepEqual(b.far.got[0].messages, [{ role: 'system', content: ORDER }, { role: 'user', content: seen.text }]); assert.equal(b.far.got[0].tools, undefined);
    assert.ok(Math.abs(o.cost - 0.02) < 1e-9, String(o.cost)); assert.ok(Math.abs((await b.ok('GET', b.ws)).spent - 0.02) < 1e-9);
    const log = b.core.store.all<any>('SELECT what FROM change_log').map((x: any) => x.what); assert.ok(log.some((w: string) => /^2 files of the project ".*" sent to "Big" \(Ollama\)/.test(w)), JSON.stringify(log));
    assert.equal((await b.call('POST', `of/${r.id}/repair`, { findings: [] })).status, 400);
    const fix = await b.ok('POST', `of/${r.id}/repair`, { findings: ['1', '2'] }); assert.equal(fix.review.repair.made, 1); assert.equal(fix.model, 'Coder');
    assert.equal((await b.call('POST', `of/${r.id}/repair`, { findings: ['1'] })).status, 409, 'once is enough');
    const end = await finished(b.core, fix.jobId); assert.equal(end.result, 'ok', end.detail); assert.match(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), /return a \+ b/);
    assert.deepEqual((await b.state(r.id)).findings.map((f: any) => f.state), ['made', 'same']);
    // Once more: the whole work since the beginning, with what was named before.
    const next = await b.ok('POST', b.ws, { answer: fix.jobId }); assert.equal(next.round, 2); assert.match((await b.ok('GET', `of/${next.id}/text`)).text, /Your earlier findings[\s\S]*It subtracts[\s\S]*a\.js \(a new file\)[\s\S]*return a \+ b/);
    b.core.answers.undo(fix.jobId, b.ws); assert.match(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), /return a - b/);
  } finally { await b.close(); }
});

test('private files never go, a file taken out stays here, and a change after the look sends nothing', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', b.ws, { brain: b.big });
    const job = await b.work([b.write('a.js', A), b.write('b.js', 'let plan = 1;\n'), b.write('people.csv', 'Ada,12\n')].join(' then '));
    fs.writeFileSync(path.join(b.dir, '.env'), 'KEY=other\n'); b.core.answers.wrote(job.id, b.ws, b.core.workspaces.write(b.ws, '.env', 'KEY=other-secret\n'));
    const r = await b.ok('POST', b.ws, { answer: job.id }); assert.deepEqual(r.left.map((l: any) => l.path), ['.env']); assert.equal(r.files.find((f: any) => f.path === 'people.csv').off, 'data');
    const less = await b.ok('POST', `of/${r.id}/files`, { off: ['b.js'], never: ['README.md'] }); assert.notEqual(less.print, r.print); assert.equal(less.files.find((f: any) => f.path === 'README.md').off, 'you');
    fs.writeFileSync(path.join(b.dir, 'a.js'), A + '// mine\n');
    assert.match((await b.call('POST', `of/${r.id}/send`, { print: less.print })).body.error, /changed since/); assert.equal(b.far.got.length, 0);
    const now = await b.state(r.id); assert.equal(now.state, 'ready'); await b.ok('POST', `of/${r.id}/send`, { print: now.print }); await b.done(r.id);
    const all = b.far.got[0].messages[1].content.split('# The files')[1]; assert.equal(b.far.got.length, 1); assert.match(all, /\/\/ mine/); for (const no of ['other-secret', 'very-secret', 'let plan', 'Ada,12', 'Adding is done']) assert.ok(!all.includes(no), no);
    assert.deepEqual((await b.ok('GET', b.ws)).settings.never, ['README.md']);
    const only = await b.ok('POST', b.ws, { answer: job.id }), none = await b.ok('POST', `of/${only.id}/files`, { off: ['a.js', 'b.js'] }); assert.equal((await b.call('POST', `of/${only.id}/send`, { print: none.print })).status, 409);
  } finally { await b.close(); }
});

test('files that change all the time while it is sent: what goes out is always, letter for letter, what was shown under that mark', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', b.ws, { brain: b.big }); const job = await b.work(); let n = 0, on = true;
    const storm = (async () => { while (on) { fs.writeFileSync(path.join(b.dir, 'a.js'), `${A}// ${++n}\n`); await sleep(n * 7 % 60); } })(), shown: string[] = []; let refused = 0;
    try {
      for (let i = 0; i < 25; i++) {
        const r = await b.ok('POST', b.ws, { answer: job.id }), { text } = await b.ok('GET', `of/${r.id}/text`);
        // On a fast computer the file may never change just between the two. Now and then it is made sure that it does.
        if (i % 5 === 4) { const was = n; await until(() => n > was, 3000, 'a change'); }
        const sent = await b.call('POST', `of/${r.id}/send`, { print: r.print });
        if (sent.status === 200) { shown.push(text); assert.equal((await b.done(r.id)).state, 'done'); } else { assert.equal(sent.status, 409); assert.match(sent.body.error, /nothing was sent|different from what you saw/); refused++; }
      }
    } finally { on = false; await storm; }
    assert.ok(shown.length && refused, `${shown.length} sent, ${refused} refused`); assert.deepEqual(b.far.got.map(g => g.messages[1].content), shown);
  } finally { await b.close(); }
});

test('every switch that keeps online models out counts, also while one is at work', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', b.ws, { brain: b.big }); const job = await b.work(), ask = () => b.call('POST', b.ws, { answer: job.id });
    b.core.safety.set({ reach: 'home' }); assert.match((await ask()).body.error, /does not allow the internet/); b.core.safety.set({ reach: 'internet' });
    b.core.store.setSetting('team.workspaces', { [b.ws]: { online: 'never' } }); assert.match((await ask()).body.error, /does not use online models/); b.core.store.setSetting('team.workspaces', {});
    b.core.tools.setPolicy('use_online_model', 'off'); assert.match((await ask()).body.error, /switched off/); b.core.tools.setPolicy('use_online_model', 'ask');
    const r = (await ask()).body; b.core.safety.set({ reach: 'home' }); assert.equal((await b.call('POST', `of/${r.id}/send`, { print: r.print })).status, 409); assert.equal((await b.state(r.id)).state, 'ready'); assert.equal(b.far.got.length, 0); b.core.safety.set({ reach: 'internet' });
    b.far.s.wait = 3000; await b.ok('POST', `of/${r.id}/send`, { print: r.print }); await until(() => b.far.got.length === 1);
    const put = await fetch(`${b.core.url}/api/team/${b.ws}`, { method: 'PUT', headers: { Authorization: 'Bearer ' + b.core.token, 'Content-Type': 'application/json' }, body: '{"online":"never"}' }); assert.equal(put.status, 200);
    const s = await b.done(r.id); assert.equal(s.state, 'stopped'); assert.match(s.note, /does not use online models/);
    assert.equal((await fetch(`${b.core.url}/api/second-look/${b.ws}`)).status, 401, 'no key, no look');
  } finally { await b.close(); }
});

test('by itself: it waits for the owner, or goes when that was allowed with the PIN, within the limits, and repairs once', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', b.ws, { brain: b.big, when: 'after' }); await b.work(); await until(async () => (await b.reviews()).length === 1); assert.equal((await b.reviews())[0].state, 'ready'); assert.equal(b.far.got.length, 0);
    const { ticket } = b.core.safety.setPin('4826'); b.core.safety.lock();
    assert.equal((await b.call('PUT', b.ws, { send: 'always' })).status, 423); assert.equal((await b.call('PUT', b.ws, { budget: 500 })).status, 423); void ticket;
    const t = b.core.safety.unlock('4826').ticket; assert.equal((await b.call('PUT', b.ws, { send: 'always', repair: 'self', budget: 0 }, t)).status, 200);
    await b.work(b.write('b.js', 'let b = 1;\n')); await until(async () => (await b.reviews()).some(r => /limit of \$0/.test(r.note ?? ''))); assert.equal(b.far.got.length, 0);
    assert.equal((await b.call('PUT', b.ws, { budget: 5 }, t)).status, 200);
    b.far.s.say = JSON.stringify({ findings: [fault({ file: 'c.js', edits: [{ file: 'c.js', old: 'a - b', new: 'a + b' }] })] });
    await b.work(b.write('c.js', A)); await until(async () => (await b.reviews()).some(r => r.repair?.state === 'done'), 15_000, 'the repair');
    assert.match(fs.readFileSync(path.join(b.dir, 'c.js'), 'utf8'), /a \+ b/); await sleep(200); assert.equal(b.far.got.length, 1, 'the repair is not sent again by itself');
  } finally { await b.close(); }
});

test('work built in parts is looked at once, with the files of all parts, and its repair is one piece with the chosen faults as its list', async () => {
  const b = await bench(), { core } = b, ends: string[] = [];
  try {
    const small = core.brains.add({ name: 'Small', kind: 'builtin-text', config: { ...textCfg(5000), ctx: 32_768, strength: 'small' } }).row.id, asked: string[] = []; let n = 0;
    core.workspaces.update(b.ws, { free: true }); core.parts.terminal.allow(b.ws); core.parts.terminal.door.free = () => true;
    // It plays the model: a plan of two parts, a file for each, no checks, and an answer.
    (core.brains.get(small) as any).chat = async (req: any, ctx: any) => {
      const sys = req.messages[0].content, first = req.messages.find((m: any) => m.role === 'user')?.content ?? '', part = /YOUR PART, (\d)/.exec(first)?.[1], again = req.messages.at(-1).role === 'tool'; asked.push(/^You plan work/.test(sys) ? 'plan' : part ? `part ${part}` : 'answer');
      if (/^You plan work/.test(sys)) ctx.onDelta('{"design": "two files", "parts": [{"title": "One", "wishes": [1, 2, 3, 4], "files": ["a.js"]}, {"title": "Two", "wishes": [5, 6, 7], "files": ["b.js"]}]}');
      else if (/^You write checks/.test(sys)) ctx.onDelta('{"checks": []}');
      else if (part && !again) ctx.onToolCalls([{ id: `c${++n}`, name: 'write_file', args: { path: part === '1' ? 'a.js' : 'b.js', content: part === '1' ? A : 'export const two = 2;\n' } }]);
      else ctx.onDelta('Done.');
    };
    core.jobs.on('finished', (j: any) => { if (!j.helperOf) ends.push(j.id); });
    const ASK = `Make a small program for sums.\n${['adds', 'subtracts', 'shares', 'rounds', 'prints', 'counts'].map(w => `- it ${w} numbers`).join('\n')}`;
    await b.ok('PUT', b.ws, { brain: b.big, when: 'after' });
    const job = await finished(core, core.jobs.submitText({ brainId: small, messages: [{ role: 'user', content: ASK }], tools: true, workspaceId: b.ws, space: 'workspace' }).id, 30_000);
    assert.equal(job.result, 'ok', job.detail); assert.equal(job.parts?.length, 2, 'it was built in parts'); assert.deepEqual(ends, [job.id]);
    await until(async () => (await b.reviews()).length === 1); await sleep(200); const [r] = await b.reviews(); assert.equal((await b.reviews()).length, 1); assert.equal(r.answer, job.id);
    assert.deepEqual(r.files.filter((f: any) => f.why === 'changed').map((f: any) => f.path).sort(), ['a.js', 'b.js']); assert.match((await b.ok('GET', `of/${r.id}/text`)).text, /it subtracts numbers/);
    b.far.s.say = JSON.stringify({ findings: [fault(), fault({ title: 'Nobody rounds', quote: 'const two = 2;', file: 'b.js', edits: [] }), fault({ title: 'Nobody counts', quote: 'export const two', file: 'b.js', edits: [] })] });
    await b.ok('POST', `of/${r.id}/send`, { print: r.print }); const o = await b.done(r.id); assert.equal(o.state, 'done', o.note); assert.equal(o.findings.length, 3); asked.length = 0;
    const fix = await b.ok('POST', `of/${r.id}/repair`, { findings: o.findings.map((f: any) => f.id) }), end = await finished(core, fix.jobId, 30_000); assert.equal(end.result, 'ok', end.detail);
    assert.equal(end.parts, undefined); assert.ok(!asked.includes('plan')); assert.deepEqual(end.plan.map((l: any) => l.what), o.findings.map((f: any) => f.title)); assert.match(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), /a \+ b/);
    assert.equal((await b.state(r.id)).repair.state, 'done'); assert.equal((await b.state(r.id)).findings[0].state, 'made');
  } finally { await b.close(); }
});

test('no answer, a broken one and a stop are told, and the work stays as it was', async () => {
  const b = await bench();
  try {
    await b.ok('PUT', b.ws, { brain: b.big }); const job = await b.work(), go = async () => { const r = await b.ok('POST', b.ws, { answer: job.id }); await b.ok('POST', `of/${r.id}/send`, { print: r.print }); return r.id; };
    b.far.s.status = 400; const bad = await b.done(await go()); assert.equal(bad.state, 'failed'); assert.ok(bad.note); b.far.s.status = 200;
    b.far.s.say = 'I think it is wrong somewhere.'; const odd = await b.done(await go()); assert.equal(odd.state, 'done'); assert.equal(odd.opinion.verdict, 'unclear'); assert.match(odd.opinion.summary, /wrong somewhere/); assert.equal((await b.call('POST', `of/${odd.id}/repair`, { findings: ['1'] })).status, 400);
    b.far.s.wait = 3000; const id = await go(); assert.equal((await b.call('POST', b.ws, { answer: job.id })).status, 409); await b.ok('POST', `of/${id}/stop`); assert.equal((await b.done(id)).state, 'stopped');
    assert.equal(fs.readFileSync(path.join(b.dir, 'a.js'), 'utf8'), A); assert.equal((await b.call('POST', b.ws, { answer: 'nobody' })).status, 409);
    b.core.workspaces.remove(b.ws); await until(async () => (await b.call('POST', `of/${id}/stop`)).status === 404);
  } finally { await b.close(); }
});
