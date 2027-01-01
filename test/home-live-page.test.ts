// A live conversation as the page sees it, without a screen: when somebody has finished, what is an interruption and what an echo, answers
// that come too late, and a core that says no. The microphone, the voice and the core are stand-ins here; sound is only how loud it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { Pulse, raised } from '../src/ui/home-voice-say.js';
// @ts-expect-error a page of the screens, without types
import { bare, isEcho, isHalt, isNod, isWhole, needs, Talk, upTo } from '../src/ui/home-live-turns.js';

const STEP = 50, ROOM = 0.004, VOICE = 0.15;
/** A conversation with a stand-in for everything around it. Everything it wants done is kept in `did`. */
function make(more = {}) {
  const did: any[] = [], at = { seq: 0, share: 0 }, talk = new Talk((x: any) => did.push(x), () => (at.seq ? at : null), more); let n = 0;
  const me = {
    talk, did, at, of: (what: string) => did.filter(x => x.do === what), last: (what: string) => did.findLast(x => x.do === what),
    /** So many milliseconds at one loudness. Every piece of sound has a number, to see that none is lost. */
    sound(level: number, ms: number) { for (let t = 0; t < ms; t += STEP) talk.feed(level, STEP, ++n); return me; }, quiet: (ms: number) => me.sound(ROOM, ms), speak: (ms: number, level = VOICE) => me.sound(level, ms), pieces: () => n,
    words(text: string) { const x = me.last('hear'); assert.ok(x, 'nothing is being written down'); talk.heard(x.id, text); return me; },
    /** Says a whole thing, and waits until it counts as said. */
    all(text: string) { me.speak(900).quiet(550).words(text).quiet(1100); return me; },
    /** Atlas is asked something and begins to answer in these pieces; the first one is being said. */
    answer(turn: string, ...texts: string[]) { me.all('What is on this week?'); talk.sent(turn); for (const [i, text] of texts.entries()) talk.event({ turn, n: i, text }); const seq = me.last('say').seq - texts.length + 1; talk.begins(seq); at.seq = seq; at.share = 0; return seq; },
  };
  me.quiet(1500); return me;
}
const DENTIST = 'The dentist is on Thursday at half past three, and it costs about forty dollars.';

test('one turn: written down at the first pause, sent when it is really over, with the first sound of it', () => {
  const m = make(), before = m.pieces(); m.speak(1200); assert.equal(m.talk.phase, 'hear'); m.quiet(450); assert.equal(m.of('hear').length, 0); m.quiet(50); const h = m.last('hear'); assert.ok(h);
  assert.equal(h.chunks[0], before - 9, 'half a second from before it was noticed'); assert.equal(h.chunks.at(-1), m.pieces()); assert.equal(h.ms, 500 + 1200 + 500);
  m.words('What is on this week?'); assert.equal(m.of('send').length, 0, 'a breath more'); m.quiet(350); assert.equal(m.of('send').length, 0); m.quiet(50); assert.deepEqual(m.of('send'), [{ do: 'send', words: 'What is on this week?' }]); assert.equal(m.talk.phase, 'think');
  // Without the end of a sentence Atlas waits for longer, and three dots are no end.
  for (const [text, wait] of [['Call Maya on Friday', 1700], ['Remind me to', 3200], ['Well, I...', 3200], ['and then…', 3200], ['Go to A-T-L-A-S', 3200], ['I want, um', 3200]] as const) for (const [patience, by] of [['normal', 1], ['quick', 0.7], ['patient', 1.8]] as const) { const o = make({ patience: () => patience }).speak(800).quiet(500).words(text).quiet(Math.ceil((wait * by - 550) / 50) * 50); assert.equal(o.of('send').length, 0, text); o.quiet(100); assert.equal(o.last('send').words, text); }
  // Slow to be written down: it is sent the moment the words are there.
  const s = make().speak(800).quiet(4000); assert.equal(s.talk.phase, 'write'); assert.equal(s.of('hear').length, 1); s.words('Hello there.'); assert.equal(s.last('send').words, 'Hello there.');
});

