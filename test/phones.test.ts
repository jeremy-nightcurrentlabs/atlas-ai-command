// The owner's own phone: how it is let in, what it sees and may do, and that nobody else gets any of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sealFromCode } from '../src/core/sealed.ts';
import { makeRig, finished, tmpDir, until } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import type { NetAddress } from '../src/core/door.ts';

const J = { 'Content-Type': 'application/json' };
const TS: NetAddress = { address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' };
const HOME: NetAddress = { address: '127.0.0.1', name: 'Wi-Fi', kind: 'home', words: 'test' };
type Said = { status: number; body: any; cookie: string };
type Ask = (p: string, body?: unknown, headers?: Record<string, string>, method?: string) => Promise<Said>;
const asker = (base: string, more: Record<string, string> = {}): Ask => async (p, body, headers, method) => {
  const r = await fetch(base.replace(/\/$/, '') + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { ...more, ...(body === undefined ? {} : J), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null), cookie: /atlas_member=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1] ?? '' };
};
async function open(o: Parameters<typeof makeRig>[0] = {}) {
  const rig = await makeRig(o); rig.core.door.nets = () => [TS];
  const pc = asker(rig.core.url, { Authorization: 'Bearer ' + rig.core.token });
  const link = (await pc('/api/door', { mode: 'tailscale', port: await freePort() })).body.link as string;
  return { rig, pc, link };
}
/** Lets a phone in the way a person does: a code on the PC, typed on the phone. */
async function pair(pc: Ask, link: string, name = 'My phone', headers = {}) {
  const made = await pc('/api/phones/code', { name }, headers); assert.equal(made.status, 200, JSON.stringify(made.body));
  const joined = await asker(link)('/api/join', { code: made.body.code, device: 'a phone' });
  assert.equal(joined.status, 200, JSON.stringify(joined.body)); assert.equal(joined.body.owner, true); assert.equal(joined.body.key, undefined, 'the key is only in the cookie, where the page cannot read it');
  return { key: joined.cookie, code: made.body.code as string, phone: asker(link, { Cookie: 'atlas_member=' + joined.cookie }) };
}
async function guest(pc: Ask, link: string, more = {}) {
  const inv = (await pc('/api/people/invite', { name: 'Ann', ...more })).body;
  const r = await asker(link)('/api/join', { code: inv.code });
  return { key: r.body.key as string, as: asker(link, { Authorization: 'Bearer ' + r.body.key }) };
}
/** A tool that has to be asked about, used in the name of the owner. */
function question(rig: any, risk: 'look' | 'change' | 'run' = 'run', userId = 'owner') {
  const name = `test_${risk}`; const ran = { n: 0 };
  try { rig.core.tools.register({ name, title: 'Run a test program', description: 'Test.', group: 'Tests', risk, parameters: { type: 'object', properties: { what: { type: 'string' } } }, alwaysAsk: true, usual: 'ask', summary: (a: any) => `Run ${a.what}`, run: async () => { ran.n++; return 'done'; } }); } catch { /* there already */ }
  const ac = new AbortController();
  const said = rig.core.tools.call({ id: '1', name, args: { what: 'secret.exe' } }, { userId, isOwner: userId === 'owner', space: 'dashboard', signal: ac.signal });
  return { said, ran, end: () => ac.abort() };
}

test('a phone is let in only by a code made on the PC, which works once', async () => {
  const { rig, pc, link } = await open();
  try {
    assert.equal((await pc('/api/phones/code', { name: ' ' })).status, 400);
    const { phone, code, key } = await pair(pc, link);
    assert.equal((await asker(link)('/api/join', { code })).status, 403, 'the code is used up');
    const hello = (await phone('/api/hello')).body; assert.equal(hello.signedIn, true); assert.equal(hello.owner, true);
    const s = await phone('/api/owner'); assert.equal(s.status, 200); assert.equal(s.body.switch, 'open'); assert.deepEqual(s.body.jobs, []); assert.equal(s.body.training?.night ?? null, null);
    const view = (await pc('/api/phones')).body; assert.deepEqual(view.phones.map((p: any) => p.name), ['My phone']); assert.equal(view.waiting, null);
    assert.ok(!JSON.stringify([view, (await pc('/api/state')).body, (await pc('/api/people')).body]).includes(key), 'no screen ever shows the key');
    assert.ok((await pc('/api/safety')).body.checks.some((c: any) => c.id === 'phones'));
    // A code taken back, and one that ran out.
    const two = (await pc('/api/phones/code', { name: 'Two' })).body; await pc('/api/phones/code/cancel', {});
    assert.equal((await asker(link)('/api/join', { code: two.code })).status, 403);
    const three = (await pc('/api/phones/code', { name: 'Three' })).body; rig.core.parts.phones.code.until = Date.now() - 1;
    assert.equal((await asker(link)('/api/join', { code: three.code })).status, 403);
    assert.equal((await pc('/api/phones')).body.phones.length, 1);
  } finally { await rig.close(); }
});

