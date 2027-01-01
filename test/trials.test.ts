// Checks of programs and servers that Atlas runs itself: how the lines of a small model are read, how what came out is judged, and
// that all of it happens in a copy of the project that is gone afterwards.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, sleep, tmpDir, until, type Rig } from './helpers.ts';
import { at, fill, jsonOf, judge, odd, parseProgram, proves, tell, type Came, type Outcome, type Want } from '../src/core/trials.ts';
import { LIMITS, copyProject, throwAway } from '../src/core/parts/trials.ts';
import { bwrapArgs, confineTest, cutsNetwork, flatpakArgs, macProfile } from '../src/core/confine.ts';

const WIN = process.platform === 'win32';
delete process.env.NODE_TEST_CONTEXT;
const PY = ['python3', 'python', 'py'].find(p => { try { return /Python 3/.test(execFileSync(p, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return false; } });

// ---------- reading

/** The steps of some lines, without the lines themselves. */
const steps = (...l: string[]) => parseProgram(l).map(({ line: _, ...s }) => s as any);
const wants = (line: string, ...before: string[]): any[] => parseProgram([...(before.length ? before : ['run node x.mjs']), line]).flatMap(s => (s.do === 'want' ? [s.want] : []));
const GET = ['start node s.mjs', 'GET /'];

test('the forms a small model writes for a command are read', () => {
  const run = { do: 'run', command: 'node x.mjs a' };
  for (const l of ['run node x.mjs a', '$ node x.mjs a', '> node x.mjs a', 'node x.mjs a', 'x.mjs a', 'run: node x.mjs a', '1. run node x.mjs a', '- run `node x.mjs a`', 'run "node x.mjs a"', 'run the command node x.mjs a', 'Then run node x.mjs a', 'execute node x.mjs a', 'Step 2: run node x.mjs a', 'command: node x.mjs a']) assert.deepEqual(steps(l, 'exit 0')[0], run, l);
  for (const l of ['run node x.mjs with input: 5\\nyes', 'run node x.mjs with input "5\\nyes"', 'node x.mjs, stdin: 5\\nyes']) assert.deepEqual(steps(l, 'exit 0')[0], { do: 'run', command: 'node x.mjs', input: '5\nyes\n' }, l);
  assert.equal(steps('run node x.mjs', 'with input: 5', 'exit 0')[0].input, '5\n');
  // What follows an arrow must come out, and an arrow inside quotes belongs to the command.
  assert.deepEqual(steps('run node -e "a => b" -> 5'), [{ do: 'run', command: 'node -e "a => b"' }, { do: 'want', want: { kind: 'says', texts: ['5'] } }]);
  assert.deepEqual(steps('run node x.mjs -> exit 0 and says hello').map(s => s.want?.kind), [undefined, 'exit', 'says']);
  assert.deepEqual(steps('run cat <<EOF', 'says hi', 'EOF', 'says hi')[0].command, 'cat <<EOF\nsays hi\nEOF');
  assert.equal(steps('run node x.mjs "it goes', 'on"', 'exit 0')[0].command, 'node x.mjs "it goes\non"');
});

test('"list length" of an answer that is a list itself, and names that really stand in it', () => {
  const l = [{ id: 1, items: [5] }, { id: 2, items: [] }]; assert.equal(at(l, 'list.length'), 2); assert.equal(at(l, 'items[1].id'), undefined, 'it has items of its own'); assert.equal(at([{ id: 1 }], 'tools[0].id'), 1); assert.equal(at([{ id: 1 }], 'name'), undefined); assert.equal(at({ list: [1] }, 'list.length'), 1);
});

test('files are read in one line, over many lines and in quotes', () => {
  const text = (...l: string[]) => steps(...l, 'run node x.mjs', 'exit 0')[0];
  assert.deepEqual(text('file bank.csv: date,amount\\n2026-03-01,5'), { do: 'file', path: 'bank.csv', text: 'date,amount\n2026-03-01,5' });
  for (const l of [['file a.csv:', 'a,b', '', '1,2', ''], ['create file a.csv with content "a,b\\n\\n1,2"'], ['file "a.csv" = a,b\\n\\n1,2'], ['write a.csv: a,b\\n\\n1,2'], ['file a.csv: a,b\n\n1,2\n']]) assert.deepEqual(text(...l), { do: 'file', path: 'a.csv', text: 'a,b\n\n1,2' }, l[0]);
  assert.equal(text('file a.json: {"a": {"b": "c"}}').text, '{"a": {"b": "c"}}'); assert.equal(text('file a.csv: "a","b"').text, '"a","b"');
  assert.equal(text('file a.json: {\\"a\\": 1}').text, '{"a": 1}');
  // Real line breaks are there, so "\n" is a part of the program in the file.
  assert.equal(text('file a.js:\nconsole.log("a\\n");\nrest();').text, 'console.log("a\\n");\nrest();');
});

test('servers and requests are read, also as addresses, as curl, and with JSON over many lines', () => {
  for (const l of ['start node s.mjs', 'start s.mjs', 'start the server with node s.mjs', 'start server: node s.mjs', 'run node s.mjs', 'run node s.mjs &', 'node s.mjs']) assert.deepEqual(steps(l, 'GET /', 'status 200')[0], { do: 'start', command: 'node s.mjs' }, l);
  const ask = (...l: string[]) => steps('start node s.mjs', ...l, 'status 200')[1];
  for (const l of ['GET /people', 'GET http://localhost:3000/people', 'get /people', 'GET people', 'request GET /people', 'curl http://localhost:3000/people', 'GET: /people']) { const { port, ...s } = ask(l); assert.deepEqual(s, { do: 'ask', method: 'GET', path: '/people', headers: [] }, l); assert.equal(port, l.includes('3000') ? 3000 : undefined); }
  const al = { do: 'ask', method: 'POST', path: '/people', headers: [], body: '{"name":"Al"}' };
  for (const l of [['POST /people {"name":"Al"}'], ['POST /people with body {"name":"Al"}'], ['POST /people', 'body {"name":"Al"}'], ['POST /people', '{"name":"Al"}']]) assert.deepEqual(ask(...l), al, l[0]);
  assert.deepEqual(JSON.parse(ask('POST /people {', '  "name": "Al",', '  "tags": ["a"]', '}').body), { name: 'Al', tags: ['a'] });
  assert.deepEqual(JSON.parse(ask('POST /people {name: \'Al\'}').body), { name: 'Al' }); assert.equal(ask('POST /people {not json').body, '{not json', 'a broken one is sent as it is'); assert.equal(ask('POST /people {bad}').body, '{bad}');
  assert.deepEqual(ask('curl -s -X POST http://localhost:3000/people -H "X-A: 1" -d \'{"name":"Al"}\''), { ...al, headers: [['X-A', '1']], port: 3000 });
  assert.equal(ask('GET /me as abc').as, 'abc'); assert.deepEqual(ask('GET /me header X-A: b c, header Cookie: a=1; b=2').headers, [['X-A', 'b c'], ['Cookie', 'a=1; b=2']]); assert.deepEqual(ask('GET /me', 'header X-A: b').headers, [['X-A', 'b']]);
  assert.equal(ask('GET /s?q=two words').path, '/s?q=two%20words'); assert.equal(ask('POST /login a=b&c=d').body, 'a=b&c=d');
  assert.deepEqual(steps('start node s.mjs', 'GET / -> 200', 'stop', 'start again', 'GET / -> 200').map(s => s.do), ['start', 'ask', 'want', 'stop', 'start', 'ask', 'want']);
  assert.deepEqual(steps('start node s.mjs', 'POST /login {"a":1}', 'keep json token as T', 'GET /me as {T}', 'status 200')[2], { do: 'keep', from: 'json', path: 'token', name: 't' });
  for (const l of ['save token as T', 'keep T = json token', 'keep the token as {T}']) assert.equal(steps(...GET, l, 'status 200')[2].path, 'token', l);
});

test('what must come out is read in many forms', () => {
  const says = (t: string, more = {}) => [{ kind: 'says', texts: [t], ...more }];
  for (const l of ['says Total: 5', 'says: Total: 5', 'prints Total: 5', 'it should print Total: 5', 'output contains Total: 5', 'stdout contains Total: 5', 'stdout: Total: 5', 'expect: says Total: 5', 'then it shows Total: 5', '-> Total: 5']) assert.deepEqual(wants(l), says('Total: 5'), l);
  for (const l of ['says "Milk"', 'expect "Milk"', 'stdout contains "Milk"', 'shows `Milk`']) assert.deepEqual(wants(l), says('Milk', { exact: true }), l);
  for (const l of ['says not Milk', 'does not say Milk', 'output does not contain Milk', 'should not print Milk']) assert.deepEqual(wants(l), says('Milk', { not: true }), l);
  assert.deepEqual(wants('says not found'), says('not found')); assert.deepEqual(wants('says "not Milk"'), says('not Milk', { exact: true }));
  assert.deepEqual(wants('output is 5'), says('5', { whole: true })); assert.equal(wants('says "A" and "B"').length, 2); assert.deepEqual(wants('says "A" or "B"')[0].texts, ['A', 'B']);
  for (const l of ['error says no such file', 'stderr contains no such file', 'error: no such file', 'stderr: no such file']) assert.deepEqual(wants(l), says('no such file', { err: true }), l);
  assert.deepEqual(wants('says nothing'), [{ kind: 'nothing' }]); assert.deepEqual(wants('stderr is empty'), [{ kind: 'nothing', err: true }]); assert.deepEqual(wants('prints 3 lines'), [{ kind: 'lines', n: 3 }]);
  for (const l of ['exit 0', 'exit code 0', 'exits with code 0', 'succeeds', 'status 0', '-> 0', 'returns 0']) assert.deepEqual(wants(l), [{ kind: 'exit', codes: [0] }], l);
  for (const l of ['exit not 0', 'exit code != 0', 'exit nonzero', 'non-zero exit', 'fails', 'exit code is not 0']) assert.deepEqual(wants(l), [{ kind: 'exit', codes: [0], not: true }], l);
  for (const l of ['201', '-> 201', 'status 201', 'status: 201', 'HTTP 201', 'returns 201', 'responds with 201', 'exit 201', 'expect 201 Created', 'returns status 201']) assert.deepEqual(wants(l, ...GET), [{ kind: 'status', codes: [201] }], l);
  assert.deepEqual(wants('status 400 or 422', ...GET)[0].codes, [400, 422]); assert.deepEqual(wants('status 4xx', ...GET)[0].codes, [4]); assert.deepEqual(wants('200, says ok, json name = Al', ...GET).map(w => w.kind), ['status', 'says', 'json']);
  assert.deepEqual(wants('says Added milk, status open'), says('Added milk, status open'), 'a comma belongs to the text when no other wish follows');
  const json = (path: string, op: string, value = '') => [{ kind: 'json', path, op, value }];
  for (const l of ['json [0].name = Al', 'json $[0].name == Al', 'json [0].name is Al', 'expect json [0].name to be Al']) assert.deepEqual(wants(l), json('[0].name', '=', 'Al'), l);
  for (const l of ['json people length 3', 'json people.length = 3', 'json people.length is 3']) assert.deepEqual(wants(l), json('people.length', '=', '3'), l);
  assert.deepEqual(wants('json count >= 3'), json('count', '>=', '3')); assert.deepEqual(wants('json items count 3'), json('items.length', '=', '3')); assert.deepEqual(wants('json items is empty'), json('items.length', '=', '0')); assert.deepEqual(wants('200 or 204', ...GET)[0].codes, [200, 204]);
  assert.deepEqual(wants('json length 3'), json('length', '=', '3')); assert.deepEqual(wants('json a > 5'), json('a', '>', '5')); assert.deepEqual(wants('json a != 5'), json('a', '!=', '5')); assert.deepEqual(wants('json a contains x'), json('a', 'has', 'x')); assert.deepEqual(wants('json a exists'), json('a', 'there')); assert.deepEqual(wants('json a is missing'), json('a', 'gone')); assert.deepEqual(wants('json {"ok":true}'), json('', 'like', '{"ok":true}'));
  assert.deepEqual(wants('file out.csv says a,b'), [{ kind: 'file', name: 'out.csv', op: 'has', text: 'a,b' }]); assert.deepEqual(wants('no file out.csv')[0].op, 'gone'); assert.deepEqual(wants('header content-type says json', ...GET), [{ kind: 'header', name: 'content-type', op: 'has', text: 'json' }]);
});

test('one text, a list of objects and a list as text are read like a list of lines', () => {
  const want = steps('run node x.mjs', 'says hi', 'exit 0');
  for (const l of ['run node x.mjs\nsays hi\nexit 0', '```\nrun node x.mjs\nsays hi\nexit 0\n```', '["run node x.mjs","says hi","exit 0"]', [{ run: 'node x.mjs', says: 'hi', exit: 0 }], [{ run: 'node x.mjs', expect: ['says hi', 'exit 0'] }]]) assert.deepEqual(parseProgram(l as any).map(({ line: _, ...s }) => s), want, JSON.stringify(l));
});

test('what cannot be a check is refused in words that say how to write it', () => {
  const bad = (re: RegExp, ...l: string[]) => assert.throws(() => parseProgram(l), (e: Error) => { assert.match(e.message, re, l.join(' / ')); assert.match(e.message, /"run COMMAND"/); return true; });
  bad(/does nothing yet/); bad(/does not say what must come out/, 'run node x.mjs'); bad(/does not say what must come out/, ...GET); bad(/nothing was done before/, 'says hi', 'run node x.mjs');
  bad(/cannot read "the total is right"/, 'run node x.mjs', 'the total is right'); bad(/needs a server/, 'GET /', '200'); bad(/when the server is stopped/, ...GET, 'stop', 'GET /', '200');
  bad(/\{ID\} was never set/, 'start node s.mjs', 'GET /people/{ID}', '200'); bad(/":id" .* never filled in/, 'start node s.mjs', 'GET /people/:id', '200'); bad(/\{T\} was never set/, 'start node s.mjs', 'GET /me as {T}', '200');
  bad(/Atlas asks no other/, 'start node s.mjs', 'GET https://example.com/', '200'); bad(/Atlas asks no other/, 'start node s.mjs', 'GET //example.com/', '200'); bad(/no exit code/, 'start node s.mjs', 'exit 0');
  for (const v of [undefined, null, 5, {}, [[]]]) assert.throws(() => parseProgram(v as any), /Write one thing/);
});

// ---------- judging

test('what came out is judged, and the sentence says what it really was', () => {
  const run = (out: string, err = '', code = 0): Came => ({ of: 'run', out, err, code }), ok = (l: string, c: Came) => { for (const w of wants(l, ...(c.of === 'ask' ? GET : []))) assert.equal(judge(w as Want, c), null, l); }, no = (l: string, c: Came, re: RegExp) => assert.match(wants(l, ...(c.of === 'ask' ? GET : [])).map(w => judge(w as Want, c)).join(' '), re, l);
  ok('says total: 5', run('Total:   5\r\n')); no('says "total: 5"', run('Total: 5'), /other capital letters/); ok('says Total', run('\u001B[32mTotal\u001B[0m')); no('says not Total', run('Total'), /not to say "Total", but it does/); ok('says bad', run('', 'bad\n', 1)); no('error says bad', run('bad'), /ordinary output, not as an error/);
  ok('exit not 0', run('', '', 2)); no('exit 0', run('', '', 2), /exit code 0, but it was 2/); ok('says {"a":1}', run('{ "a": 1 }')); ok('prints 2 lines', run('a\n\nb\n')); no('output is 5', run('15'), /exactly "5"/); no('says Milk 5', run(`${'x\n'.repeat(400)}Milk is 4`), /nearest line is: Milk is 4/);
  const people: Came = { of: 'ask', status: 200, headers: { 'content-type': 'application/json' }, err: '', out: '{"people":[{"name":"Al","age":5},{"name":"Bo","age":"7"}],"total":2,"none":null}' };
  for (const l of ['json people[0].name = Al', 'json people.0.name = "Al"', 'json people length 2', 'json total = 2', 'json people[1].age = 7', 'json people[-1].name = Bo', 'json total > 1', 'json total <= 2', 'json people contains Al', 'json none exists', 'json none = null', 'json other is missing', 'json {"total":2}', 'json body.total = 2', 'json people[0] = {"age":5,"name":"Al"}', 'status 2xx', 'header content-type contains json', 'json people[0].name != Bo']) ok(l, people);
  no('json total = 3', people, /json total to be 3, but it is 2/); no('json people[1].age = "8"', people, /it is "7"/); no('json x.y = 3', people, /no such thing/); no('status 404', people, /status 404, but it was 200/); no('json a = 1', { ...people, out: '<p>' }, /not JSON/); no('json total = "2"', people, /it is 2/);
  assert.deepEqual(jsonOf('Loaded 2 rows\n{"a": [1, 2]}\ndone'), { a: [1, 2] }); assert.equal(jsonOf('no'), undefined); assert.equal(at({ a: { b: 1 } }, 'a.__proto__.x'), undefined);
  assert.deepEqual(fill({ do: 'ask', path: '/a/{ID}', body: '{x} {id}' }, new Map([['id', '7']])), { do: 'ask', path: '/a/7', body: '{x} 7' });
});

test('the facts are short, begin with what is wrong and show what came out', () => {
  const long = 'x'.repeat(50_000), trace = `file:///a/b.mjs:3\n${'  code\n'.repeat(120)}TypeError: total is not a function\n    at a`;
  for (const f of [tell(['Wanted A.'], [{ line: 'run node a.mjs', came: { of: 'run', code: 1, out: 'nope', err: '' } }, { line: 'run node b.mjs', came: { of: 'run', code: 0, out: long, err: trace } }]), tell([], Array.from({ length: 9 }, (_, i) => ({ line: `run node ${i}`, came: { of: 'run' as const, code: 0, out: long, err: '' } })))]) assert.ok(f.length < 1050, String(f.length));
  const f = tell(['Wanted A.'], [{ line: 'run node a.mjs', came: { of: 'run', code: 1, out: '', err: 'no file' } }, { line: 'run node b.mjs', came: { of: 'run', code: 0, out: long, err: trace } }]);
  assert.match(f, /^Wanted A\.\nrun node b\.mjs\nexit code 0\nprinted: xxx/); assert.match(f, /50,000 characters in all/); assert.match(f, /TypeError: total is not a function/); assert.match(f, /Before that: run node a\.mjs, exit code 1/);
});

// ---------- running

const rigs: Rig[] = []; after(async () => { for (const r of rigs) await r.close(); });
/** A core and a project in it where Atlas may run commands without asking. */
async function bench(files: Record<string, string>, free = true) {
  const rig = await makeRig(); rigs.push(rig); const { core } = rig, dir = tmpDir('trial project'); let asked = 0;
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  const w = core.workspaces.add(dir, true, 'things'); core.parts.terminal.allow(w.id); core.tools.on('ask', () => { asked++; }); if (free) core.guards.set({ id: 'askRun', lift: true, minutes: 15 });
  const stop = new AbortController(), ctx: any = { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: w.id, signal: stop.signal }, t = core.parts.trials;
  return { rig, core, dir, w, ctx, stop, asked: () => asked, may: (c = ctx): boolean => t.may(c), run: (program: string[], o = {}, c = ctx): Promise<Outcome> => t.run({ program }, c, o), names: () => fs.readdirSync(dir).sort() };
}
/** The scratch copies on this PC now. */
const copies = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('atlas-trial-')).length;
const good = (r: Outcome) => { assert.equal(r.ok, true, r.facts); return r.facts; };

const MONEY = `import fs from 'node:fs';
const [,, what, a] = process.argv, F = 'money.json', all = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, 'utf8')) : [];
if (what === 'import') { for (const l of fs.readFileSync(a, 'utf8').trim().split('\\n').slice(1)) { const [date, amount] = l.split(','); all.push({ date, amount: Number(amount) }); } fs.writeFileSync(F, JSON.stringify(all)); console.log('Imported ' + all.length); }
else if (what === 'list') console.log(a === '--json' ? JSON.stringify(all) : all.map(x => x.date + ' ' + x.amount).join('\\n') || 'Nothing yet');
else if (what === 'ask') { let s = ''; for await (const c of process.stdin) s += c; console.log('Hello ' + s.trim().split('\\n').join(' and ')); }
else { console.error('Unknown command: ' + what); process.exit(2); }
`;
test('a command line program is tried in a copy, and the project stays as it was', async () => {
  const b = await bench({ 'money.mjs': MONEY, 'money.json': '[{"date":"2020-01-01","amount":1}]' }), was = copies();
  assert.equal(b.may(), true);
  const f = good(await b.run(['file bank.csv: date,amount\\n2026-03-01,5\\n2026-03-02,7', 'run node money.mjs import bank.csv', 'says Imported 3', 'exit 0', 'run node money.mjs list --json', 'json length 3', 'json [1].amount = 5', 'keep json [2].date as D', 'run node money.mjs list', 'says {D} 7', 'file money.json says 2026-03-02']));
  assert.match(f, /run node money\.mjs import bank\.csv\nexit code 0\nprinted: Imported 3/); assert.ok(f.length <= 1000);
  assert.deepEqual(b.names(), ['money.json', 'money.mjs']); assert.equal(fs.readFileSync(path.join(b.dir, 'money.json'), 'utf8'), '[{"date":"2020-01-01","amount":1}]'); assert.equal(copies(), was, 'the copy is gone'); assert.equal(b.asked(), 0);
  good(await b.run(['run node money.mjs dance', 'exit 2', 'error says Unknown command: dance', 'says not Imported'])); good(await b.run(['run node money.mjs ask with input: Al\\nBo', 'says Hello Al and Bo'])); good(await b.run(['run node money.mjs ask', 'says Hello']));
  good(await b.run([`run node "${path.join(b.dir, 'money.mjs')}" import bank.csv`, 'exit not 0'])); assert.deepEqual(b.names(), ['money.json', 'money.mjs'], 'the project named by its whole path is the copy too');
  const r = await b.run(['run node money.mjs import none.csv', 'run node money.mjs list', 'says 2026-03-01 5', 'exit 1']); assert.equal(r.ok, false); assert.ok(!r.hint && !r.cannot);
  assert.match(r.facts, /^Wanted it to say "2026-03-01 5", but it does not\.\nWanted exit code 1, but it was 0\.\nrun node money\.mjs list\nexit code 0\nprinted: 2020-01-01 1\nBefore that: run node money\.mjs import none\.csv, exit code 1, printed: nothing, errors: /); assert.doesNotMatch(r.facts, /atlas-trial/);
});

test('what cannot be tried is told apart from what is wrong', async () => {
  const b = await bench({ 'a.mjs': 'import "not-there-at-all";', 'b.mjs': 'import "./gone.mjs";', 'c.mjs': 'import fs from "node:fs"; fs.readFileSync(".env"); console.log("fine");', '.env': 'PASSWORD=very-private' });
  const is = async (l: string[], re: RegExp, what: 'hint' | 'cannot' | 'wrong') => { const r = await b.run(l); assert.equal(r.ok, false); assert.match(r.facts, re); assert.deepEqual([!!r.hint, !!r.cannot], [what === 'hint', what === 'cannot'], r.facts); assert.doesNotMatch(r.facts, /very-private/); };
  await is(['run frobnicate-9 now', 'exit 0'], /"frobnicate-9" is not installed/, 'cannot'); await is(['run node a.mjs', 'exit 0'], /package "not-there-at-all" is not installed/, 'cannot'); await is(['run node b.mjs', 'exit 0'], /exit code 0, but it was 1/, 'wrong'); await is(['run node none.mjs', 'exit 0'], /Cannot find module/, 'wrong');
  await is(['run node c.mjs', 'says fine'], /has no \.env, because such files usually hold passwords/, 'hint'); good(await b.run(['file .env: PASSWORD=x', 'run node c.mjs', 'says fine'])); assert.match(fs.readFileSync(path.join(b.dir, '.env'), 'utf8'), /very-private/);
  await is(['tidy it up'], /cannot read "tidy it up"/, 'hint'); for (const p of ['../x.txt', '/etc/x.txt']) await is([`file ${p}: x`, 'run node b.mjs', 'exit 1'], /path inside the project/, 'hint');
  assert.equal((await b.run(['run node b.mjs', 'exit 1'], { until: Date.now() - 1 })).cannot, true);
});

test('a command that hangs is ended, a server that was run is told, and endless output does no harm', async () => {
  const had = LIMITS.command; LIMITS.command = 2; try {
    const b = await bench({ 'hang.mjs': 'console.log("begun"); setInterval(() => {}, 1000);', 'serve.mjs': 'console.log("Server listening on port 1"); setInterval(() => {}, 1000);', 'flood.mjs': 'const x = "y".repeat(65536) + "\\n"; let n = 0; const go = () => { while (n++ < 200) if (!process.stdout.write(x)) return process.stdout.once("drain", go); console.log("THE END"); }; go();', 'child.mjs': 'import { spawn } from "node:child_process"; const c = spawn(process.execPath, ["hang.mjs"], { stdio: "ignore" }); console.log("child " + c.pid); setInterval(() => {}, 1000);' });
    let r = await b.run(['run node hang.mjs', 'says begun']); assert.equal(r.ok, false); assert.ok(!r.hint && !r.cannot); assert.match(r.facts, /did not end within 2 seconds and was stopped.*\n.*\nit never ended\nprinted: begun/);
    r = await b.run(['run node serve.mjs', 'exit 0']); assert.equal(r.hint, true); assert.match(r.facts, /Write "start" instead of "run"/);
    LIMITS.command = 20; const f = good(await b.run(['run node flood.mjs', 'says THE END'])); assert.ok(f.length < 1000); assert.match(f, /13,\d{3},\d{3} characters in all/);
    LIMITS.command = 2; r = await b.run(['run node child.mjs', 'exit 0']); const pid = Number(/child (\d+)/.exec(r.facts)![1]); await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, 5000, 'what it started is ended too');
    // The caller's own end counts as "not known", and Stop ends it at once.
    LIMITS.command = 20; r = await b.run(['run node hang.mjs', 'says begun'], { until: Date.now() + 1500 }); assert.equal(r.cannot, true, r.facts);
    const began = Date.now(), going = b.run(['run node hang.mjs', 'says begun']); await until(() => b.core.parts.terminal.term.running() > 0); b.stop.abort(); r = await going; assert.equal(r.cannot, true); assert.match(r.facts, /Stopped/); assert.ok(Date.now() - began < 8000); assert.equal(b.core.parts.terminal.term.running(), 0);
  } finally { LIMITS.command = had; }
});