test('talking on after a pause makes it one turn, and nothing of the sound is lost', () => {
  const m = make().speak(800).quiet(600), first = m.last('hear'); m.speak(700); assert.deepEqual(m.last('drop'), { do: 'drop', id: first.id });
  m.talk.heard(first.id, 'Remind me to call.'); assert.equal(m.of('send').length, 0, 'an answer that comes too late'); m.quiet(500); const h = m.last('hear'); assert.notEqual(h.id, first.id);
  assert.equal(h.chunks[0], first.chunks[0]); assert.equal(h.chunks.length, h.chunks.at(-1) - h.chunks[0] + 1, 'without a gap'); m.words('Remind me to call Maya tomorrow.').quiet(400); assert.deepEqual(m.of('send').map(x => x.words), ['Remind me to call Maya tomorrow.']);
  // The words were there already when the person went on.
  const o = make().speak(800).quiet(550).words('I want to go').speak(600).quiet(550).words('I want to go to Austin.').quiet(400); assert.deepEqual(o.of('send').map(x => x.words), ['I want to go to Austin.']);
});

test('clicks, coughs, a noisy room and silence are not speech', () => {
  const m = make(); for (let i = 0; i < 5; i++) m.speak(100, 0.5).quiet(700); assert.equal(m.of('hear').length, 0); assert.equal(m.talk.phase, 'listen');
  m.speak(300, 0.4).quiet(600).words('').quiet(2000); assert.equal(m.of('hear').length, 1); assert.equal(m.of('send').length, 0, 'a cough has no words'); assert.equal(m.talk.phase, 'listen'); m.all('Good morning.'); assert.equal(m.of('send').length, 1);
  const fan = make().sound(0.02, 9000); assert.equal(fan.of('send').length, 0); fan.did.length = 0; fan.speak(900).sound(0.02, 600); assert.equal(fan.of('hear').length, 1, 'talking next to a fan');
});

test('a turn is at most a minute, and a longer one goes on in the next recording', () => {
  const m = make().speak(70_000), h = m.last('hear'); assert.ok(h.ms <= 60_000 && h.ms > 55_000, String(h.ms)); assert.equal(m.of('hear').length, 1); m.words('This is the first half,'); assert.equal(m.of('send').length, 0, 'the person is still talking');
  m.quiet(500); const b = m.last('hear'); assert.notEqual(b.id, h.id); assert.equal(b.chunks[0], h.chunks.at(-1) + 1, 'nothing between the two is lost'); m.words('and this is the second.').quiet(400); assert.deepEqual(m.of('send').map(x => x.words), ['This is the first half, and this is the second.']);
  // Over exactly at the end of the minute.
  const o = make().speak(59_100).quiet(200); o.last('hear'); o.quiet(1000); o.words('All of it.'); if (!o.of('send').length) o.quiet(1600); assert.deepEqual(o.of('send').map(x => x.words), ['All of it.']);
});

test('the pieces of an answer are said in order, and the microphone listens again at the end', () => {
  const m = make(), first = m.answer('t1', DENTIST, 'Shall I remind you?'); assert.equal(m.talk.phase, 'talk'); assert.deepEqual(m.of('say').map(x => x.text), [DENTIST, 'Shall I remind you?']); m.talk.ends(first); assert.equal(m.talk.phase, 'talk', 'between two pieces nothing flickers'); m.talk.begins(first + 1);
  m.talk.event({ turn: 't1', done: true }); assert.equal(m.talk.busy, true); m.talk.ends(first + 1); assert.equal(m.talk.busy, false); assert.equal(m.talk.phase, 'listen');
  // Of an answer that is over, or of another window, nothing is said.
  const before = m.of('say').length; m.talk.event({ turn: 't1', text: 'Late.' }); m.talk.event({ turn: 'other', text: 'Not ours.' }); m.talk.event(null); assert.equal(m.of('say').length, before);
  // The first pieces can be faster than the answer to the request itself.
  m.quiet(400).all('And on Friday?'); m.talk.event({ turn: 't2', n: 0, text: 'On Friday you are free.' }); m.talk.event({ turn: 't1', text: 'Old.' }); assert.equal(m.of('say').length, before); m.talk.sent('t2'); assert.equal(m.last('say').text, 'On Friday you are free.');
  // The model starts over: what was not begun is forgotten.
  m.talk.begins(m.last('say').seq); m.talk.event({ turn: 't2', text: 'I think' }); const gone = m.last('say').seq; m.talk.event({ turn: 't2', reset: true }); assert.deepEqual(m.last('forget'), { do: 'forget', seqs: [gone] }); m.talk.event({ turn: 't2', text: 'The shop opens at nine.' }); assert.equal(m.last('say').text, 'The shop opens at nine.');
});