test('nobody else gets the owner\'s page: not a stranger, a guest, a linked PC, or a key made for the owner as a person', async () => {
  const { rig, pc, link } = await open(); const ac = new AbortController();
  try {
    const q = question(rig); await until(() => rig.core.tools.approvals().length === 1);
    const id = rig.core.tools.approvals()[0].id, ann = await guest(pc, link), box = await guest(pc, link, { name: 'Box', pc: true });
    const ownKey = (await pc('/api/people/owner/key', { label: 'x' })).body.key;
    const paths: [string, unknown?][] = [['/api/owner'], ['/api/owner/approvals/' + id, { allow: true }], ['/api/owner/switch', { action: 'pause' }], ['/api/owner/unlock', { pin: '1' }], ['/api/owner/training', { action: 'pause' }], ['/api/owner/'], ['/api/owner/workspaces'], ['/api/owner/allowed'], ['/api/owner/allowed/abc', { end: true }], ['/api/owner/news?since=0'], [`/api/owner/answers/${crypto.randomUUID()}/changes`], [`/api/owner/answers/${crypto.randomUUID()}/undo`, {}], ['/api/owner/training', { action: 'start', hours: 2 }], ['/api/owner/approvals/' + id, { allow: true, scope: 'session' }]];
    for (const [who, as, want] of [['a stranger', asker(link), 401], ['a guest', ann.as, 404], ['a linked PC', box.as, 404], ['a person\'s key of the owner', asker(link, { Authorization: 'Bearer ' + ownKey }), 401], ['the key of the PC\'s own screens', asker(link, { Authorization: 'Bearer ' + rig.core.token }), 401]] as [string, Ask, number][])
      for (const [p, body] of paths) assert.equal((await as(p, body)).status, want, `${who}: ${p}`);
    assert.equal((await ann.as('/api/hello')).body.owner, undefined); assert.equal((await ann.as('/api/me')).body.owner, undefined);
    assert.equal(rig.core.ownerSwitch.state, 'open'); assert.equal(rig.core.tools.approvals().length, 1); assert.equal(q.ran.n, 0);
    // A guest's open page hears nothing of it either.
    const r = await fetch(link + 'api/events', { headers: { Authorization: 'Bearer ' + ann.key }, signal: ac.signal }), rd = r.body!.getReader(); let heard = '';
    void (async () => { try { for (;;) { const { value, done } = await rd.read(); if (done) return; heard += new TextDecoder().decode(value); } } catch { /* ended */ } })();
    rig.core.door.tellPhones(); await rig.core.ownerSwitch.pause(); await new Promise(x => setTimeout(x, 900));
    assert.ok(!heard.includes('owner'), heard);
    // And the phone's key opens nothing on the PC's own screens.
    const { key } = await pair(pc, link);
    assert.equal((await asker(rig.core.url, { Authorization: 'Bearer ' + key })('/api/state')).status, 401);
    q.end(); await q.said;
  } finally { ac.abort(); await rig.close(); }
});

test('without encryption there is no code, and a code that came over a plain line is thrown away', async () => {
  const rig = await makeRig(); const pc = asker(rig.core.url, { Authorization: 'Bearer ' + rig.core.token });
  try {
    assert.equal((await pc('/api/phones/code', { name: 'P' })).status, 409, 'the door is closed');
    rig.core.door.nets = () => [HOME];
    const link = (await pc('/api/door', { mode: 'address', address: HOME.address, port: await freePort() })).body.link;
    const no = await pc('/api/phones/code', { name: 'P' }); assert.equal(no.status, 409); assert.match(no.body.error, /not encrypted/);
    // The network was private when the code was made, and is not any more.
    rig.core.door.nets = () => [TS]; const { code } = (await pc('/api/phones/code', { name: 'P' })).body; const { phone } = await pair(pc, link); const again = (await pc('/api/phones/code', { name: 'P' })).body.code;
    rig.core.door.nets = () => [HOME];
    assert.notEqual(code, again);
    const plain = await asker(link)('/api/join', { code: again }); assert.equal(plain.status, 403); assert.match(plain.body.error, /not encrypted/);
    assert.equal((await phone('/api/owner')).status, 401, 'a phone that is in gets nothing over a plain line');
    rig.core.door.nets = () => [TS];
    assert.equal((await asker(link)('/api/join', { code: again })).status, 403, 'the code is worth nothing any more');
    assert.equal((await phone('/api/owner')).status, 200);
  } finally { await rig.close(); }
});

