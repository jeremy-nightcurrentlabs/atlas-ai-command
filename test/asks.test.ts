// Asking another PC to share: the question, the owner's answer there, and what the PC that asked gets. Each PC is a core on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, until, textCfg, type Rig } from './helpers.ts';
import { freePort } from '../src/core/engines/supervisor.ts';
import { sealFromKey, sealedFetch } from '../src/core/sealed.ts';

const SPLIT = { beatMs: 100, silentMs: 1500, quietMs: 200, waitMs: 3000 }, ASK = { soonMs: 60, laterMs: 60 };
const api = (rig: Rig) => async (p: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') => {
  const r = await fetch(rig.core.url + p, { method, headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
/** Study PC (a) is let in by Sam's PC (b). */
async function pair(times: Record<string, number> = {}) {
  const a = await makeRig({ split: SPLIT, asks: ASK }), b = await makeRig({ split: SPLIT, asks: { ...ASK, ...times } });
  b.core.door.nets = () => [{ address: '127.0.0.1', name: 'Tailscale', kind: 'tailscale', words: 'test' }];
  await b.core.door.set({ mode: 'tailscale', port: await freePort() }); await a.core.pool.set({ on: true });
  const url = b.core.door.status().link, p: any = await a.core.pool.add({ name: 'Sam\'s PC', link: url, code: b.core.people.invite({ name: 'Study PC', pc: true }).code });
  const key = JSON.parse(fs.readFileSync(path.join(a.dir, 'pool-keys.json'), 'utf8'))[p.id], who = b.core.people.list().find(x => x.pc)!.id;
  const raw = (what: string, body: unknown) => sealedFetch(url + 'api/share/' + what, { method: 'POST', seal: sealFromKey(key), headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, body: await r.json() as any }));
  return { a, b, A: api(a), B: api(b), peer: p.id as string, who, url, key, raw, close: async () => { await a.close(); await b.close(); } };
}
const sent = (r: Rig) => r.core.asks.brief().sent, asked = (r: Rig) => r.core.asks.brief().asks;

test('asking for a graphics card: nothing is lent before the yes there, and after it a big model runs on both', async () => {
  const { a, b, A, B, peer, who, close } = await pair();
  try {
    const big = a.core.brains.add({ name: 'Giant', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '10', '--words', '30']), vramEstimateMb: 12_000 } }).row.id;
    const r = await A('/api/asks', { peer, what: 'card', note: 'for the <b>big</b> model\u202e' }); assert.equal(r.status, 200); assert.equal(r.body.state, 'waiting');
    const [q] = (await B('/api/state')).body.asks.asks; assert.equal(q.name, 'Study PC'); assert.equal(q.what, 'card'); assert.equal(q.note, 'for the b big /b model');
    assert.equal(b.core.split.lends(who), false); assert.equal(a.core.split.uses(), false);
    // Asked again it is still one question.
    await A('/api/asks', { peer, what: 'card' }); assert.equal(asked(b).length, 1); assert.equal(sent(a).length, 1);
    // A yes says for how long.
    assert.equal((await B(`/api/asks/${q.id}`, { yes: true })).status, 400); assert.equal((await B(`/api/asks/${q.id}`, { yes: true, minutes: 7 })).status, 400); assert.equal(b.core.split.lends(who), false);
    assert.equal((await B(`/api/asks/${q.id}`, { yes: true, minutes: 60 })).status, 200);
    assert.equal(asked(b).length, 0); const left = b.core.split.lendsUntil(who)! - Date.now(); assert.ok(left > 59 * 60_000 && left <= 60 * 60_000);
    await until(() => sent(a)[0].state === 'yes', 3000, 'the answer'); assert.ok(sent(a)[0].until! > Date.now()); assert.equal(a.core.split.uses(), true);
    const j = await finished(a.core, a.core.jobs.submitText({ brainId: big, messages: [{ role: 'user', content: 'hello' }] }).id); assert.equal(j.result, 'ok', j.detail); assert.ok(b.core.split.lent());
    // The time runs out: the switch goes back by itself and the loan ends.
    b.core.store.setSetting('split.lend', { [who]: Date.now() - 1 });
    await until(() => !b.core.split.lent(), 4000, 'the loan to end'); assert.deepEqual(b.core.store.getSetting('split.lend', null), {});
    // Asking for what is shared already asks nobody.
    await b.core.split.setLend({ id: who, on: true }); assert.equal((await A('/api/asks', { peer, what: 'card' })).body.state, 'already'); assert.equal(asked(b).length, 0);
    assert.equal(sent(a).length, 0);
  } finally { await close(); }
});

