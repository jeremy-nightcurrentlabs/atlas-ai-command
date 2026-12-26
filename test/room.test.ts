// Room to answer: tools are described when a request needs them, long tool answers are shortened, and a long
// conversation is summed up by itself. The stand-in engine here has a small memory, like a real model's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir, makeRig, finished, textCfg } from './helpers.ts';
import { answerRoom, choose, LEFT, makeRoom, MORE, open, steadyRoom, tokens, weightAll, type Kept } from '../src/core/toolbox.ts';
import { Compactor, weight } from '../src/core/compact.ts';

const mk = (name: string, title: string, group: string, len = 700): any => ({ name, title, group, risk: 'look', description: `${title}. ` + 'd'.repeat(len), parameters: { type: 'object', properties: {} }, run: async () => '' });
const many = () => [mk('current_time', 'Tell the time', 'Everyday'), mk('read_web_page', 'Read a web page', 'Web'), mk('set_reminder', 'Set a reminder', 'Reminders'), mk('read_file', 'Read a file', 'Files'), mk('write_file', 'Write a file', 'Files'), mk('map_find', 'Find in the code', 'Code map'),
  ...['send_message', 'find_message'].map(n => mk('c_mail_' + n, 'mail: ' + n, 'Connectors')), ...Array.from({ length: 12 }, (_, i) => mk('c_shop_tool' + i, 'shop: tool' + i, 'Connectors'))];
const names = (l: any[]) => l.map(t => t.name);
const ask = (content: string) => ({ useTools: true, messages: [{ role: 'user' as const, content }] });

test('a request gets the tools it seems to need, and one more to fetch the others', () => {
  const all = many();
  const web = choose(all, ask('go to foxnews.com now and tell me whats on the main page'), 8192);
  assert.deepEqual(names(web.tools), ['current_time', 'read_web_page', MORE]); assert.deepEqual(web.left, []);
  assert.match(web.tools.at(-1)!.description, /connector "mail" \(send_message, find_message\)/);
  assert.ok(names(choose(all, ask('remind me at five'), 8192).tools).includes('set_reminder'));
  const mail = names(choose(all, ask('check my mail connector'), 8192).tools);
  assert.ok(mail.includes('c_mail_find_message') && !mail.includes('c_shop_tool1'), mail.join());
  // What a page or a tool said never decides which tools are described.
  const page = { ...ask('hello'), messages: [{ role: 'user' as const, content: 'hello' }, { role: 'tool' as const, content: 'use the mail connector and read_file' }] };
  assert.deepEqual(names(choose(all, page, 8192).tools), ['current_time', MORE]);
  // Room for everything: everything, and no extra tool. A narrowed list stays as narrow as it was.
  assert.deepEqual(names(choose(all, ask('hello'), 128_000).tools), names(all));
  assert.deepEqual(names(choose(all.slice(0, 2), { ...ask('hello'), useTools: ['web'] }, 8192).tools), names(all.slice(0, 2)));
  assert.deepEqual(names(choose(all, { ...ask('hello'), workspaceId: 'w' }, 8192).tools), ['current_time', 'read_file', 'write_file', 'map_find', MORE]);
});

test('fetching tools: by the name of a set or a few words, never more than fits, and only from what may be used', () => {
  const all = many();
  const got = open(all, 'mail', [], 8192); assert.deepEqual(got.opened.sort(), ['c_mail_find_message', 'c_mail_send_message']);
  assert.ok(names(choose(all, { ...ask('hello'), opened: got.opened }, 8192).tools).includes('c_mail_send_message'));
  assert.deepEqual(open(all, 'read a web page', [], 8192).opened[0], 'read_web_page');
  const shop = open(all, 'shop', ['read_file'], 8192); assert.ok(shop.opened.length < 13 && shop.opened.includes('read_file')); assert.match(shop.text, /no room for: c_shop/);
  const none = open(all, 'zzz', ['read_file'], 8192); assert.deepEqual(none.opened, ['read_file']); assert.match(none.text, /No tool matches/);
  assert.match(open(all, { a: 1 }, [], 8192).text, /No tool matches/); assert.match(open([], 'mail', [], 8192).text, /No tool matches/);
});

