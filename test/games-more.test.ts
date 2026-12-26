// More games: trivia from web pages with its source and a second look at it, the price game and polls that end by themselves, and ideas for paper trading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, until, type Rig } from './helpers.ts';
import { proven } from '../src/core/home/quiz.ts';
import { onPage } from '../src/core/home/ideas.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const ROOM = 'pretend:r';
async function room(rig: Rig) {
  const { core } = rig, sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person;
  core.people.update('owner', { name: 'Pat' }); core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], here = { ids: null as string[] | null }, reply = { say: async (t: string) => { said.push(t); }, members: () => here.ids }, conv = new Conversations(core);
  conv.addChannel('pretend', () => reply); core.parts.channels.present = (s: string) => conv.present(s);
  let n = 0; const hear = async (from: string, text: string) => { const had = said.length; await conv.handle({ channel: 'pretend', room: 'r', from, text, direct: false, mentioned: false, id: 'm' + ++n, at: Date.now(), encrypted: true }, reply); return said.slice(had).join('\n'); };
  /** Sends something that is answered a little later, and gives that answer. */
  const wait = async (from: string, text: string) => { const had = said.length; await hear(from, text); await until(() => said.length > had + 1); return said.at(-1)!; };
  return { said, here, hear, wait, sam, conv };
}
/** A pretend internet, a pretend exchange and a pretend model. */
function world(rig: Rig) {
  const w = { pages: {} as Record<string, string>, asked: [] as URL[], price: {} as Record<string, number>, now: Date.parse('2026-12-28T16:00:00Z'), model: [] as any[], say: (_s: string, _u: string): string => '[]' };
  (rig.core.safety as any).allowUrl = async () => { if (rig.core.safety.reach() !== 'internet') throw Object.assign(new Error('Your safety setting allows this PC only.'), { status: 403 }); };
  const H = rig.core.parts.home; rig.core.parts.reminders.setClock(() => w.now); rig.core.store.setSetting('safety.reach', 'internet');
  H.hooks.fetch = async (x: string) => {
    const u = new URL(x); w.asked.push(u);
    if (u.hostname === 'data.alpaca.markets') return new Response(JSON.stringify(Object.fromEntries(u.searchParams.get('symbols')!.split(',').filter(s => w.price[s]).map(s => [s, { latestTrade: { p: w.price[s], t: new Date(w.now - 1000).toISOString() }, prevDailyBar: { c: 100 } }]))));
    return new Response(JSON.stringify({ web: { results: Object.keys(w.pages).map(url => ({ url, title: 'Page ' + url.split('/')[3], description: '' })) } }));
  };
  H.hooks.page = async (u: string) => { if (w.pages[u] === undefined) throw new Error('gone'); return { url: u, html: w.pages[u] }; };
  const jobs = rig.core.jobs as any; rig.core.mesh.can = () => true; const real = jobs.submitText.bind(jobs); let id = 0;
  jobs.submitText = (a: any) => { if (a.space !== 'home game') return real(a); w.model.push(a); return { id: 'x' + ++id, result: 'ok', partial: w.say(a.messages[0].content, a.messages[1].content), space: a.space }; };
  return w;
}
const filler = '<p>' + 'Some more words about the sky at night. '.repeat(12) + '</p>';
const FACTS = ['The largest planet in the solar system is Jupiter by far.', 'The red color of the planet Mars comes from iron oxide in its dust.', 'The first person on the Moon was Neil Armstrong in July 1969.', 'The planet with the brightest rings of them all is Saturn as seen from here.'];
const item = (question: string, answer: string, quote: string, more = {}) => ({ question, choices: [answer, 'Pluto', 'Vesta', 'Ceres'], answer, why: '', quote, ...more });
const asked = [item('What is the largest planet?', 'Jupiter', FACTS[0]), item('What colors the dust of Mars?', 'iron oxide', FACTS[1]), item('Who was the first person on the Moon?', 'Neil Armstrong', FACTS[2], { why: 'It was on day 99.' }), item('Which planet has the brightest rings?', 'Saturn', FACTS[3])];