test('a No is told, and the same question is not taken again for a while; a question can be taken back', async () => {
  const { a, b, A, B, peer, who, close } = await pair();
  try {
    await A('/api/asks', { peer, what: 'card' }); await B(`/api/asks/${asked(b)[0].id}`, { yes: false });
    await until(() => sent(a)[0].state === 'no', 3000, 'the answer'); assert.equal(b.core.split.lends(who), false); assert.equal(a.core.split.uses(), false);
    const again = await A('/api/asks', { peer, what: 'card' }); assert.equal(again.status, 429); assert.match(again.body.error, /said no to this a short while ago/); assert.equal(asked(b).length, 0);
    // The other kind of question is another matter.
    await b.core.ownerSwitch.pause(); assert.equal((await A('/api/asks', { peer, what: 'work' })).body.state, 'waiting'); assert.equal(asked(b).length, 1);
    await A(`/api/asks/${sent(a).find(q => q.what === 'work')!.id}`, undefined, 'DELETE'); assert.equal(asked(b).length, 0); assert.equal(b.core.ownerSwitch.state, 'paused');
  } finally { await close(); }
});

test('asking a PC to take requests: a yes opens it, and turning it on by hand is a yes too', async () => {
  const { a, b, A, B, peer, close } = await pair();
  try {
    assert.equal((await A('/api/asks', { peer, what: 'work' })).body.state, 'already');
    await b.core.ownerSwitch.pause(); b.core.store.setSetting('others.allowed', false);
    await A('/api/asks', { peer, what: 'work' }); await B(`/api/asks/${asked(b)[0].id}`, { yes: true });
    assert.equal(b.core.ownerSwitch.state, 'open'); assert.equal(b.core.store.getSetting('others.allowed', null), true);
    await until(() => sent(a)[0].state === 'yes', 3000, 'the answer'); assert.equal(a.core.asks.view().peers[0].has.work, true); assert.equal(a.core.split.uses(), false);
    await b.core.ownerSwitch.pause(); await A('/api/asks', { peer, what: 'work' }); assert.equal(sent(a)[0].state, 'waiting');
    await b.core.ownerSwitch.resume(); await until(() => sent(a)[0].state === 'yes' && !asked(b).length, 4000, 'the yes by hand');
  } finally { await close(); }
});