test('an answer without words for the ear, and a long wait, are told', () => {
  const m = make().all('Draw me a house.'); m.talk.sent('t1'); m.talk.event({ turn: 't1', working: true }); assert.deepEqual([m.last('say').text, m.last('say').note], ['One moment.', true]); m.talk.ends(m.last('say').seq); m.talk.event({ turn: 't1', done: true }); assert.match(m.talk.trouble, /on the screen/); assert.equal(m.talk.phase, 'listen');
  m.all('And again.'); m.talk.sent('t2'); m.talk.event({ turn: 't2', done: true, bad: true }); assert.match(m.talk.trouble, /did not work/); m.speak(500); assert.equal(m.talk.trouble, '');
  // An older core has no live answers: the conversation does not hang.
  const o = make().all('Hello there.'); o.talk.sent(''); assert.equal(o.talk.phase, 'listen');
});

test('talking over Atlas makes it quiet at once, and it is told how far it got', () => {
  const m = make(); m.answer('t1', DENTIST, 'Shall I remind you?'); m.at.share = 0.5; m.speak(250); assert.equal(m.of('hold').length, 0); m.speak(50); assert.equal(m.of('hold').length, 1, 'after three tenths of a second'); assert.equal(m.of('stop').length, 0, 'but it is not decided yet');
  m.speak(900).quiet(550).words('No, I mean the vet.').quiet(400); assert.deepEqual(m.did.slice(-3), [{ do: 'quiet' }, { do: 'stop', turn: 't1', heard: 'The dentist is on Thursday at half past' }, { do: 'send', words: 'No, I mean the vet.' }]);
  const n = m.of('say').length; m.talk.event({ turn: 't1', text: 'And it is late.' }); m.talk.event({ turn: 't1', done: true, stopped: true }); m.talk.sent('t2'); m.talk.event({ turn: 't1', text: 'And later.' }); assert.equal(m.of('say').length, n, 'nothing more of the old answer'); m.talk.event({ turn: 't2', text: 'The vet is on Monday.' }); assert.equal(m.last('say').text, 'The vet is on Monday.');
  // It was written to its end, and only its voice is still going.
  const o = make(); const s = o.answer('t1', DENTIST, 'Shall I remind you?'); o.talk.event({ turn: 't1', done: true }); o.talk.ends(s); o.talk.begins(s + 1); o.at.seq = s + 1; o.at.share = 0.5; o.speak(700).quiet(550).words('Yes, please do that.').quiet(400); assert.deepEqual(o.last('stop'), { do: 'stop', turn: 't1', heard: `${DENTIST} Shall I` });
});

test('an echo, a cough and a "mhm" do not take the word from Atlas', () => {
  for (const words of ['on Thursday at half past', 'Thursday at half', '', 'Mhm.', 'Uh-huh', 'Yeah.', 'okay, okay', 'Ja, genau.']) {
    const m = make(); m.answer('t1', DENTIST); m.at.share = 0.5; m.speak(500).quiet(500); assert.equal(m.of('hold').length, 1); m.words(words); assert.equal(m.of('carry').length, 1, words || 'nothing'); assert.equal(m.of('stop').length + m.of('send').length, 1, 'only the question itself'); assert.equal(m.talk.phase, 'talk'); m.quiet(2000); assert.equal(m.of('send').length, 1);
  }
  // It was an echo, so the next one of the same loudness does not even make it stop. Somebody louder does.
  const m = make(); m.answer('t1', DENTIST); m.at.share = 0.5; m.speak(500, 0.06).quiet(500).words('Thursday at half past').quiet(500).speak(2000, 0.07); assert.equal(m.of('hold').length, 1); m.quiet(600).speak(500, 0.3); assert.equal(m.of('hold').length, 2);
  // Quiet things that are left of its own voice are below the bar from the start.
  const q = make(); q.answer('t1', DENTIST); q.speak(3000, 0.025); assert.equal(q.of('hold').length, 0);
  // The same words as a question, or in the middle of something else, are not an echo.
  for (const words of ['Thursday at half past?', 'No, on Thursday I am in Dallas with Leo.']) { const o = make(); o.answer('t1', DENTIST); o.at.share = 0.5; o.speak(700).quiet(500).words(words).quiet(1100); assert.equal(o.of('send').length, 2, words); }
  // When Atlas is not talking, a "yes" is an answer like any other.
  assert.equal(make().all('Yes.').last('send').words, 'Yes.');
});

