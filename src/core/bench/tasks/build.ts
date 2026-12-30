// Something new, from a description alone. The tests that are there show the shape and little more.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const BUILD: Task[] = [
  {
    id: 'durations', category: 'build', title: 'Reading and writing lengths of time',
    ask: 'Please write duration.js with two functions. parse(text) reads a length of time such as "1h 30m", "90 min", "2 days 4 hours", "1.5h" or "45s" and gives whole seconds, rounded to the nearest one. The units are d, day, days; h, hour, hours; m, min, minute, minutes; s, sec, second, seconds, in capitals or not, with or without a space before them, and with spaces, commas or nothing between the parts, so "1h30m" works too. Units go from large to small, and none comes twice. "1:30" means one hour and 30 minutes, and "1:30:15" has seconds as well; the minutes and seconds there have two digits and are below 60. A number alone means minutes. Anything else, also an empty text or a number below zero, throws an Error with the message "not a duration". format(seconds, parts = 2) writes it in the short form with the largest units, such as "2d 4h" or "1h 30m", with at most "parts" parts and without parts that are zero. What does not fit is cut off and not rounded, and the parts are counted from the largest unit that is not zero, so format(86460, 2) is "1d", because the hours are the second part. 0 is "0s". There are tests for the beginning in test/duration.test.js.',
    files: {
      'package.json': PKG,
      'test/duration.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, format } from '../duration.js';

test('reads', () => {
  assert.equal(parse('1h 30m'), 5400);
  assert.equal(parse('45s'), 45);
  assert.equal(parse('1:30'), 5400);
});
test('writes', () => {
  assert.equal(format(5400), '1h 30m');
  assert.equal(format(0), '0s');
});
test('turns away what it cannot read', () => {
  assert.throws(() => parse('soon'), { message: 'not a duration' });
});
`,
    },
    checks: `
const { parse, format } = await load('duration.js');
const all = o => { for (const [k, v] of Object.entries(o)) assert.equal(parse(k), v, k); };
check('all units', () => all({ '2 days 4 hours': 187200, '90 min': 5400, '1 Day': 86400, '3 SECONDS': 3, '1 minute, 5 sec': 65, '1d,2h': 93600 }));
check('nothing between the parts', () => all({ '1h30m': 5400, '1d2h3m4s': 93784 }));
check('parts of a unit', () => all({ '1.5h': 5400, '0.5 days': 43200, '2.6s': 3, '1.5': 90 }));
check('a number alone', () => all({ 15: 900, 0: 0 }));
check('with colons', () => all({ '1:30:15': 5415, '0:05': 300, '100:00': 360000 }));
check('turned away', () => { for (const t of ['', '  ', '-5m', '5x', '30m 1h', '1h 2h', '1:5', '1:60', '1:30:60', 'h', '1h 30', '1 2 h', '1..5h', '5m ago', '1h30m!']) assert.throws(() => parse(t), { message: 'not a duration' }, t); });
check('written short', () => { assert.equal(format(187200), '2d 4h'); assert.equal(format(93784), '1d 2h'); assert.equal(format(93784, 4), '1d 2h 3m 4s'); assert.equal(format(59), '59s'); assert.equal(format(3600), '1h'); });
check('parts that are zero', () => { assert.equal(format(86460, 2), '1d'); assert.equal(format(86460, 3), '1d 1m'); assert.equal(format(3601, 3), '1h 1s'); assert.equal(format(7199, 1), '1h'); });
`,
  },
  {
    id: 'version-range', category: 'build', title: 'Which versions fit together',
    ask: 'Please write versions.js. A version is "1.4.2", or "1.4.2-beta.3" for one before the release. compare(a, b) gives -1, 0 or 1. The three numbers count first, as numbers. With the same numbers, a version with a "-" part is earlier than the one without. Two "-" parts are compared piece by piece between the dots: pieces that are only digits as numbers, others by their letters as text, a number before a text, and when all are the same, the one with fewer pieces is earlier. fits(version, range) says whether a version is in a range. A range is one or more conditions with spaces between them, which must all hold, and "||" between groups of which one must hold. A condition is "1.2.3" or "=1.2.3" for exactly that one, ">", ">=", "<" or "<=" before a version, "^1.2.3" for that one or later without a change of the first number that is not zero, "~1.2.3" for that one or later with the same first two numbers, or "*" for all. So ^0.2.3 stays below 0.3.0, and ^0.0.3 below 0.0.4. A version with a "-" part fits only when a condition of the same group names a version with the same three numbers and a "-" part as well, and all conditions of the group hold; so it does not fit "*". best(list, range) gives the latest version of a list that fits, or null. A version or range that is not written like this throws a TypeError. There are tests for the beginning in test/versions.test.js.',
    files: {
      'package.json': PKG,
      'test/versions.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, fits, best } from '../versions.js';

test('compares as numbers', () => {
  assert.equal(compare('1.10.0', '1.9.0'), 1);
  assert.equal(compare('1.0.0-beta.2', '1.0.0'), -1);
});
test('ranges', () => {
  assert.equal(fits('1.4.0', '^1.2.3'), true);
  assert.equal(fits('2.0.0', '^1.2.3'), false);
  assert.equal(fits('1.2.9', '>=1.0.0 <1.3.0'), true);
});
test('the best of a list', () => {
  assert.equal(best(['1.2.0', '1.10.0', '2.0.0'], '^1.0.0'), '1.10.0');
});
`,
    },
    checks: `
const { compare, fits, best } = await load('versions.js');
check('the order of early versions', () => { const l = ['1.0.0-1', '1.0.0-2', '1.0.0-10', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0']; for (let i = 0; i < l.length; i++) for (let j = 0; j < l.length; j++) assert.equal(compare(l[i], l[j]), Math.sign(i - j), l[i] + ' ' + l[j]); });
check('zeros in front of ^', () => { assert.equal(fits('0.2.9', '^0.2.3'), true); assert.equal(fits('0.3.0', '^0.2.3'), false); assert.equal(fits('0.0.4', '^0.0.3'), false); assert.equal(fits('0.0.3', '^0.0.3'), true); assert.equal(fits('1.2.2', '^1.2.3'), false); });
check('~', () => { assert.equal(fits('1.2.9', '~1.2.3'), true); assert.equal(fits('1.3.0', '~1.2.3'), false); assert.equal(fits('1.2.2', '~1.2.3'), false); });
check('exact, and all', () => { assert.equal(fits('1.2.3', '1.2.3'), true); assert.equal(fits('1.2.4', '=1.2.3'), false); assert.equal(fits('9.9.9', '*'), true); assert.equal(fits('1.2.3', '<=1.2.3'), true); assert.equal(fits('1.2.3', '>1.2.3'), false); });
check('groups', () => { const r = '^1.0.0 || >=3.0.0 <3.5.0'; assert.deepEqual(['1.5.0', '2.0.0', '3.4.9', '3.5.0'].map(v => fits(v, r)), [true, false, true, false]); });
check('early versions in ranges', () => { assert.equal(fits('1.3.0-beta', '^1.2.3'), false); assert.equal(fits('1.2.3-beta.4', '>=1.2.3-beta.2'), true); assert.equal(fits('1.2.4-beta.4', '>=1.2.3-beta.2'), false); assert.equal(fits('1.0.0-a', '*'), false); assert.equal(fits('1.2.3-beta.1', '>=1.2.3-beta.2'), false); assert.equal(fits('1.2.3', '>=1.2.3-beta.2'), true); });
check('the best', () => { assert.equal(best(['1.0.0', '1.3.0-rc.1', '1.2.0'], '^1.0.0'), '1.2.0'); assert.equal(best(['1.0.0'], '^2.0.0'), null); assert.equal(best([], '*'), null); });
check('badly written', () => { for (const v of ['1.2', 'a.b.c', '1.2.3.4', '', '1.2.3-', 'v1.2.3']) assert.throws(() => compare(v, '1.0.0'), TypeError, v); for (const r of ['', '^', '>>1.0.0', '1.2.x', '|| 1.0.0']) assert.throws(() => fits('1.0.0', r), TypeError, r); });
`,
  },
  {
    id: 'work-order', category: 'build', title: 'What has to be done first',
    ask: 'Please write plan.js for a list of tasks, where a task is { id, needs, minutes } and "needs" is a list of ids that must be finished before (it may be left out). order(tasks) gives the ids in an order in which every task comes after all that it needs; whenever several could come next, the one that stands earlier in the list comes first. schedule(tasks, workers) gives { minutes, tasks } for that many people working at the same time, each on one task at a time. As soon as somebody is free, they take the first task, in the order of the list, whose needs are all finished; when several people are free, the one with the lowest number takes the next one. In the answer, tasks is a list of { id, worker, from, to } in the order in which they were begun, people are counted from 1, and minutes is when all is finished. A task of 0 minutes is finished the moment it begins, and its worker can take another one at that same minute. Both functions throw an Error: "unknown: x" when a task needs x and there is no such task, "twice: x" when an id is there twice, and "circle: a, b" with the ids that cannot be done because they wait for each other or for one of those, in the order of the list. When several of these hold, "twice" comes before "unknown", and that before "circle". The tasks that are handed in must not be changed. There are tests for the beginning in test/plan.test.js.',
    files: {
      'package.json': PKG,
      'test/plan.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { order, schedule } from '../plan.js';

const tasks = [{ id: 'paint', needs: ['wall'], minutes: 30 }, { id: 'wall', minutes: 60 }, { id: 'door', minutes: 20 }];

test('an order that works', () => {
  assert.deepEqual(order(tasks), ['wall', 'paint', 'door']);
});
test('one person alone', () => {
  assert.equal(schedule(tasks, 1).minutes, 110);
});
`,
    },
    checks: `
const { order, schedule } = await load('plan.js');
const t = (id, minutes, ...needs) => ({ id, minutes, needs });
check('the earlier one in the list first', () => { assert.deepEqual(order([t('d', 1, 'a', 'b'), t('c', 1, 'a'), t('b', 1), t('a', 1)]), ['b', 'a', 'd', 'c']); assert.deepEqual(order([]), []); });
check('two people', () => assert.deepEqual(schedule([t('a', 30), t('b', 10), t('c', 10, 'b'), t('d', 5, 'a', 'c')], 2), { minutes: 35, tasks: [{ id: 'a', worker: 1, from: 0, to: 30 }, { id: 'b', worker: 2, from: 0, to: 10 }, { id: 'c', worker: 2, from: 10, to: 20 }, { id: 'd', worker: 1, from: 30, to: 35 }] }));
check('free at the same time', () => assert.deepEqual(schedule([t('a', 10), t('b', 10), t('c', 5, 'b'), t('d', 5)], 2).tasks.slice(2), [{ id: 'c', worker: 1, from: 10, to: 15 }, { id: 'd', worker: 2, from: 10, to: 15 }]));
check('no minutes at all', () => assert.deepEqual(schedule([t('a', 0), t('b', 5, 'a'), t('c', 5)], 1), { minutes: 10, tasks: [{ id: 'a', worker: 1, from: 0, to: 0 }, { id: 'b', worker: 1, from: 0, to: 5 }, { id: 'c', worker: 1, from: 5, to: 10 }] }));
check('nothing to do', () => assert.deepEqual(schedule([], 3), { minutes: 0, tasks: [] }));
check('a circle', () => { const l = [t('ok', 1), t('a', 1, 'b'), t('b', 1, 'a'), t('after', 1, 'a')]; for (const f of [order, x => schedule(x, 2)]) assert.throws(() => f(l), { message: 'circle: a, b, after' }); assert.throws(() => order([t('s', 1, 's')]), { message: 'circle: s' }); });
check('unknown and twice', () => { for (const f of [order, x => schedule(x, 1)]) { assert.throws(() => f([t('a', 1, 'zz')]), { message: 'unknown: zz' }); assert.throws(() => f([t('a', 1, 'zz'), t('a', 1)]), { message: 'twice: a' }); assert.throws(() => f([t('a', 1, 'b'), t('b', 1, 'a'), t('c', 1, 'q')]), { message: 'unknown: q' }); } });
check('nothing is changed', () => { const l = [t('a', 1, 'b'), t('b', 1)], was = JSON.stringify(l); order(l); schedule(l, 2); assert.equal(JSON.stringify(l), was); });
`,
  },
  {
    id: 'seat-map', category: 'build', title: 'Finding seats side by side',
    ask: 'Please write seats.js for a small theatre. A plan is a text with one line for each row, from the front to the back, where "." is a free seat, "x" a taken one and a space an aisle, which separates the seats on its two sides. The lines may have different lengths, and an empty line is a row without seats that counts all the same. Rows are named A, B, C and so on, after Z comes AA, then AB. Seats are counted from 1 in each row, aisles not included. find(plan, count) gives the best "count" seats side by side, such as ["C4", "C5"], or null when there are none. Best is the group whose middle is nearest to the middle of its row, where the middle of a row is the middle of its whole line including the aisles; when several are equally near, the row further to the front, and in the same row the group further to the left. If that many are not free side by side anywhere, find gives null and does not split the group. take(plan, names) gives the plan with these seats taken, and throws an Error "taken: C4" for the first one that is not free, or "no seat: Z9" for the first that does not exist, whichever comes first in the list. free(plan) gives how many seats are free. A count that is not a whole number of at least 1 throws a RangeError. There are tests for the beginning in test/seats.test.js.',
    files: {
      'package.json': PKG,
      'test/seats.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { find, take, free } from '../seats.js';

test('finds seats side by side', () => {
  assert.deepEqual(find('.....\\n.....', 3), ['A2', 'A3', 'A4']);
  assert.equal(find('.x.', 2), null);
});
test('takes seats', () => {
  assert.equal(take('...', ['A2']), '.x.');
  assert.equal(free('.x.\\n..'), 4);
});
`,
    },
    checks: `
const { find, take, free } = await load('seats.js');
check('an aisle separates', () => { assert.equal(find('.. ..', 3), null); assert.deepEqual(find('.. ..', 2), ['A1', 'A2']); assert.deepEqual(find('x. ..', 2), ['A3', 'A4']); });
check('the middle of the whole line', () => { assert.deepEqual(find('.. .....', 1), ['A3']); assert.deepEqual(find('....', 1), ['A2']); });
check('the nearest to the middle, whatever row', () => assert.deepEqual(find('..xxxx\\nxx..xx', 2), ['B3', 'B4']));
check('equally near: the front', () => assert.deepEqual(find('x..x\\nx..x', 2), ['A2', 'A3']));
check('rows of other lengths, and empty ones', () => { assert.deepEqual(find('xx\\n\\n...', 1), ['C2']); assert.equal(find('', 1), null); });
check('after row Z', () => { const p = Array(26).fill('x').concat('x', '.').join('\\n'); assert.deepEqual(find(p, 1), ['AB1']); assert.equal(take(p, ['AB1']).split('\\n')[27], 'x'); });
check('taking', () => { assert.equal(take('.. ..\\n..', ['A3', 'B1']), '.. x.\\nx.'); assert.throws(() => take('.x', ['A1', 'A2']), { message: 'taken: A2' }); assert.throws(() => take('.x', ['A3', 'A2']), { message: 'no seat: A3' }); assert.throws(() => take('..', ['A1', 'A1']), { message: 'taken: A1' }); assert.throws(() => take('..', ['B1']), { message: 'no seat: B1' }); });
check('counts', () => { for (const n of [0, -1, 1.5, '2', NaN]) assert.throws(() => find('...', n), RangeError); assert.equal(free('. x\\n\\n..'), 3); });
`,
  },
];
