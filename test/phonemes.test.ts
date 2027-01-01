// English as sounds, for the voices of Atlas. The list of words here is a small one: the real one comes with the voice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { guess, inWords, Reader, readList, spokenOut } from '../src/core/speech/phonemes.ts';

test('numbers, money, times, units and addresses are put into words', () => {
  const all: [string, string][] = [
    ['It costs $40.50.', 'It costs forty dollars and fifty cents.'], ['$1', 'one dollar'], ['$0.05', 'five cents'], ['£2 million', 'two million pounds'], ['at 3:30 p.m. today', 'at three thirty PM today'], ['at 9:05', 'at nine oh five'], ['See you at 10 a.m.', 'See you at ten AM.'],
    ['in 2027', 'in twenty twenty seven'], ['in 1905', 'in nineteen oh five'], ['the 21st', 'the twenty first'], ['72°F', 'seventy two degrees Fahrenheit'], ['3.5%', 'three point five percent'], ['1,234 people', 'one thousand two hundred thirty four people'], ['24 GB', 'twenty four gigabytes'], ['1 km', 'one kilometer'], ['-5', 'minus five'], ['3-5 days', 'three to five days'],
    ['Go to atlasaicommand.com.', 'Go to atlasaicommand dot com.'], ['https://www.example.org/help/start', 'example dot org slash help slash start'], ['my-site.net', 'my dash site dot net'], ['Dr. Smith vs. Mr. Lee', 'doctor Smith versus mister Lee'], ['007', 'zero zero seven'], ['this & that', 'this  and  that'],
  ];
  for (const [text, said] of all) assert.equal(spokenOut(text), said, text);
  assert.equal(inWords(1_000_001), 'one million one'); assert.equal(inWords(0), 'zero');
});

test('words come from the list, from parts of it, or from their letters, and a long text comes in parts', () => {
  const r = new Reader(readList('apple ˈæ p ə l\natlas ˈæ t l ə s\ncommand k ə m ˈæ n d\na ˈA\ni ˈI\nhelp h ˈɛ l p\nhouse h ˈW s\nbox b ˈɑ k s\nof ʌ v\nbroken line\n'));
  assert.deepEqual(r.read('The apple, the house!'), ['ði ˈæpəl, ðə hˈWs!']); assert.deepEqual(r.read('Atlasaicommand'), ['ˈætləsˌAˌIkəmˌænd']); assert.deepEqual(r.read('helped boxes'), ['hˈɛlpt bˈɑksᵻz']);
  assert.match(r.read('Zorblax')[0], /^zˈ/); assert.ok(guess('xylqz').length > 2); assert.deepEqual(r.read('... !'), []); assert.deepEqual(r.read(''), []);
  const long = r.read('The apple of the house. '.repeat(60)); assert.ok(long.length > 1); assert.ok(long.every(x => x.length <= 400)); assert.equal(long.join(' ').match(/\./g)!.length, 60, 'nothing is left out');
  // Whatever a page or a model writes: it ends, and quickly.
  for (const bad of ['a'.repeat(600), '1'.repeat(600), '$'.repeat(600), '1.'.repeat(300), 'a.b/'.repeat(150), '-'.repeat(600), '1,000,'.repeat(100), 'a-'.repeat(300)]) { const at = Date.now(); r.read(bad); assert.ok(Date.now() - at < 500, bad.slice(0, 9)); }
});