test('a short answer at the end of a question counts, also over the last word of it', () => {
  const ASK = 'Would you like tea or coffee?', m = make(); let seq = m.answer('t1', ASK); m.talk.event({ turn: 't1', done: true }); m.at.share = 0.7; m.speak(400).quiet(600).words('Coffee.').quiet(400); assert.equal(m.last('send').words, 'Coffee.'); m.talk.sent('t2');
  m.talk.event({ turn: 't2', text: 'Shall I order it?' }); m.talk.event({ turn: 't2', done: true }); seq = m.last('say').seq; m.talk.begins(seq); m.at.seq = seq; m.speak(400).quiet(600).words('Yes.').quiet(400); assert.equal(m.last('send').words, 'Yes.');
  // More of the answer is to come: then it is only a nod. And its own last words are still an echo.
  const o = make(); o.answer('t1', ASK); o.speak(400).quiet(600).words('Yes.').quiet(400); assert.equal(o.of('send').length, 1); const e = make(); e.answer('t1', ASK); e.talk.event({ turn: 't1', done: true }); e.at.share = 1; e.speak(400).quiet(600).words('tea or coffee').quiet(1000); assert.equal(e.of('send').length, 1);
});

test('an answer that somebody else stopped is quiet at once, and what is kept of a new start is said', () => {
  const m = make(); m.answer('t1', DENTIST, 'More.', 'And more.'); m.talk.event({ turn: 't1', done: true, stopped: true }); assert.equal(m.of('quiet').length > 0, true); assert.equal(m.talk.busy, false); assert.equal(m.last('stop').turn, 't1');
  const o = make().all('Hello?'); o.talk.sent('t1'); for (const [n, text] of ['One.', 'Two.', 'Three.'].entries()) o.talk.event({ turn: 't1', n, text }); const seqs = o.of('say').map(x => x.seq); o.talk.begins(seqs[0]); o.talk.event({ turn: 't1', reset: true, from: 2 }); assert.deepEqual(o.last('forget').seqs, [seqs[2]]);
  // "Never mind" also takes back what waited to be sent.
  const w = make().all('What is the weather?').all('No, tomorrow.').all('Never mind.'); w.talk.sent('t1'); assert.equal(w.of('send').length, 1);
});

test('"stop", "be quiet" and "never mind" only stop it', () => {
  for (const words of ['Stop.', 'Stop, stop!', 'Be quiet.', 'Okay, never mind.', 'Sei still!', 'Ça suffit.', 'Хватит.', 'やめて。']) { const m = make(); m.answer('t1', DENTIST); m.at.share = 1; m.speak(400).quiet(500).words(words); assert.equal(m.of('stop').length, 1, words); assert.equal(m.of('send').length, 1, words); assert.equal(m.talk.phase, 'listen'); m.quiet(400).all('Hello again.'); assert.equal(m.of('send').length, 2); }
  // While it thinks, too. "Never mind" as the answer to a question of Atlas is an answer.
  const m = make().all('Tell me a story.'); m.talk.sent('t1'); m.quiet(500).speak(400).quiet(500).words('Never mind.'); assert.deepEqual(m.last('stop'), { do: 'stop', turn: 't1', heard: '' }); assert.equal(m.of('send').length, 1); m.quiet(400).all('Stop.'); assert.equal(m.of('send').length, 1);
  const o = make(), s = o.answer('t1', 'Shall I set a reminder?'); o.talk.event({ turn: 't1', done: true }); o.talk.ends(s); o.at.seq = 0; o.quiet(400).all('Never mind.'); assert.equal(o.last('send').words, 'Never mind.');
  for (const w of ['Stop the music in the kitchen.', 'The bus stop', 'Wait, what about Leo?', '', 'please']) assert.equal(isHalt(w), false, w); for (const w of ['Yeah, but not today.', 'No', 'Right, and then?', '']) assert.equal(isNod(w), false, w);
});

