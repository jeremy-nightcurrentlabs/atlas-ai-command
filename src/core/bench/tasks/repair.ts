// Something is broken, and the tests that are there do not show all of it.
import type { Task } from '../types.ts';

const PKG = '{\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}\n';

export const REPAIR: Task[] = [
  {
    id: 'opening-hours', category: 'repair', title: 'Opening hours that overlap',
    ask: 'src/hours.js puts the opening hours of a shop together, and it gives wrong answers. Times are minutes since midnight, and a span is [from, to], where the shop is open at "from" and closed again at "to". merge(spans) must give the same hours as few spans as possible, in order: spans that overlap or touch become one. A span that ends where it begins, or earlier, counts for nothing. The list that is handed in must stay as it was, and so must the spans in it. isOpen(spans, minute) says whether the shop is open at that minute, and openMinutes(spans) how many minutes it is open in all, where a minute that is in two spans counts once. Please repair it.',
    files: {
      'package.json': PKG,
      'src/hours.js': `export function merge(spans) {
  const sorted = spans.sort();
  const out = [];
  for (const span of sorted) {
    const last = out[out.length - 1];
    if (last && span[0] < last[1]) last[1] = span[1];
    else out.push(span);
  }
  return out;
}

export function isOpen(spans, minute) {
  return spans.some(([from, to]) => minute >= from && minute <= to);
}

export function openMinutes(spans) {
  return spans.reduce((sum, [from, to]) => sum + to - from, 0);
}
`,
      'test/hours.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { merge, isOpen } from '../src/hours.js';

test('spans that overlap become one', () => {
  assert.deepEqual(merge([[540, 720], [700, 800]]), [[540, 800]]);
});
test('spans that touch become one', () => {
  assert.deepEqual(merge([[540, 720], [720, 800]]), [[540, 800]]);
});
test('open inside a span', () => {
  assert.equal(isOpen([[540, 720]], 600), true);
});
`,
    },
    checks: `
const { merge, isOpen, openMinutes } = await load('src/hours.js');
check('a span inside another', () => assert.deepEqual(merge([[500, 900], [600, 700]]), [[500, 900]]));
check('in the order of the numbers', () => assert.deepEqual(merge([[1000, 1100], [90, 100], [500, 600]]), [[90, 100], [500, 600], [1000, 1100]]));
check('what was handed in stays', () => { const l = [[700, 800], [540, 720]]; merge(l); assert.deepEqual(l, [[700, 800], [540, 720]]); });
check('touching spans', () => assert.deepEqual(merge([[540, 720], [720, 800]]), [[540, 800]]));
check('empty and backward spans', () => assert.deepEqual(merge([[600, 600], [700, 650], [10, 20]]), [[10, 20]]));
check('closed at the end', () => { assert.equal(isOpen([[540, 720]], 720), false); assert.equal(isOpen([[540, 720]], 540), true); });
check('minutes count once', () => assert.equal(openMinutes([[0, 100], [50, 150], [300, 200]]), 150));
`,
  },
  {
    id: 'word-wrap', category: 'repair', title: 'Lines that are too long',
    ask: 'wrap(text, width) in wrap.js breaks a text into lines of at most "width" characters, for a receipt printer, and it does not work well. How it must be: Lines are broken between words, and as many words as fit go on a line, with one space between them, however many spaces there were. No line begins or ends with a space. A word that is longer than the width is cut into pieces of exactly the width, beginning on a line of its own, and the next words go on after its last piece if they fit there. A line break in the text stays a line break, and an empty line stays an empty line. The answer is one text with "\\n" between the lines. An empty text gives an empty text. A width that is not a whole number of at least 1 throws a RangeError. Please repair it.',
    files: {
      'package.json': PKG,
      'wrap.js': `export function wrap(text, width) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line.length + word.length > width) {
      lines.push(line);
      line = '';
    }
    line += word + ' ';
  }
  lines.push(line);
  return lines.join('\\n');
}
`,
      'test/wrap.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { wrap } from '../wrap.js';

test('breaks between words', () => {
  assert.equal(wrap('two coffees and a tea', 11), 'two coffees\\nand a tea');
});
test('a long word is cut', () => {
  assert.equal(wrap('abcdefgh', 3), 'abc\\ndef\\ngh');
});
test('a width of nothing', () => {
  assert.throws(() => wrap('a', 0), RangeError);
});
`,
    },
    checks: `
const { wrap } = await load('wrap.js');
check('fits exactly', () => assert.equal(wrap('aaa bbb ccc', 7), 'aaa bbb\\nccc'));
check('many spaces', () => assert.equal(wrap('  one   two  ', 20), 'one two'));
check('words go on after a cut word', () => assert.equal(wrap('hi abcdefgh to you', 5), 'hi\\nabcde\\nfgh\\nto\\nyou'));
check('words fit behind the last piece', () => assert.equal(wrap('abcdefg to it', 5), 'abcde\\nfg to\\nit'));
check('line breaks stay', () => assert.equal(wrap('one two\\n\\nthree', 5), 'one\\ntwo\\n\\nthree'));
check('nothing', () => assert.equal(wrap('', 5), ''));
check('bad widths', () => { for (const w of [0, -1, 2.5, NaN, '5']) assert.throws(() => wrap('a', w), RangeError); });
check('a word as long as the width', () => assert.equal(wrap('abcde fg', 5), 'abcde\\nfg'));
`,
  },
  {
    id: 'cache-limits', category: 'repair', title: 'A cache that forgets the wrong things',
    ask: 'The cache in src/cache.js keeps at most "max" entries, each for at most "ttl" milliseconds, and it misbehaves. How it must be: new Cache({ max, ttl, now }) takes a function now() that tells the time in milliseconds. set(key, value) keeps a value and starts its time anew, also for a key that was there. get(key) gives the value, or undefined when it is not there or its time is over; an entry is over when exactly ttl milliseconds have passed. When there are more than max entries, the one that was not used for the longest time goes, and both get and set count as use, but has does not. Entries whose time is over go before any other. A value may be undefined, null, 0 or an empty text, and has(key) tells whether it is there. size is the number of entries whose time is not over. delete(key) says true when an entry was there whose time was not over. get does not start the time of an entry anew. Please repair it.',
    files: {
      'package.json': PKG,
      'src/cache.js': `export class Cache {
  constructor({ max, ttl, now = Date.now }) {
    this.max = max;
    this.ttl = ttl;
    this.now = now;
    this.map = new Map();
  }
  get size() {
    return this.map.size;
  }
  has(key) {
    return !!this.get(key);
  }
  get(key) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at > this.ttl) return undefined;
    entry.at = this.now();
    return entry.value;
  }
  set(key, value) {
    this.map.set(key, { value, at: this.now() });
    if (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      this.map.delete(oldest);
    }
  }
  delete(key) {
    return this.map.delete(key);
  }
}
`,
      'test/cache.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { Cache } from '../src/cache.js';

test('keeps and forgets', () => {
  let t = 0;
  const c = new Cache({ max: 2, ttl: 100, now: () => t });
  c.set('a', 1);
  assert.equal(c.get('a'), 1);
  t = 101;
  assert.equal(c.get('a'), undefined);
});
test('what was used lately stays', () => {
  const c = new Cache({ max: 2, ttl: 100, now: () => 0 });
  c.set('a', 1);
  c.set('b', 2);
  c.get('a');
  c.set('c', 3);
  assert.equal(c.get('a'), 1);
  assert.equal(c.get('b'), undefined);
});
`,
    },
    checks: `
const { Cache } = await load('src/cache.js');
const make = (max, ttl) => { const o = { t: 0 }; o.c = new Cache({ max, ttl, now: () => o.t }); return o; };
check('over at exactly ttl', () => { const o = make(3, 100); o.c.set('a', 1); o.t = 99; assert.equal(o.c.get('a'), 1); o.t = 100; assert.equal(o.c.get('a'), undefined); });
check('get does not prolong', () => { const o = make(3, 100); o.c.set('a', 1); o.t = 60; o.c.get('a'); o.t = 110; assert.equal(o.c.get('a'), undefined); });
check('empty values', () => { const { c } = make(9, 100); for (const v of [undefined, null, 0, '']) { c.set('k', v); assert.equal(c.has('k'), true); assert.equal(c.get('k'), v); } assert.equal(c.has('x'), false); });
check('set counts as use', () => { const { c } = make(2, 100); c.set('a', 1); c.set('b', 2); c.set('a', 3); c.set('c', 4); assert.equal(c.get('a'), 3); assert.equal(c.has('b'), false); });
check('has is no use', () => { const { c } = make(2, 100); c.set('a', 1); c.set('b', 2); c.has('a'); c.set('c', 3); assert.equal(c.has('a'), false); assert.equal(c.has('b'), true); });
check('what is over goes first', () => { const o = make(2, 100); o.c.set('old', 1); o.t = 50; o.c.set('b', 2); o.t = 60; o.c.get('old'); o.t = 120; o.c.set('c', 3); assert.equal(o.c.get('b'), 2); assert.equal(o.c.get('c'), 3); });
check('size and delete', () => { const o = make(5, 100); o.c.set('a', 1); o.t = 50; o.c.set('b', 2); o.t = 100; assert.equal(o.c.size, 1); assert.equal(o.c.delete('a'), false); assert.equal(o.c.delete('b'), true); assert.equal(o.c.delete('b'), false); });
`,
  },
  {
    id: 'page-numbers', category: 'repair', title: 'Page numbers under a list',
    ask: 'pager.js works out what stands under a long list, and it is wrong at the edges. pages(total, perPage, current, around = 1) gives a list of page numbers with "..." for a gap: always the first and the last page, the current one, and "around" pages on both sides of it. A gap of a single page shows that page instead of "...". There is always at least page 1, also when total is 0. A current page that is too small or too large counts as the nearest one there is. slice(total, perPage, current) gives { from, to }, the numbers of the first and the last entry on that page, counted from 1, and { from: 0, to: 0 } when there are none. It treats a current page outside the list in the same way. Please repair it.',
    files: {
      'package.json': PKG,
      'pager.js': `export function pages(total, perPage, current, around = 1) {
  const last = Math.round(total / perPage);
  const out = [1];
  if (current - around > 2) out.push('...');
  for (let p = current - around; p <= current + around; p++) {
    if (p > 1 && p < last) out.push(p);
  }
  if (current + around < last) out.push('...');
  out.push(last);
  return out;
}

export function slice(total, perPage, current) {
  return { from: (current - 1) * perPage, to: current * perPage };
}
`,
      'test/pager.test.js': `import test from 'node:test';
import assert from 'node:assert/strict';
import { pages, slice } from '../pager.js';

test('in the middle', () => {
  assert.deepEqual(pages(200, 10, 10), [1, '...', 9, 10, 11, '...', 20]);
});
test('entries of the second page', () => {
  assert.deepEqual(slice(45, 10, 2), { from: 11, to: 20 });
});
`,
    },
    checks: `
const { pages, slice } = await load('pager.js');
check('a last page that is not full', () => assert.deepEqual(pages(41, 10, 1), [1, 2, '...', 5]));
check('a gap of one page', () => { assert.deepEqual(pages(60, 10, 4), [1, 2, 3, 4, 5, 6]); assert.deepEqual(pages(100, 10, 4), [1, 2, 3, 4, 5, '...', 10]); });
check('one page and none', () => { assert.deepEqual(pages(5, 10, 1), [1]); assert.deepEqual(pages(0, 10, 1), [1]); });
check('outside the list', () => { assert.deepEqual(pages(50, 10, 99), [1, '...', 4, 5]); assert.deepEqual(pages(50, 10, -3), [1, 2, '...', 5]); });
check('more around it', () => assert.deepEqual(pages(200, 10, 10, 2), [1, '...', 8, 9, 10, 11, 12, '...', 20]));
check('nothing around it', () => assert.deepEqual(pages(70, 10, 4, 0), [1, '...', 4, '...', 7]));
check('entries', () => { assert.deepEqual(slice(45, 10, 5), { from: 41, to: 45 }); assert.deepEqual(slice(0, 10, 1), { from: 0, to: 0 }); assert.deepEqual(slice(45, 10, 9), { from: 41, to: 45 }); assert.deepEqual(slice(45, 10, 0), { from: 1, to: 10 }); });
`,
  },
];