test('the app learns this PC\'s own certificate with the code, and nobody in between can put in another', async () => {
  const rig = await makeRig(); rig.core.door.nets = () => [HOME]; const pc = asker(rig.core.url, { Authorization: 'Bearer ' + rig.core.token });
  try {
    const d = (await pc('/api/door', { mode: 'address', address: HOME.address, port: await freePort(), encrypt: true })).body, plain = asker(d.link), host = new URL(d.link).host;
    assert.equal((await plain('/api/hello')).body.certificate, d.fingerprint);
    const view = (await pc('/api/phones')).body; assert.equal(view.home, true); assert.deepEqual(view.nets, [{ address: HOME.address, name: HOME.name }]);
    rig.core.linking.walls = async (address, port) => ({ state: 'shut', can: true, command: `${address}:${port}` }); assert.equal((await pc('/api/phones/wall')).body.wall.command, host);
    const { code } = (await pc('/api/phones/code', { name: 'P' })).body; assert.match(code, /^MINE(-[A-Z2-9]{4}){4}$/);
    const invite = (await pc('/api/people/invite', { name: 'Ann' })).body.code, nonce = 'ab'.repeat(32);
    for (const c of [code, invite]) {
      const { identity, psk } = sealFromCode(c.toLowerCase()), v = (await plain(`/api/vouch?name=${identity}&nonce=${nonce}`)).body;
      assert.equal(new crypto.X509Certificate(Buffer.from(v.certificate, 'hex')).fingerprint256, d.fingerprint);
      assert.equal(v.proof, crypto.createHmac('sha256', psk).update(`atlas door certificate\n${nonce}\n${host}\n${v.certificate}`).digest('hex'));
    }
    const other = sealFromCode('MINE-AAAA-BBBB-CCCC-DDDD').identity;
    for (const q of ['', `?name=${other}&nonce=${nonce}`, `?name=${sealFromCode(code).identity}&nonce=ab`]) assert.equal((await plain('/api/vouch' + q)).status, 404);
    assert.equal((await plain('/api/join', { code })).status, 403, 'nothing else goes over the plain line');
    await pc('/api/phones/code/cancel', {}); assert.equal((await plain(`/api/vouch?name=${sealFromCode(code).identity}&nonce=${nonce}`)).status, 404);
  } finally { await rig.close(); }
});

test('the phone sees running work, who asked and what waits, and can stop it', async () => {
  const { rig, pc, link } = await open({ delay: 60, words: 400 });
  try {
    const { phone } = await pair(pc, link), ann = await guest(pc, link);
    const mine = rig.core.jobs.submitText({ userId: 'owner', space: 'dashboard', brainId: rig.text2, messages: [{ role: 'user', content: 'Plan   my\ngarden' }] });
    await ann.as('/api/chat', { brainId: rig.text2, messages: [{ role: 'user', content: 'a private question' }] });
    await until(() => rig.core.jobs.live.get(mine.id)?.state === 'running');
    const s = (await phone('/api/owner')).body, own = s.jobs.find((j: any) => j.id === mine.id), hers = s.jobs.find((j: any) => j.by === 'Ann');
    assert.equal(own.about, 'Plan my garden'); assert.equal(own.brain, 'Text 1GB'); assert.equal(own.by, '');
    assert.equal(hers.about, '', 'what a guest asked is not shown'); assert.ok(!JSON.stringify(s).includes('private question'));
    assert.equal(s.card.name, 'Pretend card'); assert.ok(s.loaded.some((l: any) => l.name === 'Text 1GB'));
    // Helpers stand under the work they help with.
    const live = rig.core.jobs.live.get(mine.id)!; live.helpers = [{ id: 'h', role: 'builder', state: 'running', doing: 'Writing the page' }] as any;
    assert.deepEqual((await phone('/api/owner')).body.jobs.find((j: any) => j.id === mine.id).helpers, [{ role: 'builder', state: 'running', where: '', doing: 'Writing the page', found: '' }]);
    assert.equal((await phone(`/api/owner/jobs/${mine.id}/stop`, {})).status, 200);
    assert.equal((await finished(rig.core, mine.id)).result, 'stopped');
    // The page for questions works as well, in the owner's name.
    const me = (await phone('/api/me')).body; assert.equal(me.owner, true); assert.equal(me.taking, true); assert.equal(me.dailyLimit, 0);
    await pc('/api/others', { allowed: false }).catch(() => null);
    const asked = await phone('/api/chat', { brainId: rig.text2, messages: [{ role: 'user', content: 'hello' }] }); assert.equal(asked.status, 200, JSON.stringify(asked.body));
    assert.equal(rig.core.jobs.get(asked.body.id)?.userId, 'owner'); assert.equal(rig.core.jobs.get(asked.body.id)?.space, 'phone');
    await rig.core.jobs.stopJob(asked.body.id);
  } finally { await rig.close(); }
});