test('words while Atlas thinks become the next turn, even before the core has answered', () => {
  const m = make().all('What is the weather?'); m.talk.sent('t1'); m.quiet(400).speak(600); assert.equal(m.of('hold').length, 1, 'it does not begin to talk now'); m.talk.event({ turn: 't1', text: 'It is sunny.' }); assert.equal(m.talk.phase, 'hear');
  m.quiet(550).words('In Waco, I mean.').quiet(400); assert.deepEqual(m.last('stop'), { do: 'stop', turn: 't1', heard: '' }); assert.equal(m.last('send').words, 'In Waco, I mean.');
  // The request is still on its way.
  const o = make().all('What is the weather?'); o.quiet(400).speak(600).quiet(550).words('In Waco.').quiet(400).speak(600).quiet(550).words('And in Dallas.').quiet(400); assert.equal(o.of('send').length, 1); o.talk.sent('t1'); assert.deepEqual(o.did.slice(-2), [{ do: 'stop', turn: 't1', heard: '' }, { do: 'send', words: 'In Waco. And in Dallas.' }]); o.talk.sent('t2'); o.talk.event({ turn: 't2', text: 'Both are sunny.' }); assert.equal(o.last('say').text, 'Both are sunny.');
});

test('the button "Interrupt" and the button for the microphone', () => {
  const m = make(); m.answer('t1', DENTIST); m.at.share = 0.3; m.talk.interrupt(); assert.deepEqual(m.last('stop'), { do: 'stop', turn: 't1', heard: 'The dentist is on' }); assert.equal(m.talk.phase, 'listen'); m.talk.interrupt(); assert.equal(m.of('stop').length, 1);
  const o = make(); o.answer('t1', DENTIST); o.speak(400); assert.equal(o.of('hold').length, 1); o.talk.mute(true); assert.equal(o.of('carry').length, 1, 'it goes on talking'); o.speak(3000); assert.equal(o.of('hear').length, 1); assert.equal(o.talk.phase, 'talk'); o.talk.mute(false); o.speak(400); assert.equal(o.of('hold').length, 2);
  const s = make(); s.all('One.'); s.talk.interrupt(); s.talk.sent('t1'); assert.deepEqual(s.last('stop'), { do: 'stop', turn: 't1', heard: '' }); assert.equal(s.talk.phase, 'listen');
});

test('a question on the screen is never answered by voice', () => {
  const m = make().all('Turn off the heating.'); m.talk.sent('t1'); m.speak(300); m.talk.event({ turn: 't1', asks: true }); m.talk.asks(false); assert.equal(m.talk.phase, 'asks', 'the picture of the core may be a little older'); m.talk.asks(true); m.talk.asks(true);
  assert.deepEqual(m.of('say').map(x => [x.text, x.note]), [['I need your answer on the screen.', true]]); const heard = m.of('hear').length; m.speak(2000).quiet(2000).speak(500).quiet(1000); assert.equal(m.of('hear').length, heard, 'nobody listens'); assert.equal(m.of('send').length, 1);
  m.talk.ends(m.last('say').seq); m.talk.asks(false); assert.equal(m.talk.phase, 'think'); m.talk.event({ turn: 't1', text: 'It is off.' }); assert.equal(m.last('say').text, 'It is off.');
  // One from before: the core refuses the words, and they are not kept for later.
  const o = make().all('Yes, do it.'); o.talk.sendFailed({ status: 409, message: 'buttons', asks: true }); assert.equal(o.talk.phase, 'asks'); assert.equal(o.of('end').length, 0); assert.equal(o.of('keep').length, 0); o.talk.ends(o.last('say').seq); o.talk.asks(false); assert.equal(o.talk.phase, 'listen'); o.quiet(3000); assert.equal(o.of('send').length, 1);
  // The words of the question alone, and no question ever comes: it does not stay deaf.
  const q = make().all('Hello.'); q.talk.sent('t1'); q.talk.event({ turn: 't1', asks: true }); q.quiet(3100); assert.notEqual(q.talk.phase, 'asks');
});