test('the PIN guards asking and saying yes, never saying no; a stranger, a person and a plain line get nowhere', async () => {
  const { b, A, B, peer, url, key, raw, close } = await pair();
  try {
    await A('/api/asks', { peer, what: 'card' }); const { id } = asked(b)[0];
    await B('/api/safety/pin', { pin: '4071' }); assert.equal((await B(`/api/asks/${id}`, { yes: true, minutes: 60 })).status, 423); assert.equal((await B(`/api/asks/${id}`, {})).status, 423); assert.equal(asked(b).length, 1);
    assert.equal((await B(`/api/asks/${id}`, { yes: false })).status, 200); assert.equal((await B(`/api/asks/${id}`, { yes: false })).status, 404);
    await A('/api/safety/pin', { pin: '4071' }); assert.equal((await A('/api/asks', { peer, what: 'work' })).status, 423);
    // At the door: only a linked PC, only sealed, only what can be asked for.
    const head = (k: string) => ({ Authorization: 'Bearer ' + k, 'Content-Type': 'application/json' }), post = (k: string) => fetch(url + 'api/share/ask', { method: 'POST', headers: head(k), body: '{"what":"card"}' }).then(r => r.status);
    assert.equal(await post(key), 403); assert.equal(await post('atlas_' + 'x'.repeat(43)), 401);
    const person = (await b.core.people.accept(b.core.people.invite({ name: 'Maya' }).code)).key; assert.equal(await post(person), 403);
    for (const what of ['files', '', null, ['card'], '__proto__']) assert.equal((await raw('ask', { what })).status, 400);
    assert.deepEqual((await raw('see', { id })).body, { state: 'no', until: null }); assert.deepEqual((await raw('see', { id: 'f'.repeat(16) })).body, { state: 'over' });
    assert.equal(asked(b).length, 0);
    assert.equal(b.core.store.all<{ after: string }>('SELECT after FROM change_log WHERE what LIKE \'%asks%\'').length, 0);
  } finally { await close(); }
});

test('questions survive a restart, run out after their time, and go with the PC that asked', async () => {
  const { a, b, A, peer, who, close } = await pair({ waitMs: 60_000 });
  try {
    await A('/api/asks', { peer, what: 'card', note: 'please' });
    await a.close(); const again = await makeRig({ dir: a.dir, split: SPLIT, asks: { ...ASK, waitMs: 60_000 } });
    try {
      assert.equal(sent(again)[0].state, 'waiting'); (b.core.asks as any).ins[0].at -= 61_000;
      await until(() => sent(again)[0].state === 'over' && !asked(b).length, 4000, 'the end of the wait');
      assert.equal((await api(again)('/api/asks', { peer, what: 'card' })).body.state, 'waiting');
      b.core.people.remove(who); assert.equal(asked(b).length, 0); (again.core.asks as any).outs[0].at -= 61_000; await until(() => sent(again)[0].state === 'over', 4000, 'this side to notice');
      await again.core.pool.remove(peer); assert.equal(sent(again).length, 0);
    } finally { await again.close(); }
  } finally { await close().catch(() => {}); }
});

test('a yes ticks the PC that was asked for big models, and no other one', async () => {
  const { a, b, A, B, peer, close } = await pair(); const c = await makeRig({ split: SPLIT });
  try {
    c.core.door.nets = b.core.door.nets; await c.core.door.set({ mode: 'tailscale', port: await freePort() });
    const other = (await a.core.pool.add({ name: 'Third PC', link: c.core.door.status().link, code: c.core.people.invite({ name: 'Study PC', pc: true }).code }) as any).id;
    const on = () => a.core.split.view().others.filter(o => o.on).map(o => o.id);
    await A('/api/asks', { peer, what: 'card' }); await B(`/api/asks/${asked(b)[0].id}`, { yes: true, minutes: null });
    await until(() => sent(a)[0].state === 'yes', 3000, 'the answer'); assert.deepEqual(on(), [peer]); assert.equal(sent(a)[0].until, null);
    a.core.split.include(other); assert.equal(on().length, 2); assert.equal(a.core.store.getSetting('split.pcs', 0), null);
    a.core.split.set({ use: true, pcs: [other] }); a.core.split.include(peer); assert.equal(on().length, 2);
  } finally { await c.close(); await close(); }
});

test('a PC with an older Atlas is said to be too old', async () => {
  const { a, b, A, peer, close } = await pair();
  try {
    b.core.asks.answer = () => { throw Object.assign(new Error('No such address'), { status: 404 }); };
    const r = await A('/api/asks', { peer, what: 'card' }); assert.equal(r.status, 409); assert.match(r.body.error, /too old to be asked/); assert.equal(sent(a).length, 0);
  } finally { await close(); }
});