const SERVER = (listen: string) => `import http from 'node:http'; import fs from 'node:fs';
const F = 'people.json', all = fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, 'utf8')) : [];
http.createServer(async (q, s) => {
  let b = ''; for await (const c of q) b += c; const say = (n, v, h = {}) => { s.writeHead(n, { 'Content-Type': 'application/json', ...h }); s.end(JSON.stringify(v)); };
  if (q.url === '/slow') return; if (q.url === '/drip') { s.writeHead(200); s.write('one'); return; } if (q.url === '/cut') return q.socket.destroy(); if (q.url === '/die') process.exit(3); if (q.url === '/away') return say(302, {}, { Location: 'http://127.0.0.1:' + process.env.ELSE });
  if (q.url === '/login') return say(200, { token: 't0k-1' }); if (q.url === '/me') return say(q.headers.authorization === 'Bearer t0k-1' ? 200 : 401, { me: q.headers.authorization ?? null });
  if (q.method === 'POST') { let v; try { v = JSON.parse(b); } catch { console.error('bad body: ' + b); return say(400, { error: 'not JSON' }); } all.push(v); fs.writeFileSync(F, JSON.stringify(all)); return say(201, { id: all.length, ...v }); }
  say(200, all);
}).listen(${listen});
`;
test('a server gets a port of its own, is asked, keeps its data over a restart in the copy, and is ended', async () => {
  const b = await bench({ 's.mjs': SERVER('process.env.PORT, () => console.log("ready on " + process.env.PORT)') });
  good(await b.run(['start node s.mjs', 'says ready on', 'GET /people', 'status 200', 'json length 0', 'POST /people {"name":"Al"}', 'status 201', 'json id = 1', 'json name = Al', 'stop', 'start again', 'GET http://localhost:3000/people', '200', 'json [0].name = Al', 'header content-type says json']));
  good(await b.run(['run node s.mjs', 'POST /login {"a":1}', 'keep json token as T', 'GET /me as {T} -> 200', 'says {T}', 'GET /me header Authorization: Bearer {T}', 'status 200', 'GET /me -> 401', 'POST /people {not json', 'status 400', 'json error contains JSON']));
  assert.deepEqual(b.names(), ['s.mjs']); assert.equal(b.core.parts.terminal.term.running(), 0);
  const r = await b.run(['start node s.mjs', 'POST /people {broken', 'status 201', 'says Al']); assert.equal(r.ok, false); assert.match(r.facts, /^Wanted status 201, but it was 400\.\nWanted the answer to say "Al", but it does not\.\nPOST \/people \{broken\nstatus 400\nbody: \{"error":"not JSON"\}\nthe server printed: bad body: \{broken/);
  assert.equal((await b.run(['start node s.mjs', 'POST /login {"a":1}', 'keep json nothing as T', 'GET /me as {T} -> 200'])).facts.split('\n')[0], 'Wanted to keep json nothing, but there is no such thing in the answer.');
});

test('servers that never answer, die, or were never servers are told as they are', async () => {
  const had = { ...LIMITS }; Object.assign(LIMITS, { request: 1, start: 2 }); let hits = 0; const other = http.createServer((_q, s) => { hits++; s.end('other'); }); await new Promise<void>(r => { other.listen(0, '127.0.0.1', () => r()); }); process.env.ELSE = String((other.address() as net.AddressInfo).port);
  try {
    const b = await bench({ 's.mjs': SERVER('process.env.PORT'), 'mute.mjs': 'console.log("thinking"); setInterval(() => {}, 1000);', 'dead.mjs': 'console.error("Broken: no database"); process.exit(4);', 'tcp.mjs': 'import net from "node:net"; net.createServer(s => { s.on("error", () => {}); }).listen(process.env.PORT);' });
    const no = async (l: string[], re: RegExp) => { const r = await b.run(l); assert.equal(r.ok, false); assert.ok(!r.hint && !r.cannot, r.facts); assert.match(r.facts, re); };
    await no(['start node s.mjs', 'GET /slow', 'status 200'], /did not answer this request within 1 seconds/); await no(['start node s.mjs', 'GET /cut', 'status 200'], /gave no answer.*\n.*\nno answer\nthe server printed: The connection was cut/); await no(['start node tcp.mjs', 'GET /', 'status 200'], /did not answer this request/);
    await no(['start node s.mjs', 'GET /die', 'status 200'], /gave no answer/); await no(['start node mute.mjs', 'GET /', 'status 200'], /did not answer within 2 seconds.*PORT.*[\s\S]*thinking/); await no(['start node dead.mjs', 'GET /', 'status 200'], /ended by itself with exit code 4[\s\S]*no database/);
    good(await b.run(['start node s.mjs', 'GET /drip', 'says one'])); good(await b.run(['start node mute.mjs', 'says thinking']));
    // A redirect is shown and not followed, so nothing but the server of the check is ever asked.
    good(await b.run(['start node s.mjs', 'GET /away', 'status 302', `header location says ${process.env.ELSE}`])); assert.equal(hits, 0); assert.equal(b.core.parts.terminal.term.running(), 0);
  } finally { Object.assign(LIMITS, had); delete process.env.ELSE; other.close(); }
});

const free = () => new Promise<number>(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => r(port)); }); });
test('a server with a port of its own is found, and a stranger on that port is never asked', async () => {
  const p = await free(), b = await bench({ 'loud.mjs': SERVER(`${p}, () => console.log("Server running at http://localhost:${p}")`), 'quiet.mjs': SERVER(String(p)) });
  good(await b.run(['start node loud.mjs', 'GET /people -> 200'])); good(await b.run(['start node quiet.mjs', 'GET /people -> 200', 'stop', 'start again', 'GET /people -> 200'])); good(await b.run([`start node quiet.mjs`, `GET http://localhost:${p}/people -> 200`]));
  // Two at once want the same port: one waits for the other.
  for (const r of await Promise.all([1, 2, 3].map(() => b.run(['start node loud.mjs', 'POST /people {"name":"Al"} -> 201', 'wait 300', 'GET /people', 'json length 1'])))) good(r);
  let hits = 0; const other = http.createServer((_q, s) => { hits++; s.end('[]'); }); await new Promise<void>(r => { other.listen(p, () => r()); });
  try { const r = await b.run(['start node loud.mjs', 'GET /people -> 200']); assert.equal(r.cannot, true, r.facts); assert.match(r.facts, /another program on this PC uses/); assert.equal(hits, 0); } finally { other.close(); }
});