test('the phone says yes or no to what Atlas asks, and a yes lasts only when it says so by name', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link);
    let q = question(rig); await until(() => rig.core.tools.approvals().length === 1);
    let [a] = (await phone('/api/owner')).body.approvals;
    assert.equal(a.risk, 'run'); assert.match(a.summary, /secret\.exe/); assert.equal(a.by, '');
    assert.equal((await phone('/api/owner/approvals/' + a.id, {})).status, 400, 'an answer without yes or no is none');
    assert.equal((await phone('/api/owner/approvals/' + a.id, { allow: true, always: true, trust: true })).status, 200);
    assert.equal((await q.said).ok, true); assert.equal(q.ran.n, 1); assert.deepEqual(rig.core.tools.trusted(), []);
    q = question(rig); await until(() => rig.core.tools.approvals().length === 1, 3000, 'asked again'); [a] = rig.core.tools.approvals() as any;
    await phone('/api/owner/approvals/' + a.id, { allow: false }); assert.equal((await q.said).ok, false); assert.equal(q.ran.n, 0);
    assert.equal((await phone('/api/owner/approvals/' + a.id, { allow: true })).status, 404);
  } finally { await rig.close(); }
});

test('with a PIN, making a code and saying yes need it. No, stop and pause do not', async () => {
  const { rig, pc, link } = await open();
  try {
    const { ticket } = (await pc('/api/safety/pin', { pin: '4071' })).body, unlock = { 'x-atlas-unlock': ticket };
    assert.equal((await pc('/api/phones/code', { name: 'P' })).status, 423);
    const { phone } = await pair(pc, link, 'P', unlock);
    const s = (await phone('/api/owner')).body; assert.equal(s.pin, true); assert.equal(s.locked, true);
    let q = question(rig, 'change'); await until(() => rig.core.tools.approvals().length === 1);
    const at = '/api/owner/approvals/' + rig.core.tools.approvals()[0].id;
    assert.equal((await phone(at, { allow: true })).status, 423); assert.equal(q.ran.n, 0);
    assert.equal((await phone('/api/owner/unlock', { pin: '0000' })).status, 403);
    const mine = (await phone('/api/owner/unlock', { pin: '4071' })).body.ticket;
    assert.equal((await phone(at, { allow: true }, { 'x-atlas-unlock': mine })).status, 200); assert.equal((await q.said).ok, true);
    q = question(rig, 'change'); await until(() => rig.core.tools.approvals().length === 1);
    assert.equal((await phone('/api/owner/approvals/' + rig.core.tools.approvals()[0].id, { allow: false })).status, 200); assert.equal((await q.said).ok, false);
    assert.equal((await phone('/api/owner/switch', { action: 'pause' })).status, 200); assert.equal(rig.core.ownerSwitch.state, 'paused');
    assert.equal((await phone('/api/owner/switch', { action: 'resume' })).status, 200); assert.equal(rig.core.ownerSwitch.state, 'open');
    assert.equal((await phone('/api/owner/switch', { action: 'burn' })).status, 400);
  } finally { await rig.close(); }
});

test('taking a phone off the list, or signing out on it, ends it at once with its open line', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone, key } = await pair(pc, link), r = await fetch(link + 'api/events', { headers: { Cookie: 'atlas_member=' + key } }), rd = r.body!.getReader();
    let heard = '', ended = false; void (async () => { for (;;) { const { value, done } = await rd.read(); if (done) { ended = true; return; } heard += new TextDecoder().decode(value); } })().catch(() => { ended = true; });
    const q = question(rig); await until(() => heard.includes('event: owner'), 4000, 'the phone hears that something waits'); assert.ok(!heard.includes('secret.exe'));
    q.end(); await q.said;
    const [{ id }] = (await pc('/api/phones')).body.phones;
    assert.equal((await pc('/api/phones/' + id, undefined, {}, 'DELETE')).status, 200);
    await until(() => ended, 3000, 'its line to end');
    assert.equal((await phone('/api/owner')).status, 401); assert.equal((await phone('/api/hello')).body.signedIn, false);
    const two = await pair(pc, link, 'Two'); assert.equal((await two.phone('/api/sign-out', {})).status, 200);
    assert.equal((await two.phone('/api/owner')).status, 401); assert.deepEqual((await pc('/api/phones')).body.phones, []);
  } finally { await rig.close(); }
});