test('a core that is busy, slow, on hold or gone', () => {
  // Somebody else is writing down speech: again, until it is free. Nothing is lost.
  const m = make().speak(800).quiet(500); const first = m.last('hear'); for (let i = 0; i < 6; i++) { m.talk.hearFailed(m.last('hear').id, { status: 429 }); m.quiet(350); } assert.equal(m.of('hear').length, 7); assert.deepEqual(m.last('hear').chunks.slice(0, first.chunks.length), first.chunks); m.words('Here I am.'); assert.equal(m.last('send').words, 'Here I am.');
  // Three times, then it is said, and the conversation goes on.
  const o = make().speak(800).quiet(500); for (let i = 0; i < 3; i++) { o.talk.hearFailed(o.last('hear').id, { status: 503, message: 'This PC is busy.' }); o.quiet(1700); } assert.equal(o.of('hear').length, 3); assert.equal(o.talk.trouble, 'This PC is busy.'); assert.equal(o.talk.phase, 'listen'); o.all('Again.'); assert.equal(o.last('send').words, 'Again.');
  o.talk.sendFailed({ status: 503, message: 'The chat is not ready yet.' }); assert.deepEqual(o.last('keep'), { do: 'keep', words: 'Again.' }); assert.equal(o.talk.trouble, 'The chat is not ready yet.'); assert.equal(o.talk.phase, 'listen'); o.all('For the PIN.'); o.talk.sendFailed({ status: 423, cancelled: true }); assert.equal(o.of('keep').length, 1);
  // While Atlas was talking: it carries on, instead of being quiet for ever.
  const c = make(); c.answer('t1', DENTIST); c.speak(500).quiet(500); for (let i = 0; i < 3; i++) { c.talk.hearFailed(c.last('hear').id, { status: 502 }); c.quiet(1700); } assert.equal(c.of('carry').length, 1);
  for (const status of [409, 401]) { const h = make().speak(800).quiet(500); h.talk.hearFailed(h.last('hear').id, { status, message: 'Atlas is on hold.' }); assert.deepEqual(h.last('end'), { do: 'end', why: 'refused', message: 'Atlas is on hold.' }); assert.equal(h.talk.phase, 'off'); }
  const s = make().all('Hello.'); s.talk.sendFailed({ status: 409, message: 'On hold.' }); assert.equal(s.last('keep').words, 'Hello.'); assert.equal(s.last('end').why, 'refused');
  const l = make(); l.answer('t1', DENTIST); l.talk.lost(); assert.equal(l.last('end').why, 'lost'); const n = l.did.length; l.speak(2000).quiet(2000); l.talk.event({ turn: 't1', text: 'x' }); l.talk.ends(1); l.talk.sent('t9'); l.talk.asks(true); l.talk.heard(1, 'x'); l.talk.end(); assert.equal(l.did.length, n, 'after the end nothing happens');
});

test('the microphone is not left open', () => {
  const m = make(); m.quiet(597_000); assert.equal(m.of('end').length, 0); m.quiet(2000); assert.equal(m.last('end').why, 'silence');
  const o = make(); o.quiet(170_000).all('Hello.'); o.talk.sent('t1'); o.quiet(200_000); assert.equal(o.of('end').length, 0, 'a long piece of work is waited for'); o.talk.event({ turn: 't1', text: 'Done.' }); o.talk.begins(o.last('say').seq); o.quiet(500_000); assert.equal(o.of('end').length, 0); o.quiet(120_000); assert.equal(o.last('end').why, 'silence', 'but not for ever');
  const a = make(); a.talk.asks(true); a.quiet(601_000); assert.equal(a.last('end').why, 'silence'); const u = make(); u.talk.mute(true); u.quiet(601_000); assert.equal(u.last('end').why, 'silence');
});

test('words: their beginning, their end, and what is an echo', () => {
  assert.equal(upTo('One two three four', 0.5), 'One two'); assert.equal(upTo('One two three four', 1), 'One two three four'); assert.equal(upTo('One two', 0), ''); assert.equal(upTo('今日は晴れです', 0.5), '今日は'); assert.ok(DENTIST.startsWith(upTo(DENTIST, 0.77)));
  for (const t of ['Yes.', 'Really?', 'He said "no."', '元気ですか。', 'Go!']) assert.ok(isWhole(t), t); for (const t of ['and', 'well...', 'so…', 'one,', '']) assert.ok(!isWhole(t), t);
  assert.ok(isEcho('thursdays at half passed', 'dentist is on Thursday at half past three')); assert.ok(!isEcho('What about the vet', 'dentist is on Thursday at half past three')); assert.ok(!isEcho('x', '')); assert.deepEqual(bare("Don't STOP, 今日!"), ['dont', 'stop', '今', '日']);
  const t = Date.now(); for (const x of ['a '.repeat(20_000), '.'.repeat(40_000), '"'.repeat(40_000), 'stop '.repeat(8000)]) { isWhole(x); isHalt(x); isNod(x); isEcho(x, x.slice(0, 200)); upTo(x, 0.5); } assert.ok(Date.now() - t < 1500);
});