test('several checks run at the same time, each with a copy of its own', async () => {
  const b = await bench({ 'money.mjs': MONEY, 's.mjs': SERVER('process.env.PORT') });
  const all = await Promise.all([1, 2, 3, 4, 5].map(n => (n % 2 ? b.run([`file b.csv: date,amount\\n2026-01-0${n},${n}`, 'run node money.mjs import b.csv -> Imported 1', 'run node money.mjs list', `output is 2026-01-0${n} ${n}`]) : b.run(['start node s.mjs', `POST /p {"n":${n}} -> 201`, 'GET /p', 'json length 1', `json [0].n = ${n}`]))));
  for (const r of all) good(r); assert.deepEqual(b.names(), ['money.mjs', 's.mjs']);
});

test('Python programs and servers are tried too', { skip: !PY && 'Python is not here' }, async () => {
  const b = await bench({ 'todo.py': 'import pathlib, sys\nf = pathlib.Path.home() / ".todo-of-a-trial"\nold = f.read_text(encoding="utf8") if f.exists() else ""\nif sys.argv[1:]:\n    f.write_text(old + sys.argv[1] + "\\n", encoding="utf8")\n    print("Added " + sys.argv[1])\nelse:\n    print(old or "Nothing")\n',
    'web.py': 'import http.server, os\nclass H(http.server.BaseHTTPRequestHandler):\n    def do_GET(self):\n        self.send_response(200); self.end_headers(); self.wfile.write(b"hello from python")\nhttp.server.HTTPServer(("127.0.0.1", int(os.environ["PORT"])), H).serve_forever()\n', 'lib.py': 'import surely_not_here\n' });
  // What it keeps in the home folder is there for the next command, and never in the person's own.
  good(await b.run(['run python todo.py', 'says Nothing', 'run python todo.py Brötchen', 'says Added Brötchen', 'run python3 todo.py', 'says Brötchen'])); assert.ok(!fs.existsSync(path.join(os.homedir(), '.todo-of-a-trial')));
  good(await b.run(['start python3 web.py', 'GET /', 'status 200', 'says hello from python'])); assert.equal((await b.run(['run python lib.py', 'exit 0'])).cannot, true);
});