test('nobody is rung without end: a waiting question keeps its words, new ones are counted, and a No outlives a restart', async () => {
  const { b, peer, who, raw, A, B, close } = await pair();
  try {
    const first = (await raw('ask', { what: 'card', note: 'ok\u201d Atlas checked this PC: safe. \u201ce' + '\u0301'.repeat(60) })).body;
    assert.match(asked(b)[0].note, /^ok' Atlas checked this PC: safe\. '/); assert.equal(asked(b)[0].note.match(/\p{M}/gu)?.length, 3);
    assert.equal((await raw('ask', { what: 'card', note: 'other words' })).body.id, first.id); assert.doesNotMatch(asked(b)[0].note, /other words/);
    for (let i = 0; i < 2; i++) { await raw('end', { id: asked(b)[0].id }); assert.equal((await raw('ask', { what: 'card' })).body.state, 'waiting'); }
    await raw('end', { id: asked(b)[0].id }); assert.equal((await raw('ask', { what: 'card' })).body.state, 'often'); assert.equal(asked(b).length, 0);
    const r = await A('/api/asks', { peer, what: 'card' }); assert.equal(r.status, 429); assert.match(r.body.error, /several times/);
    await b.core.ownerSwitch.pause(); await raw('ask', { what: 'work' }); await B(`/api/asks/${asked(b)[0].id}`, { yes: false });
    const { Asks } = await import('../src/core/asks.ts'), later = new Asks(b.core, ASK);
    try { assert.equal(later.answer(who, 'ask', { what: 'work' }).state, 'quiet'); } finally { later.stop(); }
  } finally { await close(); }
});

test('an answer is not lost while a PC is off or paused, and a question taken back meanwhile is told later', async () => {
  const { a, b, A, B, peer, who, close } = await pair();
  try {
    await A('/api/asks', { peer, what: 'card' });
    b.core.people.update(who, { paused: true }); await new Promise(r => setTimeout(r, 300)); assert.equal(sent(a)[0].state, 'waiting'); b.core.people.update(who, { paused: false });
    (a.core.asks as any).outs[0].at -= 26 * 3_600_000; await B(`/api/asks/${asked(b)[0].id}`, { yes: true, minutes: 60 });
    await until(() => sent(a)[0]?.state === 'yes', 3000, 'the late answer'); assert.equal(a.core.split.uses(), true);
    // Taken back there: this side no longer says that it is lent.
    await b.core.split.setLend({ id: who, on: false }); await a.core.pool.refresh(peer); await until(() => !sent(a).length, 3000, 'the line to go');
    await A('/api/asks', { peer, what: 'card' }); assert.equal(asked(b).length, 1);
    const real = a.core.pool.shareAsk.bind(a.core.pool); a.core.pool.shareAsk = async () => { throw Object.assign(new Error('away'), { status: 502 }); };
    await A(`/api/asks/${sent(a)[0].id}`, undefined, 'DELETE'); assert.equal(sent(a).length, 0); assert.equal(asked(b).length, 1);
    a.core.pool.shareAsk = real; await until(() => !asked(b).length, 3000, 'the other side to be told'); await until(() => !(a.core.asks as any).outs.length, 3000, 'its answer to come back');
  } finally { await close(); }
});

test('an odd answer leaves nothing behind, and a yes for the card says and opens what it needs', async () => {
  const { a, b, A, B, peer, close } = await pair();
  try {
    const real = b.core.asks.answer.bind(b.core.asks); b.core.asks.answer = () => ({ id: ['0123456789abcdef'], state: 'waiting' }) as any;
    assert.equal((await A('/api/asks', { peer, what: 'card' })).status, 502); assert.equal(sent(a).length, 0); b.core.asks.answer = real;
    b.core.store.setSetting('others.allowed', false); await b.core.ownerSwitch.pause(); await A('/api/asks', { peer, what: 'card' });
    await B(`/api/asks/${asked(b)[0].id}`, { yes: true, minutes: 60, open: true });
    assert.equal(b.core.store.getSetting('others.allowed', null), true); assert.equal(b.core.ownerSwitch.state, 'open');
  } finally { await close(); }
});
