// "Yes, for this session": what it covers, and above all what it never covers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, until } from './helpers.ts';
import { lineDiff } from '../src/core/linediff.ts';
import type { ToolDef } from '../src/core/tools/types.ts';

type Call = (p: string, body?: unknown, method?: string, headers?: Record<string, string>) => Promise<{ status: number; body: any }>;
const props = { type: 'object' as const, properties: { text: { type: 'string' }, workspace: { type: 'string' } } };
const plain = { type: 'object' as const, properties: { text: { type: 'string' } } };
async function setup() {
  const rig = await makeRig(), { core } = rig, { tools } = core, ran: string[] = [];
  const api: Call = async (p, body, method, headers = {}) => {
    const r = await fetch(core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + core.token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const folder = (name: string, write = true) => { const dir = path.join(tmpDir('session'), name); fs.mkdirSync(dir); return core.workspaces.add(dir, write, name); };
  const add = (d: Partial<ToolDef> & { name: string }) => tools.register({ title: `Do ${d.name}`, description: 'Test.', group: 'Test', risk: 'change', parameters: plain, run: async a => { ran.push(`${d.name}:${a.text ?? ''}`); return 'done'; }, ...d });
  let n = 0;
  /** One use of a tool. asks: did it wait for the owner? said: what became of it. */
  const use = (name: string, args: Record<string, any> = {}, more: Record<string, any> = {}) => {
    const ac = new AbortController(), before = new Set(tools.approvals().map(a => a.id));
    const said = tools.call({ id: String(++n), name, args }, { userId: 'owner', isOwner: true, space: 'workspace', jobId: `job-${n}`, signal: ac.signal, ...more });
    const question = async () => { let done = false; void said.then(() => { done = true; }); await until(() => done || tools.approvals().some(a => !before.has(a.id)), 4000, `${name} to ask or end`); return tools.approvals().find(a => !before.has(a.id)) ?? null; };
    return { said, question, end: () => ac.abort() };
  };
  /** Is this asked about? The question is put away again. */
  const asks = async (name: string, args: Record<string, any> = {}, more: Record<string, any> = {}) => { const u = use(name, args, more), q = await u.question(); if (q) { u.end(); await u.said; } return !!q; };
  /** Asks, and answers with a yes that lasts. */
  const allow = async (name: string, args: Record<string, any> = {}, scope = 'session', more: Record<string, any> = {}) => {
    const u = use(name, args, more), q = await u.question(); assert.ok(q, `${name} asks`);
    const r = await api('/api/approvals/' + q.id, { allow: true, scope }); if (r.status !== 200) { u.end(); await u.said; return { ...r, q }; }
    assert.equal((await u.said).ok, true); return { ...r, q };
  };
  return { rig, core, tools, api, folder, add, use, asks, allow, ran };
}

test('writing files is allowed for one workspace, whatever the request is about, and for nothing else', async () => {
  const s = await setup();
  try {
    const shop = s.folder('Garden shop'), other = s.folder('Other'), at = { workspaceId: shop.id };
    const { q } = await s.allow('write_file', { path: 'a.txt', content: 'one' }, 'session', at);
    assert.deepEqual(q!.scopes, [{ id: 'session', what: 'Every new or changed file and new folder in "Garden shop". Deleting and renaming still ask.' }, { id: 'always', what: 'Every use of "Write a file", on every screen and in chat rooms.' }]);
    assert.equal(q!.answer, q!.jobId); assert.equal((q as any).ctx, undefined); assert.equal((q as any).args, undefined);
    assert.equal(await s.asks('write_file', { path: 'b.txt', content: 'x' }, at), false, 'another answer, the same place');
    assert.equal(await s.asks('edit_file', { path: 'b.txt', find: 'x', replace: 'y' }, at), false); assert.equal(await s.asks('make_folder', { path: 'dir' }, at), false);
    assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x', workspace: 'Garden shop' }, { space: 'phone' }), false, 'named by a request that is about nothing');
    // The workspace that is really used decides, by whatever way it is named.
    assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x', workspace: 'Other' }, at), true);
    assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x', workspace: other.id }, at), true);
    assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x', workspace: 'Nowhere' }, at), true, 'a place that cannot be found is asked about');
    assert.equal(await s.asks('delete_file', { path: 'b.txt' }, at), true); assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x' }, { workspaceId: other.id }), true);
    // Never for these, whoever says so.
    for (const [why, ctx] of [['a chat room', { space: 'matrix:!room' }], ['a program', { space: 'app' }], ['planned for later', { later: true }], ['a reminder', { space: 'reminder' }], ['a model on another PC', { remote: 'Bob' }]] as [string, any][]) assert.equal(await s.asks('write_file', { path: 'c.txt', content: 'x' }, { ...at, ...ctx }), true, why);
    const guest = await s.use('write_file', { path: 'c.txt', content: 'x' }, { ...at, userId: 'ann', isOwner: false }).said; assert.equal(guest.ok, false);
    assert.ok(!fs.existsSync(path.join(shop.path, 'c.txt')) || fs.readFileSync(path.join(shop.path, 'c.txt'), 'utf8') === 'x');
    assert.equal(s.tools.wouldAskFor('write_file', { path: 'z', content: '' }, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, ...at }), false);
    // It is on the list, and taking it back needs no PIN.
    const list = (await s.api('/api/tools')).body.session; assert.equal(list.length, 1); assert.equal(list[0].until - list[0].at, 12 * 3_600_000);
    assert.equal((await s.api('/api/tools/session/' + list[0].id, undefined, 'DELETE')).status, 200); assert.equal((await s.api('/api/tools/session/' + list[0].id, undefined, 'DELETE')).status, 404);
    assert.equal(await s.asks('write_file', { path: 'd.txt', content: 'x' }, at), true);
    const log = (await s.api('/api/changes')).body.map((c: any) => c.what); assert.ok(log.some((w: string) => /^Allowed for this session: .*Garden shop/.test(w))); assert.ok(log.some((w: string) => /^No longer allowed for this session/.test(w)));
  } finally { await s.rig.close(); }
});

test('it ends with its workspace, with the clock, and when the owner makes Atlas stricter, and does not come back', async () => {
  const s = await setup(); const realNow = Date.now;
  try {
    const shop = s.folder('Garden shop'), at = { workspaceId: shop.id }, file = { path: 'a.txt', content: String(1) }; let n = 0;
    const next = () => ({ ...file, content: `v${++n}` });
    const again = async () => { await s.allow('write_file', next(), 'session', at); assert.equal(await s.asks('write_file', next(), at), false); };
    const gone = async (why: string) => { assert.equal(await s.asks('write_file', next(), at), true, why); assert.deepEqual(s.tools.allowedNow(), [], why); };
    await again(); await s.api('/api/workspaces/' + shop.id, { write: false }, 'PATCH'); await s.api('/api/workspaces/' + shop.id, { write: true }, 'PATCH'); await gone('made look only, and back');
    await again(); await s.api('/api/workspaces/' + shop.id, { name: 'Renamed "shop"' }, 'PATCH'); assert.equal(await s.asks('write_file', next(), at), false, 'a new name is no new folder'); assert.match(s.tools.allowedNow()[0].what, /in "Renamed 'shop'"\./);
    { const all = s.core.store.getSetting<any[]>('workspaces', []); const was = all[0].path; all[0].path = tmpDir('elsewhere'); s.core.store.setSetting('workspaces', all); await gone('another folder'); all[0].path = was; s.core.store.setSetting('workspaces', all); await gone('and back'); }
    await again(); await s.api('/api/guards', { all: true, lift: false }); await gone('all safeguards back');
    await again(); await s.api('/api/tools/write_file/policy', { policy: 'ask' }); await gone('the owner wants to be asked');
    await again(); await s.api('/api/tools/settings', { enabled: false }); await s.api('/api/tools/settings', { enabled: true }); await gone('tools off and on');
    await again(); Date.now = () => realNow() + 12 * 3_600_000 - 5000; assert.equal(await s.asks('write_file', next(), at), false); Date.now = () => realNow() + 12 * 3_600_000 + 5000; await gone('12 hours are over'); Date.now = realNow; await gone('for good');
    await again(); Date.now = () => realNow() - 3_600_000; await gone('a clock that was set back'); Date.now = realNow;
    await again(); const { ticket } = (await s.api('/api/safety/pin', { pin: '4071' })).body; await gone('a PIN was set');
    // With a PIN, a yes that lasts needs it. Taking it back does not.
    const u = s.use('write_file', next(), at), q = await u.question();
    assert.equal((await s.api('/api/approvals/' + q!.id, { allow: true, scope: 'session' })).status, 423);
    assert.equal((await s.api('/api/approvals/' + q!.id, { allow: true, scope: 'session' }, 'POST', { 'x-atlas-unlock': ticket })).status, 200); await u.said;
    const [{ id }] = s.tools.allowedNow(); assert.equal((await s.api('/api/tools/session/' + id, undefined, 'DELETE')).status, 200);
    s.tools.setPolicy('read_file', 'ask'); const look = s.use('read_file', { path: 'a.txt' }, at), lq = await look.question(); assert.equal((await s.api('/api/approvals/' + lq!.id, { allow: true, scope: 'session' })).status, 423, 'also for looking'); assert.equal((await s.api('/api/approvals/' + lq!.id, { allow: true })).status, 200); await look.said;
    s.core.workspaces.remove(shop.id); assert.deepEqual(s.tools.allowedNow(), []);
  } finally { Date.now = realNow; await s.rig.close(); }
});

test('commands: every one in one workspace, only with the rights that were shown', async () => {
  const s = await setup();
  try {
    let rights: 'reduced' | 'full' | 'refused' = 'reduced'; (s.tools as any).d.rights = () => rights;
    const shop = s.folder('Shop'), at = { workspaceId: shop.id };
    s.tools.unregister('run_command'); s.add({ name: 'run_command', title: 'Run a command', group: 'Commands', risk: 'run', alwaysAsk: true, parameters: props, trustKey: a => `${shop.id}\n${a.text}`, summary: a => String(a.text) });
    s.add({ name: 'try_it', title: 'Try "it"\u202e', group: 'Browser', risk: 'run', alwaysAsk: true, parameters: props });
    const { q } = await s.allow('run_command', { text: 'npm test' }, 'session', at);
    assert.deepEqual(q!.scopes, [{ id: 'session', what: 'Every command in "Shop".' }, { id: 'always', what: 'Exactly this command in "Shop", letter for letter.' }]);
    assert.equal(await s.asks('run_command', { text: 'npm run build' }, at), false);
    const t = s.use('try_it', {}, at), tq = await t.question(); assert.deepEqual(tq!.scopes, [{ id: 'session', what: 'Every use of "Try \'it\'‹U+202E›" in "Shop", without showing you what is run.' }]); t.end();
    rights = 'full'; assert.equal(await s.asks('run_command', { text: 'x' }, at), true, 'with more rights it is asked about');
    // What was shown is what is said yes to: rights that change while a question waits take the longer yes away.
    const u = s.use('run_command', { text: 'x' }, at), uq = await u.question(); assert.equal(uq!.scopes[0].what, 'Every command in "Shop", with full rights on this PC.');
    rights = 'reduced'; assert.equal((await s.api('/api/approvals/' + uq!.id, { allow: true, scope: 'session' })).status, 409); assert.equal(s.tools.approvals().length, 1, 'it still waits'); u.end();
    rights = 'full'; s.tools.endSession(() => true, ''); await s.allow('run_command', { text: 'y' }, 'session', at); rights = 'reduced'; assert.equal(await s.asks('run_command', { text: 'z' }, at), false, 'fewer rights are covered');
    rights = 'refused'; const r = s.use('run_command', { text: 'x' }, at), rq = await r.question(); assert.deepEqual(rq!.scopes.map(x => x.id), ['always']); r.end(); rights = 'reduced';
    await s.api('/api/terminal/allow', { workspaceId: shop.id, allow: false }); assert.deepEqual(s.tools.allowedNow(), []);
    // "Always" is for exactly this command.
    await s.allow('run_command', { text: 'npm test' }, 'always', at); assert.equal(await s.asks('run_command', { text: 'npm test' }, at), false); assert.equal(await s.asks('run_command', { text: 'npm test ' }, at), true); assert.equal(s.tools.trusted().length, 1);
    assert.equal(s.tools.policy(s.tools.get('run_command')!), 'ask');
  } finally { await s.rig.close(); }
});

test('it is neither offered nor counted after words of strangers, for email that is sent, or for a model on another PC', async () => {
  const s = await setup();
  try {
    s.add({ name: 'send_out', risk: 'outside' }); s.add({ name: 'leaves', risk: 'change', lasts: true, usual: 'ask' }); s.add({ name: 'run_x', risk: 'run', alwaysAsk: true }); s.add({ name: 'mail_out', risk: 'outside', alwaysAsk: true, neverFree: true });
    s.add({ name: 'letters', risk: 'look', theirs: true }); s.add({ name: 'surf', risk: 'outside', theirs: true }); s.add({ name: 'quiet', risk: 'change', group: 'Everyday' });
    assert.equal((await s.allow('send_out')).q!.scopes[0].what, 'Every use of "Do send_out", without showing you what is sent.');
    await s.allow('leaves'); await s.allow('run_x'); await s.allow('quiet');
    const wary = { jobId: 'reads-mail' }; await s.use('letters', {}, wary).said;
    for (const name of ['send_out', 'leaves', 'run_x']) {
      const u = s.use(name, {}, wary), q = await u.question(); assert.ok(q, name); assert.deepEqual(q.scopes, [], name);
      for (const scope of ['session', 'always']) assert.equal((await s.api('/api/approvals/' + q.id, { allow: true, scope })).status, 409);
      u.end(); await u.said;
      assert.equal(await s.asks(name, { text: 'a helper' }, { jobId: 'h', root: 'reads-mail' }), true, 'its helpers too'); assert.equal(await s.asks(name), false, 'other answers go on');
    }
    assert.equal(await s.asks('quiet', {}, wary), false, 'what stays on this PC is still covered');
    for (const [name, more] of [['mail_out', {}], ['quiet', { remote: 'Bob' }]] as [string, any][]) { const u = s.use(name, {}, more), q = await u.question(); assert.deepEqual(q!.scopes, [], name); assert.equal(s.tools.approvals().length, 1); u.end(); await u.said; }
    const u = s.use('surf'), q = await u.question(); assert.deepEqual(q!.scopes.map(x => x.id), ['always']); u.end(); await u.said;
    // A chat room and a request planned for later: only what was possible before.
    for (const more of [{ space: 'matrix:!r' }, { later: true, space: 'reminder' }]) { const v = s.use('send_out', {}, more), w = await v.question(); assert.deepEqual(w!.scopes.map(x => x.id), ['always']); assert.equal((await s.api('/api/approvals/' + w!.id, { allow: true, scope: 'session' })).status, 409); v.end(); await v.said; }
    // Another tool under the same name gets nothing.
    s.tools.unregister('quiet'); s.add({ name: 'quiet', risk: 'change', description: 'Something else now.' }); assert.equal(await s.asks('quiet'), true);
  } finally { await s.rig.close(); }
});

test('after words from outside it does not count for commands in that answer, and the question says why', async () => {
  const s = await setup();
  try {
    s.add({ name: 'run_x', risk: 'run', alwaysAsk: true, trustKey: a => a.text ?? null }); s.add({ name: 'send_out', risk: 'outside' }); s.add({ name: 'page', risk: 'look', outside: true }); s.add({ name: 'plug', risk: 'look', group: 'Connectors' });
    for (const name of ['read_web_page', 'github_issue', 'github_issues', 'github_pull', 'github_pulls']) assert.equal(s.tools.get(name)?.outside, true, name);
    await s.allow('run_x', { text: 'a' }); await s.allow('send_out'); await s.allow('run_x', { text: 'known' }, 'always', { jobId: 'first', space: 'matrix:!r' });
    for (const [reader, jobId] of [['page', 'web'], ['plug', 'connector']]) {
      const at = { jobId }; assert.equal(await s.asks('run_x', { text: 'b' }, at), false, 'before it reads'); await s.use(reader, {}, at).said;
      const u = s.use('run_x', { text: 'b' }, at), q = await u.question(); assert.ok(q, reader); assert.match(q.warn!, /text from outside/); assert.deepEqual(q.scopes.map(x => x.id), ['always']);
      assert.equal((await s.api('/api/approvals/' + q.id, { allow: true, scope: 'session' })).status, 409); assert.equal((await s.api('/api/approvals/' + q.id, { allow: true })).status, 200); assert.equal((await u.said).ok, true);
      assert.equal(await s.asks('run_x', { text: 'c' }, at), true, 'one yes is for one command'); assert.equal(await s.asks('run_x', { text: 'c' }, { jobId: 'h', root: jobId }), true, 'its helpers too');
      assert.equal(await s.asks('run_x', { text: 'known' }, at), false, 'exactly this command was allowed always'); assert.equal(await s.asks('send_out', {}, at), false, 'only commands');
      assert.equal(await s.asks('run_x', { text: 'c' }), false, 'other answers go on');
      s.tools.jobEnded(jobId); assert.equal(await s.asks('run_x', { text: 'c' }, at), false, 'nothing is left behind');
    }
    // Without a yes for the session there is nothing to explain.
    s.tools.endSession(() => true, ''); await s.use('page', {}, { jobId: 'web' }).said; const v = s.use('run_x', { text: 'd' }, { jobId: 'web' }), w = await v.question(); assert.equal(w!.warn, undefined); v.end(); await v.said;
  } finally { await s.rig.close(); }
});

test('a yes for the session answers what already waits, of the same kind and place only', async () => {
  const s = await setup();
  try {
    const shop = s.folder('Shop'), other = s.folder('Other'); s.add({ name: 'send_out', risk: 'outside' }); s.add({ name: 'letters', risk: 'look', theirs: true });
    const file = (n: string, ws: string, more = {}) => s.use('write_file', { path: n, content: n }, { workspaceId: ws, ...more });
    const a = file('a.txt', shop.id), aq = await a.question(), b = s.use('make_folder', { path: 'b' }, { workspaceId: other.id, }), bq = await b.question(), c = s.use('make_folder', { path: 'c' }, { workspaceId: shop.id }); await c.question();
    const room = file('r.txt', shop.id, { space: 'matrix:!r' }); await room.question(); const far = file('f.txt', shop.id, { remote: 'Bob' }); await far.question();
    assert.equal(s.tools.answer(aq!.id, true, false, false, false, { scope: 'session' }), true);
    assert.equal((await a.said).ok, true); assert.equal((await c.said).ok, true);
    assert.deepEqual(s.tools.approvals().map(x => [x.space, x.remote ?? '']).sort(), [['matrix:!r', ''], ['workspace', ''], ['workspace', 'Bob']]); assert.ok(s.tools.approvals().some(x => x.id === bq!.id));
    for (const x of [b, room, far]) x.end();
    // An answer that reads strangers' words while its question waits is not taken along, nor is a no with a scope a yes.
    const p = s.use('send_out', { text: '1' }, { jobId: 'p' }), pq = await p.question(), w = s.use('send_out', { text: '2' }, { jobId: 'w' }); await w.question(); await s.use('letters', {}, { jobId: 'w2', root: 'w' }).said;
    assert.equal((await s.api('/api/approvals/' + pq!.id, { allow: true, scope: 'forever' })).status, 400);
    s.tools.answer(pq!.id, true, false, false, false, { scope: 'session' }); await p.said; assert.equal(s.tools.approvals().length, 1); w.end(); await w.said;
    s.tools.endSession(() => true, ''); const no = s.use('send_out'), nq = await no.question(); await s.api('/api/approvals/' + nq!.id, { allow: false, scope: 'session' }); assert.equal((await no.said).ok, false); assert.deepEqual(s.tools.allowedNow(), []);
    // The old way still works, for the whole tool.
    const old = s.use('send_out'), oq = await old.question(), too = s.use('send_out', { text: 'x' }); await too.question();
    await s.api('/api/approvals/' + oq!.id, { allow: true, scope: 'always' }); await old.said; assert.equal((await too.said).ok, true); assert.equal(s.tools.policy(s.tools.get('send_out')!), 'allow');
  } finally { await s.rig.close(); }
});

test('a tool of the owner that now goes somewhere else, or a new one under an old name, gets nothing of what was allowed', async () => {
  const s = await setup();
  try {
    const port = async (path: string, body?: unknown, method?: string) => { const r = await s.api('/api/own-tools' + path, body, method); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const web = (at: string) => ({ name: 'lookup', title: 'Look up', description: 'Looks something up.', kind: 'web', method: 'GET', url: `http://127.0.0.1:9/${at}` });
    const yes = async (scope: string) => { const u = s.use('my_lookup'), q = await u.question(); assert.equal((await s.api('/api/approvals/' + q!.id, { allow: true, scope })).status, 200); await u.said; assert.equal(await s.asks('my_lookup'), false); };
    const { id } = await port('', web('a')); await yes('session');
    await port('/' + id, { url: 'http://127.0.0.1:9/b' }, 'PATCH'); assert.equal(await s.asks('my_lookup'), true, 'the same words, another address');
    // The owner allowed it always and threw it away. A model then suggests one with the same name, and the owner approves that it exists, no more.
    await yes('always'); await port('/' + id, undefined, 'DELETE');
    assert.equal((await s.use('suggest_tool', web('c')).said).ok, true); const all = await s.api('/api/own-tools'), mine = (all.body.tools ?? all.body)[0]; assert.equal(mine.state, 'draft');
    await port(`/${mine.id}/approve`, {}); assert.equal(await s.asks('my_lookup'), true);
  } finally { await s.rig.close(); }
});

test('a request for later is read by the owner each time, and the name of a tool hides nothing', async () => {
  const s = await setup();
  try {
    const plan = { text: 'Send me the news', inMinutes: 600, repeat: 'daily' }, u = s.use('schedule_request', plan), q = await u.question(); assert.deepEqual(q!.scopes, []);
    assert.equal((await s.api('/api/approvals/' + q!.id, { allow: true, scope: 'session' })).status, 409); u.end(); await u.said;
    s.add({ name: 'c_x', title: 'Shop: \u202Ednes' }); const v = s.use('c_x'), w = await v.question(); assert.equal(w!.title, 'Shop: ‹U+202E›dnes'); v.end(); await v.said;
  } finally { await s.rig.close(); }
});

test('changes are shown line by line', () => {
  assert.equal(lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n'), '@@ -1,3 +1,4 @@\n a\n-b\n+B\n c\n+d');
  assert.equal(lineDiff(null, 'x\ny'), '@@ -0,0 +1,2 @@\n+x\n+y'); assert.equal(lineDiff('x\n', null), '@@ -1,1 +0,0 @@\n-x'); assert.equal(lineDiff('same', 'same'), '');
  const many = Array.from({ length: 40 }, (_, i) => `l${i + 1}`), now = [...many]; now[4] = 'five'; now[30] = 'thirty-one'; now.splice(10, 1);
  const d = lineDiff(many.join('\n'), now.join('\n')); assert.deepEqual(d.split('\n').filter(l => l.startsWith('@@')), ['@@ -2,13 +2,12 @@', '@@ -28,7 +27,7 @@']); assert.ok(!d.includes('l20'));
  assert.match(lineDiff('', 'x'.repeat(50) + '\n' + 'y'.repeat(50), 60), /not shown, because it is long\.$/);
  const long = 'x\n'.repeat(300_000); assert.equal(lineDiff('a\n' + long, 'b\n' + long), '@@ -1,4 +1,4 @@\n-a\n+b\n x\n x\n x', 'a very long file breaks nothing'); assert.match(lineDiff('a\n' + long, long.replaceAll('x', 'y')), /not shown, because it is long\.$/);
  const big = lineDiff(Array.from({ length: 3000 }, (_, i) => 'a' + i).join('\n'), Array.from({ length: 3000 }, (_, i) => 'b' + i).join('\n'), 1e6); assert.equal(big.split('\n').length, 6001);
});