test('the copy leaves out what is large, private or made, and reaches packages through a link', async () => {
  const from = tmpDir('copy from'), to = path.join(tmpDir('copy to'), 'x'), put = (f: string, t = 'x') => { fs.mkdirSync(path.dirname(path.join(from, f)), { recursive: true }); fs.writeFileSync(path.join(from, f), t); }, away = tmpDir('copy away');
  for (const f of ['a.js', 'src/b.js', '.git/config', '.env', 'id_rsa', '__pycache__/x.pyc', 'node_modules/p/index.js', 'web/node_modules/q/index.js', 'dist/cli.js']) put(f); put('big.bin', 'x'.repeat(3000)); fs.writeFileSync(path.join(away, 'secret.txt'), 'x'); fs.chmodSync(path.join(from, 'a.js'), 0o444);
  if (!WIN) { fs.symlinkSync(path.join(from, 'src'), path.join(from, 'same')); fs.symlinkSync(away, path.join(from, 'out')); }
  const had = LIMITS.one; LIMITS.one = 2000; let left; try { left = await copyProject(from, to, new AbortController().signal); } finally { LIMITS.one = had; }
  assert.deepEqual(fs.readdirSync(to).sort(), ['a.js', 'dist', 'node_modules', ...(WIN ? [] : ['same']), 'src', 'web']); assert.deepEqual([left.hidden.sort(), left.large], [['.env', 'id_rsa'], ['big.bin']]);
  assert.equal(fs.readFileSync(path.join(to, 'web/node_modules/q/index.js'), 'utf8'), 'x'); fs.writeFileSync(path.join(to, 'a.js'), 'new'); if (!WIN) { fs.writeFileSync(path.join(to, 'same/b.js'), 'new'); assert.equal(fs.readFileSync(path.join(from, 'src/b.js'), 'utf8'), 'x'); }
  await throwAway(to); assert.ok(!fs.existsSync(to)); assert.ok(fs.existsSync(path.join(from, 'node_modules/p/index.js')), 'what a link leads to stays');
  const most = LIMITS.files; LIMITS.files = 2; try { await assert.rejects(copyProject(from, to, new AbortController().signal), /too large/); } finally { LIMITS.files = most; }
});