test('the phone cannot reach settings, people or lines of PCs, and there are five phones at most', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link);
    for (const p of ['/api/people', '/api/state', '/api/mesh', '/api/safety', '/api/phones', '/api/owner/people', '/api/owner/settings']) assert.equal((await phone(p)).status, 404, p);
    for (const p of ['/api/mesh/offer', '/api/split/borrow', '/api/people/invite', '/api/phones/code', '/api/owner/phones']) assert.equal((await phone(p, {})).status, 404, p);
    for (let i = 0; i < 4; i++) await pair(pc, link, 'Phone ' + i);
    assert.equal((await pc('/api/phones/code', { name: 'Six' })).status, 409);
  } finally { await rig.close(); }
});

test('training and tests are shown when this Atlas has them, and paused by the rules of the Academy itself', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link), { phones } = rig.core.parts, pressed: any[] = [];
    // What the Training Academy tells the owner's screens (its view), as far as the phone reads it.
    phones.routes['GET /api/academy'] = () => ({ stage: 'idle', phase: 'selector', step: 0, passes: 40, night: { busy: true, stopping: false, probeReplies: 9, layerReplies: 7, gradingAnswers: 120, topics: { react: 'React' }, goals: [{ id: 'fullstack', name: 'Full-stack developer' }],
      run: { phase: 'grading', progress: 30, started: 1, end: 2, name: 'Qwen4', card: 'RTX', goal: 'fullstack', rounds: 3, kept: 2, rejected: 1, examples: 192, message: '' } } });
    phones.routes['POST /api/academy/night'] = async (req: any) => { rig.core.safety.needUnlocked(req.headers['x-atlas-unlock']); let t = ''; for await (const c of req) t += c; pressed.push(JSON.parse(t)); };
    rig.core.parts.benchmarks = { progress: () => ({ phase: 'running', done: 4, total: 120, brainName: 'Qwen4', name: 'Night' }) };
    const s = (await phone('/api/owner')).body;
    assert.deepEqual([s.training.night.busy, s.training.night.goal, s.training.night.step, s.training.night.of, s.training.night.rounds], [true, 'Full-stack developer', 30, 120, 3]);
    assert.deepEqual(s.test, { name: 'Qwen4', done: 4, of: 120 });
    rig.core.parts.benchmarks = { busy: () => false }; rig.core.parts.realTasks = { busy: () => true };
    phones.routes['GET /api/real-tasks'] = () => ({ now: { id: 'a' }, runs: [{ id: 'a', brainName: 'Text 1GB', done: 2, of: 24 }] });
    assert.deepEqual((await phone('/api/owner')).body.test, { name: 'Text 1GB', done: 2, of: 24 });
    assert.equal((await phone('/api/owner/training', { action: 'pause' })).status, 200); assert.deepEqual(pressed, [{ action: 'pause' }]);
    // Starting one: what can be chosen, why not, and the very request the PC's screen would make.
    assert.deepEqual(s.training.start, { can: false, why: 'A training is running already.', hours: [2, 4, 8, 12], goals: [{ id: 'fullstack', name: 'Full-stack developer' }] });
    assert.equal((await phone('/api/owner/training', { action: 'start', hours: 4, goal: 'fullstack', approve: true })).status, 200); assert.deepEqual(pressed.at(-1), { action: 'start', hours: 4, goal: 'fullstack' });
    const never = (extra: any) => { phones.routes['GET /api/academy'] = () => ({ stage: 'idle', phase: '', step: 0, passes: 0, devices: { cuda: true }, ...extra, night: { busy: false, model: 'Qwen4', goals: [], ...extra.night } }); };
    const start = async () => (await phone('/api/owner')).body.training.start; rig.core.parts.realTasks = { busy: () => false };
    never({}); assert.equal((await phone('/api/owner')).body.training.night, null); assert.equal((await start()).can, true); assert.equal((await start()).why, '');
    for (const [extra, why] of [[{ night: { model: undefined } }, /not on this PC/], [{ devices: { cuda: false } }, /still needs something/], [{ stage: 'paused' }, /Lessons/]] as [any, RegExp][]) { never(extra); const v = await start(); assert.equal(v.can, false); assert.match(v.why, why); }
    never({}); await rig.core.ownerSwitch.pause(); assert.match((await start()).why, /paused/); await rig.core.ownerSwitch.resume();
    assert.equal((await phone('/api/owner/training', { action: 'burn' })).status, 400);
    await pc('/api/safety/pin', { pin: '4071' });
    assert.equal((await phone('/api/owner/training', { action: 'pause' })).status, 423); assert.equal((await phone('/api/owner/training', { action: 'start', hours: 2, goal: 'fullstack' })).status, 423);
    // A part that breaks does not take the page with it.
    phones.routes['GET /api/academy'] = () => { throw new Error('no'); };
    assert.equal((await phone('/api/owner')).body.training, null);
  } finally { await rig.close(); }
});