test('a question from a page counts only when the page proves it', () => {
  const q = (question: string, answer: string) => ({ q: question, choices: ['x', answer, 'y', 'z'], right: 1, why: '' }), page = FACTS.join(' ');
  assert.ok(proven(q('Who was the first person on the Moon?', 'Neil Armstrong'), FACTS[2], page)); assert.ok(proven(q('When was that?', '1969'), FACTS[2], page), 'also at the end of a sentence');
  assert.ok(!proven(q('Who was the first?', 'Buzz Aldrin'), FACTS[2], page), 'the answer is not in the quote'); assert.ok(!proven(q('Who?', 'Neil'), 'Neil Armstrong was the first of all to walk there', page), 'the quote is not on the page');
  assert.ok(!proven(q('Was Neil Armstrong first?', 'Neil Armstrong'), FACTS[2], page), 'the question gives it away'); assert.ok(!proven(q('Who was first in 1971?', 'Neil Armstrong'), FACTS[2], page), 'a year that is not on the page'); assert.ok(!proven(q('Which?', 'arm'), FACTS[2], page), 'half a word');
});

test('trivia from web pages: only what is proven, each with its page, and a page that no longer says so takes the points back', async () => {
  const rig = await makeRig(); const c = await room(rig), w = world(rig), H = rig.core.parts.home, g = H.games, url = 'https://sky.example/planets';
  const game = () => g.on.get(ROOM), right = () => '.' + 'abcd'[game().questions[game().at].right], points = () => g.scores().find((x: any) => x.userId === c.sam.id)?.trivia ?? 0;
  try {
    H.search.setKey('item', 'pretend-key-1'); w.pages = { [url]: `<p>${FACTS.join(' ')}</p>${filler}` };
    w.say = (s, u) => (/from one web page/.test(s) ? (assert.equal(u.match(/={10}/g)!.length, 2), JSON.stringify([...asked, item('What is the coldest planet?', 'Neptune', 'The coldest planet of them all is Neptune.')])) : JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ question: `By the model ${i}?`, choices: ['r', 'a', 'b', 'c'], answer: 'r', why: '' }))));
    const first = await c.wait('@o', '.trivia planets 4 questions'); assert.match(first, /Question 1 of 4/); assert.ok(!first.includes('sky.example') && !/by itself/.test(first)); assert.ok(!JSON.stringify(g.view(ROOM)).includes('sky.example')); assert.ok(w.model.every(a => a.tools === false)); assert.ok(w.asked.every(u => u.hostname === 'api.search.brave.com'));
    assert.match(await c.hear('@s', '.dispute'), /read that page again/); await until(() => /no answer here to look into/.test(c.said.at(-1)!));
    assert.match(await c.hear('@s', right()), /Right, Sam! 10 points\. The answer is .*\nFrom Page planets: https:\/\/sky\.example\/planets\n\nQuestion 2/); await c.hear('@s', right());
    assert.match(await c.hear('@s', right()), /10 points\. 3 in a row: 10 more\./); assert.equal(points(), 40); assert.ok(!c.said.join().includes('day 99'), 'a number that is not in the source falls out');
    // The page still says so: the points stay, and the model is not told what counted as right.
    const q = g.told.get(ROOM).q, letter = 'ABCD'[q.right]; w.say = (s, u) => { assert.match(s, /You check a trivia question/); assert.ok(!u.includes('"right"')); return JSON.stringify({ choice: letter, quote: q.source.quote }); };
    assert.match(await c.wait('@o', '.dispute'), /still says so\. The answer stays/); assert.equal(points(), 40); assert.match(await c.wait('@o', '.dispute'), /looked into that one already/);
    // The last question wins the round, and then its page says something else.
    assert.match(await c.hear('@o', right()), /last question[\s\S]*Sam: 40, Pat: 10/); const last = g.told.get(ROOM).q; w.pages[url] = '<p>The planet with the brightest rings is another one, they say today.</p>' + filler;
    w.say = () => '{"choice":"B","quote":"words that are nowhere on the page at all"}'; assert.match(await c.wait('@s', '.dispute'), /could not tell for certain/); w.say = () => 'no idea'; assert.match(await c.wait('@s', '.dispute'), /could not tell/);
    w.say = () => '{"choice":"none","quote":""}'; assert.match(await c.wait('@s', '.dispute'), /does not say that the answer is [A-D]: .*10 points of Pat for it are taken back/); assert.equal(g.scores().find((x: any) => x.userId === 'owner').trivia, 0); assert.equal(points(), 40); assert.ok(last.source);
    // The page is gone: what was read at the time is still there. A win that rested on the question goes too.
    w.pages = { [url]: `<p>${FACTS.join(' ')}</p>${filler}` }; rig.core.store.run('DELETE FROM home_asked'); g.resetScores(); w.say = s => (/from one web page/.test(s) ? JSON.stringify(asked) : '[]'); await c.wait('@o', '.trivia planets 3 questions'); await c.hear('@o', '.next'); await c.hear('@o', '.next'); await c.hear('@s', right());
    const wins = () => rig.core.store.get<any>("SELECT wins FROM home_scores WHERE user_id = ? AND game = 'trivia'", c.sam.id).wins; assert.equal(wins(), 1); w.pages = {}; w.say = (_s, u) => { assert.match(u, /solar system/); return '{"choice":"NONE"}'; }; assert.match(await c.wait('@o', '.dispute'), /taken back[\s\S]*used what I read when/); assert.equal(points(), 0); assert.equal(wins(), 0);
  } finally { c.conv.stop(); await rig.close(); }
});