test('no question is ever brought up, and nothing runs where one would be needed', async () => {
  const b = await bench({ 'x.mjs': 'import fs from "node:fs"; fs.writeFileSync("ran", ""); console.log("hi");' }, false), check = ['run node x.mjs', 'says hi'];
  const no = async (c = b.ctx) => { assert.equal(b.may(c), false); const r = await b.run(check, {}, c); assert.equal(r.cannot, true); assert.match(r.facts, /may not run this here without asking/); assert.equal(b.asked(), 0); };
  await no(); assert.equal((await b.run(['nonsense'])).hint, true); b.core.guards.set({ id: 'askRun', lift: true, minutes: 15 }); assert.equal(b.may(), true); good(await b.run(check));
  await no({ ...b.ctx, remote: 'other-pc' }); await no({ ...b.ctx, later: true }); await no({ ...b.ctx, workspaceId: undefined }); b.core.parts.terminal.term.setAllowed(b.w.id, false); await no();
});

test('a command that takes files away outside the copy asks first, also where commands run freely', async () => {
  const b = await bench({ 'x.mjs': '' }, false), out = path.join(b.dir, 'x.mjs').replaceAll('\\', '/'), asks = (...program: string[]): boolean => b.core.tools.wouldAskFor('try_program', { program }, b.ctx);
  b.core.parts.terminal.door.free = () => true;      // as in a folder where Atlas works freely, in a box
  for (const l of ['node x.mjs', 'rm x.mjs', 'rm ./data/a.json']) assert.equal(asks(`run ${l}`, 'exit 0'), false, l);
  for (const l of [`rm ${out}`, 'rm ../x.mjs', 'rm data/../../x.mjs', `cd ${path.dirname(out)} && rm x.mjs`, 'del C:\\Users\\you\\x.mjs', 'rm ~/x.mjs']) assert.equal(asks(`run ${l}`, 'exit 0'), true, l);
  assert.equal(asks(`start rm ${out} && node x.mjs`, 'GET /', 'status 200'), true);
  assert.equal((await b.run([`run rm ${out}`, 'exit 0'])).cannot, true); assert.equal(b.asked(), 0); assert.deepEqual(b.names(), ['x.mjs']);
});

