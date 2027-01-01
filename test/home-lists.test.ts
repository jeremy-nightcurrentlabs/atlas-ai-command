// Plain lists: what is kept and for whom, the way back, the command and the plain words, the tools for brains, and the owner's tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, tmpDir, type Rig } from './helpers.ts';
import { readPut, readSee } from '../src/core/home/lists.ts';
import { Conversations } from '../src/core/channels/conversations.ts';

const api = (rig: Rig) => async (p: string, body?: unknown, method?: string, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json', ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const join = async (rig: Rig, name: string) => (await rig.core.people.accept(rig.core.people.invite({ name }).code)).person;
let n = 0;
const use = (rig: Rig, name: string, args: any, userId = 'owner', space = 'home:pc', more = {}) => rig.core.tools.call({ id: 'l' + ++n, name, args }, { userId, isOwner: userId === 'owner', space, signal: new AbortController().signal, ...more } as any);
const open = (l: any) => l.items.filter((x: any) => !x.done).map((x: any) => x.text);

test('only words that surely mean a list are read by code', () => {
  for (const [said, what, list] of [['put milk on the shopping list', 'milk', 'shopping list'], ['Hey Atlas, please add two eggs, bread to my shopping list!', 'two eggs, bread', 'shopping list'], ['can you write "call Sam on Monday" on my to-do list?', 'call Sam on Monday', 'to-do list']]) assert.deepEqual(readPut(said), { what, list }, said);
  for (const no of ['put it on the shopping list', 'add that to my list', 'put milk on the table', 'how do I add a row to a list', 'write a story about the shopping list', 'put everything we said on my to-do list']) assert.equal(readPut(no), null, no);
  for (const [said, list] of [['what is on my list', ''], ["What's on my shopping list?", 'shopping list'], ['show me the to do list', 'to do list'], ['what is still on my lists?', '']]) assert.deepEqual(readSee(said), { list }, said);
  for (const no of ['what is on the list', 'what is on TV', 'show me my list of files in the folder']) assert.equal(readSee(no), null, no);
  const t = Date.now(); readPut('put ' + 'on the '.repeat(50_000)); readSee('what is on my ' + 'a '.repeat(50_000)); assert.ok(Date.now() - t < 200);
});

test('two lists to begin with; put on, ticked, changed, in another order, taken off and back; and kept when Atlas closes', async () => {
  const dir = tmpDir('lists'); let rig = await makeRig({ dir });
  try {
    const L = rig.core.parts.lists.lists, [todo, shop] = L.of('owner'); assert.deepEqual([todo.name, shop.name], ['To-do list', 'Shopping list']);
    assert.deepEqual(L.add('owner', shop.id, ['Milk', ' Eggs ', 'milk', 'Bread'], 'home:pc'), { added: ['Milk', 'Eggs', 'Bread'], had: ['milk'] });
    const now = () => L.of('owner').find((l: any) => l.id === shop.id), [milk, eggs, bread] = now().items;
    L.change('owner', bread.id, { before: milk.id }); assert.deepEqual(open(now()), ['Bread', 'Milk', 'Eggs']); L.change('owner', bread.id, { before: null }); assert.deepEqual(open(now()), ['Milk', 'Eggs', 'Bread']);
    L.change('owner', milk.id, { before: milk.id }); assert.throws(() => L.change('owner', milk.id, { before: 'nowhere' }), /changed meanwhile/); assert.deepEqual(open(now()), ['Milk', 'Eggs', 'Bread']);
    L.change('owner', eggs.id, { done: true, text: 'Six eggs' }); assert.deepEqual(open(now()), ['Milk', 'Bread']); assert.throws(() => L.change('owner', eggs.id, { done: 'yes' }), /Yes or no/); assert.throws(() => L.change('owner', eggs.id, { text: '  ' }), /Write something/);
    const c = L.clear('owner', shop.id); assert.equal(c.count, 1); assert.equal(now().items.length, 2); assert.deepEqual(L.clear('owner', shop.id), { count: 0, undo: '' });
    L.undo('owner', c.undo); assert.deepEqual(now().items.map((x: any) => x.text), ['Milk', 'Six eggs', 'Bread'], 'at its old place, still ticked'); assert.throws(() => L.undo('owner', c.undo), /cannot be undone/);
    const gone = L.drop('owner', shop.id); assert.equal(L.of('owner').length, 1); assert.equal(rig.core.store.get<any>('SELECT COUNT(*) n FROM home_list_items').n, 0); L.undo('owner', gone); assert.equal(now().items.length, 3);
    const late = L.drop('owner', todo.id); let t = Date.now() + 601_000; rig.core.parts.reminders.setClock(() => t); assert.throws(() => L.undo('owner', late), /cannot be undone/);
    const own = L.make('owner', 'Garden'); assert.throws(() => L.make('owner', 'my garden list'), /already/); L.rename('owner', own.id, 'Plants'); assert.equal(L.named('owner', 'plants list').id, own.id); assert.equal(L.named('owner', 'groceries').id, shop.id);
    assert.throws(() => L.make('owner', 'x'.repeat(41)), /too long/); assert.throws(() => L.add('owner', own.id, ['x'.repeat(301)], ''), /too long/); assert.throws(() => L.add('owner', own.id, Array.from({ length: 501 }, (_, i) => 'n' + i), ''), /up to 500/); assert.equal(L.named('owner', 'plants').items.length, 0, 'all or nothing');
    await rig.close(); rig = await makeRig({ dir }); assert.deepEqual(rig.core.parts.lists.lists.of('owner').map((l: any) => [l.name, l.items.length]), [['Shopping list', 3], ['Plants', 0]], 'a list that was deleted does not come back by itself');
  } finally { await rig.close(); }
});

test('each person has only their own, and it goes with them', async () => {
  const rig = await makeRig(); const L = rig.core.parts.lists.lists, sam = await join(rig, 'Sam');
  try {
    L.add('owner', L.of('owner')[1].id, ['Secret present'], 'home:pc'); const hers = L.of(sam.id); L.add(sam.id, hers[1].id, ['Chocolate'], 'chat:sam'); const mine = L.of('owner')[1], item = mine.items[0].id;
    for (const f of [() => L.add(sam.id, mine.id, ['x'], ''), () => L.change(sam.id, item, { done: true }), () => L.several(sam.id, { off: [item] }), () => L.drop(sam.id, mine.id), () => L.rename(sam.id, mine.id, 'x'), () => L.clear(sam.id, mine.id)]) assert.throws(f, (e: any) => e.status === 404);
    const undo = L.several('owner', { off: [item] }); assert.throws(() => L.undo(sam.id, undo), /cannot be undone/); L.undo('owner', undo);
    const samSees = await use(rig, 'read_lists', {}, sam.id, 'chat:sam'); assert.match(samSees.text, /Chocolate/); assert.ok(!samSees.text.includes('Secret'));
    assert.equal((await use(rig, 'change_list', { list: 'shopping', remove: ['secret present'] }, sam.id)).ok, false); assert.deepEqual(open(L.of('owner')[1]), ['Secret present']);
    assert.ok(!JSON.stringify((await api(rig)('/api/home-lists')).body).includes('Chocolate')); assert.ok(!JSON.stringify((await api(rig)('/api/state')).body).includes('Secret present'));
    rig.core.people.remove(sam.id); assert.equal(rig.core.store.get<any>('SELECT COUNT(*) n FROM home_lists WHERE user_id = ?', sam.id).n, 0); assert.equal(rig.core.store.get<any>("SELECT COUNT(*) n FROM home_list_items WHERE text = 'Chocolate'").n, 0);
  } finally { await rig.close(); }
});

test('the tools: the same rules as for reminders, all or nothing, and only what was put there where others read along', async () => {
  const rig = await makeRig(); const L = rig.core.parts.lists.lists, T = rig.core.tools, room = 'chat:family';
  try {
    for (const k of ['risk', 'usual', 'lasts', 'everyone', 'alwaysAsk'] as const) assert.equal(T.get('change_list')![k], T.get('set_reminder')![k], k);
    for (const k of ['risk', 'usual', 'everyone'] as const) assert.equal(T.get('read_lists')![k], T.get('list_reminders')![k], k);
    const put = await use(rig, 'change_list', { list: 'shopping', add: ['Milk', 'Eggs'] }); assert.equal(put.ok, true, put.text); assert.match(put.text, /Shopping list:\n- Milk\n- Eggs/);
    assert.match((await use(rig, 'read_lists', {})).text, /To-do list:\n\(nothing on it\)\n\nShopping list:\n- Milk/);
    const half = await use(rig, 'change_list', { list: 'shopping', add: ['Bread'], tick: ['caviar'] }); assert.equal(half.ok, false); assert.deepEqual(open(L.of('owner')[1]), ['Milk', 'Eggs']);
    await use(rig, 'change_list', { list: 'shopping list', tick: ['milk'], remove: ['eggs'] }); assert.match((await use(rig, 'read_lists', { list: 'groceries' })).text, /^Shopping list:\n- \[ticked\] Milk$/);
    assert.match((await use(rig, 'change_list', { list: 'party', add: ['Cake'] })).text, /no list "party"[\s\S]*To-do list, Shopping list/); assert.equal((await use(rig, 'change_list', { list: 'party', add: ['Cake'], new_list: true })).ok, true); assert.deepEqual(open(L.named('owner', 'party')), ['Cake']);
    assert.equal((await use(rig, 'change_list', { list: 'party' })).ok, false); assert.equal((await use(rig, 'change_list', { list: 'party', add: [5] })).ok, false);
    // A room where others read along.
    const ch = rig.core.parts.channels, shared = ch.shared; ch.shared = (s: string) => s === room;
    assert.ok(!/Milk|party/i.test((await use(rig, 'read_lists', {}, 'owner', room)).text)); assert.match((await use(rig, 'read_lists', {}, 'owner', room)).text, /somewhere else/);
    assert.equal((await use(rig, 'change_list', { list: 'shopping', remove: ['milk'] }, 'owner', room)).ok, false); const there = await use(rig, 'change_list', { list: 'shopping', add: ['Milk'] }, 'owner', room); assert.match(there.text, /- Milk/); assert.ok(!there.text.includes('ticked')); ch.shared = shared;
  } finally { await rig.close(); }
});

test('in a chat: the command, plain words, numbers as they were shown, and off in a room', async () => {
  const rig = await makeRig(); const { core } = rig, sam = await join(rig, 'Sam'); core.people.link('owner', 'pretend', '@o'); core.people.link(sam.id, 'pretend', '@s');
  const said: string[] = [], reply = { say: async (t: string) => { said.push(t); } }, conv = new Conversations(core); conv.addChannel('pretend', () => reply); let id = 0;
  const hear = async (from: string, text: string, direct = true) => { const had = said.length; await conv.handle({ channel: 'pretend', room: direct ? 'solo' + from : 'r', from, text, direct, mentioned: false, id: 'm' + ++id, at: Date.now(), encrypted: true }, reply); return said.slice(had).join('\n'); };
  try {
    assert.match(await hear('@s', '.list'), /To-do list: nothing on it\.[\s\S]*Shopping list: nothing/); assert.match(await hear('@s', '.list shopping add milk, eggs, bread'), /On your Shopping list: milk, eggs, bread/);
    assert.match(await hear('@s', '.list to do add call Ann, the plumber'), /On your To-do list: call Ann, the plumber/); assert.match(await hear('@s', '.lists shopping'), /1\. milk\n2\. eggs\n3\. bread/);
    assert.match(await hear('@s', '.list shopping done 1'), /Done: milk/); assert.match(await hear('@s', '.list shopping done 2'), /Done: eggs/, 'the numbers that were shown'); assert.match(await hear('@s', '.list shopping undone eggs'), /Not done yet: eggs/); assert.match(await hear('@s', '.list shopping clear'), /Taken off Shopping list: 1\./);
    assert.match(await hear('@s', '.list shopping remove 9'), /no number 9/); assert.match(await hear('@s', '.list holiday'), /know no list/); assert.match(await hear('@s', '.list new holiday'), /new list now: holiday/); assert.match(await hear('@s', '.help list'), /Your lists/);
    assert.match(await hear('@s', 'put butter on my shopping list'), /On your Shopping list: butter/); assert.match(await hear('@s', "what's on my shopping list?"), /1\. eggs\n2\. bread\n3\. butter/);
    // In a room with others only what was put there is told.
    const room = await hear('@s', '.list', false); assert.ok(!/eggs|plumber|holiday/.test(room), room); assert.match(room, /somewhere else/); await hear('@s', '.list shopping add candles', false); assert.match(await hear('@s', '.list shopping', false), /1\. candles/);
    assert.ok(!(await hear('@o', '.list')).includes('eggs'));
    core.parts.rooms.set('pretend:solo@s', { off: ['lists'] }); assert.match(await hear('@s', '.list'), /turned off|off in this room/); assert.match(await hear('@s', 'put tea on my shopping list'), /turned off|off in this room/); assert.equal(core.parts.lists.lists.named(sam.id, 'shopping').items.length, 4);
  } finally { conv.stop(); await rig.close(); }
});

test('the tab: every change asks for the PIN when there is one, looking does not', async () => {
  const rig = await makeRig(); const call = api(rig);
  try {
    const shop = (await call('/api/home-lists')).body.lists[1]; let r = await call(`/api/home-lists/${shop.id}/items`, { text: 'Milk' }); assert.equal(r.status, 200); const item = r.body.lists[1].items[0].id; assert.deepEqual(Object.keys(r.body.lists[1].items[0]), ['id', 'text', 'done']);
    assert.equal((await call(`/api/home-lists/${shop.id}/items`, { text: 'MILK' })).body.had, true); assert.equal((await call(`/api/home-lists/${shop.id}/items`, { text: 7 })).status, 400);
    assert.deepEqual((await call('/api/home')).body.lists, [{ id: shop.id, name: 'Shopping list', own: false, open: ['Milk'], count: 1 }]);
    r = await call(`/api/home-list-items/${item}`, undefined, 'DELETE'); assert.equal(r.body.lists[1].items.length, 0); r = await call(`/api/home-lists/undo/${r.body.undo}`, {}); assert.equal(r.body.lists[1].items[0].id, item);
    assert.equal((await call('/api/home/say', { text: 'put tea on the shopping list' })).status, 200);
    rig.core.safety.setPin('835264');
    const tries: [string, unknown, string?][] = [['/api/home-lists', { name: 'x' }], [`/api/home-lists/${shop.id}`, { name: 'x' }, 'PATCH'], [`/api/home-lists/${shop.id}`, undefined, 'DELETE'], [`/api/home-lists/${shop.id}/items`, { text: 'x' }], [`/api/home-lists/${shop.id}/clear`, {}], [`/api/home-list-items/${item}`, { done: true }, 'PATCH'], [`/api/home-list-items/${item}`, undefined, 'DELETE'], ['/api/home-lists/undo/0123456789ab', {}], ['/api/home/say', { text: 'put x on the shopping list' }], ['/api/home/say', { text: '.list shopping add x' }]];
    for (const [p, b, m] of tries) assert.equal((await call(p, b, m)).status, 423, `${m ?? 'POST'} ${p}`);
    assert.equal((await call('/api/home-lists')).body.lists[1].items.length, 2); assert.equal((await call('/api/home/say', { text: '.list shopping' })).status, 200); assert.equal((await call('/api/home/say', { text: 'what is on my shopping list' })).status, 200);
  } finally { await rig.close(); }
});