/** A workspace on the PC. */
function folder(rig: any, name: string, write = true) { const dir = path.join(tmpDir('phone-ws'), name); fs.mkdirSync(dir); return rig.core.workspaces.add(dir, write, name); }
/** Lets a phone in, asks for something in a workspace and says yes to everything it asks. */
const told = (text: string) => [{ role: 'user', content: text }];

test('the phone has Atlas work in a workspace, sees what changed there, and undoes it', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link), ann = await guest(pc, link), shop = folder(rig, 'Garden shop'), look = folder(rig, 'Look only', false);
    rig.core.workspaces.update(shop.id, { free: true }); fs.writeFileSync(path.join(shop.path, 'old.txt'), 'one\ntwo\n');
    const list = (await phone('/api/owner/workspaces')).body; assert.deepEqual(list.workspaces, [{ id: shop.id, name: 'Garden shop', write: true, free: false, run: false }, { id: look.id, name: 'Look only', write: false, free: false, run: false }]);
    assert.ok(!JSON.stringify(list).includes(path.dirname(shop.path)), 'where it lies is not told');
    const asked = await phone('/api/chat', { brainId: rig.text2, workspaceId: shop.id, messages: told('use write_file {"path":"new.txt","content":"hello"} then use write_file {"path":"old.txt","content":"one\\n2\\n"}') });
    assert.equal(asked.status, 200, JSON.stringify(asked.body)); assert.equal(asked.body.workspaceId, shop.id); const id = asked.body.id, job = rig.core.jobs.get(id)!;
    assert.equal(job.space, 'phone'); assert.equal(job.workspaceId, shop.id); const words = job.messages![0]; assert.equal(words.role, 'system'); assert.match(words.content, /workspace "Garden shop"/); assert.doesNotMatch(words.content, /without asking/, 'and it is not told that nobody is asked');
    // It is asked, although Atlas works freely there for the PC's own screens. One yes for this session, and the second file goes by itself.
    await until(() => rig.core.tools.approvals().length === 1, 5000, 'the question'); const [a] = (await phone('/api/owner')).body.approvals;
    assert.equal(a.answer, id); assert.deepEqual(a.scopes.map((x: any) => x.id), ['session', 'always']); assert.equal((await phone(`/api/owner/answers/${id}/undo`, {})).status, 409, 'not while it is at work');
    assert.equal((await phone('/api/owner/approvals/' + a.id, { allow: true, scope: 'session' })).status, 200);
    assert.equal((await finished(rig.core, id)).result, 'ok'); assert.equal(fs.readFileSync(path.join(shop.path, 'old.txt'), 'utf8'), 'one\n2\n');
    const at = `/api/owner/answers/${id}`, seen = (await phone(at + '/changes')).body;
    assert.deepEqual(seen, { files: [{ path: 'new.txt', what: 'new', diff: '@@ -0,0 +1,1 @@\n+hello' }, { path: 'old.txt', what: 'changed', diff: '@@ -1,2 +1,2 @@\n one\n-two\n+2' }], undone: false, canUndo: true });
    // Nobody else's work, nothing that is no answer, and not by a guest.
    const hers = (await ann.as('/api/chat', { brainId: rig.text2, messages: told('hi'), workspaceId: shop.id, images: ['x'] })).body.id; assert.equal(rig.core.jobs.get(hers)!.workspaceId, undefined, 'a guest names no workspace');
    for (const other of [hers, crypto.randomUUID()]) for (const [p, b] of [['/changes'], ['/undo', {}]] as [string, any?][]) assert.equal((await phone(`/api/owner/answers/${other}${p}`, b)).status, 404);
    assert.equal((await ann.as(at + '/changes')).status, 404); assert.equal((await phone(at + '/undo')).status, 404, 'looking undoes nothing'); assert.equal((await ann.as('/api/jobs/' + id)).status, 404);
    await pc('/api/safety/pin', { pin: '4071' }); assert.equal((await phone(at + '/undo', {})).status, 423); assert.ok(fs.existsSync(path.join(shop.path, 'new.txt')));
    const { ticket } = (await phone('/api/owner/unlock', { pin: '4071' })).body, back = (await phone(at + '/undo', {}, { 'x-atlas-unlock': ticket })).body;
    assert.deepEqual(back, { files: [], undone: true, canUndo: false, left: [] }); assert.ok(!fs.existsSync(path.join(shop.path, 'new.txt'))); assert.equal(fs.readFileSync(path.join(shop.path, 'old.txt'), 'utf8'), 'one\ntwo\n');
    assert.equal((await phone(at + '/undo', {}, { 'x-atlas-unlock': ticket })).status, 404);
    // A folder that is not there is said, and never quietly left out. Without one, the chat is as it was.
    for (const bad of [crypto.randomBytes(6).toString('hex'), 5, { id: shop.id }]) assert.equal((await phone('/api/chat', { brainId: rig.text2, workspaceId: bad, messages: told('hi') })).status, 404);
    const chat = await phone('/api/chat', { brainId: rig.text2, messages: told('hi') }); assert.ok(!rig.core.jobs.get(chat.body.id)!.messages!.some((m: any) => m.role === 'system')); await finished(rig.core, chat.body.id);
    const plain = await phone('/api/chat', { brainId: rig.text2, workspaceId: look.id, messages: told('hi') }); assert.match(rig.core.jobs.get(plain.body.id)!.messages![0].content, /allow changes on the Workspace screen of the computer/);
  } finally { await rig.close(); }
});