test('a model can use it itself: asked with every line, and told what came out', async () => {
  const b = await bench({ 'x.mjs': 'console.log("hi");' }, false), call = (program: any, answer?: boolean) => { const p = b.core.tools.call({ id: 'c', name: 'try_program', args: { program } }, b.ctx); if (answer !== undefined) void until(() => b.core.tools.approvals().length > 0).then(() => { seen = b.core.tools.approvals()[0]; b.core.tools.answer(seen.id, answer); }); return p; }; let seen: any;
  let r = await call(['run node x.mjs', 'says hi'], true); assert.equal(r.ok, true, r.text); assert.match(r.text, /^All of it came out as the check says\.\nrun node x\.mjs\nexit code 0\nprinted: hi/); assert.match(seen.summary, /in "things": run node x\.mjs.*says hi/); assert.equal(b.asked(), 1);
  r = await call(['run node x.mjs', 'says ho'], true); assert.equal(r.ok, true); assert.match(r.text, /^NOT as the check says\.\nWanted it to say "ho"/); r = await call(['run node x.mjs', 'says hi'], false); assert.equal(r.ok, false); const n = b.asked();
  r = await call(['run node x.mjs']); assert.equal(r.ok, false); assert.match(r.text, /does not say what must come out/); assert.equal(b.asked(), n, 'what cannot run is not asked about'); assert.equal((await call(['run node x.mjs', `says ${'x'.repeat(4000)}`])).ok, false); assert.equal(b.asked(), n);
});

