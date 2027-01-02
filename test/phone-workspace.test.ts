// The Workspace page of the owner's phone: what its requests answer (src/core/phone-desk/workspace.ts), and the small logic of the page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { makeRig, tmpDir } from './helpers.ts';

// The page's own files use the browser only when something is drawn.
Object.assign(globalThis, { window: Object.assign(new EventTarget(), {}), document: { createElement: () => ({ setAttribute() {}, addEventListener() {} }) } });
const { diffLines, countOf, differ, kindOf } = await import('../src/ui/member/workspace-kit.js') as any;
const { stageSteps, fileState } = await import('../src/ui/member/workspace-git.js') as any;

const ANSWER = '11111111-2222-4333-8444-555555555555';
async function open(t: { after(fn: () => unknown): void }, write = true) {
  const rig = await makeRig(); t.after(() => rig.close());
  const dir = tmpDir('phone-ws'), git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Ann', '-c', 'user.email=ann@example.com', ...a], { cwd: dir, stdio: 'ignore' });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n'); fs.writeFileSync(path.join(dir, 'b.txt'), 'b\n'); git('init', '-b', 'main'); git('add', '-A'); git('commit', '-m', 'First');
  const ws = rig.core.workspaces.add(dir, write, 'Garden'), phone = { id: 'a'.repeat(12), name: 'My phone', addedAt: 0, lastUsed: 0 };
  const ask = (asked: string, body?: unknown, ticket?: string): Promise<any> => { const [method, at] = asked.split(' '), u = new URL('http://x' + at); return rig.core.parts.phones.answer(method, u.pathname, async () => body ?? {}, phone, ticket, u.searchParams); };
  return { rig, dir, git, ask, id: ws.id, W: `/pc/workspaces/${ws.id}` };
}
const no = (status: number) => (e: any) => e.status === status;

test('where the versions stand: no name, no email address and no place on the PC goes to the phone', async t => {
  const { ask, git, dir, W } = await open(t); git('config', 'user.name', 'Ann Secret'); git('config', 'user.email', 'ann.secret@example.com'); git('remote', 'add', 'origin', '/home/ann/backup.git');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n2\n'); fs.writeFileSync(path.join(dir, '.env'), 'KEY=1\n');
  const g = await ask(`GET ${W}/git`), said = JSON.stringify(g);
  assert.ok(!/Secret|secret|backup/.test(said), said); assert.equal(g.signs, true); assert.equal(g.sends, true); assert.equal(g.sendsTo, '');
  assert.deepEqual(g.files.map((f: any) => [f.path, !!f.private]), [['a.txt', false], ['.env', true]]);
  const after = await ask(`POST ${W}/git`, { action: 'stage', files: ['a.txt'] }); assert.ok(!/Secret|backup/.test(JSON.stringify(after)));
  git('remote', 'set-url', 'origin', 'https://github.com/ann/shop.git'); assert.equal((await ask(`GET ${W}/git`)).github, 'https://github.com/ann/shop');
});

test('only the files that are chosen go into a version', async t => {
  const { ask, git, dir, W } = await open(t); git('config', 'user.name', 'Ann'); git('config', 'user.email', 'a@example.com');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'A\n'); fs.writeFileSync(path.join(dir, 'b.txt'), 'B\n'); fs.writeFileSync(path.join(dir, 'c.txt'), 'C\n'); git('add', 'b.txt');
  const { files } = await ask(`GET ${W}/git`), { steps, all } = stageSteps(files, new Set(['b.txt'])); assert.equal(all, false);
  for (const s of [...steps, { action: 'save', message: 'Chosen' }]) await ask(`POST ${W}/git`, s);
  assert.deepEqual((await ask(`GET ${W}/git`)).files.map((f: any) => f.path), ['b.txt']);
  const [v] = await ask(`GET ${W}/git/log`); assert.equal(v.subject, 'Chosen'); assert.deepEqual((await ask(`GET ${W}/git/version?version=${v.hash}`)).files.map((f: any) => f.path), ['a.txt', 'c.txt']);
  assert.deepEqual(stageSteps([{ path: 'x', staged: '.', unstaged: 'M' }], new Set()), { steps: [], all: true });
  assert.deepEqual(stageSteps([{ path: 'new', was: 'old', staged: 'R', unstaged: '.' }, { path: 'y', staged: 'D', unstaged: '.' }], new Set(['new'])).steps, [{ action: 'unstage', files: ['new', 'old'] }], 'what is staged already is not named again');
});

