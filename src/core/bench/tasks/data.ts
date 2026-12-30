// Text or records come in one shape and are to go out in another.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const DATA: Task[] = [
  {
    id: 'settings-file', category: 'data', title: 'Reading a settings file',
    ask: 'Please write settings.js with read(text) for the settings files of an old program. Each line is empty, a remark that begins with # or ;, a section like [printer.left], or "name = value". The answer is an object: names before the first section stand at the top, and those of [printer.left] in result.printer.left. A section that comes again goes on, and a name that comes again in the same section replaces the value before it. Spaces around names, values and section names do not count. Without quotes, a value that is true, yes or on, in capitals or not, becomes true; false, no or off becomes false; a number such as -12 or 3.5 becomes a number, but one with a zero in front, like 007, stays text, and so does everything else. Without quotes, a # or ; with a space before it begins a remark. In double quotes a value is always text and is taken as it stands, with \\" for a quote, \\\\ for a backslash and \\n for a new line; after the closing quote only a remark may follow. A name that ends with [] collects its values in a list, in order. A line that fits none of this throws an Error "line 3: cannot be read", with its number counted from 1. So does a section or name that would take the place of something else, such as a section with the name of a value. Names like __proto__ are names like any other and must do no harm. Lines may end with \\r\\n.',
    files: {
      'package.json': PKG,
      'test/settings.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { read } from '../settings.js';

test('names, sections and kinds of values', () => {
  const got = read('name = Office\\n[printer.left]\\npages = 12\\ncolour = yes\\n');
  assert.equal(got.name, 'Office');
  assert.equal(got.printer.left.pages, 12);
  assert.equal(got.printer.left.colour, true);
});
test('a line that cannot be read', () => {
  assert.throws(() => read('a = 1\\nwhat is this'), { message: 'line 2: cannot be read' });
});
`,
    },
    checks: `
const { read } = await load('settings.js');
const plain = x => JSON.parse(JSON.stringify(x));
const bad = (t, n) => assert.throws(() => read(t), { message: 'line ' + n + ': cannot be read' }, t);
check('kinds of values', () => assert.deepEqual(plain(read('a = -12\\nb=3.5\\nc = 007\\nd = OFF\\ne = 1.2.3\\nf =\\ng = No way\\nh = 0\\ni = 0.5')), { a: -12, b: 3.5, c: '007', d: false, e: '1.2.3', f: '', g: 'No way', h: 0, i: 0.5 }));
check('remarks', () => assert.deepEqual(plain(read('# one\\n; two\\n\\na = red # three\\nb=#1\\nc = x;y\\n[s]\\nd = 5 ; five')), { a: 'red', b: '#1', c: 'x;y', s: { d: 5 } }));
check('in quotes', () => assert.deepEqual(plain(read('a = "yes"\\nb = " x # y "\\nc = "say \\\\"hi\\\\" \\\\\\\\ \\\\n!" # remark\\nd = ""')), { a: 'yes', b: ' x # y ', c: 'say "hi" \\\\ \\n!', d: '' }));
check('quotes that go wrong', () => { bad('a = "x', 1); bad('\\na = "x" y', 2); });
check('sections go on', () => assert.deepEqual(plain(read('[a]\\nx = 1\\n[ b.c ]\\ny = 2\\n[a]\\nx = 3\\nz = 4\\n[b]\\nq = 5')), { a: { x: 3, z: 4 }, b: { c: { y: 2 }, q: 5 } }));
check('lists', () => assert.deepEqual(plain(read('l[] = 1\\nl[] = two\\n[s]\\nl[] = "3"')), { l: [1, 'two'], s: { l: ['3'] } }));
check('one in the place of another', () => { bad('a = 1\\n[a]', 2); bad('a = 1\\n[a.b]\\nx = 1', 2); bad('[a.b]\\nx = 1\\n[a]\\nb = 2', 4); bad('l[] = 1\\nl = 2', 2); bad('l = 1\\nl[] = 2', 2); });
check('lines that cannot be read', () => { bad('[open', 1); bad('a = 1\\n\\n= 5', 3); bad('[]', 1); bad('[a..b]', 1); });
check('other line ends', () => assert.deepEqual(plain(read('a = 1\\r\\n[b]\\r\\nc = x\\r\\n')), { a: 1, b: { c: 'x' } }));
check('dangerous names', () => { const r = read('[__proto__]\\nbad = 1\\n[constructor]\\nx = 2\\n[toString.a]\\nb = 3'); assert.equal({}.bad, undefined); assert.equal(r.constructor.x, 2); assert.equal(r.toString.a.b, 3); });
`,
  },
  {
    id: 'visit-log', category: 'data', title: 'Visits out of a log',
    ask: 'Please write visits.js with visits(text, pauseMinutes = 30) for the log of a museum guide. Each line is "2026-05-01T10:00:00Z ann open /hall" or, with another clock, "2026-05-01T12:00:00+02:00 ann open /hall": a time, a person, what was done and a page, with one or more spaces between them. A page can have spaces in it. The lines are not always in order. A visit is what one person does without a pause of more than pauseMinutes; a pause of exactly that length still belongs to it. "leave" ends a visit at once, and what the same person does afterwards begins a new one. A "leave" when no visit of that person is under way is left out. Give back { visits, skipped }. visits is a list of { person, from, to, minutes, pages }, ordered by from and then by the name of the person: from and to are times such as "2026-05-01T10:00:00.000Z", minutes is the time between them rounded down, and pages lists the pages that were opened with "open", each one only once, in the order of their first opening. Names of people differ only in capitals when they are written in a hurry, so Ann and ann are the same person, shown in small letters. Entries at the same moment keep the order they have in the log. skipped is the number of lines that are not empty and cannot be read, for example because the time is not a time or a part is missing. There are tests for the beginning in test/visits.test.js.',
    files: {
      'package.json': PKG,
      'test/visits.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { visits } from '../visits.js';

test('one visit', () => {
  const log = '2026-05-01T10:00:00Z ann open /hall\\n2026-05-01T10:12:30Z ann open /garden\\n';
  assert.deepEqual(visits(log), {
    visits: [{ person: 'ann', from: '2026-05-01T10:00:00.000Z', to: '2026-05-01T10:12:30.000Z', minutes: 12, pages: ['/hall', '/garden'] }],
    skipped: 0,
  });
});
`,
    },
    checks: `
const { visits } = await load('visits.js');
const T = m => new Date(Date.UTC(2026, 4, 1, 10, m)).toISOString();
const log = (...l) => l.map(([m, ...r]) => T(m) + ' ' + r.join(' ')).join('\\n');
const short = r => r.visits.map(v => [v.person, (Date.parse(v.from) - Date.parse(T(0))) / 60000, v.minutes, v.pages.join()]);
check('a pause of exactly that length', () => { assert.deepEqual(short(visits(log([0, 'a', 'open', '/x'], [30, 'a', 'open', '/y'], [61, 'a', 'open', '/z']))), [['a', 0, 30, '/x,/y'], ['a', 61, 0, '/z']]); assert.equal(visits(log([0, 'a', 'open', '/x'], [6, 'a', 'open', '/x']), 5).visits.length, 2); });
check('not in order', () => assert.deepEqual(short(visits(log([20, 'a', 'open', '/y'], [0, 'a', 'open', '/x'], [40, 'a', 'open', '/x']))), [['a', 0, 40, '/x,/y']]));
check('leaving', () => assert.deepEqual(short(visits(log([0, 'a', 'open', '/x'], [5, 'a', 'leave', '/x'], [6, 'a', 'leave', '/x'], [7, 'a', 'open', '/y']))), [['a', 0, 5, '/x'], ['a', 7, 0, '/y']]));
check('leaving after a long pause', () => assert.deepEqual(short(visits(log([0, 'a', 'open', '/x'], [50, 'a', 'leave', '/x']))), [['a', 0, 0, '/x']]));
check('other clocks', () => { const r = visits('2026-05-01T12:10:00+02:00 a open /y\\n2026-05-01T10:00:00Z a open /x'); assert.equal(r.visits.length, 1); assert.equal(r.visits[0].from, '2026-05-01T10:00:00.000Z'); assert.deepEqual(r.visits[0].pages, ['/x', '/y']); });
check('people', () => assert.deepEqual(short(visits(log([0, 'Bob', 'open', '/x'], [0, 'ann', 'open', '/x'], [1, 'ANN', 'open', '/y']))), [['ann', 0, 1, '/x,/y'], ['bob', 0, 0, '/x']]));
check('what is no opening', () => assert.deepEqual(short(visits(log([0, 'a', 'look', '/x'], [3, 'a', 'open', '/y']))), [['a', 0, 3, '/y']]));
check('pages with spaces', () => assert.deepEqual(visits(T(0) + '   a  open   /old hall').visits[0].pages, ['/old hall']));
check('lines that cannot be read', () => { const r = visits('\\n  \\nyesterday a open /x\\n' + T(0) + ' a open\\n2026-13-41T10:00:00Z a open /x\\r\\n' + T(0) + ' a open /x\\r\\n'); assert.equal(r.skipped, 3); assert.deepEqual(r.visits[0].pages, ['/x']); });
check('an empty log', () => assert.deepEqual(visits(''), { visits: [], skipped: 0 }));
`,
  },
  {
    id: 'form-fields', category: 'data', title: 'Fields of a web form',
    ask: 'Please write form.js with read(text) and write(data) for the fields of web forms, as they stand behind the "?" of an address. read("a=1&b=two+words") gives { a: "1", b: "two words" }; all values stay text. "+" and "%20" are spaces, other characters are written with % in UTF-8, in names as well as in values, and a % that is not written properly stays as it is. "a[]=1&a[]=2" gives a list, "user[name]=Ann&user[address][city]=Rome" objects inside each other, and "rows[0][x]=1&rows[1][x]=2" a list, because all the names in the brackets are whole numbers from 0 on without a gap, in any order; otherwise they are the names of an object. The same name twice without brackets gives a list of its values. A field without "=" has the value "", and empty pieces between two "&" are left out, as is a "?" at the very beginning. When fields do not fit together, such as "a=1&a[x]=2", the later one replaces the earlier one. write(data) does the opposite: lists of plain values as "a[]=1&a[]=2", lists that have objects or lists in them with numbers, objects with their names, and in the order they stand in. Spaces become %20, the brackets that show the structure stay as they are, brackets inside a name become %5B and %5D, and everything else is written as encodeURIComponent does it. Numbers, true and false are written as text, null as an empty value, and what is undefined, an empty list and an empty object are left out. read must give back what write was given, as far as it was text. Names like __proto__ must do no harm. There are tests for the beginning in test/form.test.js.',
    files: {
      'package.json': PKG,
      'test/form.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { read, write } from '../form.js';

test('reads', () => {
  const got = read('a=1&b=two+words&user[name]=Ann');
  assert.equal(got.b, 'two words');
  assert.equal(got.user.name, 'Ann');
});
test('writes', () => {
  assert.equal(write({ a: 1, l: ['x', 'y z'] }), 'a=1&l[]=x&l[]=y%20z');
});
`,
    },
    checks: `
const { read, write } = await load('form.js');
const plain = x => JSON.parse(JSON.stringify(x));
const is = (t, o) => assert.deepEqual(plain(read(t)), o, t);
check('lists', () => { is('a[]=1&a[]=2', { a: ['1', '2'] }); is('a[]=1', { a: ['1'] }); is('a=1&a=2&a=3', { a: ['1', '2', '3'] }); });
check('objects inside each other', () => is('u[n]=Ann&u[a][c]=Rome&u[a][z]=1', { u: { n: 'Ann', a: { c: 'Rome', z: '1' } } }));
check('numbers in brackets', () => { is('r[1][x]=2&r[0][x]=1', { r: [{ x: '1' }, { x: '2' }] }); is('r[0]=a&r[2]=b', { r: { 0: 'a', 2: 'b' } }); is('r[01]=a&r[0]=b', { r: { '01': 'a', 0: 'b' } }); });
check('signs', () => { is('caf%C3%A9=%26%3D+%2B&x=100%', { 'café': '&= +', x: '100%' }); });
check('empty pieces', () => { is('?a&&b=&c=x=y&', { a: '', b: '', c: 'x=y' }); is('', {}); });
check('what does not fit together', () => { is('a=1&a[x]=2', { a: { x: '2' } }); is('a[x]=2&a=1', { a: '1' }); });
check('writes', () => { assert.equal(write({ u: { a: { c: 'Rome' } }, r: [{ x: 1 }, { x: 2 }], n: null, no: undefined, e: [], o: {}, t: true }), 'u[a][c]=Rome&r[0][x]=1&r[1][x]=2&n=&t=true'); assert.equal(write({ 'a&b': '=é ' }), 'a%26b=%3D%C3%A9%20'); assert.equal(write({ g: [['1', '2'], ['3']] }), 'g[0][]=1&g[0][]=2&g[1][]=3'); });
check('there and back', () => { for (const d of [{ a: 'x', l: ['1', '2'], o: { p: { q: ['z'] } }, r: [{ x: '1', y: ['2', '3'] }, { x: '4' }] }, { 'k y': '+%&=[]', e: '' }, { g: [['1', '2'], ['3']] }]) assert.deepEqual(plain(read(write(d))), d); });
check('dangerous names', () => { read('__proto__[bad]=1&constructor[prototype][bad]=2&a[__proto__][bad]=3'); assert.equal({}.bad, undefined); assert.equal(plain(read('toString=1')).toString, '1'); });
`,
  },
  {
    id: 'price-list', category: 'data', title: 'What changed between two price lists',
    ask: 'Please write prices.js with compare(before, after) for the price lists of a supplier. A list is a text whose first line names its columns, with ";" between them; the columns "code", "name" and "price" are always there, in capitals or not, in any order and perhaps with others among them that do not matter. A field can stand in double quotes, and then it may have a ";", a line break or a quote in it, which is written twice. Prices are written like 12,50 or 1.299,00 or 12 or 1299.5: the last "," or "." is the decimal sign when one or two digits follow it, and all others only group the digits. Codes are compared without spaces around them and without regard to capitals, and shown as they stand in the newer list (or in the older, when they are only there). When a code stands several times in a list, its last line counts, in the place of the first. Empty lines are left out. Give back { added, removed, changed }: added and removed are lists of { code, name, price }, and changed is a list of { code, name, from, to, percent } for all whose price differs, with the newer name; percent is the change rounded to one digit after the point, and null when the price was 0. added and changed are in the order of the newer list, and removed in that of the older one. Prices in the answer are numbers. A price that cannot be read, or a missing column, throws an Error that names the line or the column: "line 3: price" or "column: name", where the line is the one of the text in which the record begins, counted from 1. There are tests for the beginning in test/prices.test.js.',
    files: {
      'package.json': PKG,
      'test/prices.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { compare } from '../prices.js';

test('added, removed and changed', () => {
  const before = 'code;name;price\\nA1;Lamp;10,00\\nB2;Chair;50';
  const after = 'code;name;price\\nA1;Lamp;12,50\\nC3;Table;1.299,00';
  assert.deepEqual(compare(before, after), {
    added: [{ code: 'C3', name: 'Table', price: 1299 }],
    removed: [{ code: 'B2', name: 'Chair', price: 50 }],
    changed: [{ code: 'A1', name: 'Lamp', from: 10, to: 12.5, percent: 25 }],
  });
});
`,
    },
    checks: `
const { compare } = await load('prices.js');
const H = 'code;name;price\\n', one = p => compare(H, H + 'x;n;' + p).added[0].price;
check('how prices are written', () => { for (const [t, n] of [['12,50', 12.5], ['1.299,00', 1299], ['12', 12], ['1299.5', 1299.5], ['1.299', 1299], ['1,299.95', 1299.95], ['1.234.567', 1234567], ['0,5', 0.5], [' 7 ', 7]]) assert.equal(one(t), n, t); });
check('quotes', () => assert.deepEqual(compare(H, H + 'a;"Lamp; ""big""\\nand red";5\\nb;x;6').added, [{ code: 'a', name: 'Lamp; "big"\\nand red', price: 5 }, { code: 'b', name: 'x', price: 6 }]));
check('columns in any order', () => assert.deepEqual(compare(H, 'Colour;PRICE;Code;Name\\nred;5;a;Lamp').added, [{ code: 'a', name: 'Lamp', price: 5 }]));
check('codes', () => assert.deepEqual(compare(H + 'ab1;Old;4', H + ' AB1 ;New;5'), { added: [], removed: [], changed: [{ code: 'AB1', name: 'New', from: 4, to: 5, percent: 25 }] }));
check('the same price', () => assert.deepEqual(compare(H + 'a;Old;4,00', H + 'a;New;4'), { added: [], removed: [], changed: [] }));
check('a code that comes again', () => assert.deepEqual(compare(H, H + 'a;one;1\\nb;two;2\\nA;three;3').added, [{ code: 'A', name: 'three', price: 3 }, { code: 'b', name: 'two', price: 2 }]));
check('percent', () => assert.deepEqual(compare(H + 'a;n;3\\nb;n;0\\nc;n;10', H + 'c;n;5\\nb;n;2\\na;n;4').changed.map(c => [c.code, c.percent]), [['c', -50], ['b', null], ['a', 33.3]]));
check('removed in the older order', () => assert.deepEqual(compare(H + 'z;n;1\\na;n;1\\nm;n;1', H + 'a;n;1').removed.map(r => r.code), ['z', 'm']));
check('what cannot be read', () => { assert.throws(() => compare(H + 'a;n;1\\n\\nb;n;cheap', H), { message: 'line 4: price' }); assert.throws(() => compare(H, H + 'a;"n\\nn";1\\nb;n;'), { message: 'line 4: price' }); assert.throws(() => compare('code;price\\n', H), { message: 'column: name' }); });
check('other line ends and empty lines', () => assert.deepEqual(compare(H, 'code;name;price\\r\\n\\r\\na;n;1\\r\\n').added, [{ code: 'a', name: 'n', price: 1 }]));
`,
  },
];