test('pictures come along from the owner\'s phone only, checked and counted', async () => {
  const { rig, pc, link } = await open({ delay: 40, words: 300 });
  try {
    const { phone } = await pair(pc, link), ann = await guest(pc, link), png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]), pic = 'data:image/png;base64,' + png.toString('base64');
    const eye = rig.core.brains.get(rig.text2)!; const had = eye.row.config; eye.row.config = { ...had, mmprojPath: '/x.gguf' };
    const me = (await phone('/api/me')).body.brains; assert.equal(me.find((b: any) => b.id === rig.text2).sees, true); assert.equal(me.find((b: any) => b.id === rig.text).sees, undefined); assert.ok((await ann.as('/api/me')).body.brains.every((b: any) => b.sees === undefined)); eye.row.config = had;
    const send = (as: Ask, images: unknown) => as('/api/chat', { brainId: rig.text2, messages: [{ role: 'user', content: 'what is this', images }] });
    const mine = await send(phone, [pic]); assert.equal(mine.status, 200, JSON.stringify(mine.body)); assert.equal(rig.core.jobs.shown.has(mine.body.id), true); await rig.core.jobs.stopJob(mine.body.id);
    for (const bad of [Array(5).fill(pic), ['data:image/png;base64,' + Buffer.alloc(60).toString('base64')], ['https://example.com/a.png'], ['data:text/html;base64,AAAA'], 'x', ['data:image/png;base64,' + Buffer.concat([png, Buffer.alloc(1_600_000)]).toString('base64')]]) assert.equal((await send(phone, bad)).status, 400);
    const hers = await send(ann.as, [pic]); assert.equal(hers.status, 200); assert.equal(rig.core.jobs.shown.has(hers.body.id), false); assert.ok(!JSON.stringify(rig.core.jobs.get(hers.body.id)!.messages).includes('base64')); await rig.core.jobs.stopJob(hers.body.id);
    // Only the phone's request may be that big, and there is an end to it.
    const big = { brainId: rig.text2, messages: [{ role: 'user', content: 'x' }], more: 'y'.repeat(2_000_000) };
    const no = async (as: Ask, p: string, b: unknown) => (await as(p, b).catch(() => ({ status: 413 }))).status;      // the line may be cut before all of it was sent
    assert.equal(await no(ann.as, '/api/chat', big), 413); const ok = await phone('/api/chat', big); assert.equal(ok.status, 200); await rig.core.jobs.stopJob(ok.body.id);
    assert.equal(await no(phone, '/api/owner/switch', big), 413); assert.equal(await no(phone, '/api/chat', { ...big, more: 'y'.repeat(12_100_000) }), 413);
  } finally { await rig.close(); }
});

