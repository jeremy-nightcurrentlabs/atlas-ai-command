// Something works, and it is to do more without losing what it does.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const EXTEND: Task[] = [
  {
    id: 'stock-holds', category: 'extend', title: 'Setting goods aside for a customer',
    ask: 'src/stock.js counts the goods of a small shop. Please add holds, for goods that are set aside for a customer. hold(item, count, who) sets goods aside and gives back an id, a text that no other hold has. available(item) is then what is there less what is held, while count(item) goes on telling everything that is there. Nobody can take or hold more than is available: that throws an Error with the message "not enough", and changes nothing. release(id) gives the held goods back, and collect(id) hands them to the customer, so that they leave the stock. Both give true, or false when there is no such hold any more. holds(who) lists the holds of a customer as { id, item, count }, the oldest first. A count that is not a whole number of at least 1 throws an Error with the message "bad count", in the old functions as well. Everything the module does now must go on working. Add tests for what is new.',
    files: {
      'package.json': PKG,
      'src/stock.js': `export class Stock {
  constructor() {
    this.items = new Map();
  }
  add(item, count) {
    this.items.set(item, this.count(item) + count);
    return this.count(item);
  }
  count(item) {
    return this.items.get(item) ?? 0;
  }
  take(item, count) {
    if (this.count(item) < count) throw new Error('not enough');
    this.items.set(item, this.count(item) - count);
    return this.count(item);
  }
  list() {
    return [...this.items].filter(([, n]) => n > 0).map(([item, count]) => ({ item, count }));
  }
}
`,
      'test/stock.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Stock } from '../src/stock.js';

test('adds and takes', () => {
  const s = new Stock();
  assert.equal(s.add('lamp', 3), 3);
  assert.equal(s.take('lamp', 2), 1);
  assert.throws(() => s.take('lamp', 2), /not enough/);
});
test('lists what is there', () => {
  const s = new Stock();
  s.add('lamp', 1);
  s.add('chair', 1);
  s.take('chair', 1);
  assert.deepEqual(s.list(), [{ item: 'lamp', count: 1 }]);
});
`,
    },
    checks: `
const { Stock } = await load('src/stock.js');
const made = () => { const s = new Stock(); s.add('lamp', 5); return s; };
check('a hold makes less available', () => { const s = made(); const id = s.hold('lamp', 2, 'Ann'); assert.equal(typeof id, 'string'); assert.equal(s.available('lamp'), 3); assert.equal(s.count('lamp'), 5); });
check('held goods cannot be taken', () => { const s = made(); s.hold('lamp', 4, 'Ann'); assert.throws(() => s.take('lamp', 2), { message: 'not enough' }); assert.throws(() => s.hold('lamp', 2, 'Bob'), { message: 'not enough' }); assert.equal(s.count('lamp'), 5); assert.equal(s.available('lamp'), 1); assert.equal(s.take('lamp', 1), 4); });
check('released once', () => { const s = made(); const id = s.hold('lamp', 4, 'Ann'); assert.equal(s.release(id), true); assert.equal(s.available('lamp'), 5); assert.equal(s.release(id), false); assert.equal(s.collect(id), false); assert.equal(s.count('lamp'), 5); });
check('collected once', () => { const s = made(); const id = s.hold('lamp', 4, 'Ann'); assert.equal(s.collect(id), true); assert.equal(s.count('lamp'), 1); assert.equal(s.available('lamp'), 1); assert.equal(s.collect(id), false); assert.equal(s.count('lamp'), 1); });
check('the holds of one customer', () => { const s = made(); s.add('chair', 2); const a = s.hold('lamp', 1, 'Ann'); s.hold('lamp', 1, 'Bob'); const b = s.hold('chair', 2, 'Ann'); assert.deepEqual(s.holds('Ann'), [{ id: a, item: 'lamp', count: 1 }, { id: b, item: 'chair', count: 2 }]); s.collect(a); assert.deepEqual(s.holds('Ann').map(h => h.id), [b]); assert.deepEqual(s.holds('Cy'), []); });
check('ids are never used again', () => { const s = made(), ids = new Set(); for (let i = 0; i < 20; i++) { const id = s.hold('lamp', 1, 'Ann'); assert.ok(!ids.has(id)); ids.add(id); s.release(id); } });
check('bad counts', () => { const s = made(), id = s.hold('lamp', 1, 'Ann'); assert.ok(id); for (const n of [0, -1, 1.5, NaN, '2']) for (const f of ['add', 'take', 'hold']) assert.throws(() => s[f]('lamp', n, 'Ann'), { message: 'bad count' }); assert.equal(s.count('lamp'), 5); });
check('the old list', () => { const s = made(); s.hold('lamp', 5, 'Ann'); assert.deepEqual(s.list(), [{ item: 'lamp', count: 5 }]); });
`,
  },
  {
    id: 'event-names', category: 'extend', title: 'Listening to groups of events',
    ask: 'src/emitter.js lets parts of a program listen to events. Please add three things. 1: once(name, fn) listens for one event only. off(name, fn) must take such a listener away too. 2: Names have parts with dots between them, like "file.saved". A listener for "file.*" hears every event with exactly one part more, such as "file.saved" but neither "file" nor "file.saved.twice", and a listener for "**" hears everything. off works with the same names. 3: Each listener gets the name of the event after the values that were sent. All listeners of an event are called in the order in which they were added, whatever kind they are. A listener that is added or taken away while an event is being sent changes nothing for that event. When a listener throws, the others are still called, and then emit throws the first of these errors. emit goes on telling whether anybody listened. The tests that are there must go on passing. Add tests for what is new.',
    files: {
      'package.json': PKG,
      'src/emitter.js': `export class Emitter {
  constructor() {
    this.listeners = {};
  }
  on(name, fn) {
    (this.listeners[name] ||= []).push(fn);
    return () => this.off(name, fn);
  }
  off(name, fn) {
    const list = this.listeners[name] || [];
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  emit(name, ...values) {
    const list = this.listeners[name] || [];
    for (const fn of list) fn(...values);
    return list.length > 0;
  }
}
`,
      'test/emitter.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Emitter } from '../src/emitter.js';

test('sends values to those who listen', () => {
  const e = new Emitter(), got = [];
  e.on('saved', (a, b) => got.push(a + b));
  assert.equal(e.emit('saved', 1, 2), true);
  assert.equal(e.emit('other'), false);
  assert.deepEqual(got, [3]);
});
test('on gives back a way to stop', () => {
  const e = new Emitter(), got = [];
  const stop = e.on('saved', v => got.push(v));
  stop();
  e.emit('saved', 1);
  assert.deepEqual(got, []);
});
`,
    },
    checks: `
const { Emitter } = await load('src/emitter.js');
check('once', () => { const e = new Emitter(); let n = 0; e.once('a', () => { n++; }); assert.equal(e.emit('a'), true); assert.equal(e.emit('a'), false); assert.equal(n, 1); });
check('off for once', () => { const e = new Emitter(); let n = 0; const f = () => { n++; }; e.once('a', f); e.off('a', f); assert.equal(e.emit('a'), false); assert.equal(n, 0); });
check('one part more', () => { const e = new Emitter(), got = []; e.on('file.*', (...v) => got.push(v.at(-1))); for (const n of ['file', 'file.saved', 'file.saved.twice', 'files.saved', 'file.opened']) e.emit(n); assert.deepEqual(got, ['file.saved', 'file.opened']); });
check('everything', () => { const e = new Emitter(), got = [], f = (...v) => got.push(v); e.on('**', f); e.emit('a', 1); e.emit('b.c'); e.off('**', f); e.emit('d'); assert.deepEqual(got, [[1, 'a'], ['b.c']]); });
check('the order they were added in', () => { const e = new Emitter(), got = []; e.on('**', () => got.push(1)); e.on('a.b', () => got.push(2)); e.once('a.*', () => got.push(3)); e.on('a.b', () => got.push(4)); e.emit('a.b'); assert.deepEqual(got, [1, 2, 3, 4]); });
check('changes while it is sent', () => { const e = new Emitter(), got = []; const b = () => got.push('b'); e.on('a', () => { got.push('a'); e.off('a', b); e.on('a', () => got.push('new')); }); e.on('a', b); e.emit('a'); assert.deepEqual(got, ['a', 'b']); });
check('once, sent again from inside', () => { const e = new Emitter(); let n = 0; e.once('a', () => { n++; if (n < 5) e.emit('a'); }); e.emit('a'); assert.equal(n, 1); });
check('a listener that throws', () => { const e = new Emitter(), got = []; e.on('a', () => { throw new Error('first'); }); e.on('a', () => { got.push(1); throw new Error('second'); }); e.on('a', () => got.push(2)); assert.throws(() => e.emit('a'), { message: 'first' }); assert.deepEqual(got, [1, 2]); });
check('names every object has', () => { const e = new Emitter(); assert.equal(e.emit('constructor'), false); assert.equal(e.emit('toString'), false); });
`,
  },
  {
    id: 'letter-template', category: 'extend', title: 'Letters with lists and choices',
    ask: 'src/template.js fills the gaps of a letter: fill("Dear {name}", { name: "Ann" }). Please add two things. {#each items}...{/each} repeats what stands between for each entry of a list. In there, names mean the fields of the entry first and then those around it, {.} is the entry itself, and {@n} is its number, beginning with 1. {#if name}...{#else}...{/if} chooses, and {#else} may be left out. An empty list, an empty text, 0, false, null and what is not there count as no. Both can stand inside each other and themselves as deep as one likes. A name can have dots, as in {customer.city}, everywhere where a name can stand. What is not there, or null, becomes an empty text, as it does now. An {#each} over something that is not a list gives nothing. A part that is not closed, or closed in the wrong place, throws an Error whose message begins with "Template:". What is filled in is never looked at again, even when it has braces in it. The tests that are there must go on passing. Add tests for what is new.',
    files: {
      'package.json': PKG,
      'src/template.js': `export function fill(template, data) {
  return template.replace(/\\{(\\w+)\\}/g, (_, name) => String(data[name] ?? ''));
}
`,
      'test/template.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { fill } from '../src/template.js';

test('fills gaps', () => {
  assert.equal(fill('Dear {name}, you owe {sum}.', { name: 'Ann', sum: 0 }), 'Dear Ann, you owe 0.');
});
test('what is not there', () => {
  assert.equal(fill('[{nothing}]', {}), '[]');
});
test('other braces stay', () => {
  assert.equal(fill('{ a } {}', { a: 1 }), '{ a } {}');
});
`,
    },
    checks: `
const { fill } = await load('src/template.js');
check('a list', () => assert.equal(fill('{#each items}{@n}. {name}: {price}; {/each}', { items: [{ name: 'tea', price: 2 }, { name: 'milk', price: 0 }] }), '1. tea: 2; 2. milk: 0; '));
check('the entry itself and names around it', () => assert.equal(fill('{#each l}{.}{mark}{/each}', { l: ['a', 'b'], mark: '!' }), 'a!b!'));
check('choices', () => { const t = '{#if x}yes{#else}no{/if}'; for (const x of [[], '', 0, false, null, undefined]) assert.equal(fill(t, { x }), 'no'); for (const x of [[0], 'a', 1, true, {}]) assert.equal(fill(t, { x }), 'yes'); assert.equal(fill('a{#if x}b{/if}c', {}), 'ac'); });
check('inside each other', () => assert.equal(fill('{#each g}{name}({#each l}{#if ok}{@n}{name}{#else}-{/if}{/each}){/each}', { g: [{ name: 'A', l: [{ ok: 1, name: 'x' }, { ok: 0 }] }, { name: 'B', l: [{ ok: 1 }] }] }), 'A(1x-)B(1B)'));
check('names with dots', () => assert.equal(fill('{a.b.c}{a.x.y}{#each a.l}{.}{/each}{#if a.b}+{/if}', { a: { b: { c: 7 }, l: [1, 2] } }), '712+'));
check('no list', () => assert.equal(fill('[{#each a}x{/each}{#each b}x{/each}]', { a: 'text' }), '[]'));
check('not closed', () => { for (const t of ['{#each a}', '{#if a}x', '{/if}', '{#if a}{#each b}{/if}{/each}', '{#else}', '{#each a}{#else}{/each}']) assert.throws(() => fill(t, { a: [1], b: [1] }), /^Error: Template:/); });
check('what is filled in is not looked at', () => assert.equal(fill('{a}{#each l}{.}{/each}', { a: '{b}', b: 'no', l: ['{a}', '$&'] }), '{b}{a}$&'));
check('other braces stay', () => assert.equal(fill('{ a } {} {a b}', { a: 1 }), '{ a } {} {a b}'));
`,
  },
  {
    id: 'who-may', category: 'extend', title: 'Rights that pass from role to role',
    ask: 'src/rights.js answers whether somebody may do something. Please add two things. 1: A role can have "inherits", a list of other roles whose rights it has as well, and those can inherit in turn. Roles may lead back to themselves; that must do no harm. A role that is named but does not exist counts for nothing. 2: A role can have "deny", a list like "allow". What any role of a person denies, their own or an inherited one, is not allowed, whatever else allows it. In both lists, "report:*" stands for every action on a report, and "*" for everything. Also add explain(roles, person, action), which gives { allowed, by }: by is the name of the role that decided it, or null when no role says anything about it. A denial is named before a permission. Among several, it is the one that is nearest: the roles of the person in their order first, then all that those inherit directly, in order, and so on. The tests that are there must go on passing. Add tests for what is new.',
    files: {
      'package.json': PKG,
      'src/rights.js': `// roles: { editor: { allow: ['report:read'] } }, person: { roles: ['editor'] }
export function may(roles, person, action) {
  return person.roles.some(name => roles[name].allow.includes(action));
}
`,
      'test/rights.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { may } from '../src/rights.js';

const roles = { reader: { allow: ['report:read'] }, writer: { allow: ['report:write'] } };

test('a role allows', () => {
  assert.equal(may(roles, { roles: ['reader'] }, 'report:read'), true);
  assert.equal(may(roles, { roles: ['reader'] }, 'report:write'), false);
  assert.equal(may(roles, { roles: ['reader', 'writer'] }, 'report:write'), true);
});
`,
    },
    checks: `
const { may, explain } = await load('src/rights.js');
const R = { reader: { allow: ['report:read'] }, writer: { inherits: ['reader'], allow: ['report:write'] }, chief: { inherits: ['writer', 'guest'], allow: ['user:*'] }, guest: { deny: ['report:delete', 'user:remove'] }, root: { allow: ['*'] }, a: { inherits: ['b'], allow: ['x:1'] }, b: { inherits: ['a', 'nobody'], allow: ['x:2'] } };
const p = (...roles) => ({ roles });
check('rights are inherited', () => { assert.equal(may(R, p('chief'), 'report:read'), true); assert.equal(may(R, p('writer'), 'report:read'), true); assert.equal(may(R, p('reader'), 'report:write'), false); });
check('roles in a circle', () => { assert.equal(may(R, p('a'), 'x:2'), true); assert.equal(may(R, p('b'), 'x:1'), true); assert.equal(may(R, p('a'), 'x:3'), false); });
check('roles that do not exist', () => { assert.equal(may(R, p('nobody'), 'x:1'), false); assert.equal(may(R, p('nobody', 'a'), 'x:1'), true); assert.equal(may(R, p('constructor', 'toString'), 'x:1'), false); });
check('a denial counts more', () => { assert.equal(may(R, p('chief'), 'user:remove'), false); assert.equal(may(R, p('chief'), 'user:add'), true); assert.equal(may(R, p('root', 'chief'), 'report:delete'), false); assert.equal(may(R, p('root'), 'report:delete'), true); });
check('stars', () => { assert.equal(may(R, p('root'), 'anything'), true); assert.equal(may(R, p('chief'), 'users:add'), false); assert.equal(may({ x: { allow: ['*'], deny: ['report:*'] } }, p('x'), 'report:read'), false); assert.equal(may({ x: { allow: ['*'], deny: ['report:*'] } }, p('x'), 'user:read'), true); });
check('explained', () => { assert.deepEqual(explain(R, p('chief'), 'report:read'), { allowed: true, by: 'reader' }); assert.deepEqual(explain(R, p('chief'), 'user:remove'), { allowed: false, by: 'guest' }); assert.deepEqual(explain(R, p('reader'), 'x:1'), { allowed: false, by: null }); });
check('the nearest role', () => { const N = { one: { inherits: ['deep'] }, two: { inherits: ['near'] }, deep: { inherits: ['far'] }, far: { allow: ['q:1'] }, near: { allow: ['q:1'] } }; assert.equal(explain(N, p('one', 'two'), 'q:1').by, 'near'); });
check('only a deny list', () => assert.equal(may({ x: { deny: ['a:b'] } }, p('x'), 'a:c'), false));
`,
  },
];
