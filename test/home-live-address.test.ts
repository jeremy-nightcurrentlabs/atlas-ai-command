// Web addresses that were said aloud. The words on the left are what the real speech to text wrote for spoken addresses, or what it is likely to write.
import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error a page of the screens, without types
import { addressIn, apart, hangs, which } from '../src/ui/home-live-address.js';

test('an address that is clear is put in place without a question', () => {
  for (const [said, put] of [
    ['Go to youtube.com.', 'Go to youtube.com.'], ['Look at www.hackernews.com.', 'Look at hackernews.com.'], ['Go to atlas AI command dot com', 'Go to atlasaicommand.com'], ['Open npmjs.com slash package slash express.', 'Open npmjs.com/package/express'],
    ['Can you open github.com slash sam slash notes.', 'Can you open github.com/sam/notes'], ['What does openai.com say about prices?', 'What does openai.com say about prices?'], ['Check the site my-garden.net.', 'Check the site my-garden.net.'], ['Go to https://docs.python.org/3/library.', 'Go to docs.python.org/3/library'], ['Is bbc.co.uk up?', 'Is bbc.co.uk up?'], ['Um can you open uh npr.org?', 'Um can you open uh npr.org?'],
  ]) { const a = addressIn(said); assert.ok(a?.sure, said); assert.equal(a.put(a.options[0]), put); }
});

test('one that was heard in pieces, spelled or misheard gives all that may be meant', () => {
  for (const [said, first, ...others] of [
    ["Open the webpage Maya'sGardenshop.net slash roses.", 'mayasgardenshop.net/roses'], ['Open atlas a iassistant.com slash guides.', 'aiassistant.com/guides', 'atlasaiassistant.com/guides'], ['Open atlas at iassistant.com', 'atlasaiassistant.com', 'iassistant.com'], ['Go to atlasaikommand.com.', 'atlasaicommand.com', 'atlasaikommand.com'], ['Go to atlasar i command.com', 'atlasaicommand.com'],
    ["It's spelled a T-L-A-S-RICOMM A N D.com.", 'atlasaicommand.com'], ['What does openerI.com say about prices?', 'openai.com', 'openeri.com'], ["No that's the wrong site. It's a iAtlasAssistant.com.", 'aiatlasassistant.com'], ['Know M as in Mary, awa.org.', 'mawa.org'], ['Go to a-i-a-t-l-a-s-assistant.com', 'aiatlasassistant.com', 'a-i-a-t-l-a-s-assistant.com'], ['Open my shop.net please', 'myshop.net', 'shop.net'],
  ]) { const a = addressIn(said); assert.ok(a && !a.sure, said); assert.equal(a.options[0], first, said); for (const x of others) assert.ok(a.options.includes(x), `${said}: ${x}`); assert.ok(a.options.length <= 4); }
  // One that was used before is known.
  assert.equal(addressIn('Go to maya bakes bread dot com', { known: ['mayabakesbread.com'] }).sure, true);
});

test('a correction takes the ending of the address before', () => {
  const now = (t: string) => addressIn(t, { last: 'iassistant.com' });
  assert.deepEqual(now("No, it's spelled a i atlas assistant").options, ['aiatlasassistant.com']); assert.equal(now('A I A T L A S').options[0], 'aiatlas.com'); assert.equal(now("No, it's A-I-A-T-L-A-S").options[0], 'aiatlas.com'); assert.equal(now('No, I meant hacker news').options[0], 'hackernews.com');
  for (const t of ["No, it's fine.", "It's Tuesday", "that's the wrong site", 'Plan B is better', 'Remind me to call Maya']) assert.equal(now(t), null, t); assert.equal(addressIn("No, it's spelled a i atlas assistant"), null, 'nothing to correct');
});

test('files, numbers and mail are no web addresses', () => {
  for (const t of ['open index.html and app.js', 'It is 3.5. The U.S. won', 'email sam at example.com', 'sam@example.com', 'Read notes.md', 'run test.py', '', 'e.g. this', 'a.b.c']) assert.equal(addressIn(t), null, t);
  for (const t of ['a '.repeat(20_000), 'a.'.repeat(20_000), 'x/'.repeat(20_000), ' slash'.repeat(9000), '-'.repeat(40_000), 'a-b'.repeat(15_000), `${'a '.repeat(5000)}.com`]) { const at = Date.now(); addressIn(t, { last: 'x.com' }); hangs(t); which(t, 3); assert.ok(Date.now() - at < 800, `${t.slice(0, 9)} ${Date.now() - at}`); }
});

test('which of them: the answer may be a place, a yes or a no', () => {
  for (const [t, n] of [['the first one', 0], ['One.', 0], ['number two', 1], ['The second.', 1], ['the last one', 2], ['Yes.', 0], ["Yes, that's right.", 0], ['No.', 'no'], ['None of those.', 'no'], ['the fourth', 'no'], ['What time is it?', null], ['Yes, and tell me the price', null]] as const) assert.equal(which(t, 3), n, t);
  assert.equal(apart('atlas', 'atlass'), 1); assert.equal(apart('', 'abc'), 3);
});

test('words that stop in the middle are waited for', () => {
  for (const t of ['I want to, um', 'I want to, uh.', 'go to a t l', 'T-L-A-', 'open the', 'Remind me to', 'bread, milk,', 'Well...', 'A, T, L.']) assert.equal(hangs(t), true, t);
  for (const t of ['Yes.', 'plan B', 'What is it for?', 'Open aiatlas.com', 'It is mine.', '']) assert.equal(hangs(t), false, t);
});
