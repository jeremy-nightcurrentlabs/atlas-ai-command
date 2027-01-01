// The Home part, playing together: polls, bets with play money, and paper trading. The prices come from a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, until, type Rig } from './helpers.ts';
import { readBet, readPoll } from '../src/core/home/together.ts';
import { readOrder } from '../src/core/home/paper.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const api = (rig: Rig) => async (p: string, body?: unknown) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
/** A room with the owner (@o) and Sam (@s) in it. */
async function chat(rig: Rig) {
  const { core } = rig, sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
  core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], reply = { say: async (t: string) => { said.push(t); } }, conv = new Conversations(core);
  conv.addChannel('pretend', () => reply);
  let n = 0;
  const hear = async (from: string, text: string) => { const had = said.length; await conv.handle({ channel: 'pretend', room: 'r', from, text, direct: false, mentioned: false, id: 'm' + ++n, at: Date.now(), encrypted: true }, reply); return said.slice(had).join('\n'); };
  return { said, hear, sam, conv };
}
const ROOM = 'pretend:r';
const questions = (n: number, tag = '') => JSON.stringify(Array.from({ length: n }, (_, i) => ({ question: `Question ${tag} about ${i}?`, choices: ['right', 'w1', 'w2', 'w3'], answer: 'right', why: '' })));

/** A pretend exchange. */
function exchange(rig: Rig, price: Record<string, number>) {
  const w = { price, before: {} as Record<string, number>, asked: [] as { url: URL; headers: any }[], code: 200, old: false, hold: null as Promise<void> | null, now: Date.parse('2026-12-28T16:00:00Z') };
  rig.core.parts.reminders.setClock(() => w.now);
  (rig.core.safety as any).allowUrl = async () => { if (rig.core.safety.reach() !== 'internet') throw Object.assign(new Error('Your safety setting allows this PC only.'), { status: 403 }); };
  rig.core.parts.home.hooks.fetch = async (u: string, o: any) => {
    const url = new URL(u); w.asked.push({ url, headers: o.headers }); if (w.hold) await w.hold;
    const list = url.searchParams.get('symbols')!.split(',');
    if (w.code !== 200) return new Response('{"message":"no"}', { status: w.code });
    if (list.includes('BADD')) return new Response('{"message":"invalid symbol: BADD"}', { status: 400 });
    return new Response(JSON.stringify(Object.fromEntries(list.filter(s => w.price[s]).map(s => [s, { latestTrade: { p: w.price[s], t: new Date(w.now - (w.old ? 30 * 86_400_000 : 1000)).toISOString() }, latestQuote: { ap: 0, bp: 0 }, dailyBar: { c: w.price[s] }, prevDailyBar: { c: w.before[s] ?? w.price[s] } }]))));
  };
  rig.core.store.setSetting('safety.reach', 'internet');
  rig.core.parts.home.paper.setKey('PKTESTTEST', 'secretsecretsecret');
  return w;
}

test('a poll is read the way people write it', () => {
  const good: [string, string, string[]][] = [
    ['pizza or tacos', '', ['pizza', 'tacos']], ['pizza or tacos?', '', ['pizza', 'tacos']], ['pizza, tacos, or fish and chips', '', ['pizza', 'tacos', 'fish and chips']], ['a, b | c or d', '', ['a, b', 'c or d']],
    ['What do we watch? Up, Cars', 'What do we watch?', ['Up', 'Cars']], ['Dinner: pizza or tacos', 'Dinner', ['pizza', 'tacos']], ['Shall we go to the lake?', 'Shall we go to the lake?', ['Yes', 'No']],
    ['Dinner?\npizza\ntacos', 'Dinner?', ['pizza', 'tacos']], ['pizza\ntacos\nsushi', '', ['pizza', 'tacos', 'sushi']], ['Meet at 5:30 or 6:30', '', ['Meet at 5:30', '6:30']],
    ['Kids, shall we go to the lake?', 'Kids, shall we go to the lake?', ['Yes', 'No']], ['What do we watch, Up or Cars?', 'What do we watch?', ['Up', 'Cars']], ['$1,000 or $1,500', '', ['$1,000', '$1,500']], ['Dinner\npizza or tacos', 'Dinner', ['pizza', 'tacos']], ['pizza\ntacos', '', ['pizza', 'tacos']], ['What time? 5, 6 or 7?', 'What time?', ['5', '6', '7']], ['5,6,7', '', ['5', '6', '7']],
  ];
  for (const [said, question, options] of good) assert.deepEqual(readPoll(said), { question, options }, said);
  for (const no of ['pizza', '', 'Where shall we eat?', '|', 'pizza or Pizza', Array.from({ length: 11 }, (_, i) => i).join(',')]) assert.throws(() => readPoll(no), no);
  const t = Date.now(); try { readPoll('a '.repeat(5000)); } catch { /* one choice */ } try { readPoll('? '.repeat(5000)); } catch { /* */ } assert.ok(Date.now() - t < 300);
});