test('what is offered when something is missing', () => {
  const own = { possible: true, installed: false, bytes: 466, doing: '', problem: '' }, talker = { possible: true, installed: false, bytes: 123, doing: '', problem: '', languages: ['en', 'de'] }, some = { id: 'atlas' };
  const all = (v: any, o = {}) => { const n = needs(v, o); return [n.hear, n.speak, n.never]; };
  assert.deepEqual(all({ listener: null, own, talker }), [466, 123, false]); assert.deepEqual(all({ listener: some, own, talker }), [0, 123, false]); assert.deepEqual(all({ listener: some, own, talker: { ...talker, installed: true } }), [0, 0, false]); assert.deepEqual(all({ listener: null, own: { possible: false }, talker }), [0, 123, true]);
  // The voice of Atlas does not speak this language, and the computer has one: nothing is downloaded for nothing. A core without a voice of its own.
  assert.deepEqual(all({ listener: some, own, talker }, { lang: 'he-IL', ownVoice: true }), [0, 0, false]); assert.deepEqual(all({ listener: some, own, talker }, { lang: 'he-IL' }), [0, 123, false]); assert.deepEqual(all({ listener: some, own }), [0, 0, false]); assert.deepEqual(all(null), [0, 0, true]);
  assert.equal(needs({ listener: null, own: { ...own, doing: 'download' }, talker }).doing, true); assert.equal(needs({ listener: some, own: { ...own, doing: 'download' }, talker }).doing, false); assert.equal(needs({ listener: some, own, talker: { ...talker, problem: 'No room.' } }).problem, 'No room.');
});

