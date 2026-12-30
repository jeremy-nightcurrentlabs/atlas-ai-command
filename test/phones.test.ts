// The owner's own phone: how it is let in, what it sees and may do, and that nobody else gets any of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { sealFromCode } from '../src/core/sealed.ts';
import { makeRig, finished, until } from './helpers.ts';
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
    const paths: [string, unknown?][] = [['/api/owner'], ['/api/owner/approvals/' + id, { allow: true }], ['/api/owner/switch', { action: 'pause' }], ['/api/owner/unlock', { pin: '1' }], ['/api/owner/training', { action: 'pause' }], ['/api/owner/']];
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

test('the phone says yes or no to what Atlas asks, and can never say "do not ask again"', async () => {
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
    assert.equal((await phone('/api/owner/training', { action: 'start' })).status, 400, 'a phone does not start a training');
    await pc('/api/safety/pin', { pin: '4071' });
    assert.equal((await phone('/api/owner/training', { action: 'pause' })).status, 423);
    // A part that breaks does not take the page with it.
    phones.routes['GET /api/academy'] = () => { throw new Error('no'); };
    assert.equal((await phone('/api/owner')).body.training, null);
  } finally { await rig.close(); }
});
