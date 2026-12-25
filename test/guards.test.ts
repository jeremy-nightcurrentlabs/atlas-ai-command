// Safeguards the owner may lift, and what stays closed whatever is lifted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/core/store.ts';
import { Guards, GUARDS } from '../src/core/guards.ts';
import { Tools } from '../src/core/tools/registry.ts';
import type { ToolCtx, ToolDef } from '../src/core/tools/types.ts';
import { makeRig } from './helpers.ts';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-guards-')));
const ctx = (o: Partial<ToolCtx> = {}): ToolCtx => ({ userId: 'owner', isOwner: true, jobId: 'job1', space: null, signal: new AbortController().signal, workspaceId: 'aaaaaaaaaaaa', ...o });
const tool = (o: Partial<ToolDef>): ToolDef => ({ name: 't', title: 'T', description: 'd', group: 'Files', risk: 'change', parameters: { type: 'object', properties: { workspace: { type: 'string', description: 'w' }, x: { type: 'string', description: 'x' } } }, run: a => JSON.stringify(a), ...o } as ToolDef);
function rig() {
  const dir = tmp(); const store = new Store(path.join(dir, 'a.db')); const guards = new Guards(store); const tools = new Tools({ store, guards });
  return { dir, store, guards, tools, done() { tools.close(); guards.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const settle = () => new Promise(r => setTimeout(r, 15));

test('lifting: only known safeguards and times, for a while or until put back, written down, and it runs out by the clock', async () => {
  const r = rig();
  try {
    assert.equal(r.guards.lifted('ask'), false);
    for (const bad of [{}, { id: 'ask' }, { id: 'nope', lift: true, minutes: 15 }, { id: 'ask', lift: true }, { id: 'ask', lift: true, minutes: 9999 }, { all: true, lift: true, minutes: 15 }]) assert.throws(() => r.guards.set(bad));
    r.guards.set({ id: 'ask', lift: true, minutes: 15 });
    assert.ok(r.guards.lifted('ask') && !r.guards.lifted('askRun'));
    assert.ok(r.guards.now()[0].until! > Date.now() + 14 * 60_000);
    r.guards.set({ id: 'careful', lift: true, minutes: null });
    assert.equal(r.guards.now().find(g => g.id === 'careful')!.until, null);
    r.store.setSetting('guards.lifted', { ask: Date.now() - 1, careful: 'x' });
    assert.equal(r.guards.lifted('ask'), false); assert.equal(r.guards.lifted('careful'), false, 'nonsense on disk is not a lift');
    r.guards.set({ id: 'ask', lift: true, minutes: 60 }); r.guards.set({ all: true, lift: false });
    assert.equal(r.guards.view().anyLifted, false);
    assert.ok(r.store.all<any>('SELECT what FROM change_log').some(c => /Safeguard lifted for 1 hour/.test(c.what)));
    let told = 0; r.guards.on('change', () => told++);
    r.store.setSetting('guards.lifted', { ask: Date.now() + 60 }); (r.guards as any).wasLifted = 'ask'; (r.guards as any).wait();
    await new Promise(x => setTimeout(x, 200)); assert.equal(told, 1, 'the screens hear when it runs out');
    for (const g of GUARDS) assert.ok(g.words && g.risk);
  } finally { r.done(); }
});

test('lifting counts for the owner only, and not for work a model on another PC asked for', () => {
  const r = rig();
  try {
    r.guards.set({ id: 'private', lift: true, minutes: 15 });
    assert.equal(r.guards.lifted('private', ctx()), true);
    assert.equal(r.guards.lifted('private', ctx({ isOwner: false })), false);
    assert.equal(r.guards.lifted('private', ctx({ remote: 'Sam' })), false);
    r.guards.set({ id: 'remote', lift: true, minutes: 15 });
    assert.equal(r.guards.lifted('private', ctx({ remote: 'Sam' })), true);
    assert.equal(r.guards.strict(ctx({ isOwner: false, remote: 'Sam' })), true);
  } finally { r.done(); }
});

test('asking: lifted for files does not lift commands, and a tool that is off stays off', async () => {
  const r = rig();
  try {
    r.tools.register(tool({ name: 'edit_file' })); r.tools.register(tool({ name: 'run_it', risk: 'run', group: 'Commands', alwaysAsk: true })); r.tools.register(tool({ name: 'off_it' }));
    r.tools.setPolicy('off_it', 'off');
    r.guards.set({ id: 'ask', lift: true, minutes: 15 });
    assert.equal((await r.tools.call({ id: '1', name: 'edit_file', args: {} }, ctx())).ok, true);
    const p = r.tools.call({ id: '2', name: 'run_it', args: {} }, ctx()); await settle();
    assert.equal(r.tools.approvals().length, 1); r.tools.answer(r.tools.approvals()[0].id, false); assert.equal((await p).ok, false);
    r.guards.set({ id: 'askRun', lift: true, minutes: 15 });
    assert.equal((await r.tools.call({ id: '3', name: 'run_it', args: {} }, ctx())).ok, true);
    assert.equal((await r.tools.call({ id: '4', name: 'off_it', args: {} }, ctx())).ok, false);
    assert.equal((await r.tools.call({ id: '5', name: 'edit_file', args: {} }, ctx({ isOwner: false, userId: 'kid' }))).ok, false, 'never for a guest');
  } finally { r.done(); }
});

test('a model on another PC: the open workspace only, always asked, nothing remembered beyond the answer', async () => {
  const r = rig();
  try {
    r.tools.register(tool({ name: 'edit_file' })); r.tools.register(tool({ name: 'read_it', risk: 'look' })); r.tools.register(tool({ name: 'list_workspaces', risk: 'look' }));
    r.tools.register(tool({ name: 'mail_it', group: 'Connectors', risk: 'look' })); r.tools.register(tool({ name: 'run_it', risk: 'run', group: 'Commands', alwaysAsk: true, trustKey: () => 'same' }));
    r.tools.setPolicy('edit_file', 'allow'); r.guards.set({ id: 'ask', lift: true, minutes: 15 }); r.guards.set({ id: 'askRun', lift: true, minutes: 15 });
    const far = ctx({ remote: 'Sam' });
    assert.deepEqual(r.tools.offer(far).map(d => d.name).sort(), ['edit_file', 'read_it', 'run_it']);
    assert.deepEqual(r.tools.offer(ctx({ remote: 'Sam', workspaceId: undefined })).map(d => d.name), [], 'no open workspace, no files');
    assert.ok(!('workspace' in r.tools.describe(r.tools.offer(far)[0], far).parameters.properties));
    // Looking is asked about too, once for this answer: what is read goes to the other PC.
    const reading = r.tools.call({ id: '1', name: 'read_it', args: { workspace: 'another' } }, far); await settle();
    assert.equal(r.tools.approvals().length, 1, 'reading asks first'); assert.equal(r.tools.approvals()[0].reads, true); assert.equal(r.tools.approvals()[0].canJob, false);
    r.tools.answer(r.tools.approvals()[0].id, true, true);
    const read = await reading;
    assert.equal((await r.tools.call({ id: '1b', name: 'read_it', args: {} }, far)).ok, true, 'the yes covers reading for the rest of this answer');
    assert.match(read.text, /aaaaaaaaaaaa/); assert.ok(!read.text.includes('another'));
    const p = r.tools.call({ id: '2', name: 'edit_file', args: { workspace: 'another' } }, far); await settle();
    const a = r.tools.approvals()[0]; assert.equal(a.remote, 'Sam'); assert.equal(a.canJob, false, 'no yes to every change for a model on another PC'); assert.equal(a.reads, undefined);
    r.tools.answer(a.id, true, true, true); assert.equal((await p).ok, true);
    const again = r.tools.call({ id: '3', name: 'edit_file', args: {} }, far); await settle();
    assert.equal(r.tools.approvals().length, 1, '"always" was not remembered'); r.tools.answer(r.tools.approvals()[0].id, true, false, false, true); await again;
    const fourth = r.tools.call({ id: '4', name: 'edit_file', args: {} }, far); await settle();
    assert.equal(r.tools.approvals().length, 1, 'a yes to every file change is not taken from a model on another PC: each change asks'); r.tools.answer(r.tools.approvals()[0].id, true); assert.equal((await fourth).ok, true);
    const run = r.tools.call({ id: '5', name: 'run_it', args: {} }, far); await settle();
    assert.equal(r.tools.approvals().length, 1, 'commands still ask'); assert.equal(r.tools.approvals()[0].canTrust, false); r.tools.answer(r.tools.approvals()[0].id, true, false, true, true); await run;
    const run2 = r.tools.call({ id: '6', name: 'run_it', args: {} }, far); await settle(); assert.equal(r.tools.approvals().length, 1); r.tools.answer(r.tools.approvals()[0].id, false); await run2;
    r.tools.jobEnded('job1');
    const lookAgain = r.tools.call({ id: '6b', name: 'read_it', args: {} }, far); await settle(); assert.equal(r.tools.approvals().length, 1, 'the next answer asks about reading again'); r.tools.answer(r.tools.approvals()[0].id, false); assert.equal((await lookAgain).ok, false);
    const later = r.tools.call({ id: '7', name: 'edit_file', args: {} }, far); await settle(); assert.equal(r.tools.approvals().length, 1); r.tools.answer(r.tools.approvals()[0].id, false); await later;
    r.guards.set({ id: 'remote', lift: true, minutes: 15 });
    assert.equal((await r.tools.call({ id: '8', name: 'run_it', args: {} }, far)).ok, true, 'treated like one of the owner\'s own');
  } finally { r.done(); }
});

test('password files and wide folders: open while lifted, closed again after, and Atlas\'s own data never', async () => {
  const rg = await makeRig({}); const dir = tmp();
  try {
    const { core } = rg; const ws = core.workspaces, root = path.join(dir, 'p'); fs.mkdirSync(root); fs.writeFileSync(path.join(root, '.env'), 'A=secret-1');
    const w = ws.add(root, true) as any; const id = w.id ?? w.workspace?.id ?? ws.list()[0].id;
    core.jobs; const c = ctx({ workspaceId: id });
    const read = () => core.tools.call({ id: 'r', name: 'read_file', args: { path: '.env' } }, c);
    assert.equal((await read()).ok, false);
    core.guards.set({ id: 'private', lift: true, minutes: 15 }); assert.match((await read()).text, /secret-1/);
    core.guards.set({ all: true, lift: false }); assert.equal((await read()).ok, false);

    const home = os.homedir();
    assert.throws(() => ws.add(home, true));
    core.guards.set({ id: 'folders', lift: true, minutes: 15 });
    ws.add(home, false); const wide = ws.list().find(x => x.wide)!; assert.ok(wide.exists); ws.get(wide.id);
    core.guards.set({ all: true, lift: false });
    assert.throws(() => ws.get(wide.id), /safeguard/); assert.equal(ws.list().find(x => x.id === wide.id)!.exists, false);

    // A folder that holds Atlas's own data is refused, lifted or not.
    core.guards.set({ id: 'folders', lift: true, minutes: 15 });
    assert.throws(() => ws.add(core.paths.root, true), /own data/);
    assert.throws(() => ws.add(path.join(core.paths.root, 'backups'), true));
  } finally { await rg.close?.(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('nothing hides in a question to the owner, and what a file will hold is shown before the yes', async () => {
  const rg = await makeRig({}); const dir = tmp();
  try {
    const { core } = rg; const id = core.workspaces.add(dir, true).id; const far = ctx({ remote: 'Sam', workspaceId: id });
    const p = core.tools.call({ id: '1', name: 'write_file', args: { path: 'a\u202Egpj.txt', content: 'first\nsecond\u200B line' } }, far); await settle();
    const a = core.tools.approvals()[0]; assert.match(a.summary, /‹U\+202E›/); assert.match(a.detail!, /first\nsecond‹U\+200B› line/);
    core.tools.answer(a.id, true, false, false, true); await p;
    // Saving is only offered where there is a version history: the bare parts of one are enough here.
    for (const p of ['objects', 'refs']) fs.mkdirSync(path.join(dir, '.git', p), { recursive: true }); for (const p of ['HEAD', 'config']) fs.writeFileSync(path.join(dir, '.git', p), '');
    // "Yes to every file change" covers writing, not deleting, renaming or saving a version.
    for (const [name, args] of [['delete_file', { path: 'x.txt' }], ['rename_file', { from: 'x', to: 'y' }], ['save_version', { message: 'm' }]] as const) {
      const q = core.tools.call({ id: name, name, args }, far); await settle(); assert.equal(core.tools.approvals().length, 1, name); core.tools.answer(core.tools.approvals()[0].id, false); await q;
    }
    // Another workspace's name is not told to a model elsewhere, also when its own workspace is gone.
    const other = tmp(); core.workspaces.add(other, true, 'Divorce papers'); core.workspaces.remove(id);
    const gone = core.tools.call({ id: '9', name: 'read_file', args: { path: 'a' } }, far); await settle(); for (const q of core.tools.approvals()) core.tools.answer(q.id, true);
    assert.ok(!(await gone).text.includes('Divorce')); fs.rmSync(other, { recursive: true, force: true });
  } finally { await rg.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('lifting does not count in a chat room or for a request planned for later', () => {
  const r = rig();
  try {
    r.guards.set({ id: 'askRun', lift: true, minutes: 15 });
    assert.equal(r.guards.lifted('askRun', ctx({ space: 'dashboard' })), true);
    assert.equal(r.guards.lifted('askRun', ctx({ space: 'matrix:!room' })), false);
    assert.equal(r.guards.lifted('askRun', ctx({ space: 'dashboard', later: true })), false);
  } finally { r.done(); }
});

test('files that usually hold passwords are known by their usual names, and copies of them too', async () => {
  const { Workspaces } = await import('../src/core/workspace.ts');
  for (const n of ['.env', '.env-local', '.env_prod', '.env~', '.env.local', 'prod.env', 'prod.env.bak', 'id_rsa', 'id_rsa.bak', 'id_ed25519_sk', 'server.key.bak', 'AuthKey.p8', 'credentials.yml', '.credentials.json', 'client_secret_1.json', 'service-account.json', 'terraform.tfvars.json', '.dockercfg', '.vault-token', '.my.cnf', '.npmrc', 'secrets.yaml'])
    assert.equal(Workspaces.describe(n, 0).sensitive, true, n);
  for (const n of ['index.html', 'environment.ts', 'keyboard.js', 'package.json', 'secret-garden.md', 'credentials.ts', 'monkey.txt', 'id_card.png']) assert.equal(Workspaces.describe(n, 0).sensitive, false, n);
});

test('Atlas\'s own data stays closed under its short Windows name as well', { skip: process.platform !== 'win32' }, async (t) => {
  const { execFileSync } = await import('node:child_process');
  const base = tmp(), long = path.join(base, 'Atlas long data folder name'); fs.mkdirSync(long);
  const rg = await makeRig({ dir: long });
  try {
    const short = execFileSync('cmd.exe', ['/d', '/c', `for %I in ("${long}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).trim();
    if (short.toLowerCase() === long.toLowerCase()) return t.skip('this drive makes no short names');
    const { core } = rg; fs.writeFileSync(path.join(long, 'dummy.txt'), 'inside');
    assert.throws(() => core.workspaces.add(short, true), /own data/);
    core.guards.set({ id: 'folders', lift: true, minutes: 15 });
    const id = core.workspaces.add(base, true).id, name = path.basename(short);
    // The folder around the data may be a workspace while lifted; the data in it stays closed, however it is spelled.
    for (const n of [name, path.basename(long)]) {
      assert.throws(() => core.workspaces.read(id, `${n}/dummy.txt`), /own files/); assert.throws(() => core.workspaces.tree(id, n), /own files/);
      assert.throws(() => core.workspaces.write(id, `${n}/new.txt`, 'x'), /own files/); assert.throws(() => core.workspaces.rename(id, n, 'z')); assert.throws(() => core.workspaces.delete(id, n));
    }
    assert.ok(fs.existsSync(path.join(long, 'dummy.txt')));
  } finally { await rg.close(); fs.rmSync(base, { recursive: true, force: true }); }
});