test('an older copy is shown beside the file as it is now', async t => {
  const { ask, W } = await open(t), { kept } = await ask(`POST ${W}/file`, { path: 'a.txt', text: 'one\nthree\n' });
  const k = await ask(`GET ${W}/kept/text?kept=${kept}`); assert.equal(k.text, 'one\ntwo\n'); assert.equal(k.same, false); assert.match(k.diff, /-three\n\+two/);
  await ask(`POST ${W}/restore`, { kept }); assert.equal((await ask(`GET ${W}/kept/text?kept=${kept}`)).same, true);
  const gone = await ask(`POST ${W}/delete`, { path: 'a.txt' }); assert.equal((await ask(`GET ${W}/kept/text?kept=${gone.kept}`)).there, false);
  assert.deepEqual(await ask(`GET ${W}/kept/text?kept=nothing`), { text: null });
});

test('what an answer changed is seen and taken back, also after Atlas forgot the request itself', async t => {
  const { rig, ask, id, dir, W } = await open(t), { answers, workspaces, jobs, safety } = rig.core;
  answers.wrote(ANSWER, id, workspaces.write(id, 'a.txt', 'one\nthree\n')); answers.ended(ANSWER, 'ok');
  const { tasks } = await ask(`GET /pc/tasks/finished?workspaceId=${id}`); assert.equal(tasks[0].id, ANSWER); assert.equal(tasks[0].about, '');
  await assert.rejects(ask('GET /pc/tasks/finished'), no(404)); await assert.rejects(ask('GET /pc/tasks/finished?workspaceId=0123456789ab'), no(404));
  const a = await ask(`GET ${W}/answers/${ANSWER}`); assert.equal(a.canUndo, true); assert.match(a.files[0].diff, /-two\n\+three/);
  await assert.rejects(ask(`GET ${W}/answers/${ANSWER.replaceAll('1', '9')}`), no(404));
  // Somebody else's answer looks the same as none.
  const get = jobs.get.bind(jobs); jobs.get = (x: string) => (x === ANSWER ? { userId: 'kid' } as any : get(x));
  await assert.rejects(ask(`GET ${W}/answers/${ANSWER}`), no(404)); await assert.rejects(ask(`POST ${W}/undo-answer`, { answer: ANSWER }), no(404)); assert.equal((await ask(`GET /pc/tasks/finished?workspaceId=${id}`)).tasks.length, 0); jobs.get = get;
  safety.setPin('4071'); await assert.rejects(ask(`POST ${W}/undo-answer`, { answer: ANSWER }), no(423)); const { ticket } = await ask('POST /unlock', { pin: '4071' });
  await ask(`POST ${W}/undo-answer`, { answer: ANSWER }, ticket); assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
});

test('a workspace that only reads: nothing of it can be changed from the phone', async t => {
  const { rig, ask, id, W } = await open(t, false); rig.core.answers.wrote(ANSWER, id, { path: 'a.txt', created: true });
  assert.equal((await ask(`GET ${W}/answers/${ANSWER}`)).canUndo, false);
  for (const [at, body] of [['file', { path: 'n.txt', text: 'x', create: true }], ['folder', { path: 'n' }], ['rename', { from: 'a.txt', to: 'c.txt' }], ['delete', { path: 'a.txt' }], ['git', { action: 'save', message: 'x', all: true }], ['undo-answer', { answer: ANSWER }]] as const) await assert.rejects(ask(`POST ${W}/${at}`, body), (e: any) => e.status >= 400, at);
});

test('the lines of a change, their numbers, and what differs inside a line', () => {
  const lines = diffLines('diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n\\ No newline at end of file\n@@ -9 +9,2 @@\n--- a line that begins with dashes\n+++ and one with plus signs\n+x\n');
  assert.deepEqual(lines, [['', 1, 'one'], ['-', 2, 'two'], ['+', 2, '2'], ['', 3, 'three'], ['@'], ['-', 9, '-- a line that begins with dashes'], ['+', 9, '++ and one with plus signs'], ['+', 10, 'x']]);
  assert.deepEqual(countOf(lines), { gone: 2, added: 3 }); assert.deepEqual(diffLines(''), []);
  assert.deepEqual(differ('const a = 1;', 'const a = 22;'), [10, 1]); assert.equal(differ('abc', 'xyz'), null); assert.deepEqual(differ('aa', 'aaa'), [2, 0]);
  assert.equal(kindOf('a.PNG'), 'picture'); assert.equal(kindOf('README'), 'file'); assert.equal(fileState({ staged: '.', unstaged: '?' }), 'New');
});