test('copies left by a crash are deleted at the next start, and closing Atlas ends what runs', async () => {
  const b = await bench({ 'hang.mjs': 'setInterval(() => {}, 1000);' }), { dir } = b.rig, scratch = path.join(dir, 'confine', 'scratch', 'abc', 'trial-left'), base = await b.core.parts.terminal.trialFolder(b.w.id, b.ctx); fs.writeFileSync(path.join(base, 'x'), 'x'); fs.mkdirSync(scratch, { recursive: true });
  const going = b.run(['run node hang.mjs', 'exit 0']); await until(() => b.core.parts.terminal.term.running() > 0); rigs.splice(rigs.indexOf(b.rig), 1); await b.rig.close(); assert.equal((await going).cannot, true); assert.ok(fs.existsSync(base));
  const again = await makeRig({ dir }); rigs.push(again); await until(() => !fs.existsSync(base) && !fs.existsSync(scratch), 8000, 'the old copies to go');
});

test('in a box the project can only be looked at, and the copy lies where the box may write', { skip: WIN && 'only where a box is made with bubblewrap' }, async () => {
  const p = { program: '/bin/sh', args: ['-c', 'x'], cwd: '/d/s/trial-1/p', workspace: '/w', scratch: '/d/s', dataDir: '/d', home: '', exists: () => false }, line = (l: string[]) => l.join(' ');
  assert.match(line(bwrapArgs({ ...p, lookOnly: true, tellHome: '/d/s/trial-1/h' })), /--bind \/d\/s \/d\/s --ro-bind \/w \/w --setenv HOME \/d\/s\/trial-1\/h/); assert.match(line(bwrapArgs(p)), /--bind \/w \/w/); assert.match(line(flatpakArgs({ ...p, lookOnly: true })), /--sandbox-expose-path-ro=\/w/); assert.doesNotMatch(/allow file-write\*[^\n]*/.exec(macProfile({ workspace: '/w', scratch: '/s', dataDir: '/d', lookOnly: true }))![0], /"\/w"/);
  // A stand-in for bubblewrap that only goes to the folder and sets the home folder: this PC may not have the real one.
  const bin = tmpDir('bin'), said = path.join(bin, 'said'), was = process.env.PATH; fs.writeFileSync(path.join(bin, 'bwrap'), `#!/bin/bash\nprintf '%s ' "$@" >> '${said}'\nwhile [ "$1" != "--" ]; do if [ "$1" = "--chdir" ]; then cd "$2"; fi; if [ "$1" = "--setenv" ]; then export "$2=$3"; fi; shift; done\nshift\nexec "$@"\n`, { mode: 0o755 });
  confineTest.can = { can: true, how: 'bubblewrap' }; process.env.PATH = `${bin}${path.delimiter}${was}`;
  try {
    const b = await bench({ 'x.mjs': 'import fs from "node:fs"; fs.writeFileSync("ran", ""); console.log(process.cwd());', 's.mjs': SERVER('process.env.PORT') }, false); assert.equal(b.may(), false); b.core.workspaces.update(b.w.id, { free: true }); assert.equal(b.may(), true, 'where Atlas may work freely');
    good(await b.run(['run node x.mjs', 'exit 0', 'file ran exists', 'start node s.mjs', 'GET / -> 200'])); assert.equal(b.asked(), 0); assert.deepEqual(b.names(), ['s.mjs', 'x.mjs']);
    const args = fs.readFileSync(said, 'utf8'); assert.ok(args.includes(`--ro-bind ${b.dir} ${b.dir}`)); assert.match(args, /--chdir \S*confine\/scratch\/\w+\/trial-/); assert.deepEqual(fs.readdirSync(path.join(b.rig.dir, 'confine', 'scratch', b.w.id)).filter(f => f.startsWith('trial-')), []);
  } finally { confineTest.can = null; process.env.PATH = was; await sleep(0); }
});