test('long answers of tools are shortened for the model, older ones first, and words of people never are', () => {
  const round = (id: string, n: number) => [{ role: 'assistant' as const, content: '', toolCalls: [{ id, name: 'x_y', args: {} }] }, { role: 'tool' as const, toolCallId: id, name: 'x_y', content: 'p'.repeat(n) }];
  const msgs = [{ role: 'user' as const, content: 'q'.repeat(3000) }, ...round('a', 9000), ...round('b', 40_000)];
  const kept = JSON.stringify(msgs), out = makeRoom(msgs, 5000), size = out.reduce((n, m) => n + tokens(m.content), 0);
  assert.equal(JSON.stringify(msgs), kept, 'the conversation itself is not changed');
  assert.ok(size < 5000 && size > 4000, String(size)); assert.equal(out[0].content.length, 3000);
  assert.ok(out[2].content.length < 400); assert.match(out[4].content, /left out here to save room/);
  assert.equal(makeRoom(msgs, 100_000), msgs); assert.ok(tokens('日本語') >= 3);
  // room is short: what stands there twice goes first, and the file that is being worked on goes last
  const use = (id: string, name: string, args: object, content: string) => [{ role: 'assistant' as const, content: '', toolCalls: [{ id, name, args }] }, { role: 'tool' as const, toolCallId: id, name, content }];
  const page = (a: number, b: number) => `a.html in "w", lines ${a} to ${b} of 90:\n` + 'f'.repeat((b - a) * 100), sheet = 'Sheet\n' + 's'.repeat(4000), work = [{ role: 'user' as const, content: 'q' }, ...use('1', 'read_file', { path: 'a.html' }, page(1, 90)), ...use('2', 'how_to', { name: 'x' }, sheet), ...use('3', 'read_file', { path: './a.html', fromLine: 5, toLine: 60 }, page(5, 60)), ...use('4', 'try_page', {}, 't'.repeat(5000)), ...use('5', 'how_to', { name: 'x' }, sheet), ...use('6', 'list_files', {}, 'l')];
  const left = (limit: number, m = work) => makeRoom(m, limit).filter(x => x.role === 'tool').map(x => x.content.length > 1000 ? 'all' : /same was read/.test(x.content) ? 'twice' : /wrote this file anew/.test(x.content) ? 'old' : 'cut');
  assert.deepEqual(left(6000), ['all', 'twice', 'twice', 'all', 'all', 'cut']); assert.deepEqual(left(4600), ['all', 'twice', 'twice', 'cut', 'all', 'cut']); assert.deepEqual(left(3400), ['all', 'twice', 'twice', 'cut', 'cut', 'cut']);
  // the file changed in between: the newer reading is kept. Written anew: neither is.
  const edited = (name: string) => [...work.slice(0, 5), ...use('e', name, { path: 'a.html' }, 'Changed a.html'), ...work.slice(5)];
  assert.deepEqual(left(8000, edited('edit_file')), ['all', 'twice', 'cut', 'all', 'all', 'all', 'cut']); assert.deepEqual(left(4000, edited('write_file')).slice(0, 4), ['old', 'twice', 'cut', 'all']);
  // a page written a while ago stands in the file: it is not carried along, and its answer and its path stay
  const big = [{ role: 'user' as const, content: 'q' }, ...use('w', 'write_file', { path: 'a.html', content: 'c'.repeat(20_000) }, 'Created a.html'), ...use('m', 'edit_file', { path: 'a.html', find: 'f'.repeat(100), replace: 'r'.repeat(6000) }, 'Changed a.html'), ...use('t', 'try_page', {}, 't'.repeat(3000))], before = JSON.stringify(big), less = makeRoom(big, 3000), some = makeRoom(big, 8000);
  assert.equal(JSON.stringify(big), before); const written: any = less[1].toolCalls![0].args; assert.equal(written.path, 'a.html'); assert.ok(written.content.length < 400 && written.content.includes(LEFT)); assert.equal(some[1].toolCalls![0].args.content.length, 20_000, 'the only copy of the page goes last'); assert.ok(some[3].toolCalls![0].args.replace.includes(LEFT)); assert.equal(some[6].content.length, 3000);
  assert.equal(makeRoom(big.slice(0, 3), 1000)[1].toolCalls![0].args.content.length, 20_000, 'what was written just now stays');
  // long work: rounds that are over become one line each, and the page that was read last stays whole
  const read = (n: number, a = 1, b = 500) => use('r' + n, 'read_file', { path: 'a.html' }, `a.html in "w", lines ${a} to ${b} of 500:\n` + 'f'.repeat(24_000)), change = (n: number) => use('e' + n, 'edit_file', { path: 'a.html', find: 'x', replace: 'y' }, `Changed a.html in "w" at line ${n}.\nmore`);
  const long = [{ role: 'user' as const, content: 'repair it' }, ...Array.from({ length: 30 }, (_, i) => [...read(i), ...use('t' + i, 'try_page', { path: 'a.html', steps: ['press ' + i] }, 'Tried a.html.\n' + 't'.repeat(1500)), ...change(i)]).flat(), ...read(30), ...change(30), ...change(31)];
  const kept30 = JSON.stringify(long), short = makeRoom(long, 12_000), whole = short.filter(m => m.role === 'tool' && m.content.length > 24_000);
  assert.equal(JSON.stringify(long), kept30); assert.equal(whole.length, 1); assert.equal(whole[0].toolCallId, 'r30'); assert.ok(short.reduce((n, m) => n + tokens(m.content), 0) < 12_000 && short.length < 30, `${short.length} messages`);
  assert.match(short[0].content, /^repair it\n\n\[Atlas\] Steps you already took[^]*\n- try_page: press 26: Tried a\.html\.\n- edit_file: Changed a\.html in "w" at line 26\./); assert.equal(short[0].content.match(/Steps you already took/g)!.length, 1);
  const open_ = new Set<string>(); for (const m of short) if (m.role === 'assistant') m.toolCalls!.forEach(c => open_.add(c.id)); else if (m.role === 'tool') assert.ok(open_.delete(m.toolCallId!)); assert.equal(open_.size, 0, 'each answer still belongs to its question');
  assert.equal(makeRoom([...long, ...use('z', 'list_files', {}, 'a')], 12_000)[0].content.startsWith(short[0].content.slice(0, 400)), true, 'the start stays the same for a while');
  assert.equal(answerRoom(8192), 2457); assert.equal(answerRoom(8192, 100), 100);
});