test('what the owner allowed is listed on the phone and taken back there, and ends with the phone it was said on', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link), { tools } = rig.core, ran = { n: 0 };
    for (const [name, risk, key] of [['t_send', 'outside', false], ['t_run', 'run', true], ['t_look', 'look', false]] as const) tools.register({ name, title: `Do ${name}`, description: 'Test.', group: 'Tests', risk, usual: 'ask', alwaysAsk: key || undefined, ...(key ? { trustKey: () => 'exactly this' } : {}), parameters: { type: 'object', properties: {} }, summary: () => 'npm test', run: async () => { ran.n++; return 'done'; } });
    const ask = async (name: string, answer?: any, as = phone) => { const ac = new AbortController(), said = tools.call({ id: '1', name, args: {} }, { userId: 'owner', isOwner: true, space: 'dashboard', signal: ac.signal }); let done = false; void said.then(() => { done = true; }); await until(() => done || tools.approvals().length > 0); const [q] = tools.approvals(); if (!q) return 0; const r = answer ? await as('/api/owner/approvals/' + q.id, answer) : { status: 1 }; if (r.status !== 200) ac.abort(); await said; return r.status; };
    assert.equal(await ask('t_send', { allow: true, scope: 'session' }), 200); assert.equal(await ask('t_send'), 0); assert.equal(await ask('t_run', { allow: true, scope: 'always' }), 200); assert.equal(await ask('t_run'), 0);
    assert.equal(await ask('t_look', { allow: true, scope: 'always' }), 200); assert.equal(await ask('t_look'), 0); assert.equal(await ask('t_send'), 0);
    const { allowed } = (await phone('/api/owner/allowed')).body, by = (t: string) => allowed.find((x: any) => x.title === 'Do ' + t);
    assert.equal(allowed.length, 3); assert.equal(by('t_send').kind, 'session'); assert.equal(by('t_send').what, 'Every use of "Do t_send", without showing you what is sent.'); assert.ok(by('t_send').until > Date.now());
    assert.equal(by('t_run').kind, 'always'); assert.equal(by('t_run').what, 'npm test'); assert.equal(by('t_look').id, 'tool-t_look'); assert.equal(by('t_look').what, 'Every use of "Do t_look", on every screen and in chat rooms.');
    // Another phone may take it back, without the PIN. A name of something else ends nothing.
    await pc('/api/safety/pin', { pin: '4071' }); assert.equal((await phone('/api/owner/allowed')).body.allowed.length, 2, 'the PIN ended the one for this session');
    assert.equal((await phone('/api/owner/allowed/' + by('t_run').id, {})).status, 400); for (const id of ['tool-t_send', 'tool-constructor', 'abcdefabcdef', by('t_send').id]) assert.equal((await phone('/api/owner/allowed/' + id, { end: true })).status, 404, id);
    assert.equal((await phone('/api/owner/allowed/' + by('t_run').id, { end: true })).status, 200); assert.deepEqual((await phone('/api/owner/allowed/' + by('t_look').id, { end: true })).body.allowed, []); assert.equal(await ask('t_look'), 1); assert.equal(await ask('t_run'), 1);
    // With a PIN every yes that lasts needs it, also for looking.
    assert.equal(await ask('t_look', { allow: true, scope: 'session' }), 423); assert.equal(await ask('t_look', { allow: true }), 200);
    const { ticket } = (await phone('/api/owner/unlock', { pin: '4071' })).body; const withPin: Ask = (p, b) => phone(p, b, { 'x-atlas-unlock': ticket }); assert.equal(await ask('t_look', { allow: true, scope: 'session' }, withPin), 200); assert.equal(await ask('t_look'), 0);
    await phone('/api/sign-out', {}); assert.deepEqual(tools.allowedNow(), []); assert.equal(await ask('t_look'), 1);
  } finally { await rig.close(); }
});

test('news: what waits, and what ended after it took a while', async () => {
  const { rig, pc, link } = await open();
  try {
    const { phone } = await pair(pc, link), { phones } = rig.core.parts, shop = folder(rig, 'Shop'), long = 'word '.repeat(60);
    const job = (o: any) => ({ id: crypto.randomUUID(), kind: 'text', userId: 'owner', space: 'phone', result: 'ok', createdAt: Date.now() - 20_000, finishedAt: Date.now(), messages: told(long), ...o });
    const mine = job({}), broke = job({ result: 'failed', space: 'workspace', workspaceId: shop.id, messages: told('Fix it') });
    for (const j of [mine, broke, job({ createdAt: Date.now() - 1000 }), job({ userId: 'ann' }), job({ space: 'dashboard' }), job({ helperOf: 'x' }), job({ result: 'stopped' }), job({ space: 'benchmark', workspaceId: shop.id })]) rig.core.jobs.emit('finished', j);
    phones.trained('n1', 'paused'); phones.trained('n2', 'done');
    const q = question(rig); await until(() => rig.core.tools.approvals().length === 1);
    const n = (await phone('/api/owner/news?since=0')).body; assert.deepEqual(n.asks, [{ id: rig.core.tools.approvals()[0].id, title: 'Run a test program' }]);
    assert.deepEqual(n.done.map((d: any) => [d.id, d.ok]), [[mine.id, true], [broke.id, false], ['n2', true]]); assert.equal(n.done[1].title, 'Fix it'); assert.equal(n.done[2].title, 'The training'); assert.ok(n.done[0].title.length <= 80);
    assert.deepEqual((await phone('/api/owner/news?since=' + n.at)).body.done, []); for (const bad of ['x', '-1', '1e9']) assert.equal((await phone('/api/owner/news?since=' + bad)).status, 400);
    for (let i = 0; i < 40; i++) phones.trained('t' + i, 'done'); assert.equal((await phone('/api/owner/news?since=0')).body.done.length, 30);
    q.end(); await q.said;
  } finally { await rig.close(); }
});
