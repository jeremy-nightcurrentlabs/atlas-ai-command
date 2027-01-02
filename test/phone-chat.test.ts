// The chat and the overview of the phone page (src/ui/member/): what is kept and sent of a conversation, and what must fit together.
// The page is plain JavaScript for a browser, so single functions are taken out of the file and run here.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';

const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const MEMBER = read('src', 'ui', 'member', 'member.js');
/** One function of member.js that needs nothing but what is named in "more". */
function take(name: string, more = ''): (...a: any[]) => any {
  const i = MEMBER.indexOf(`\nfunction ${name}(`); assert.ok(i >= 0, name);
  return new Function(`${more}\n${MEMBER.slice(i, MEMBER.indexOf('\n}', i) + 2)}\nreturn ${name};`)() as (...a: any[]) => any;
}

test('a conversation from the PC goes on in whole pairs, the newest ones, and nothing odd gets in', () => {
  const tidy = take('tidyTurns', 'const MOST_TURNS = 50;'), job = 'a'.repeat(36);
  assert.deepEqual(tidy([{ q: ' One? ', a: 'First' }, { q: '', a: 'more' }, { q: 'Two?', a: 'Second', job }, { q: 'nobody answered', a: '' }]), [{ q: 'One?', a: 'First\n\nmore' }, { q: 'Two?', a: 'Second', job }]);
  for (const bad of [undefined, null, 'x', {}, [null, 5, { q: 1, a: 2 }, { a: 'an answer to nothing' }, { q: 'x' }]]) assert.deepEqual(tidy(bad), []);
  assert.deepEqual(tidy([{ q: 'x', a: 'y', job: '../../switch', end: 'gone', ws: 'z' }]), [{ q: 'x', a: 'y' }]);
  const many = tidy(Array.from({ length: 80 }, (_, i) => ({ q: 'q' + i, a: 'a' }))); assert.equal(many.length, 50); assert.equal(many[49].q, 'q79');
  assert.equal(tidy([{ q: 'x'.repeat(200_000), a: 'y' }])[0].q.length, 100_000);
});

test('earlier chats stand under their day, and are found by their name and by every word in them', () => {
  const day = take('dayOf'), now = new Date(2027, 0, 10, 0, 30).getTime(), at = (d: number, h = 23) => new Date(2027, 0, d, h).getTime();
  assert.deepEqual([at(10, 0), at(9), at(8), at(4), at(3)].map(x => day(x, now)), ['Today', 'Yesterday', 'Last 7 days', 'Last 7 days', 'Older']);
  assert.equal(day(now + 60 * 60_000, now), 'Today'); assert.equal(day(now + 3 * 86_400_000, now), 'Today', 'a clock that was set back');
  const find = take('findIn');
  assert.equal(find(' herb ', 'Herbs for a balcony', 'x'), ''); assert.equal(find('mint', 'Herbs', 'nothing of it'), null);
  const hit = find('MINT', 'Herbs', `${'word '.repeat(50)}the mint needs a pot of its own`); assert.match(hit, /^\u2026.*mint needs a pot/); assert.ok(hit.length < 120);
});

test('a copied chat holds every question, answer and name of a file', () => {
  const text = take('chatText');
  assert.equal(text('Herbs', [{ q: 'Which?\nFor a pot', a: 'Mint' }, { q: '', a: '', files: [{ name: 'a.txt' }] }, { q: 'No answer' }]), 'Herbs\n\n> Which?\n> For a pot\n\nMint\n\n[a.txt]\n\n> No answer\n');
});

test('the app, its start page and the page of the PC have the same colours', () => {
  const tokens = (css: string, light: boolean) => { const all = [...css.matchAll(/:root \{([^}]*)\}/g)][light ? 1 : 0][1]; return new Map([...all.matchAll(/(--[\w-]+): ([^;]+);/g)].map(m => [m[1], m[2]])); };
  const page = read('src', 'ui', 'member', 'member.css'), app = read('mobile', 'app', 'app.css'), kotlin = /if \(night\) "(#\w+)" else "(#\w+)"/.exec(read('mobile', 'android', 'MainActivity.kt'))!, html = read('src', 'ui', 'member', 'index.html');
  for (const light of [false, true]) {
    const mine = tokens(page, light), its = tokens(app, light); assert.ok(its.size > 15);
    for (const [name, value] of its) if (/^#|^rgba/.test(value)) assert.equal(value, mine.get(name), `${name}, ${light ? 'day' : 'night'}`);
    assert.equal(kotlin[light ? 2 : 1], mine.get('--bg'), 'behind the system bars of Android'); assert.ok(html.includes(`content="${mine.get('--bg')}"`));
  }
});

test('the page has every part its code asks for, and nothing that the web views of older phones cannot do', () => {
  const html = read('src', 'ui', 'member', 'index.html'), ids = new Set([...html.matchAll(/ id="([\w-]+)"/g)].map(m => m[1]));
  for (const [, id] of MEMBER.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.has(id), `#${id}`);
  for (const f of ['member.css', 'owner.css', 'pages.css', 'md.css']) assert.doesNotMatch(read('src', 'ui', 'member', f).replaceAll(/\/\*[^]*?\*\//g, ''), /:has\(|\dd?vh\b(?<=dvh)|color-mix|\binset:|inset-inline:|@container/, f);
  for (const f of ['member.js', 'owner.js', 'kit.js']) assert.doesNotMatch(read('src', 'ui', 'member', f), /innerHTML|insertAdjacentHTML|\.at\(|findLast|hasOwn|structuredClone/, f);
});