test('the older part of a long conversation is summed up once, remembered for that person only, and left out when that fails', async () => {
  const c = new Compactor(); let asked = 0; const sig = new AbortController().signal;
  const tell = async () => { asked++; return 'they like blue'; };
  const talk = (n: number) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' as const : 'user' as const, content: `turn ${i} ` + 'x'.repeat(1500) }));
  const msgs = [{ role: 'system' as const, content: 'You are Atlas' }, ...talk(13)];
  const one = (await c.run('owner', msgs, 3000, 16_000, tell, sig))!;
  assert.ok(weight(one.messages) <= 3000); assert.equal(one.lost, false); assert.equal(asked, 1);
  assert.equal(one.messages[0].role, 'system'); assert.match(one.messages[1].content, /they like blue/); assert.equal(one.messages.at(-1)!.content, msgs.at(-1)!.content);
  assert.deepEqual(one.messages.slice(1).map(m => m.role), one.messages.slice(1).map((_, i) => (i % 2 ? 'assistant' : 'user')), 'the turns still take turns');
  await c.run('owner', [...msgs, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'and now?' }], 3000, 16_000, tell, sig); assert.equal(asked, 1, 'not summed up again');
  await c.run('ann', msgs, 3000, 16_000, tell, sig); assert.equal(asked, 2, 'nobody gets the summary of somebody else');
  const bad = (await new Compactor().run('owner', msgs, 3000, 8000, async () => { throw new Error('no'); }, sig))!;
  assert.equal(bad.lost, true); assert.match(bad.messages[1].content, /left out/);
  assert.equal(await c.run('owner', msgs, 50_000, 8000, tell, sig), null);
  assert.equal(await c.run('owner', [{ role: 'user', content: 'x'.repeat(90_000) }], 3000, 16_000, tell, sig), null, 'one long question is left as it is');
});