test('the page asks for nothing outside, and never uses the speech recognition of the browser', () => {
  for (const f of ['home-live.js', 'home-live-turns.js', 'home-live-voice.js', 'home-voice.js']) { const t = fs.readFileSync(path.join(ROOT, 'src/ui', f), 'utf8'); assert.ok(!/https?:|SpeechRecognition\b|innerHTML|insertAdjacentHTML/.test(t), f); for (const [, p] of t.matchAll(/(?:fetch|api)\('([^']+)'/g)) assert.match(p, /^\/(?:api\/|licences\/supertonic-3\.txt$)/); }
  assert.match(fs.readFileSync(path.join(ROOT, 'src/ui/home-voice.js'), 'utf8'), /echoCancellation: clean, noiseSuppression: clean, autoGainControl: true/);
});

test('work in the Workspace goes on while the person talks: more words are added to it, and only "stop" ends it', () => {
  const m = make({ work: true }).all('Make the title blue.'); m.talk.sent('t1'); m.talk.event({ turn: 't1', working: true }); assert.equal(m.last('say').text, 'I am on it.'); m.talk.begins(m.last('say').seq); m.talk.ends(m.last('say').seq);
  m.quiet(1_500_000); assert.equal(m.of('end').length, 0, 'long work is waited for');
  m.all('And make it bigger too.'); assert.deepEqual(m.last('add'), { do: 'add', words: 'And make it bigger too.' }); assert.equal(m.of('stop').length, 0); assert.equal(m.of('send').length, 1); m.talk.added(); assert.equal(m.last('say').text, 'I take that along.');
  m.all('Okay.'); assert.equal(m.of('add').length, 1, 'somebody only says that they listen');
  // It was over at that moment: then it is the next request.
  m.talk.event({ turn: 't1', text: 'The title is blue now.' }); m.talk.event({ turn: 't1', done: true }); m.talk.addFailed('And the footer.'); assert.equal(m.last('send').words, 'And the footer.'); m.talk.sent('t2');
  m.all('Stop.'); assert.deepEqual(m.last('stop'), { do: 'stop', turn: 't2', heard: '', tell: true });
  // Nothing of this conversation runs: what does run there is stopped by the page.
  m.all('Stop.'); assert.equal(m.of('halt').length, 1); assert.equal(m.of('send').length, 2);
  // The answer is being said and the work is over: talking over it is only the next request.
  const o = make({ work: true }); o.answer('t1', DENTIST); o.talk.event({ turn: 't1', done: true }); o.at.share = 0.3; o.all('What about the other file?'); assert.equal(o.of('add').length, 0); assert.equal(o.last('send').words, 'What about the other file?');
  // Words that come while the request is still on its way go along with it, and "stop" counts there too.
  const s = make({ work: true }).all('Make a page.').all('And make it blue.'); s.talk.sent('t1'); assert.equal(s.of('stop').length, 0); assert.deepEqual(s.last('add'), { do: 'add', words: 'And make it blue.' });
  const h = make({ work: true }).all('Make a page.').all('Stop.'); h.talk.sent(''); assert.equal(h.of('halt').length, 1); const g = make({ work: true }).all('Make a page.').all('Stop.'); g.talk.sent('t1'); assert.equal(g.last('stop').turn, 't1'); assert.ok(!g.talk.busy);
  // Only a note is being said, and something else runs.
  const c = make({ work: true }); c.talk.say('I take that along.', true); c.talk.begins(c.last('say').seq); c.speak(900).quiet(550).words('Stop.'); assert.equal(c.of('halt').length, 1); c.talk.say('x', true); c.talk.haltWork(); assert.equal(c.of('halt').length, 2);
  // A yes is a word where a plan waits for words.
  const y = make({ work: true }).all('Yes.'); assert.equal(y.of('send').length, 0); const z = make({ work: true, waits: () => true }).all('Yes.'); assert.equal(z.of('send').length, 1);
  const bad = make({ work: true }).all('Do it.'); bad.talk.sent('t1'); bad.talk.event({ turn: 't1', done: true, bad: true }); assert.match(bad.last('say').text, /did not work/); const none = make({ work: true }).all('Do it.'); none.talk.sent('t1'); none.talk.event({ turn: 't1', done: true }); assert.match(none.last('say').text, /on the screen/);
});

test('a microphone that is turned down is heard, and one that gives nothing is told apart from a quiet room', () => {
  const m = make(); m.sound(0.0008, 3000).speak(900, 0.008).quiet(0).sound(0.0008, 600); assert.equal(m.of('hear').length, 1, 'very quiet speech in a very quiet room');
  const no = make(); for (let i = 0; i < 2; i++) { no.speak(900).quiet(600).words('').quiet(1500); } assert.match(no.talk.trouble, /could not make out any words/); no.all('Hello there.'); assert.equal(no.talk.trouble, '');
  const none = new Float32Array(800), some = Float32Array.from({ length: 800 }, (_, i) => Math.sin(i) * 0.0005), p = new Pulse(2000), all: string[] = []; for (let i = 0; i < 60; i++) all.push(p.feed(none, 50)); assert.deepEqual(all.filter(Boolean), ['dead']);
  assert.equal(p.feed(some, 50), 'ok'); for (let i = 0; i < 200; i++) assert.equal(p.feed(none, 50), '', 'a headset that is silent between words is no fault');
  const [loud] = raised([some]); assert.ok(Math.abs(Math.max(...loud) - 0.01) < 0.001, 'at most twenty times'); const fine = [Float32Array.of(0.4, -0.5)]; assert.equal(raised(fine), fine); assert.deepEqual([...raised([none])[0]], [...none]);
});

test('a web address that is not certain is asked about first, and an answer to that is not a new request', () => {
  let open = false; const o = make({ hears: (w: string) => (open && w === 'Yes.' ? 'Go to atlasaicommand.com.' : /ikommand/.test(w) ? ((open = true), (o.talk.told = 'Did you mean atlasaicommand.com?'), '') : w), picks: () => open });
  o.all('Go to atlasaikommand.com.'); assert.equal(o.of('send').length, 0); assert.deepEqual(o.last('say'), { do: 'say', seq: 1, text: 'Did you mean atlasaicommand.com?', note: true });
  // Said while Atlas still asks: "yes" is the answer here, and no sign that somebody only listens.
  o.talk.begins(1); o.at.seq = 1; o.at.share = 0.9; o.speak(500).quiet(500).words('Yes.').quiet(1100); assert.deepEqual(o.of('send'), [{ do: 'send', words: 'Go to atlasaicommand.com.' }]);
  // By a button, over an answer that is being said.
  const b = make(); b.answer('t1', DENTIST); b.talk.quietly('Go to example.com'); assert.equal(b.last('stop').turn, 't1'); assert.equal(b.last('send').words, 'Go to example.com');
});
