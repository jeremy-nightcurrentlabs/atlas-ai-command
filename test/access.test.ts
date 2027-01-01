// A website that is named is really opened, and when something is off that this needs, the owner is asked in the conversation and the work goes on
// after the yes. The model and the websites are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { named, toOpen } from '../src/core/home/lookup.ts';
import { makeRig, until } from './helpers.ts';

const PAGE = '<html><head><title>Good Food</title><meta name="description" content="Soup for everyone."></head><body><h1>Soup of the day</h1><p>Leek soup for 4 dollars.</p></body></html>';
type Say = { text?: string; call?: { name: string; args: unknown } };
async function begin() {
  const rig = await makeRig(), { core } = rig, asked: any[] = [], script: Say[] = [], read: string[] = [];
  const srv = http.createServer(async (q, s) => {
    let b = ''; for await (const c of q) b += c; if (q.url !== '/api/chat') return s.end('{}');
    asked.push(JSON.parse(b)); const x = script.shift() ?? { text: 'Fine.' };
    s.end(JSON.stringify({ message: { content: x.text ?? '', ...(x.call ? { tool_calls: [{ function: { name: x.call.name, arguments: x.call.args } }] } : {}) }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 5 }) + '\n');
  });
  await new Promise<void>(r => { srv.listen(0, '127.0.0.1', r); });
  const brainId = core.brains.add({ name: 'Talker', kind: 'ollama', config: { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, model: 'pretend', vramEstimateMb: 100 } }).row.id; core.store.setSetting('channels.defaultBrain', brainId);
  const real = core.safety.allowUrl.bind(core.safety); (core.safety as any).allowUrl = async (u: string) => (/example\.com/.test(u) && !/lost/.test(u) ? 'internet' : real(u));
  core.parts.home.hooks.page = async (url: string) => { read.push(url); if (/gone/.test(url)) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }); return { url, html: /shut/.test(url) ? '<div id=root></div>' : PAGE }; };
  const call = async (p: string, body: unknown) => { const r = await fetch(core.url + p, { method: 'POST', headers: { Authorization: 'Bearer ' + core.token, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const ask = async (text: string, more = {}) => (await call('/api/chat', { brainId, mayAsk: true, messages: [{ role: 'user', content: text }], ...more })).body;
  const q = () => core.tools.approvals(), question = async () => { await until(() => q().length === 1); return q()[0]; };
  const end = async (id: string) => { await until(() => !!core.jobs.get(id)?.result); return core.jobs.get(id)!; };
  const told = (i = asked.length - 1) => asked[i].messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content).join('\n'), offers = (i = asked.length - 1) => (asked[i].tools ?? []).map((t: any) => t.function.name);
  return { core, call, ask, q, question, end, told, offers, asked, script, read, brainId, close: async () => { srv.closeAllConnections(); srv.close(); await rig.close(); } };
}

test('which website is meant, and when none is', () => {
  for (const [said, url] of [['Go to the website example.com and tell me what you find there.', 'https://example.com/'], ['check www.food.co.uk/news, please', 'https://www.food.co.uk/news'], ['open http://example.com/a?b=1.', 'https://example.com/a?b=1'], ['example.com', 'https://example.com/'],
    ['My mail is sam@example.com, look at it', ''], ['open readme.md', ''], ['read the node.js docs', ''], ['look at version 3.in the list', ''], ["don't open example.com", ''], ['Well, I am with example.com since May', '']]) assert.equal(toOpen(said), url, said);
  assert.equal(toOpen('Try that again', ['go to example.com', 'ok']), 'https://example.com/'); assert.equal(toOpen('Thanks', ['go to example.com']), ''); assert.deepEqual(named('a.b@c.com and x.com/y'), ['https://x.com/y']);
});

test('on Try it with everything off: one question, then the page is read and the answer comes, and nobody is asked twice', async () => {
  const r = await begin();
  try {
    r.core.safety.set({ reach: 'pc' }); r.core.tools.setEnabled(false); r.script.push({ text: 'They have leek soup.' });
    const j = await r.ask('Go to the website food.example.com and tell me what is there.', { live: true }), a = await r.question();
    assert.match(a.summary, /food\.example\.com/); assert.match(a.summary, /Internet services too/); assert.match(a.summary, /all of Atlas/); assert.equal(a.risk, 'outside'); assert.deepEqual(a.scopes, []); assert.equal(r.asked.length, 0, 'the model says nothing before'); assert.deepEqual(r.read, []);
    assert.equal((await r.call(`/api/approvals/${a.id}`, { allow: true })).status, 200); const done = await r.end(j.id); assert.equal(done.partial, 'They have leek soup.'); assert.equal(done.granted, true);
    assert.deepEqual(r.read, ['https://food.example.com/']); assert.match(r.told(), /Good Food/); assert.match(r.told(), /Soup for everyone/); assert.match(r.told(), /Leek soup for 4 dollars/); assert.equal(r.core.safety.reach(), 'internet'); assert.equal(r.core.tools.enabled(), true);
    await r.end((await r.ask('Look at food.example.com again', { live: true, tools: true })).id); assert.equal(r.q().length, 0); assert.equal(r.read.length, 2);
    // The real reasons, when a page cannot be opened.
    await r.end((await r.ask('Open lost.example.com', { tools: true })).id); assert.match(r.told(), /no website with the name lost\.example\.com/);
    await r.end((await r.ask('Open gone.example.com', { tools: true })).id); assert.match(r.told(), /There is no website with the name gone\.example\.com/); await r.end((await r.ask('Open shut.example.com', { tools: true })).id); assert.match(r.told(), /only in a real browser/);
  } finally { await r.close(); }
});

test('a no is a no: nothing is opened, the model is told so, and it is not asked again in that answer', async () => {
  const r = await begin();
  try {
    r.core.safety.set({ reach: 'internet' }); r.script.push({ call: { name: 'ask_for_tools', args: { for: 'a second try' } } }, { text: 'You said no, so I did not open it.' });
    const j = await r.ask('Open food.example.com'), a = await r.question(); assert.match(a.summary, /Let Atlas use tools/); assert.doesNotMatch(a.summary, /Internet services/); await r.call(`/api/approvals/${a.id}`, { allow: false });
    const done = await r.end(j.id); assert.equal(done.granted, undefined); assert.deepEqual(r.read, []); assert.match(r.told(0), /said no/); assert.deepEqual(r.offers(0), []); assert.equal(r.q().length, 0);
  } finally { await r.close(); }
});

test('a model without tools can ask for them, in the Workspace too, and a yes needs the PIN when there is one', async () => {
  const r = await begin();
  try {
    await r.call('/api/safety/pin', { pin: '835264' }); r.script.push({ call: { name: 'ask_for_tools', args: { for: 'set a reminder' } } }, { text: 'Done.' });
    const j = await r.ask('Remind me about the soup', { space: 'workspace' }), a = await r.question(); assert.deepEqual(r.offers(0), ['ask_for_tools']); assert.match(a.summary, /set a reminder/); assert.equal(a.space, 'workspace');
    assert.equal((await r.call(`/api/approvals/${a.id}`, { allow: true })).status, 423); r.core.tools.answer(a.id, true); await r.end(j.id); assert.match(r.told(1), /tools are on now/); assert.ok(r.offers(1).length > 1); assert.ok(!r.offers(1).includes('ask_for_tools'));
    // Work that cannot be done without tools asks before anything else.
    r.core.tools.setEnabled(false); const n = r.asked.length, k = await r.ask('Repair the page', { space: 'workspace', needsTools: true }); r.core.tools.answer((await r.question()).id, true); await r.end(k.id); assert.equal(r.asked.length, n + 1); assert.equal(r.core.tools.enabled(), true);
    // Whoever does not say that it may be asked gets the answer as before, and so does a guest.
    await r.end((await r.ask('Hello', { mayAsk: undefined })).id); assert.deepEqual(r.offers(), []);
  } finally { await r.close(); }
});

test('Home asks as well, for what is spoken and what is typed', async () => {
  const r = await begin();
  try {
    for (const more of [{}, { voice: true, live: true }]) {
      r.core.safety.set({ reach: 'pc' }); const n = r.read.length; assert.equal((await r.call('/api/home/say', { text: 'Go to food.example.com and tell me what is there', ...more })).status, 200);
      const a = await r.question(); assert.equal(a.space, 'home:pc'); r.core.tools.answer(a.id, true); await until(() => r.read.length === n + 1); await until(() => r.core.jobs.live.size === 0);
    }
  } finally { await r.close(); }
});
