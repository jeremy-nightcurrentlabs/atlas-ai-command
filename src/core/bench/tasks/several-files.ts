// What was asked for has to be right in more than one file at once.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const SEVERAL_FILES: Task[] = [
  {
    id: 'library-fees', category: 'several-files', title: 'Late fees of a library',
    ask: 'This small program works out the late fees of a library, and the rules change. From now on: 1. The day a thing was due does not count, and neither do the days on which the library is closed: Sundays and the days in the list "closed" of the settings. 2. The first "grace" days that count are free, but a loan that is later than that is charged for these days as well. 3. The fee for a day depends on the kind of the thing, as in the settings; a kind that is not there costs what "other" costs. 4. No loan costs more than "most", and nobody under 14 on the day they bring it back pays anything. 5. statement(member, loans, settings) lists only loans that cost something, the highest fee first, those with the same fee by their title, and adds them up. Money is counted in whole cents everywhere, and shown as "2.50 EUR". Dates are texts such as "2026-03-02" and must not depend on the time zone of the computer. The settings in src/settings.js stay as they are. Bring the tests up to date where they contradict the new rules, and add some for the new ones.',
    files: {
      'package.json': PKG,
      'src/settings.js': `export const settings = {
  grace: 2,
  most: 1000,
  perDay: { book: 25, film: 100, other: 50 },
  closed: ['2026-01-01', '2026-12-25'],
};
`,
      'src/days.js': `// How many days "back" is after "due".
export function daysLate(due, back) {
  return Math.max(0, Math.round((new Date(back) - new Date(due)) / 86400000));
}

export function ageOn(born, day) {
  return new Date(day).getFullYear() - new Date(born).getFullYear();
}
`,
      'src/fees.js': `import { daysLate } from './days.js';

// loan: { title, kind, due, back }, member: { name, born }
export function feeFor(loan, member, settings) {
  return daysLate(loan.due, loan.back) * settings.perDay.book;
}
`,
      'src/statement.js': `import { feeFor } from './fees.js';

export function money(cents) {
  return cents / 100 + ' EUR';
}

export function statement(member, loans, settings) {
  const lines = loans.map(loan => ({ title: loan.title, fee: money(feeFor(loan, member, settings)) }));
  const total = loans.reduce((sum, loan) => sum + feeFor(loan, member, settings), 0);
  return { member: member.name, lines, total: money(total) };
}
`,
      'test/fees.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { feeFor } from '../src/fees.js';
import { statement } from '../src/statement.js';
import { settings } from '../src/settings.js';

const ann = { name: 'Ann', born: '1990-05-01' };

test('a book that is late', () => {
  assert.equal(feeFor({ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-06' }, ann, settings), 100);
});
test('a book in time', () => {
  assert.equal(feeFor({ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-01' }, ann, settings), 0);
});
test('one day late', () => {
  assert.equal(feeFor({ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-03' }, ann, settings), 25);
});
test('the statement', () => {
  const s = statement(ann, [{ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-06' }], settings);
  assert.deepEqual(s, { member: 'Ann', lines: [{ title: 'Emma', fee: '1 EUR' }], total: '1 EUR' });
});
`,
    },
    checks: `
const { feeFor } = await load('src/fees.js'), { statement } = await load('src/statement.js');
const S = { grace: 2, most: 1000, perDay: { book: 25, film: 100, other: 50 }, closed: ['2026-01-01', '2026-12-25'] }, ann = { name: 'Ann', born: '1990-05-01' };
const fee = (due, back, kind = 'book', who = ann) => feeFor({ title: 't', kind, due, back }, who, S);
check('days of grace', () => { assert.equal(fee('2026-03-02', '2026-03-04'), 0); assert.equal(fee('2026-03-02', '2026-03-05'), 75); assert.equal(fee('2026-03-02', '2026-03-02'), 0); assert.equal(fee('2026-03-02', '2026-02-20'), 0); });
check('Sundays do not count', () => { assert.equal(fee('2026-03-06', '2026-03-09'), 0); assert.equal(fee('2026-03-06', '2026-03-10'), 75); });
check('closed days do not count', () => { assert.equal(fee('2025-12-30', '2026-01-02'), 0); assert.equal(fee('2025-12-30', '2026-01-03'), 75); });
check('kinds of things', () => { assert.equal(fee('2026-03-02', '2026-03-06', 'film'), 400); assert.equal(fee('2026-03-02', '2026-03-06', 'game'), 200); assert.equal(fee('2026-03-02', '2026-03-06', 'constructor'), 200); });
check('the highest fee', () => assert.equal(fee('2026-01-05', '2026-06-05', 'film'), 1000));
check('children', () => { const kid = { name: 'Bo', born: '2012-03-07' }; assert.equal(fee('2026-03-02', '2026-03-06', 'book', kid), 0); assert.equal(fee('2026-03-02', '2026-03-07', 'book', kid), 125); });
check('the statement', () => assert.deepEqual(statement(ann, [{ title: 'Emma', kind: 'book', due: '2026-03-02', back: '2026-03-05' }, { title: 'Zorro', kind: 'film', due: '2026-03-02', back: '2026-03-06' }, { title: 'Alien', kind: 'film', due: '2026-03-02', back: '2026-03-06' }, { title: 'Free', kind: 'book', due: '2026-03-02', back: '2026-03-03' }], S), { member: 'Ann', lines: [{ title: 'Alien', fee: '4.00 EUR' }, { title: 'Zorro', fee: '4.00 EUR' }, { title: 'Emma', fee: '0.75 EUR' }], total: '8.75 EUR' }));
check('nothing to pay', () => assert.deepEqual(statement(ann, [], S), { member: 'Ann', lines: [], total: '0.00 EUR' }));
`,
  },
  {
    id: 'undo-steps', category: 'several-files', title: 'Taking back steps in a list editor',
    ask: 'This is the inside of a small editor for lists, in three files. Please add undo and redo to it. editor.undo() takes back the last step and editor.redo() does it again; both give true, or false when there is nothing to take back or do again. A new step after an undo throws away what could be done again. Every change is a step: add, remove, move and rename; one that changes nothing, such as moving an entry to where it is or giving it the name it has, is none. editor.group(fn) makes all changes in fn one single step, also when groups are inside each other; when fn throws, everything that was changed in the outermost group is taken back, the error goes on, and nothing is added to the steps. Changes of the same entry\'s name directly after one another count as one step, as when somebody types, unless editor.pause() was called in between, or an undo or redo. A name that ends up as it began leaves no step. The editor remembers the last "steps" steps (100 if left out). The listeners get one call for each step that is made, taken back or done again, with the list as it is then, and one for a whole group; none when nothing changed. An entry that comes back has the same id as before, and an id is never used for two entries. Everything the editor does now must go on working. Add tests for what is new.',
    files: {
      'package.json': PKG,
      'src/list.js': `// The entries themselves: [{ id, name }]
export class List {
  constructor() {
    this.entries = [];
    this.next = 1;
  }
  add(name, at = this.entries.length) {
    const entry = { id: this.next++, name };
    this.entries.splice(at, 0, entry);
    return entry.id;
  }
  remove(id) {
    const i = this.indexOf(id);
    this.entries.splice(i, 1);
  }
  move(id, to) {
    const [entry] = this.entries.splice(this.indexOf(id), 1);
    this.entries.splice(to, 0, entry);
  }
  rename(id, name) {
    this.entries[this.indexOf(id)].name = name;
  }
  indexOf(id) {
    const i = this.entries.findIndex(e => e.id === id);
    if (i < 0) throw new Error('no such entry');
    return i;
  }
}
`,
      'src/listeners.js': `export class Listeners {
  constructor() {
    this.all = new Set();
  }
  add(fn) {
    this.all.add(fn);
    return () => this.all.delete(fn);
  }
  tell(value) {
    for (const fn of this.all) fn(value);
  }
}
`,
      'src/editor.js': `import { List } from './list.js';
import { Listeners } from './listeners.js';

export class Editor {
  constructor() {
    this.list = new List();
    this.listeners = new Listeners();
  }
  entries() {
    return this.list.entries.map(e => ({ ...e }));
  }
  onChange(fn) {
    return this.listeners.add(fn);
  }
  changed() {
    this.listeners.tell(this.entries());
  }
  add(name, at) {
    const id = this.list.add(name, at);
    this.changed();
    return id;
  }
  remove(id) {
    this.list.remove(id);
    this.changed();
  }
  move(id, to) {
    this.list.move(id, to);
    this.changed();
  }
  rename(id, name) {
    this.list.rename(id, name);
    this.changed();
  }
}
`,
      'test/editor.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Editor } from '../src/editor.js';

const names = e => e.entries().map(x => x.name).join();

test('changes the list and tells about it', () => {
  const e = new Editor(), told = [];
  e.onChange(l => told.push(l.length));
  const a = e.add('a');
  e.add('b');
  e.move(a, 1);
  assert.equal(names(e), 'b,a');
  e.rename(a, 'c');
  e.remove(a);
  assert.equal(names(e), 'b');
  assert.deepEqual(told, [1, 2, 2, 2, 1]);
  assert.throws(() => e.remove(99), /no such entry/);
});
`,
    },
    checks: `
const { Editor } = await load('src/editor.js');
const names = e => e.entries().map(x => x.name).join();
const made = o => { const e = new Editor(o); const ids = ['a', 'b', 'c'].map(n => e.add(n)); return { e, ids }; };
check('back and again', () => { const { e, ids } = made(); e.move(ids[0], 2); e.remove(ids[1]); assert.equal(names(e), 'c,a'); assert.equal(e.undo(), true); assert.equal(names(e), 'b,c,a'); e.undo(); assert.equal(names(e), 'a,b,c'); assert.equal(e.redo(), true); e.redo(); assert.equal(names(e), 'c,a'); assert.equal(e.redo(), false); for (let i = 0; i < 5; i++) assert.equal(e.undo(), true); assert.equal(e.undo(), false); assert.equal(names(e), ''); });
check('ids', () => { const { e, ids } = made(); e.remove(ids[1]); e.undo(); assert.deepEqual(e.entries().map(x => x.id), ids); e.undo(); const n = e.add('d'); assert.ok(!ids.includes(n)); assert.equal(e.redo(), false); });
check('changes that change nothing', () => { const { e, ids } = made(), told = []; e.onChange(() => told.push(1)); e.move(ids[1], 1); e.rename(ids[0], 'a'); assert.equal(told.length, 0); e.undo(); assert.equal(names(e), 'a,b'); });
check('groups', () => { const { e, ids } = made(), told = []; e.onChange(l => told.push(l.length)); e.group(() => { e.add('d'); e.group(() => e.remove(ids[0])); e.rename(ids[1], 'x'); }); assert.deepEqual(told, [3]); assert.equal(names(e), 'x,c,d'); e.undo(); assert.equal(names(e), 'a,b,c'); e.redo(); assert.equal(names(e), 'x,c,d'); e.group(() => {}); assert.equal(told.length, 3); });
check('a group that fails', () => { const { e, ids } = made(), told = [], err = new Error('x'); e.onChange(() => told.push(1)); assert.throws(() => e.group(() => { e.add('d'); e.remove(ids[0]); throw err; }), x => x === err); assert.equal(names(e), 'a,b,c'); assert.equal(told.length, 0); e.undo(); assert.equal(names(e), 'a,b'); });
check('typing a name', () => { const { e, ids } = made(); for (const n of ['x', 'xy', 'xyz']) e.rename(ids[0], n); e.pause(); e.rename(ids[0], 'q'); e.rename(ids[1], 'r'); e.undo(); assert.equal(names(e), 'q,b,c'); e.undo(); assert.equal(names(e), 'xyz,b,c'); e.undo(); assert.equal(names(e), 'a,b,c'); });
check('a name that ends as it began', () => { const { e, ids } = made(); e.rename(ids[2], 'cc'); e.rename(ids[2], 'c'); e.undo(); assert.equal(names(e), 'a,b'); });
check('typing after an undo', () => { const { e, ids } = made(); e.rename(ids[0], 'x'); e.pause(); e.rename(ids[0], 'y'); e.undo(); e.rename(ids[0], 'z'); e.undo(); assert.equal(names(e), 'x,b,c'); });
check('only so many steps', () => { const { e } = made({ steps: 2 }); assert.equal(e.undo(), true); assert.equal(e.undo(), true); assert.equal(e.undo(), false); assert.equal(names(e), 'a'); });
check('listeners hear of undo', () => { const { e } = made(), told = []; e.onChange(l => told.push(l.map(x => x.name).join())); e.undo(); e.redo(); assert.deepEqual(told, ['a,b', 'a,b,c']); });
`,
  },
  {
    id: 'trip-costs', category: 'several-files', title: 'Who owes whom after a trip',
    ask: 'This program shares the costs of a trip among friends. Please finish it. 1: src/split.js: an expense can say how it is shared. Without anything, all people in "for" pay the same, and without "for" everybody on the trip does. With "shares", such as { Ann: 2, Bob: 1 }, they pay in that proportion. With "exact", such as { Ann: 500 }, those people pay exactly that, and what is left is shared equally by the others in "for", or by the others on the trip when there is no "for". Amounts are whole cents. When a sum cannot be shared evenly, everybody first gets their part rounded down, and the cents that are left go one by one to those who come first in the order of the trip\'s people. If the exact amounts are more than the expense, or less while nobody is left to pay the rest, or if somebody is named who is not on the trip, it throws an Error "expense 2: ..." with the number of the expense, counted from 1, and a few words of yours. 2: src/balance.js: balances(trip) gives for each person what they paid less what they have to pay, in the order of the people. Payments between friends, trip.payments with { from, to, amount }, count as well. 3: src/settle.js: settle(trip) gives the payments { from, to, amount } that make everything even: again and again, the one who owes the most pays the one who is owed the most as much as possible; among equals, the one who comes first on the trip. 4: src/report.js puts it in words as it does now, one line for each payment, "Ann pays Bob 12.50", and "Nobody owes anything." when there are none. Add tests.',
    files: {
      'package.json': PKG,
      'src/split.js': `// trip: { people: ['Ann', 'Bob'], expenses: [{ by: 'Ann', amount: 1000 }] }
// Gives what each person has to pay for one expense, as { Ann: 500, Bob: 500 }.
export function split(trip, expense) {
  const part = expense.amount / trip.people.length;
  return Object.fromEntries(trip.people.map(p => [p, part]));
}
`,
      'src/balance.js': `import { split } from './split.js';

export function balances(trip) {
  const out = Object.fromEntries(trip.people.map(p => [p, 0]));
  for (const expense of trip.expenses) {
    out[expense.by] += expense.amount;
    for (const [person, part] of Object.entries(split(trip, expense))) out[person] -= part;
  }
  return out;
}
`,
      'src/settle.js': `import { balances } from './balance.js';

export function settle(trip) {
  balances(trip);
  return [];
}
`,
      'src/report.js': `import { settle } from './settle.js';

export function report(trip) {
  return settle(trip).map(p => p.from + ' pays ' + p.to + ' ' + p.amount).join('\\n');
}
`,
      'test/trip.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { balances } from '../src/balance.js';
import { report } from '../src/report.js';

const trip = { people: ['Ann', 'Bob'], expenses: [{ by: 'Bob', amount: 2500 }] };

test('what everybody is owed', () => {
  assert.deepEqual(balances(trip), { Ann: -1250, Bob: 1250 });
});
test('in words', () => {
  assert.equal(report(trip), 'Ann pays Bob 12.50');
});
`,
    },
    checks: `
const { balances } = await load('src/balance.js'), { settle } = await load('src/settle.js'), { report } = await load('src/report.js');
const P = ['Ann', 'Bob', 'Cy', 'Di'], of = (...expenses) => ({ people: P, expenses });
check('cents that are left', () => { assert.deepEqual(balances(of({ by: 'Di', amount: 1003 })), { Ann: -251, Bob: -251, Cy: -251, Di: 753 }); assert.deepEqual(balances(of({ by: 'Ann', amount: 100, for: ['Di', 'Cy', 'Bob'] })), { Ann: 100, Bob: -34, Cy: -33, Di: -33 }); });
check('in proportion', () => { assert.deepEqual(balances(of({ by: 'Di', amount: 1000, shares: { Bob: 1, Ann: 2 } })), { Ann: -667, Bob: -333, Cy: 0, Di: 1000 }); assert.deepEqual(balances(of({ by: 'Di', amount: 101, shares: { Cy: 1, Ann: 1, Bob: 1 } })), { Ann: -34, Bob: -34, Cy: -33, Di: 101 }); });
check('exact amounts', () => { assert.deepEqual(balances(of({ by: 'Ann', amount: 1000, exact: { Bob: 501 } })), { Ann: 833, Bob: -501, Cy: -166, Di: -166 }); assert.deepEqual(balances(of({ by: 'Ann', amount: 1000, exact: { Bob: 400 }, for: ['Bob', 'Cy'] })), { Ann: 1000, Bob: -400, Cy: -600, Di: 0 }); assert.deepEqual(balances(of({ by: 'Ann', amount: 500, exact: { Bob: 500 }, for: ['Bob'] })), { Ann: 500, Bob: -500, Cy: 0, Di: 0 }); });
check('what cannot be', () => { const ok = { by: 'Ann', amount: 10 }; for (const x of [{ by: 'Ann', amount: 100, exact: { Bob: 101 } }, { by: 'Ann', amount: 100, exact: { Bob: 50 }, for: ['Bob'] }, { by: 'Ann', amount: 100, for: ['Zoe'] }, { by: 'Zoe', amount: 100 }, { by: 'Ann', amount: 100, shares: { Zoe: 1 } }, { by: 'Ann', amount: 100, exact: { Zoe: 1 } }]) for (const f of [balances, settle]) assert.throws(() => f(of(ok, x)), /^Error: expense 2: \\S/); });
check('payments between friends', () => assert.deepEqual(balances({ people: ['Ann', 'Bob'], expenses: [{ by: 'Bob', amount: 2500 }], payments: [{ from: 'Ann', to: 'Bob', amount: 1000 }] }), { Ann: -250, Bob: 250 }));
check('settled', () => { assert.deepEqual(settle(of({ by: 'Ann', amount: 4000 }, { by: 'Bob', amount: 2000 })), [{ from: 'Cy', to: 'Ann', amount: 1500 }, { from: 'Di', to: 'Ann', amount: 1000 }, { from: 'Di', to: 'Bob', amount: 500 }]); });
check('in words', () => { assert.equal(report(of()), 'Nobody owes anything.'); assert.equal(report({ people: ['Ann', 'Bob'], expenses: [{ by: 'Ann', amount: 11 }] }), 'Bob pays Ann 0.05'); assert.equal(report(of({ by: 'Ann', amount: 400000 })).split('\\n')[0], 'Bob pays Ann 1000.00'); });
`,
  },
  {
    id: 'order-history', category: 'several-files', title: 'Orders rebuilt from their history',
    ask: 'A shop keeps what happened to its orders as a list of events, and src/orders.js builds the orders from it. Please make three changes. 1: Two new events. { type: "changed", order, item, count } sets the count of an item, 0 takes it away, and is possible only before the order is paid. { type: "refunded", order, amount } is possible only after it was paid, and never for more in all than was paid; when everything has been paid back, the state is "refunded". 2: Every event has "at", a number, and "id". Events can come in any order and more than once: those with the same id count only once, the first one in the list, and they are worked through by "at", and by their place in the list when that is the same. 3: An event that is not possible at that point, such as shipping what was not paid, or one for an order that was not placed, is not an error: it is left out, and build(events) gives { orders, refused }, where refused lists the ids of the events left out, in the order in which they were worked through. Which steps are possible belongs in src/rules.js, and src/summary.js must go on working: summary(events) gives the number of orders in each state, and the income, which is what was paid less what was paid back. orders is an object by the id of the order, and each order has { state, items, total, paid, refunded }; items is an object of counts, and total comes from the prices in src/prices.js. An order can be cancelled only before it is shipped; if it was paid, all that was paid and is not refunded yet counts as refunded, and its state is "cancelled". Paying is for exactly the total, and an order without items cannot be paid. An order can be placed only once. Bring the tests up to date and add some for what is new.',
    files: {
      'package.json': PKG,
      'src/prices.js': `export const prices = { tea: 450, cup: 1200, pot: 3900 };
`,
      'src/rules.js': `// From which states each event is possible.
export const from = {
  paid: ['placed'],
  shipped: ['paid'],
  cancelled: ['placed', 'paid'],
};
`,
      'src/orders.js': `import { from } from './rules.js';
import { prices } from './prices.js';

// { type: 'placed', order: 'o1', items: { tea: 2 } }, { type: 'paid', order: 'o1' }, 'shipped', 'cancelled'
export function build(events) {
  const orders = {};
  for (const e of events) {
    if (e.type === 'placed') {
      const total = Object.entries(e.items).reduce((sum, [item, n]) => sum + prices[item] * n, 0);
      orders[e.order] = { state: 'placed', items: e.items, total };
      continue;
    }
    const order = orders[e.order];
    if (!from[e.type].includes(order.state)) throw new Error('not possible: ' + e.type);
    order.state = e.type;
  }
  return orders;
}
`,
      'src/summary.js': `import { build } from './orders.js';

export function summary(events) {
  const states = {};
  let income = 0;
  for (const order of Object.values(build(events))) {
    states[order.state] = (states[order.state] ?? 0) + 1;
    if (order.state === 'paid' || order.state === 'shipped') income += order.total;
  }
  return { states, income };
}
`,
      'test/orders.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from '../src/orders.js';
import { summary } from '../src/summary.js';

const events = [
  { id: 1, at: 1, type: 'placed', order: 'o1', items: { tea: 2 } },
  { id: 2, at: 2, type: 'paid', order: 'o1' },
  { id: 3, at: 3, type: 'placed', order: 'o2', items: { cup: 1 } },
];

test('orders', () => {
  assert.equal(build(events).o1.state, 'paid');
  assert.equal(build(events).o2.total, 1200);
});
test('the summary', () => {
  assert.deepEqual(summary(events), { states: { paid: 1, placed: 1 }, income: 900 });
});
`,
    },
    checks: `
const { build } = await load('src/orders.js'), { summary } = await load('src/summary.js');
let n = 0; const E = (type, more = {}, order = 'o') => ({ id: ++n, at: n, type, order, ...more });
const placed = (items = { tea: 2 }) => E('placed', { items });
check('an order and all of its fields', () => assert.deepEqual(build([placed(), E('paid')]), { orders: { o: { state: 'paid', items: { tea: 2 }, total: 900, paid: 900, refunded: 0 } }, refused: [] }));
check('changed before it is paid', () => { const a = placed({ tea: 1, cup: 1 }); const late = [E('changed', { item: 'cup', count: 0 }), E('changed', { item: 'pot', count: 2 }), E('paid'), E('changed', { item: 'tea', count: 9 })]; const r = build([a, ...late]); assert.deepEqual(r.orders.o, { state: 'paid', items: { tea: 1, pot: 2 }, total: 8250, paid: 8250, refunded: 0 }); assert.deepEqual(r.refused, [late[3].id]); });
check('paid back', () => { const l = [placed(), E('refunded', { amount: 1 }), E('paid'), E('refunded', { amount: 400 }), E('refunded', { amount: 501 }), E('refunded', { amount: 500 })]; const r = build(l); assert.deepEqual(r.refused, [l[1].id, l[4].id]); assert.equal(r.orders.o.state, 'refunded'); assert.equal(r.orders.o.refunded, 900); const part = build(l.slice(0, 4)).orders.o; assert.equal(part.state, 'paid'); assert.equal(part.refunded, 400); });
check('any order, and more than once', () => { const a = placed(), b = E('paid'), c = E('shipped'); const r = build([c, b, a, { ...b, at: 99 }, c]); assert.equal(r.orders.o.state, 'shipped'); assert.deepEqual(r.refused, []); const same = [{ id: 'x', at: 1, type: 'paid', order: 'o' }, { id: 'y', at: 1, type: 'placed', order: 'o', items: { tea: 1 } }]; assert.deepEqual(build(same).refused, ['x']); });
check('left out', () => { const l = [E('paid'), placed(), E('shipped'), placed({ cup: 5 }), E('paid', {}, 'other')]; const r = build(l); assert.deepEqual(r.refused, [l[0].id, l[2].id, l[3].id, l[4].id]); assert.deepEqual(r.orders.o.items, { tea: 2 }); assert.deepEqual(Object.keys(r.orders), ['o']); });
check('cancelled', () => { const l = [placed(), E('paid'), E('refunded', { amount: 100 }), E('cancelled')]; const o = build(l).orders.o; assert.equal(o.state, 'cancelled'); assert.equal(o.refunded, 900); assert.equal(build([placed(), E('cancelled')]).orders.o.refunded, 0); const s = [placed(), E('paid'), E('shipped'), E('cancelled')]; assert.deepEqual(build(s).refused, [s[3].id]); });
check('nothing in it', () => { const l = [placed({ tea: 1 }), E('changed', { item: 'tea', count: 0 }), E('paid')]; const r = build(l); assert.deepEqual(r.refused, [l[2].id]); assert.deepEqual(r.orders.o.items, {}); });
check('the summary', () => { const l = [placed(), E('paid'), E('refunded', { amount: 100 }), E('placed', { items: { cup: 1 } }, 'p'), E('placed', { items: { pot: 1 } }, 'q'), E('paid', {}, 'q'), E('shipped', {}, 'q')]; assert.deepEqual(summary(l), { states: { paid: 1, placed: 1, shipped: 1 }, income: 4700 }); });
check('the events stay as they are', () => { const l = [placed(), E('changed', { item: 'tea', count: 5 })], was = JSON.stringify(l); build(l); assert.equal(JSON.stringify(l), was); });
`,
  },
];