test('polls in a room: one vote each that can be changed, a clear end, and a tie is a tie', async () => {
  const rig = await makeRig(); const c = await chat(rig);
  try {
    assert.match(await c.hear('@s', '.vote 1'), /No poll is open here/);
    assert.match(await c.hear('@s', '.poll pizza or tacos'), /1\. pizza\n2\. tacos\nVote with/);
    assert.match(await c.hear('@o', '.poll a or b'), /open here already/);
    assert.match(await c.hear('@s', '.vote 1'), /Sam votes for pizza\. 1 vote so far/); assert.match(await c.hear('@s', '.vote tac'), /Sam votes for tacos\. 1 vote so far/);
    assert.match(await c.hear('@o', '.vote 3'), /not one of the choices/); assert.match(await c.hear('@o', '.vote pizza'), /2 votes/);
    assert.match(await c.hear('@o', '.poll'), /1\. pizza: 1 \(.*\)\n2\. tacos: 1 \(Sam\)/);
    assert.match(await c.hear('@o', '.done'), /A tie between pizza and tacos\./); assert.match(await c.hear('@o', '.endpoll'), /No poll/);
    assert.equal(rig.core.store.get<any>('SELECT COUNT(*) n FROM home_votes').n, 0);
    assert.equal(rig.core.parts.home.polls.get('home:pc'), null, 'a poll belongs to its room');
    // A paused person has no vote, and somebody who is removed takes theirs along.
    await c.hear('@o', '.poll a or b'); await c.hear('@s', '.vote a'); rig.core.people.remove(c.sam.id); assert.match(await c.hear('@o', '.endpoll'), /Nobody voted/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('a bet is read, or refused', () => {
  assert.deepEqual(readBet('50 on Sam'), { amount: 50, on: 'Sam' }); assert.deepEqual(readBet('all'), { amount: 'all', on: '' }); assert.deepEqual(readBet('1,000 Sam Smith'), { amount: 1000, on: 'Sam Smith' }); assert.deepEqual(readBet('all on me'), { amount: 'all', on: '' });
  assert.deepEqual(readBet('all in'), { amount: 'all', on: '' }); assert.deepEqual(readBet('50 atlas bucks to Sam!'), { amount: 50, on: 'Sam' });
  for (const no of ['', 'Sam', '1,5 on Sam', '-5 on Sam', '1.5 on Sam', '50% on Sam']) assert.throws(() => readBet(no), no);
});

test('bets on a round of trivia: paid by the result, closed after the first question, given back when the game is stopped', async () => {
  const rig = await makeRig(); const c = await chat(rig), H = rig.core.parts.home, g = H.games; let tag = 0;
  const game = () => g.on.get(ROOM), right = () => 'abcd'[game().questions[game().at].right];
  const start = async () => { const had = c.said.length; await c.hear('@o', '.trivia space 3 easy'); await until(() => c.said.length === had + 2); };
  try {
    g.d.write = async () => questions(5, 'round' + tag++);
    assert.match(await c.hear('@s', '.bet 50'), /bet when a game with others is on/); assert.match(await c.hear('@s', '.bank'), /1,000[\s\S]*1,000/);
    await start();
    assert.match(await c.hear('@s', '.bet 300 on sam'), /Sam bets 300 on themselves/); assert.match(await c.hear('@s', '.bet 2000'), /You have 1,000/); assert.match(await c.hear('@o', '.bet 100 on Zed'), /do not know anyone/);
    assert.match(await c.hear('@s', '.bet 400'), /bets 400/, 'a new bet takes the place of the old one'); assert.match(await c.hear('@o', '.wager 100'), /bets 100/); assert.match(await c.hear('@o', '.bet'), /Sam: 400 on Sam/); assert.match(await c.hear('@s', '.next'), /half a minute/);
    await c.hear('@o', '.' + 'abcd'.replace(right(), '')[0]); assert.match(await c.hear('@s', '.bet 1'), /too late/); await c.hear('@s', '.' + right());
    await c.hear('@s', '.' + right()); assert.match(await c.hear('@s', '.' + right()), /last question[\s\S]*The bets:\nSam wins 400 and has 1,400\n.* loses 100 and has 900/);
    // Nobody to beat: the bets go back, so nobody can pay themselves.
    await start(); await c.hear('@s', '.bet all'); for (let i = 0; i < 2; i++) await c.hear('@s', '.' + right()); assert.match(await c.hear('@s', '.' + right()), /every bet goes back/); assert.equal(H.bank.money(c.sam.id), 1400);
    await start(); await c.hear('@s', '.bet all on me'); await c.hear('@o', '.stop'); assert.equal(H.bank.money(c.sam.id), 1400); assert.equal(H.bank.bets.size, 0);
    // Backing out when behind costs the bet, and whoever bets on another only watches.
    await start(); await c.hear('@s', '.bet 400 on me'); await c.hear('@o', '.' + right()); assert.match(await c.hear('@s', '.stop'), /Sam ended the game and loses the bet of 400/); assert.equal(H.bank.money(c.sam.id), 1000);
    await start(); const boss = rig.core.people.get('owner')!.name; await c.hear('@s', `.bet all on ${boss}`); assert.match(await c.hear('@s', '.a'), /you watch this game/);
    H.bank.reset(); assert.equal(H.bank.bets.size, 0); rig.core.people.remove(c.sam.id); assert.equal(g.playing(ROOM), 'trivia');
  } finally { c.conv.stop(); await rig.close(); }
});

test('bets on a price: the one who chose the page may not bet, a loser pays, and an empty bank is filled once a day', async () => {
  const rig = await makeRig(); const c = await chat(rig), H = rig.core.parts.home, g = H.games; let t = Date.parse('2026-12-28T16:00:00Z'); const wait = () => { t += 31_000; }; rig.core.parts.reminders.setClock(() => t);
  try {
    g.d.product = async () => ({ key: 'k', title: 'Pan', url: 'https://shop.example/pan', where: 'shop.example', price: 40, money: 'USD', note: '' });
    const start = () => g.price(ROOM, 'https://shop.example/pan', 'owner', false);
    await start(); assert.match(await c.hear('@o', '.bet 10'), /You chose this thing/); assert.match(await c.hear('@s', '.bet all'), /bets 1,000/);
    await c.hear('@s', '.guess 41'); await c.hear('@o', '.guess 30'); wait(); assert.match(await c.hear('@o', '.done'), /wins 10 points[\s\S]*Sam loses 1,000 and has 0/);
    await start(); assert.match(await c.hear('@s', '.bet 60'), /bets 60 .*here are 100 new/); await c.hear('@s', '.bet all'); await c.hear('@s', '.guess 41'); await c.hear('@o', '.guess 30'); wait(); await c.hear('@o', '.done');
    await start(); assert.match(await c.hear('@s', '.bet 1'), /nothing left/); t += 24 * 3_600_000; await start(); assert.match(await c.hear('@s', '.bet 1'), /bets 1 /);
    // Everyone over: no winner, so nobody pays.
    await c.hear('@s', '.guess 41'); await c.hear('@o', '.guess 50'); wait(); assert.match(await c.hear('@o', '.done'), /bet goes back/); assert.equal(H.bank.money(c.sam.id), 100);
  } finally { c.conv.stop(); await rig.close(); }
});

test('an order is read exactly, and what could mean two things is asked back', () => {
  const good: [string, 'buy' | 'sell', object][] = [
    ['$500 AAPL', 'buy', { symbol: 'AAPL', money: 500 }], ['AAPL $1,500.50', 'buy', { symbol: 'AAPL', money: 1500.5 }], ['500 dollars of aapl', 'buy', { symbol: 'AAPL', money: 500 }], ['5 AAPL', 'buy', { symbol: 'AAPL', shares: 5 }],
    ['5 shares of AAPL', 'buy', { symbol: 'AAPL', shares: 5 }], ['AAPL 0.5 shares', 'buy', { symbol: 'AAPL', shares: 0.5 }], ['$200 worth of brk.b', 'buy', { symbol: 'BRK.B', money: 200 }], ['all AAPL', 'sell', { symbol: 'AAPL', all: true }], ['AAPL all', 'sell', { symbol: 'AAPL', all: true }], ['$50 of F', 'sell', { symbol: 'F', money: 50 }],
    ['10 AAPL shares', 'buy', { symbol: 'AAPL', shares: 10 }], ['AAPL for $500', 'buy', { symbol: 'AAPL', money: 500 }], ['500$ AAPL', 'buy', { symbol: 'AAPL', money: 500 }], ['$5k in AAPL', 'buy', { symbol: 'AAPL', money: 5000 }], ['5 shares of AAPL stock', 'buy', { symbol: 'AAPL', shares: 5 }], ['all my AAPL', 'sell', { symbol: 'AAPL', all: true }], ['5 IN', 'buy', { symbol: 'IN', shares: 5 }],
  ];
  for (const [said, side, o] of good) assert.deepEqual(readOrder(side, said), { side, ...o }, said);
  assert.throws(() => readOrder('buy', 'AAPL 5'), /dollars or shares/);
  for (const no of ['', 'AAPL', 'all AAPL', '-5 AAPL', '5', '$ AAPL', '5 AAPL MSFT', '5 share', '$1,5 AAPL', 'APPLECOMPUTER 5 shares']) assert.throws(() => readOrder('buy', no), no);
});

test('paper trading: bought and sold at the real price, to the cent, and never more than there is', async () => {
  const rig = await makeRig(); const c = await chat(rig), P = rig.core.parts.home.paper;
  try {
    assert.match(await c.hear('@s', '.paper quote AAPL'), /needs a free key/); assert.match(await c.hear('@s', '.paper'), /Paper trading: pretend money/);
    const w = exchange(rig, { AAPL: 200, MSFT: 333.33 }); w.before.AAPL = 160;
    assert.match(await c.hear('@s', '.paper buy $500 AAPL'), /not started/); assert.match(await c.hear('@s', '.paper start'), /\$100,000\.00 of pretend money/); assert.match(await c.hear('@s', '.paper start'), /started already/);
    w.price.CHIP = 0.43; await P.trade(c.sam.id, { side: 'buy', symbol: 'CHIP', money: 3.01 }); assert.match(await c.hear('@s', '.paper history 2.5'), /bought 7 CHIP/); P.start(c.sam.id, true); w.asked.length = 0;
    assert.match(await c.hear('@s', '.paper buy $500 AAPL'), /Bought 2\.5 AAPL at \$200\.00 for \$500\.00\. You have \$99,500\.00 left to spend\. Pretend money, real price\./);
    const asked = w.asked[0]; assert.equal(asked.url.origin + asked.url.pathname, 'https://data.alpaca.markets/v2/stocks/snapshots'); assert.deepEqual([...asked.url.searchParams], [['symbols', 'AAPL'], ['feed', 'iex']]); assert.equal(asked.headers['APCA-API-SECRET-KEY'], 'secretsecretsecret'); assert.ok(!JSON.stringify(asked).includes('Sam'));
    assert.match(await c.hear('@s', '.paper buy 1000 AAPL'), /costs \$200,000\.00, and you have \$99,500\.00/); assert.match(await c.hear('@s', '.paper sell 3 AAPL'), /You have 2\.5 AAPL/); assert.match(await c.hear('@s', '.paper sell all MSFT'), /no MSFT/); assert.match(await c.hear('@s', '.paper buy $5 NOPE'), /no price for NOPE/);
    assert.match(await c.hear('@s', '.paper quote AAPL BADD'), /AAPL: \$200\.00 \(\+25\.00% since[\s\S]*BADD: no price/);
    w.price.AAPL = 300; w.now += 60_000;
    assert.match(await c.hear('@s', '.paper portfolio'), /Sam: \$100,250\.00 in all \(\+0\.25%\), of which \$99,500\.00 is cash\.\nAAPL: 2\.5 worth \$750\.00 \(\+\$250\.00\)/);
    assert.match(await c.hear('@s', '.paper sell $300 AAPL'), /Sold 1 AAPL at \$300\.00 for \$300\.00, a gain of \$100\.00/); assert.match(await c.hear('@s', '.paper sell all AAPL'), /Sold 1\.5 .* a gain of \$150\.00\. You have \$100,250\.00/);
    assert.match(await c.hear('@s', '.paper history'), /sold 1\.5 AAPL[\s\S]*bought 2\.5 AAPL/); assert.match(await c.hear('@o', '.paper history'), /not started/);
    await c.hear('@o', '.paper start'); assert.match(await c.hear('@o', '.paper leaderboard'), /1\. Sam: \$100,250\.00 \(\+0\.25%\)\n2\. /);
    // The ledger adds up, whatever the price.
    for (let i = 0; i < 40; i++) await P.trade(c.sam.id, { side: 'buy', symbol: 'MSFT', money: 7.77 }); for (let i = 0; i < 13; i++) await P.trade(c.sam.id, { side: 'sell', symbol: 'MSFT', shares: 0.0101 });
    await P.trade(c.sam.id, { side: 'sell', symbol: 'MSFT', all: true }); const sum = rig.core.store.get<any>("SELECT SUM(CASE side WHEN 'buy' THEN -money ELSE money END) n, SUM(gain) g FROM home_paper_trades WHERE user_id = ?", c.sam.id), cash = (await P.account(c.sam.id)).cash;
    assert.equal(cash, 1_000_000_000 + sum.n); assert.equal(sum.g, sum.n); assert.ok(cash <= 1_002_500_000 + 60, 'no money out of rounding');
    rig.core.people.remove(c.sam.id); for (const t of ['home_paper', 'home_paper_trades', 'home_paper_held', 'home_paper_days', 'home_bank']) assert.equal(rig.core.store.get<any>(`SELECT COUNT(*) n FROM ${t} WHERE user_id = ?`, c.sam.id).n, 0, t);
  } finally { c.conv.stop(); await rig.close(); }
});

test('two orders at once cannot spend the same money, and a price that is missing or old is not traded at', async () => {
  const rig = await makeRig(), w = exchange(rig, { AAPL: 200 }), P = rig.core.parts.home.paper;
  try {
    P.start('owner'); let go = () => {}; w.hold = new Promise<void>(r => { go = r; });
    const two = Promise.allSettled([P.trade('owner', { side: 'buy', symbol: 'AAPL', money: 60_000 }), P.trade('owner', { side: 'buy', symbol: 'AAPL', money: 60_000 })]); go(); w.hold = null;
    assert.deepEqual((await two).map(x => x.status).sort(), ['fulfilled', 'rejected']); assert.equal((await P.account('owner')).cash, 400_000_000);
    w.old = true; w.now += 60_000; await assert.rejects(P.trade('owner', { side: 'buy', symbol: 'AAPL', shares: 1 }), /no price/); const a = await P.account('owner'); assert.equal(a.complete, false); assert.equal(a.worth, 1_000_000_000, 'without a price it counts for what was paid');
    w.old = false; w.now += 180_000; w.code = 403; await assert.rejects(P.quotes(['AAPL']), /did not accept the key/); w.code = 500; await assert.rejects(P.quotes(['AAPL']), /code 500/); w.code = 200;
    for (const bad of [{ shares: 0 }, { shares: -1 }, { money: NaN }, { money: 1e300 }, { shares: 1e-9 }]) await assert.rejects(P.trade('owner', { side: 'buy', symbol: 'AAPL', ...bad }), JSON.stringify(bad));
    rig.core.store.setSetting('safety.reach', 'pc'); w.now += 60_000; const had = w.asked.length; await assert.rejects(P.quotes(['AAPL']), /safety setting/); assert.equal(w.asked.length, had, 'nothing leaves this PC');
    // After the market closes, what the account is worth is written down once.
    rig.core.store.setSetting('safety.reach', 'internet'); w.now = Date.parse('2026-12-29T23:00:00Z'); w.price.AAPL = 210; const n = w.asked.length; await P.tick(); await P.tick(); assert.equal(w.asked.length, n + 1); assert.deepEqual({ ...P.days('owner').at(-1) }, { day: '2026-12-29', worth: 1_030_000_000 });
  } finally { await rig.close(); }
});

test('the Home screen: a poll, a bet and an order, and the key never comes back', async () => {
  const rig = await makeRig(), call = api(rig), w = exchange(rig, { AAPL: 200 }), H = rig.core.parts.home;
  try {
    const sam = (await rig.core.people.accept(rig.core.people.invite({ name: 'Sam' }).code)).person;
    assert.equal((await call('/api/home/poll', { do: 'open', question: 'Dinner?', options: ['pizza', 'fish, chips', ''] })).status, 200); await call('/api/home/poll', { do: 'vote', choice: 1 }); await call('/api/home/poll', { do: 'end' }); await call('/api/home/poll', { do: 'open', question: 'Dinner?', options: ['pizza', 'fish, chips', ''] }); await call('/api/home/poll', { do: 'vote', choice: 2, userId: sam.id });
    assert.deepEqual((await call('/api/home')).body.poll, { question: 'Dinner?', options: [{ text: 'pizza', voters: [] }, { text: 'fish, chips', voters: [sam.id] }] }); assert.match((await call('/api/home/poll', { do: 'end' })).body.said, /fish, chips wins/); assert.equal((await call('/api/home/poll', { do: 'open', options: ['a'] })).status, 400);
    H.games.d.write = async () => questions(7); await H.games.trivia('home:pc', 'x', 'owner', false);
    assert.equal((await call('/api/home/game', { do: 'bet', userId: sam.id, on: 'owner', amount: 50 })).status, 200); assert.equal((await call('/api/home/game', { do: 'bet', on: 'nobody', amount: 50 })).status, 400); assert.equal((await call('/api/home/game', { do: 'bet', on: sam.id, amount: 1.5 })).status, 400);
    const v = (await call('/api/home')).body; assert.deepEqual(v.bets, [{ userId: sam.id, on: 'owner', stake: 50 }]); assert.equal(v.game.bets, true); assert.equal(v.bank.length, 2);
    assert.equal((await call('/api/home-paper')).body.started, false); await call('/api/home-paper/start', {}); assert.equal((await call('/api/home-paper/order', { side: 'buy', symbol: 'aapl', money: 1000 })).body.shares, 5_000_000);
    assert.equal((await call('/api/home-paper/order', { side: 'buy', symbol: 'AAPL' })).status, 400); assert.equal((await call('/api/home-paper/order', { side: 'buy', symbol: '../x', shares: 1 })).status, 400); assert.equal((await call('/api/home-paper/watch', { symbol: 'AAPL' })).status, 200);
    const p = await call('/api/home-paper'); assert.equal(p.body.account.positions[0].worth, 10_000_000); assert.equal(p.body.watch[0].price, 2_000_000); assert.ok(!JSON.stringify([p.body, v]).includes('secretsecret'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(rig.dir, 'paper-keys.json')).mode & 0o777, 0o600);
    assert.equal((await call('/api/home-paper/key', { id: 'x', secret: 'y' })).status, 400); assert.equal((await call('/api/home-paper/key', { id: null })).body.ready, false); assert.ok(!fs.existsSync(path.join(rig.dir, 'paper-keys.json')));
    assert.ok(w.asked.every(a => a.url.origin === 'https://data.alpaca.markets'));
  } finally { await rig.close(); }
});

test('the past prices of a stock: from the same place with the same key, only its short name sent, and asked for once an hour', async () => {
  const rig = await makeRig(), w = exchange(rig, { AAPL: 200 }), P = rig.core.parts.home.paper, call = api(rig), snaps = rig.core.parts.home.hooks.fetch;
  try {
    const bars: URL[] = []; let answer: any = { bars: { AAPL: [{ t: '2026-12-22T05:00:00Z', c: 190.5 }, { t: 'x', c: 5 }, { t: '2026-12-23T05:00:00Z', c: -1 }, { t: '2026-12-24T05:00:00Z', c: 195 }] } };
    rig.core.parts.home.hooks.fetch = async (u: string, o: any) => { const url = new URL(u); if (!url.pathname.endsWith('/bars')) return snaps(u, o); bars.push(url); assert.equal(o.headers['APCA-API-KEY-ID'], 'PKTESTTEST'); return Response.json(answer); };
    const got = await call('/api/home-paper/past', { symbol: 'aapl' }); assert.deepEqual(got.body, { symbol: 'AAPL', days: [{ day: '2026-12-22', price: 1_905_000 }, { day: '2026-12-24', price: 1_950_000 }] });
    assert.equal(bars[0].origin, 'https://data.alpaca.markets'); assert.equal(bars[0].searchParams.get('symbols'), 'AAPL'); assert.equal(bars[0].searchParams.get('start'), '2026-09-27');
    await call('/api/home-paper/past', { symbol: 'AAPL' }); assert.equal(bars.length, 1); w.now += 3_600_001; await call('/api/home-paper/past', { symbol: 'AAPL' }); assert.equal(bars.length, 2);
    answer = {}; assert.deepEqual((await call('/api/home-paper/past', { symbol: 'NOPE' })).body.days, []); assert.equal((await call('/api/home-paper/past', { symbol: '../x' })).status, 400);
    rig.core.store.setSetting('safety.reach', 'pc'); w.now += 3_600_001; assert.equal((await call('/api/home-paper/past', { symbol: 'AAPL' })).status, 403); assert.equal(bars.length, 3);
    rig.core.store.setSetting('safety.reach', 'internet'); P.setKey(null, null); assert.equal((await call('/api/home-paper/past', { symbol: 'AAPL' })).status, 409);
  } finally { await rig.close(); }
});