test('trivia when pages do not work: the model writes, and that is said. Without a key it is as before', async () => {
  const rig = await makeRig(); const c = await room(rig), w = world(rig), H = rig.core.parts.home; let tag = 0;
  const own = () => { tag++; return JSON.stringify(Array.from({ length: 6 }, (_, i) => ({ question: `Round ${tag} number ${i}?`, choices: ['r', 'a', 'b', 'c'], answer: 'r', why: '' }))); };
  try {
    w.say = own; const plain = await c.wait('@s', '.trivia cats 3 questions'); assert.match(plain, /Question 1 of 3/); assert.ok(!/web pages/.test(plain)); assert.equal(w.asked.length, 0); await c.hear('@s', '.next'); assert.match(await c.wait('@s', '.dispute'), /without a page, so there is nothing to check/); await c.hear('@s', '.stop');
    H.search.setKey('item', 'pretend-key-1'); assert.match(await c.wait('@s', '.trivia cats 3 questions'), /Web pages did not work this time \(none of the pages I found could be read\), so the model wrote these by itself\.\n\nQuestion 1 of 3/); await c.hear('@s', '.stop');
    w.pages = { 'https://sky.example/planets': `<p>${FACTS.join(' ')}</p>${filler}` }; w.say = s => (/from one web page/.test(s) ? JSON.stringify(asked.slice(0, 1)) : own()); assert.match(await c.wait('@s', '.trivia planets 3 questions'), /One of these comes from web pages\. The others the model wrote by itself/); await c.hear('@s', '.stop');
    rig.core.store.setSetting('safety.reach', 'pc'); const n = w.asked.length; w.say = own; assert.ok(!/web pages/i.test(await c.wait('@s', '.trivia dogs 3 questions'))); assert.equal(w.asked.length, n, 'nothing leaves this PC');
  } finally { c.conv.stop(); await rig.close(); }
});