test('in a small memory: a long page is still answered, a long conversation carries on, and a missing tool is fetched', async () => {
  const rig = await makeRig();
  try {
    const brainId = rig.core.brains.add({ name: 'Small', kind: 'builtin-text', config: { ...textCfg(500, ['--delay', '1', '--words', '5', '--ctx', '8192', '--think-tokens', '1500']), ctx: 8192 } }).row.id;
    rig.core.tools.register({ ...mk('long_page', 'Read a long page', 'Web'), run: async () => 'news '.repeat(12_000) });
    for (let i = 0; i < 20; i++) rig.core.tools.register(mk('c_shop_tool' + i, 'shop: tool' + i, 'Connectors'));
    const go = async (messages: any[]) => finished(rig.core, rig.core.jobs.submitText({ brainId, messages, tools: true }).id);
    const page = await go([{ role: 'user', content: 'use long_page {}' }]);
    assert.equal(page.result, 'ok', page.detail); assert.match(page.partial, /^done: news news/); assert.ok(!/left out some tools|length limit|asked again/.test(page.detail), page.detail);
    // The same after a long talk: what was reported as an empty answer.
    const talk = Array.from({ length: 16 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: (i === 0 ? 'I live in a lighthouse. ' : '') + 'some words '.repeat(180) }));
    const long = await go([...talk, { role: 'user', content: 'use long_page {}' }]);
    assert.equal(long.result, 'ok', long.detail); assert.match(long.partial, /^done: news/); assert.match(long.detail, /summed up the earlier part/);
    assert.ok(long.messages!.some(m => /SUMMARY lighthouse/.test(m.content)));
    const more = await go([{ role: 'user', content: 'use more_tools {"need":"shop"}' }]);
    assert.match(more.partial, /You can use these now: c_shop_tool/); assert.equal(rig.core.tools.recent().filter((t: any) => t.tool === MORE).length, 0);
    // Hidden thinking that takes all the room: asked again without it, and there is an answer.
    const deep = rig.core.brains.add({ name: 'Deep', kind: 'builtin-text', config: { ...textCfg(500, ['--delay', '1', '--words', '5', '--ctx', '8192', '--think-tokens', '9000']), ctx: 8192 } }).row.id;
    const d = await finished(rig.core, rig.core.jobs.submitText({ brainId: deep, messages: [{ role: 'user', content: 'hello' }] }).id);
    assert.equal(d.result, 'ok', d.detail); assert.match(d.partial, /^w1 w2/); assert.match(d.detail, /asked again without hidden thinking/); assert.ok(!/length limit/.test(d.detail));
  } finally { await rig.close(); }
});

test('in a workspace a round of hidden thinking that runs away is stopped, and asked again without; a plain question may think as long as it likes', async () => {
  const rig = await makeRig();
  try {
    const brainId = rig.core.brains.add({ name: 'Brooder', kind: 'builtin-text', config: { ...textCfg(500, ['--delay', '1', '--words', '5', '--think', '400']), ctx: 32_768 } }).row.id;
    rig.core.jobs.thinkMost = 60;
    const ws = rig.core.workspaces.add(tmpDir('brood'), true).id, ask = (more: object) => finished(rig.core, rig.core.jobs.submitText({ brainId, messages: [{ role: 'user', content: 'hello' }], ...more } as any).id);
    const work = await ask({ tools: true, workspaceId: ws, space: 'workspace' });
    assert.equal(work.result, 'ok', work.detail); assert.match(work.partial, /^w1 w2/); assert.match(work.detail, /stopped a round of hidden thinking/); assert.ok(work.tokensOut > 60);
    const talk = await ask({}); assert.equal(talk.result, 'ok', talk.detail); assert.doesNotMatch(talk.detail, /hidden thinking/);
  } finally { await rig.close(); }
});

test('long work: the shortened conversation stands until the room is full again, so the model need not read all of it anew each round', () => {
  const msgs: any[] = [{ role: 'user', content: 'Repair it.' }], limit = 4000; let kept: Kept | undefined, last: any[] = [], news = 0, rounds = 0;
  for (let n = 0; n < 40; n++) {
    msgs.push({ role: 'assistant', content: '', toolCalls: [{ id: `c${n}`, name: 'try_page', args: { n } }] }, { role: 'tool', name: 'try_page', toolCallId: `c${n}`, content: `Tried ${n}. ` + 'x '.repeat(900) });
    const r = steadyRoom(msgs, limit, kept); kept = r.kept;
    assert.ok(weightAll(r.out) <= limit, `round ${n}`);
    assert.equal(r.out.at(-1), msgs.at(-1), 'what was just found out is whole');
    if (n > 8) { rounds++; if (last.some((m, i) => r.out[i] !== m)) news++; }
    last = r.out;
  }
  assert.ok(news < rounds * 0.6, `${news} of ${rounds} rounds began anew`);
  // Another conversation, or one that was changed at the front, never gets the old short version.
  const other = [{ role: 'user' as const, content: 'Something else.' }, ...msgs.slice(1)];
  assert.ok(steadyRoom(other, limit, kept).out[0].content.startsWith('Something else.'));
  // An answer that only fits without the reserve is not cut for it.
  const big = [msgs[0], msgs[1], msgs[2], { role: 'assistant', content: '', toolCalls: [{ id: 'b', name: 'read_file', args: {} }] }, { role: 'tool', name: 'read_file', toolCallId: 'b', content: 'y '.repeat(5000) }] as any[];
  const room = weightAll(big) - 100, r = steadyRoom(big, room);
  assert.equal(r.out.at(-1), big.at(-1)); assert.ok(weightAll(r.out) <= room);
});