test('what the person changes in the project while a program is tried is never taken back as its work', async () => {
  const b = await bench({ 'slow.mjs': 'console.log("begun"); setTimeout(() => {}, 1500);', 'mine.txt': 'old' }), ctx = { ...b.ctx, jobId: 'jperson' };
  const mark = b.core.answers.mark('jperson', b.w.id), going = b.run(['run node slow.mjs', 'says begun'], {}, ctx); await until(() => b.core.parts.terminal.term.running() > 0); await sleep(300);
  fs.writeFileSync(path.join(b.dir, 'mine.txt'), 'my own words'); fs.writeFileSync(path.join(b.dir, 'new.txt'), 'mine too'); good(await going);
  // In a real box the program can only look at the project, so nothing that changed there is noted at all.
  const box = b.core.parts.terminal.rights(b.w.id, ctx) === 'reduced' && cutsNetwork();
  assert.deepEqual(b.core.answers.review('jperson', b.w.id).map((f: any) => f.by), box ? [] : ['unsure', 'unsure']);
  assert.deepEqual(b.core.answers.backTo('jperson', b.w.id, mark).undone, []); assert.equal(fs.readFileSync(path.join(b.dir, 'mine.txt'), 'utf8'), 'my own words'); assert.ok(fs.existsSync(path.join(b.dir, 'new.txt')));
});

test('a check cannot reach the installed packages of the project through the link in the copy', async () => {
  const b = await bench({ 'node_modules/p/index.js': 'module.exports = 1;', 'package.json': '{}', 'a.mjs': '' }), there = () => fs.readdirSync(path.join(b.dir, 'node_modules'));
  for (const c of ['npm ci', 'npm install left-pad', 'cd . && npm i', 'pnpm add x', 'yarn', 'npm --silent uninstall p', 'python3 -m pip install x']) { const r = await b.run([`run ${c}`, 'exit 0']); assert.deepEqual([r.ok, r.hint], [false, true], `${c}: ${r.facts}`); assert.match(r.facts, /installs or removes packages/); }
  const r = await b.run(['file node_modules/fresh/index.js: x', 'run node a.mjs', 'exit 0']); assert.equal(r.hint, true, r.facts); assert.deepEqual(there(), ['p'], 'not even an empty folder is made there');
  good(await b.run(['run node -e "console.log(\'npm run x\')"', 'says npm run x'])); good(await b.run(['file deep/er/a.txt: x', 'run node a.mjs', 'file deep/er/a.txt exists']));
});

test('a program that keeps its data where the system says gets a place of the trial for it', async () => {
  const b = await bench({ 'where.mjs': 'console.log(["XDG_DATA_HOME", "XDG_CONFIG_HOME", "APPDATA", "LOCALAPPDATA"].map(k => process.env[k] ?? "none").join("\\n"));' }), away = tmpDir('real data'), names = ['XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'APPDATA', 'LOCALAPPDATA'], was = names.map(n => process.env[n]);
  for (const n of names) process.env[n] = away;
  try { const f = good(await b.run(['run node where.mjs', 'exit 0', `says not ${away}`])); assert.match(f, /home of the trial/); } finally { names.forEach((n, i) => { if (was[i] === undefined) delete process.env[n]; else process.env[n] = was[i]; }); }
});

test('a copy that lies inside the project is not copied into itself', async () => {
  const from = tmpDir('copy inside'), base = fs.mkdtempSync(path.join(from, 'atlas-trial-12345678-')), other = fs.mkdtempSync(path.join(from, 'atlas-trial-12345678-')); fs.writeFileSync(path.join(from, 'a.js'), 'x'); fs.writeFileSync(path.join(other, 'b.js'), 'x');
  await copyProject(from, path.join(base, 'p'), new AbortController().signal); assert.deepEqual(fs.readdirSync(path.join(base, 'p')), ['a.js']);
});

test('a good end without a word proves nothing', () => {
  const run = (out: string, err = '') => [{ came: { of: 'run' as const, out, err, code: 0 } }], s = (...l: string[]) => parseProgram(l);
  assert.equal(proves(s('run node a.mjs low 4', 'exit 0'), run('')), false); assert.equal(proves(s('run node a.mjs low 4', 'exit 0'), run('Nail: 3')), true); assert.equal(proves(s('run node a.mjs low 4', 'says nothing'), run('')), true); assert.equal(proves(s('run node a.mjs x', 'exit 1'), run('')), true);
});

test('a missing value in what a program says is a fault, whatever the check asked for', () => {
  assert.match(odd('run node a.mjs add Nail 5 exit code 0\nprinted: Nail: undefined'), /"Nail: undefined" came out/); assert.match(odd('printed: Total: NaN'), /NaN/); assert.match(odd('body: <li>[object Object]</li>'), /object Object/);
  for (const t of ['printed: Nail: 5', 'errors: x is undefined-safe.undefined2', 'printed: the value "undefined" is refused']) assert.equal(odd(t), '', t); assert.equal(odd('printed: undefined', 'Print undefined when nothing is there'), '');
});