test('the price game ends when everyone who can play has guessed, no two say the same, and close or exact gives more', async () => {
  const rig = await makeRig(); const c = await room(rig), H = rig.core.parts.home, g = H.games; let price = 40;
  try {
    g.d.product = async () => ({ key: 'k', title: 'Pan', url: 'https://shop.example/pan', where: 'shop.example', price, money: 'USD', note: '' });
    c.here.ids = ['@o', '@s', '@stranger']; assert.match(await g.price(ROOM, 'pan', 'owner', false), /I show the price when everyone here has guessed/);
    assert.match(await c.hear('@s', '.guess 30'), /Still to guess: Pat\./); assert.match(await c.hear('@o', '.guess 30.00'), /Sam has \$30 already\. Choose another/); assert.match(await c.hear('@o', '.guess 40'), /That is everyone\.\n\nIt costs \$40\. Pat wins 15 points with \$40, and 25 more for the exact price/); assert.equal(g.scores()[0].price, 40); assert.equal(g.playing(ROOM), null);
    await g.price(ROOM, 'pan', 'owner', false); await c.hear('@s', '.guess 39.7'); assert.match(await c.hear('@o', '.guess 41'), /Sam wins 15 points with \$39\.70, and 10 more for being that close/);
    // A dollar off is not close for something cheap.
    price = 5; await g.price(ROOM, 'pan', 'owner', false); await c.hear('@s', '.guess 4'); assert.match(await c.hear('@o', '.guess 9'), /Sam wins 10 points with \$4\./); price = 40;
    // Whoever chose the page is not waited for, nor somebody paused. With bets on, nobody has to wait once all have guessed.
    await g.price(ROOM, 'https://shop.example/pan', 'owner', false); assert.match(await c.hear('@s', '.guess 20'), /That is everyone/); await g.price(ROOM, 'pan', 'owner', false); await c.hear('@s', '.bet 10'); await c.hear('@s', '.guess 20'); assert.match(await c.hear('@o', '.guess 41'), /Sam wins 10 points[\s\S]*Sam wins 10 and has 1,010/);
    // Who is there is not known: as before.
    c.here.ids = null; await g.price(ROOM, 'pan', 'owner', false); await c.hear('@s', '.guess 20'); assert.match(await c.hear('@o', '.guess 21'), /Send \.done when everyone/); assert.match(await c.hear('@o', '.done'), /Pat wins/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('a poll closes by itself once everyone in the room has voted, when it is known who is there', async () => {
  const rig = await makeRig(); const c = await room(rig);
  try {
    c.here.ids = ['@o', '@s', '@stranger']; assert.match(await c.hear('@s', '.poll pizza or tacos'), /until everyone here has voted, or someone sends \.endpoll/); assert.match(await c.hear('@s', '.vote 1'), /1 vote so far/); assert.match(await c.hear('@s', '.vote 2'), /1 vote so far/);
    assert.match(await c.hear('@o', '.vote 2'), /Pat votes for tacos\. That is everyone\.\n\nThe poll[\s\S]*tacos: 2[\s\S]*tacos wins/); assert.equal(rig.core.parts.home.polls.get(ROOM), null);
    // Somebody who is paused cannot vote, so nobody waits for them; but one vote alone never closes a poll.
    rig.core.people.update(c.sam.id, { paused: true }); await c.hear('@o', '.poll a or b'); assert.match(await c.hear('@o', '.vote a'), /1 vote so far/); await c.hear('@o', '.endpoll'); rig.core.people.update(c.sam.id, { paused: false });
    c.here.ids = null; assert.match(await c.hear('@s', '.poll a or b'), /until someone sends/); await c.hear('@s', '.vote a'); assert.match(await c.hear('@o', '.vote a'), /2 votes so far/);
  } finally { c.conv.stop(); await rig.close(); }
});

test('ideas for paper trading: from the news only, written down, looked back at by code, and never a trade', async () => {
  const rig = await makeRig(); const c = await room(rig), w = world(rig), H = rig.core.parts.home, news = 'https://news.example/week';
  try {
    assert.match(await c.hear('@s', '.paper ideas'), /key for/); H.search.setKey('item', 'pretend-key-1'); assert.match(await c.hear('@s', '.paper ideas'), /free key from Alpaca/); H.paper.setKey('PKTESTTEST', 'secretsecretsecret');
    assert.match(await c.hear('@s', '.paper ideas review'), /no ideas to look back at/); await c.hear('@s', '.paper start');
    w.price = { SPY: 500, ACME: 50, FAKE: 9 }; w.pages = { [news]: `<p>Shares of Acme (NASDAQ: ACME) rose after sales grew 12% in the last quarter. Its costs went up 7% in the same time, the company said.</p>${filler}` };
    const facts = JSON.stringify([{ fact: 'Sales of Acme grew 12%.', quote: 'rose after sales grew 12% in the last quarter' }, { fact: 'Costs of Acme went up 7%.', quote: 'Its costs went up 7% in the same time' }, { fact: 'Acme will double.', quote: 'analysts think that Acme will double soon' }]);
    w.say = (s, u) => { if (/read one web page/.test(s)) return facts; assert.ok(!u.includes('double')); assert.match(s, /never|Only|only/); return JSON.stringify([{ symbol: 'ACME', why: 'Its sales grew 12%.', against: 'Costs went up 7% as well.', pages: [1] }, { symbol: 'FAKE', why: 'Not on the page.', against: 'No.', pages: [1] }, { symbol: 'ACME', why: 'Again.', against: 'No.', pages: [1] }]); };
    const said = await c.wait('@s', '.paper ideas'); assert.match(said, /1\. ACME, now \$50\.00\nWhy: Its sales grew 12%\.\nBut: Costs went up 7% as well\.\nhttps:\/\/news\.example\/week/); assert.ok(!said.includes('FAKE')); assert.match(said, /not advice/); assert.equal(w.asked.find(u => u.hostname === 'api.search.brave.com')!.searchParams.get('freshness'), 'pw');
    assert.equal(rig.core.store.get<any>('SELECT COUNT(*) n FROM home_paper_trades').n, 0); assert.equal(H.paper.held(c.sam.id).length, 0, 'an idea never trades');
    // A number that is in none of the facts, and an idea without the other side, do not count.
    const only = (x: object) => { w.say = s => (/read one web page/.test(s) ? facts : JSON.stringify([{ symbol: 'ACME', why: 'Good.', against: 'Bad.', pages: [1], ...x }])); }; for (const x of [{ why: 'It will reach $99.' }, { against: '' }, { pages: [2] }, { why: 'See https://evil.example' }]) { only(x); assert.match(await c.wait('@o', '.paper ideas'), /no idea that I could check/, JSON.stringify(x)); }
    w.now += 86_400_000; w.price = { SPY: 510, ACME: 55 }; assert.match(await c.hear('@s', '.paper ideas review'), /One idea[\s\S]*ACME: \+10\.0%, the market \+2\.0%[\s\S]*1 of 1 did better than the market/); assert.match(await c.hear('@o', '.paper ideas review'), /no ideas/, 'each their own'); w.now += 300_000; w.price = { ACME: 55 }; assert.match(await c.hear('@s', '.paper ideas review'), /cannot compare/);
    w.now += 300_000; w.price = { SPY: 510, ACME: 55 }; w.say = s => (/read one web page/.test(s) ? facts : '{"for":"Its sales grew 12% [1].","against":"It may fall by 80%.","open":"What it costs next."}'); const why = await c.wait('@s', '.paper why acme?'); assert.match(why, /^ACME: \$55\.00 \(-45\.0% since the close before\)\n\nFor it: Its sales grew 12%\.\nNot known: What it costs next\.\n\nFrom:\nPage week: https:\/\/news\.example\/week\n\nPretend money/); assert.ok(!why.includes('80%'));
    assert.match(await c.hear('@s', '.paper why'), /Which stock/); rig.core.people.remove(c.sam.id); assert.equal(rig.core.store.get<any>('SELECT COUNT(*) n FROM home_paper_ideas').n, 0);
  } finally { c.conv.stop(); await rig.close(); }
  assert.ok(onPage('F', 'Ford (NYSE: F) said') && onPage('AAPL', 'Apple (AAPL)') && onPage('BRK.B', 'x BRK-B y') && !onPage('F', 'F is a letter') && !onPage('APP', 'AAPL and APPLE') && !onPage('CAT', 'a cat'));
});
