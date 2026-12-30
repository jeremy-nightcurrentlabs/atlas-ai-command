// The checks Atlas runs itself for lines of the list: how a check is read, what a trial proves, and that only Atlas's
// result confirms a line about a web page. The last test opens real pages and is skipped where no window can be opened.
import { TUNES, compareTune } from '../src/core/tunes.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir, textCfg, finished, sleep } from './helpers.ts';
import { sides, checkOf, judge, ownCheck, ready } from '../src/core/proof.ts';
import { parseSteps, report, roomCommand, type Trial } from '../src/core/try-page.ts';

const room = roomCommand();
const canTry = !!room && (process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY);
const command = room && process.getuid?.() === 0 ? [room[0], '--no-sandbox', ...room.slice(1)] : room;
const view = (text: string, moved: number | null = 0, more: object = {}) => ({ text, buttons: [], canvas: 0, moved, ...more });
const trial = (...seen: any[]): Trial => ({ seen, faults: [], boxes: [], outside: [], missing: [] });
const sound = (heard: boolean, now = 0, later = 0) => ({ sound: { heard, now, later, notes: [] } });

const tuneNotes = (name: string) => TUNES.find(t => t.name === name)!.parts.map(p => p.notes).join(' ').replace(/\|/g, ' ').split(/\s+/).filter(Boolean).map(n => n.split(':')[0]);

test('a check is read in the easy forms a small model writes, and one too weak to prove its line gets a hint', () => {
  assert.deepEqual(checkOf({ what: 'x', page: 'a.html', steps: ['press 2'], expect: 'looks changed, sound' }), { page: 'a.html', steps: ['press 2'], expect: ['looks changed', 'sound'] });
  assert.deepEqual(checkOf({ check: { page: 'a.html', steps: 'press 2\nwait 300', expect: ['text: one, two', 'js: a === 1 && b'] } }), { page: 'a.html', steps: ['press 2', 'wait 300'], expect: ['text: one, two', 'js: a === 1 && b'] });
  assert.equal(checkOf({ what: 'x', done: true, seen: 'y' }), null);
  const r = (what: string, expect: string[], steps = ['press 2']) => ready(what, { page: 'a.html', steps, expect });
  assert.deepEqual(r('it works', ['The lights look different', 'music can be heard', 'the sound has ended', 'Text: "Hi"', 'value changed: n', 'js: n > 1']).wants.map(w => w.kind), ['looks', 'sound', 'ended', 'text', 'changed', 'true']);
  assert.throws(() => r('x', []), /say in "expect"/); assert.throws(() => r('x', ['it is nice']), /not something Atlas can measure/);
  assert.throws(() => ready('x', { page: 'a.js', steps: [], expect: ['sound'] }), /give "page"/); assert.throws(() => r('x', ['looks changed'], ['fly away']), /A step starts with/);
  assert.throws(() => r('key 2 works', ['looks changed'], ['wait 500']), /Without a step nothing can change/); assert.throws(() => r('x', ['sound'], Array(31).fill('press 1')), /at most 30 steps/);
  // a label is too weak for a line about lights: Atlas looks at the page as well. A number of lights can be counted.
  assert.deepEqual(r('keys 1 to 5 switch the light patterns', ['text: Pattern 2']).wants.map(w => w.kind), ['text', 'looks']); assert.deepEqual(r('keys 1 to 5 switch patterns', ['value changed: pattern']).wants.map(w => w.kind), ['changed', 'looks']);
  assert.throws(() => r('keys 1 to 5 switch the light patterns', ['text: Pattern 2'], []), /give in "steps" what the person does/);
  assert.deepEqual(r('At least 30 colored bulbs', ['js: bulbs.length >= 30'], ['wait 500', 'js bulbs.length']).wants.map(w => w.kind), ['true']);
  // what a model really wrote: remarks behind the words that count
  const e = (expect: string) => { const c = checkOf({ page: 'lights.html', steps: ['open the page', 'press Space'], expect })!; assert.deepEqual(c.steps, ['press Space']); return ready('the space bar', c).wants.map(w => ('words' in w ? w.words : 'js' in w ? w.js : w.kind)); };
  assert.deepEqual(e('looks changed: after Space the bulbs go dim and stay still; text: stopped'), ['looks', 'stopped']);
  assert.deepEqual(e('sound, looks changed: all bulbs dim, tree too; text: Playing Jingle Bells'), ['sound', 'looks', 'Playing Jingle Bells']);
  assert.deepEqual(e('sound, sound ended, looks changed: the button reads Stop, no faults reported'), ['sound', 'ended', 'looks', 'clean']);
  assert.deepEqual(e('text: 2.5× next to the slider; value changed: speed'), ['2.5×', 'speed']); assert.deepEqual(e('js: bulbs.length >= 30 && f(a, b), looks changed: dots'), ['bulbs.length >= 30 && f(a, b)', 'looks']);
  assert.deepEqual(e('text: one, two'), ['one, two']); assert.deepEqual(e('looks changed and sound'), ['looks', 'sound']);
  // nobody does anything: only what moves by itself can be measured, and "lights.html" is no light
  const snow = r('Falling snow', ['looks changed', 'value changed: flakes[0].y'], ['wait 800']), still = view('x', null);
  assert.deepEqual(snow.steps.map(s => s.do), ['js', 'wait', 'js']); const said = (a: string, b: string, self: number) => judge(snow, trial(view('x', null, self ? { self } : {}), { ...still, said: a }, still, { ...still, said: b }));
  assert.match(said('1', '9', 0.05).facts, /moves by itself[^]*went from 1 to 9/); assert.equal(said('1', '9', 0.05).ok, true); assert.equal(said('1', '1', 0.05).ok, false); assert.equal(said('1', '9', 0).ok, false);
  assert.throws(() => r('House at night scene', ['looks changed'], ['wait 500']), /cannot judge whether a picture is right/);
  const file = r('One file lights.html, no internet needed', ['no faults'], ['wait 500']); assert.equal(judge(file, trial(still, still)).ok, true); assert.equal(judge(file, { ...trial(still, still), outside: ['https://x.example/a.js'] }).ok, false);
  assert.throws(() => r('House at night scene with falling snow', ['looks changed'], ['wait 500']), /cannot judge/);
  assert.deepEqual(r('At least 30 colored bulbs', ['looks changed', 'js: bulbs.length >= 30, dots on the roof'], ['wait 500']).wants, [{ kind: 'true', js: 'bulbs.length >= 30', at: [1], left: 2 }]);
  // "js: true" is true on every page: the answer of the last script counts
  const t = r('the colors are saved', ['js: both true — all saved'], ['js a === 1', 'wait 100']); assert.equal(t.steps.length, 2); assert.equal(judge(t, trial(still, { ...still, said: 'false' }, still)).ok, false); assert.equal(judge(t, trial(still, { ...still, said: 'true' }, still)).ok, true);
  assert.throws(() => r('the colors are saved', ['js: true'], ['wait 100']), /always true/);
  // the value is right, and the page moves too much to see one small change: the value decides, and what could not be measured is said
  const c = r('clicking a bulb changes its color', ['value changed: c'], ['click 5,5']), small = (self: number) => judge(c, trial(view('x', null, { self }), { ...still, said: 'red' }, view('x', 0), { ...still, said: 'blue' }));
  assert.deepEqual([small(0.5).ok, small(0.5).hint, small(0.1).ok], [true, undefined, false]); assert.match(small(0.5).facts, /went from red to blue\. Whether one sees it could not be measured/);
  const k = r('Space dims the lights', ['value changed: c'], ['press Space']); assert.equal(judge(k, trial(view('x', null, { self: 0.5 }), { ...still, said: 'red' }, view('x', 0), { ...still, said: 'blue' })).hint, true, 'a key that should change all lights is another matter');
  assert.throws(() => r('the score counts', ['no faults']), /does not prove this line/);
  assert.throws(() => r('Stop stops the music', ['looks changed']), /"sound ended"/); assert.throws(() => r('Space plays the tune', ['text: playing']), /Put "sound"/);
  // a value is read just before the last thing the person does, and again at the end
  const v = r('the score counts', ['value changed: score', 'js: score > 0'], ['press Space', 'press 2', 'wait 200']);
  assert.deepEqual(v.steps.map(s => `${s.do} ${s.text}`), ['press Space', 'js score', 'press 2', 'wait 200', 'js score', 'js score > 0', 'js score']); assert.equal(v.last, 2);
});

test('speed and "this and that" are read in the words small models used, and measured', () => {
  const r = (what: string, expect: string, steps: string[]) => ready(what, checkOf({ page: 'a.html', steps, expect })!), kinds = (x: ReturnType<typeof ready>) => x.wants.map(w => w.kind);
  // "and", "is" and a remark at the end; what stands in quotes stays as it is
  const js = (expect: string) => { const w = r('Colors and speed are remembered', expect, ['reload', 'js speed']).wants[0]; return 'js' in w ? w.js : ''; };
  assert.equal(js("js: speed === 2 and bulbs[0].color === '#ffd24a' after the reload"), "speed === 2 && bulbs[0].color === '#ffd24a'");
  assert.equal(js("js: bulbs[3].color is 'red and blue' and speedEl.value is 2.5 after the reload"), "bulbs[3].color === 'red and blue' && speedEl.value === 2.5");
  assert.throws(() => js('js: both are functions (code is present and wired up)'), /not a script expression/);
  // a speed: the number is read twice, before the slider and after it
  for (const say of ['faster: animTime', 'animTime advances faster', 'animTime advances about 3x faster at speed 3']) {
    const s = r('Speed slider changes how fast the lights move', say, ['press Space', 'type 3 in #speed', 'js animTime']); assert.deepEqual(kinds(s), ['rate'], say); assert.deepEqual(s.steps.map(x => x.do), ['press', 'js', 'type', 'js', 'js'], say);
    const said = (a: string, b: string) => judge(s, trial(view('x', null), view('x'), view('x', null, { said: a }), view('x'), view('x', null, { said: '5' }), view('x', null, { said: b })));
    assert.deepEqual([said('1', '3').ok, said('1', '1.05').ok, said('3', '1').ok], [true, false, false]); assert.match(said('1', '3').facts, /animTime grows by 1 a second before "type 3 in #speed" and by 3 after it/); assert.equal(said('0', '0').hint, true); assert.equal(said('that failed: x', '1').hint, true);
  }
  assert.throws(() => r('Speed slider', 'snow and patterns move faster', ['type 3 in #speed']), /for example "faster: animTime"/); assert.throws(() => r('It gets quicker', 'faster: animTime', ['wait 100']), /what makes it faster/);
  // the label beside the slider is no proof of speed
  for (const say of ['text: 2.5×', 'value changed: shown.textContent']) assert.throws(() => r('Speed slider changes how fast everything moves', say, ['type 2.5 in #speed']), /does not prove that anything moves faster/, say);
  assert.equal(parseSteps(['click js ' + 'a'.repeat(900)])[0].text.length, 903);
  // The same key twice in a model's check: said, because the second one may undo the first.
  const both = r('it runs', 'js: on === true', ['press Space', 'press Space']); assert.match(judge(both, trial(view('x', null), view('x', 2), view('x', 2), view('x', null, { said: 'false' }))).facts, /not true\. But "press Space" is done more than once/);
});

test('a line that is about words is proved by words that change, a line about colors is not, and a canvas needs more', () => {
  const says = (what: string, more: object = {}) => judge(ready(what, { page: 'a.html', steps: ['click Add'], expect: ['looks changed'] }), trial(view('Total 0', null, more), view('Total 5', 0, more)));
  const v = says('Adding an expense updates the total'); assert.equal(v.ok, true); assert.match(v.facts, /after "click Add", the text of the page changed/);
  assert.equal(says('Add changes the colors of the row').ok, false); assert.equal(says('Adding a ship starts the game', { canvas: 1 }).ok, false);
});

test('a trial is judged by what was measured, not by what the page says about itself', () => {
  const looks = ready('key 2 switches the lights', { page: 'a.html', steps: ['press 2'], expect: ['looks changed'] });
  let v = judge(looks, trial(view('Pattern 1'), view('Pattern 2'))); assert.equal(v.ok, false); assert.match(v.facts, /after "press 2", ONLY THE TEXT CHANGED/);
  assert.match(judge(looks, trial(view('P'), view('P'))).facts, /nothing changed at all/);
  v = judge(looks, trial(view('Pattern 1'), view('Pattern 2', 7.5))); assert.equal(v.ok, true); assert.match(v.facts, /7\.5% of the page besides the text looked different/);
  assert.equal(judge(looks, trial(view('P'), view('P', 0, { livelier: true }))).ok, true);
  // a button that looks pressed proves nothing about lights, but is what a line about a button says
  v = judge(looks, trial(view('P'), view('P', 0.1, { only: true }))); assert.equal(v.ok, false); assert.match(v.facts, /ONLY A BUTTON OR SLIDER/);
  assert.equal(judge(ready('the chosen button gets another color', { page: 'a.html', steps: ['click A'], expect: ['looks changed'] }), trial(view('P'), view('P', 0.1, { only: true }))).ok, true);
  assert.equal(judge(ready('the Play button makes the lights flash', { page: 'a.html', steps: ['click Play'], expect: ['looks changed'] }), trial(view('P'), view('P', 0.1, { only: true }))).ok, false);
  v = judge(ready('Play makes the lights flash', { page: 'a.html', steps: ['click Play'], expect: ['looks changed'] }), trial(view('P'), view('P', 0, { loose: true }))); assert.equal(v.hint, true); assert.match(v.facts, /no button is called "Play"/);
  // reading a value is nothing the person does, and a Stop that only tidies up is not what is judged
  assert.equal(judge(ready('the slider makes the lights faster', { page: 'a.html', steps: ['press 2', 'js speed'], expect: ['looks changed'] }), trial(view('P'), view('P', 4), view('P', 0, { said: '2' }))).ok, true);
  const tidy = ready('the lights flash in time to the song', { page: 'a.html', steps: ['click Play', 'wait 900', 'click Stop'], expect: ['looks changed', 'sound'] });
  v = judge(tidy, trial(view('P'), view('P', 4, sound(true, 1, 9)), view('P', 4, sound(true, 1, 8)), view('Q', 0, sound(false)))); assert.equal(v.ok, true, v.facts); assert.equal(judge(tidy, trial(view('P'), view('Q', 0, sound(true, 1, 9)), view('Q', 0, sound(true, 1, 8)), view('P', 5, sound(false)))).ok, false, 'only the Stop changed something');
  assert.match(judge(looks, { ...trial(view('P')), stuck: 1 }).facts, /stopped answering at "press 2"/);
  const stop = ready('Stop stops the music', { page: 'a.html', steps: ['press Space', 'click Stop'], expect: ['sound ended'] });
  v = judge(stop, trial(view('a'), view('a', 0, sound(true, 1, 12)), view('Stopped', 0, sound(true, 1, 11)))); assert.equal(v.ok, false); assert.match(v.facts, /something can still be heard, with 1 notes sounding and 11 still to come/);
  assert.equal(judge(stop, trial(view('a'), view('a', 0, sound(true, 1, 12)), view('Stopped', 0, sound(false)))).ok, true);
  assert.match(judge(stop, trial(view('a'), view('a'), view('Stopped'))).facts, /no sound was heard before the last step/);
  assert.match(judge(stop, trial(view('a'), view('a', 0, sound(true, 1)), view('a', 0, { ...sound(true, 1), said: 'nothing on the page is called "Stop", so nothing was clicked' }))).facts, /could not be carried out: "click Stop" could not be done/);
  const val = ready('the score counts', { page: 'a.html', steps: ['press 2'], expect: ['value changed: score', 'text: Score', 'js: score > 0'] });
  v = judge(val, trial(view('Score 0'), view('Score 0', 0, { said: '0' }), view('Score 1'), view('Score 1', 0, { said: '1' }), view('Score 1', 0, { said: 'true' }), view('Score 1', 0, { said: '1' }))); assert.equal(v.ok, true); assert.match(v.facts, /score went from 0 to 1/);
  v = judge(val, trial(view('Score 0'), view('Score 0', 0, { said: '0' }), view('Score 0'), view('Score 0', 0, { said: '0' }), view('Score 0', 0, { said: 'false' }), view('Score 0', 0, { said: '0' }))); assert.match(v.facts, /score was 0 before "press 2" and the same at the end; score > 0 is not true: it was 0/);
});

test('checks of ordinary apps: words in several places, what is there, what must not happen, and readings in their order', () => {
  const r = (what: string, expect: string | string[], steps: string[] = []) => ready(what, checkOf({ page: 'a.html', steps, expect } as any)!), one = (what: string, expect: string, v: any) => judge(r(what, expect), trial(v));
  // three numbers in three places, and one that stands far below
  const sums = view('Revenue\n$21,252.15\nOrders\n72', null); assert.equal(one('the totals are right', 'text: Revenue $21,252.15, 72', sums).ok, true); assert.match(one('the totals are right', 'text: $21,252.15, 73', sums).facts, /does not show "73" at the end/);
  assert.equal(one('the last row is there', 'text: Total due 88', view('Row 1', null, { more: true, all: 'Row 1\nTotal due 88' })).ok, true); assert.equal(one('the empty list says so', 'text: Nothing here, add one', view('Nothing yet', null)).ok, false);
  // what is there needs no step, what somebody does needs one
  assert.equal(r('There is a text box and an Add button', "js: !!document.querySelector('input')").wants.length, 1); assert.equal(r('A Start button', 'text: Start').wants.length, 1); assert.throws(() => r('Clicking Add adds the task', 'text: Milk'), /give in "steps"/);
  assert.equal(r('Choosing Open shows only open tasks', 'value changed: rows().length', ['click Open']).wants[0].kind, 'changed');
  // nothing may happen
  const empty = r('An empty task is not added', 'value stays: tasks.length', ['click Add']), said = (x: typeof empty, a: string, b: string) => judge(x, trial(view('x'), view('x', 0, { said: a }), view('x'), view('x', 0, { said: b })));
  assert.equal(empty.wants[0].kind, 'stays'); assert.equal(said(empty, '2', '2').ok, true); assert.match(said(empty, '2', '3').facts, /went from 2 to 3/); assert.equal(said(empty, '2', '3').hint, undefined);
  const wrong = said(r('An empty task is not added', 'value changed: tasks.length', ['click Add']), '2', '2'); assert.equal(wrong.hint, true); assert.match(wrong.facts, /write "value stays: tasks\.length"/);
  // two tests of one value belong to its two readings
  const two = r('the filter works', ['js: n() === 1', 'js: n() === 2'], ['click Open', 'js n()', 'click Done', 'js n()']); assert.equal(two.steps.length, 4);
  const at = (a: string, b: string) => judge(two, trial(view('x'), view('y'), view('y', 0, { said: a }), view('z'), view('z', 0, { said: b }))); assert.equal(at('1', '2').ok, true); assert.match(at('1', '5').facts, /n\(\) gave 5, not 2/);
  // words of the model's own beside the ones on the page, a small title with its number, and words that were there before
  const paid = view('Monthly\n1,000.00\nInterest\n0.00', null); let v = one('An interest of 0 works', 'text: 1,000.00, 0.00, error hidden', paid); assert.equal(v.hint, true); assert.match(v.facts, /"error hidden"\. If that only says what is so, leave it out/);
  v = one('An interest of 0 works', 'text: 1,000.00, 12.50', paid); assert.deepEqual([v.ok, v.hint], [false, undefined]);
  assert.equal(one('the totals are right', 'text: Orders 72', sums).ok, true); assert.equal(one('the totals are right', 'text: Orders 7', sums).ok, false);
  assert.match(judge(r('every mistake is named', 'text: Years is empty', ['click Go', 'click Again']), trial(view('x'), view('Years is empty'), view('ok'))).facts, /does not show "Years is empty" at the end\. It showed "Years is empty" after "click Go"/);
  // "true" with a remark means the last script among the steps, and a bare number its value
  for (const e of ['js: true (it moved up)', 'js: that expression is true']) assert.equal((r('it moves', e, ['press ArrowUp', 'js y < 3']).wants[0] as any).js, 'y < 3', e);
  for (const e of ['value changed: 20', 'value changed: 20 (squares)']) assert.equal(judge(r('The board is 20 by 20', e, ['js CELLS']), trial(view('x'), view('x', 0, { said: '20' }))).ok, true, e);
  // what it was instead
  assert.match(judge(r('the sum', 'js: sum() === 4'), trial(view('x'), view('x', 0, { said: 'false' }), view('x', 0, { said: '5' }))).facts, /sum\(\) === 4 is not true: it was 5/);
  assert.deepEqual([sides('a === "b == c"')?.right, sides('a && b === 1'), sides('l.filter(x => x === 1)')], ['"b == c"', null, null]);
});

test('a page that breaks proves nothing, and what it only writes to its log is no break', () => {
  const play = ready('Play flashes the lights', { page: 'a.html', steps: ['click Play'], expect: ['looks changed'] }), t = trial(view('x', null), view('x', 6)), with_ = (text: string, step = 1) => judge(play, { ...t, faults: [{ text, times: 3, step }] });
  assert.equal(judge(play, t).ok, true); assert.equal(with_('console.error: slow').ok, true);
  assert.equal(with_('TypeError: b is undefined (line 4)').ok, false); assert.match(with_('TypeError: b is undefined (line 4)').facts, /BUT the page broke at "click Play"; the page reported 3 faults, first: TypeError/); assert.match(with_('ReferenceError: x', 0).facts, /broke while it was opening/);
});

test('on a page that moves all the time "only the text changed" is not said as if it were certain', () => {
  const said = (self: number) => report('a.html', parseSteps(['press Space']), trial(view('on', null, { self }), view('off')));
  assert.match(said(0.6), /ONLY THE TEXT CHANGED[^]*a small change can be missed/); assert.doesNotMatch(said(0.07), /can be missed/);
});

test('a change no bigger than what moves by itself proves nothing for a key, and still counts for a click on one place', () => {
  const at = (step: string, moved: number, self = 0.07) => judge(ready('the lights change', { page: 'a.html', steps: [step], expect: ['looks changed'] }), trial(view('x', null, { self }), view('y', moved)));
  assert.equal(at('press 2', 0.04).ok, false); assert.match(at('press 2', 0.04).facts, /only 0\.04% of the page looked different, no more than what moves there by itself/);
  assert.deepEqual([at('press 2', 0.04, 0).ok, at('press 2', 0.3).ok, at('press 2', 0.6, 0.5).ok, at('click 20,30', 0.04).ok, at('click Play', 0.04).ok], [true, true, true, true, false]);
  assert.match(report('a.html', parseSteps(['press 2']), trial(view('x', null, { self: 0.07 }), view('y', 0.04))), /0\.04% of the page looks different\. THAT IS NO MORE THAN WHAT MOVES/);
});

test('a step with a fault of its own is named, and the page is not blamed for it', () => {
  const r = ready('clicking a bulb changes its color', { page: 'a.html', steps: ['js click(('], expect: ['looks changed'] }), v = judge(r, trial(view('x', null), { ...view('x', 0), said: 'that failed: SyntaxError: missing ) after argument list' }));
  assert.deepEqual([v.ok, v.hint], [false, true]); assert.match(v.facts, /the step "js click\(\(" itself has a fault and was not done: that failed: SyntaxError: missing \)/);
});

test('a remark behind a check does not make it unreadable: what is meant stands in it or among the steps', () => {
  const js = (line: string, steps: string[], expect: string) => ready(line, { page: 'a.html', steps, expect: [expect] }).wants.flatMap(w => ('js' in w ? [w.js] : []))[0];
  const bulb = 'clicking a bulb changes its color', click = ['js bulbs[0].color', 'click js [bulbs[0].x, bulbs[0].y]', 'js bulbs[0].color'];
  assert.equal(js(bulb, click, 'value changed: bulbs[0].color after the click is a different colour from before it'), 'bulbs[0].color');
  assert.equal(js(bulb, ['click js [bulbs[0].x, bulbs[0].y]'], 'value changed: bulbs[0].color differs from before the click'), 'bulbs[0].color');
  assert.equal(js(bulb, click, 'value changed'), 'bulbs[0].color');
  assert.equal(js('Space starts and stops the patterns', ['js on', 'press Space', 'js on', 'press Space', 'js on'], 'value changed: on is false, then true, then false again'), 'on');
  assert.equal(js('the slider changes the speed', ["js speed + '|' + shown.textContent", 'js slider.value = 2.5', "js speed + '|' + shown.textContent"], 'value changed: 1|1.0× before, 2.5|2.5× after'), "speed + '|' + shown.textContent");
  assert.equal(js('snow falls', ['js flakes.some(f => f.y > 0)'], 'js: a true value, snowflakes exist'), 'flakes.some(f => f.y > 0)');
  assert.throws(() => js('the slider changes the speed', ['press 2'], 'value changed: it goes up and is higher'), /not a script expression/);
  // What is kept over a reload is compared with how the page first opened.
  const kept = ready('the color is remembered', { page: 'a.html', steps: ['click js [b.x, b.y]', 'reload'], expect: ['value changed: b.color'] }); assert.deepEqual(kept.wants[0], { kind: 'changed', js: 'b.color', at: [0, 3] });
});

test('the notes of a tune are checked by the tune', () => {
  assert.deepEqual(ownCheck("The tune's notes are the correct Jingle Bells notes", 'a.html'), { page: 'a.html', steps: ['click Play'], expect: ['sound'] }); assert.equal(ownCheck('the right notes stand on the list', 'a.html'), null);
});

test('a line about number keys says itself how it is checked, and a check that cannot be done is not held against the page', () => {
  const own = ownCheck('Number keys 1 to 3 switch between light patterns', 'a.html')!; assert.deepEqual(own.steps, ['press 2', 'press 3', 'press 1', 'press 3', 'press 1']);
  assert.equal(ownCheck('Stop stops the music and the lights that play along', 'a.html'), null);
  assert.equal(ownCheck('keys 1 to 5 play notes', 'a.html'), null); assert.equal(ownCheck('Space starts the music', 'a.html'), null); assert.equal(ownCheck('keys 1 to 5 switch patterns'), null);
  const r = ready('keys 1 to 3 switch patterns', own);
  assert.equal(judge(r, trial(view('a'), view('b', 3), view('c', 0, { livelier: true }), view('d', 0), view('c'), view('d', 0, { calmer: true }))).ok, true);
  const v = judge(r, trial(view('a'), view('b', 3), view('c'), view('d', 2), view('c'), view('d', 2))); assert.equal(v.ok, false); assert.equal(v.hint, undefined); assert.match(v.facts, /^"press 3" changed at most a text/);
  const busy = judge(r, trial(view('a', null, { self: 2.4 }), view('b', 3), view('c'), view('d', 2), view('c'), view('d', 2))); assert.equal(busy.ok, true); assert.match(busy.facts, /^"press 2", "press 1" changed what one sees[^]*Whether "press 3" did could not be told/);
  assert.equal(judge(r, trial(view('a', null, { self: 2.4 }), ...['b', 'c', 'd', 'c', 'd'].map(x => view(x)))).ok, false, 'all of them dead is no accident');
  // One key alone on such a page: nothing was seen and nothing can be said, so the page is not blamed. On a still page it is.
  const one = ready('key 2 switches the pattern', { page: 'a.html', steps: ['press 2'], expect: ['looks changed'] });
  const unsure = judge(one, trial(view('a', null, { self: 4.2 }), view('b'))); assert.deepEqual([unsure.ok, unsure.hint], [false, true]); assert.match(unsure.facts, /could not be told, because the page moves all the time/);
  assert.equal(judge(one, trial(view('a'), view('b'))).hint, undefined);
  const js = ready('the speed is kept', { page: 'a.html', steps: ['press 2'], expect: ['js: speed.now > 1'] });
  assert.equal(judge(js, trial(view('a'), view('a'), view('a', 0, { said: 'that failed: ReferenceError' }))).hint, true);
});

async function bench(real = false) {
  const rig = await makeRig({ delay: 5 });
  const brain = rig.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--words', '5']), ctx: 32_768 } }).row.id;
  const dir = tmpDir('proof'), ws = rig.core.workspaces.add(dir, true).id, core = rig.core, runs: string[][] = [];
  for (const t of ['write_file', 'edit_file']) core.tools.setPolicy(t, 'allow');
  // Stand-ins: a page runner whose answers the test sets, and a try_page that is always offered.
  const state = { next: [] as Trial[] };
  if (real) core.parts.pages.room = command;
  else {
    core.tools.unregister('try_page');
    core.tools.register({ name: 'try_page', title: 'Try', description: 'x', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => 'Tried it' });
    core.parts.pages = { room: ['stand-in'], find: () => ({ id: ws, path: dir }), trial: async (_w: unknown, p: string, steps: any[]) => { if (!fs.existsSync(path.join(dir, p))) throw new Error('there is no such file'); runs.push(steps.map(s => `${s.do} ${s.text}`)); return { start: p, trial: state.next.shift()! }; } };
  }
  const use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`, plan = (...lines: any[]) => use('keep_plan', { lines });
  const ask = (...c: string[]) => finished(core, core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content: [...c, 'report'].join(' then ') }], tools: true, workspaceId: ws, space: 'workspace' }).id, 110_000);
  const said = (j: any) => j.messages.filter((m: any) => m.role === 'tool' && m.name === 'keep_plan').map((m: any) => m.content as string);
  return { rig, core, dir, ws, brain, use, plan, ask, said, runs, state, write: (p: string, content: string) => use('write_file', { path: p, content }) };
}

test('only Atlas confirms a line that has a check, a line without one is marked as the model\'s word, and a change is checked again', async () => {
  const b = await bench();
  try {
    const lights = { what: 'key 2 switches the lights', done: true, page: 'show.html', steps: ['press 2'], expect: 'looks changed' }, word = { what: 'the title is friendly', done: true, seen: 'read it' };
    const no = trial(view('Pattern 1'), view('Pattern 2')), yes = trial(view('Pattern 1'), view('Pattern 2', 9));
    // the check fails, then holds, then code changes and it fails again: the model hears each time what was measured
    b.state.next = [no, yes, no];
    let j = await b.ask(b.write('show.html', '<p>1</p>'), b.use('try_page', {}), b.plan(lights, word), b.plan({ what: lights.what, done: true, seen: 'I saw the lights change' }, word), b.write('show.html', '<p>2</p>'));
    let s = b.said(j);
    assert.match(s[0], /"key 2 switches the lights" does NOT work yet\. Atlas opened show\.html anew, did the steps and measured: after "press 2", ONLY THE TEXT CHANGED/);
    assert.match(s[0], /Not ticked yet: "the title is friendly"\. If a line is about the page/); assert.match(s[0], /1\. \[ \] key 2[^\n]*\n2\. \[ \] the title/);
    assert.match(s[1], /1\. \[x\] key 2 switches the lights \(Atlas checked it\)\n2\. \[x\] the title is friendly \(seen: read it\)/, 'its own word did not tick the line: the check it gave before was run again');
    assert.deepEqual(b.runs[0], ['press 2']); assert.equal(b.runs.length, 3, 'two ticks, and one check again after the change');
    const back = j.messages.filter((m: any) => m.own && /Atlas ran their checks again[^]*This one no longer works:\n- "key 2 switches the lights": after "press 2", ONLY THE TEXT CHANGED/.test(m.content));
    assert.equal(back.length, 1);
    assert.deepEqual(j.plan!.map((l: any) => [l.done, l.by, !!l.failed]), [[false, undefined, true], [true, undefined, false]]); assert.match(j.detail, /1 of the 2 things on its list was not confirmed/);
    // it holds after the change: nothing is sent back, and the answer does not carry the word "untried"
    b.state.next = [yes, yes];
    j = await b.ask(b.write('show.html', '<p>3</p>'), b.plan(lights), b.write('show.html', '<p>4</p>'));
    assert.equal(j.messages.some((m: any) => m.own && /^\[Atlas\]/.test(m.content)), false); assert.equal(j.plan![0].by, 'atlas'); assert.match(j.plan![0].seen!, /9% of the page/); assert.doesNotMatch(String(j.notes ?? '') + j.detail, /changed code/);
    // a check that cannot prove its line is not run at all, and a page that is not there is said plainly
    const n = b.runs.length;
    j = await b.ask(b.write('show.html', '<p>5</p>'), b.plan({ ...lights, expect: 'it is nice' }, { what: 'the score counts', done: true, page: 'gone.html', steps: ['press 2'], expect: 'value changed: score' }));
    assert.match(b.said(j)[0], /"key 2 switches the lights" was not checked: "it is nice" is not something Atlas can measure/); assert.match(b.said(j)[0], /gone\.html could not be tried: there is no such file/); assert.equal(b.runs.length, n);
    // checks that cannot be read: a better one is always read, after the fourth the line goes by the model's word, and it is told so
    const weak = { ...lights, expect: 'it is nice' }, { what, done } = lights;
    j = await b.ask(b.write('show.html', '<p>5</p>'), b.use('try_page', {}), b.plan(weak), b.plan(weak), b.plan({ what, done, seen: 'the lights changed' })); s = b.said(j);
    assert.doesNotMatch(s[0], /say in "seen"/); assert.match(s[1], /Repair the check, or, if you tried it and it works, send the line without "page"/); assert.match(s[2], /\(seen: the lights changed\)/); assert.equal(b.runs.length, n);
    b.state.next = [yes]; j = await b.ask(b.write('show.html', '<p>5</p>'), b.plan(weak), b.plan(weak), b.plan(weak), b.plan(lights)); assert.equal(j.plan![0].by, 'atlas');
    j = await b.ask(b.write('show.html', '<p>5</p>'), b.use('try_page', {}), ...Array(6).fill(b.plan(weak))); s = b.said(j);
    assert.match(s[3], /does not check this line any more/); assert.match(s[5], /Atlas does not run a check for this line any more, so the tick alone is not enough\.[^]*leave it open and name it in your answer/); assert.equal(b.runs.length, n + 1);
    // a check sent before the page is there does not count against the line
    j = await b.ask(...Array(5).fill(b.plan({ ...weak, page: 'late.html' })), b.write('late.html', '<p>5</p>'), b.plan({ ...weak, page: 'late.html' })); assert.doesNotMatch(b.said(j).join(), /any more/); assert.match(b.said(j)[0], /Write it first/);
    // a PC that cannot open pages: the line is ticked on the model's word, as before
    b.core.parts.pages.room = null;
    j = await b.ask(b.write('show.html', '<p>6</p>'), b.use('try_page', {}), b.plan({ ...lights, seen: 'the lights changed' }));
    assert.deepEqual([j.plan![0].done, j.plan![0].by, j.plan![0].seen], [true, undefined, 'the lights changed']); assert.equal(b.runs.length, n + 1);
    await sleep(150); const log = fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8');
    assert.match(log, /checked a line of the list \{"holds":false,"steps":1,"again":true\}/); assert.doesNotMatch(log, /Pattern|switches the lights|press 2|looks changed/, 'nothing of a line or a page is written to the log');
  } finally { await b.rig.close(); }
});

const SHOW = (ok: boolean) => `<!doctype html><body style="background:#111;color:#eee"><p id=l>Pattern 1</p><div id=row></div><button id=halt>Stop</button><script>
  let pattern = 1, on = ${ok}, c, timer;
  for (let i = 0; i < 8; i++) { const d = document.createElement('div'); d.style.cssText = 'display:inline-block;width:60px;height:60px;margin:6px;border-radius:50%;background:#333'; row.append(d); }
  const draw = () => { if (on) [...row.children].forEach((d, i) => { d.style.background = (i + pattern) % (pattern + 1) ? '#333' : ['red', 'lime', 'blue', 'gold', 'white'][pattern - 1]; }); };
  const note = () => { const o = c.createOscillator(); o.frequency.value = 440; o.connect(c.destination); o.start(); o.stop(c.currentTime + .25); };
  addEventListener('keydown', e => { if (e.key >= '1' && e.key <= '5') { pattern = +e.key; l.textContent = 'Pattern ' + pattern; draw(); }
    if (e.key === ' ') { on = true; draw(); c ??= new AudioContext(); note(); timer = setInterval(note, 300); } });
  halt.onclick = () => { l.textContent = 'Stopped'; ${ok ? 'clearInterval(timer);' : ''} };
</script>`;

test('on real pages: keys that only change a label and a Stop that does not stop are caught, and the page that works is confirmed', { skip: canTry ? false : 'no window can be opened here', timeout: 170_000 }, async () => {
  const b = await bench(true);
  try {
    fs.writeFileSync(path.join(b.dir, 'bad.html'), SHOW(false)); fs.writeFileSync(path.join(b.dir, 'good.html'), SHOW(true));
    const lines = (page: string) => b.plan({ what: 'keys 1 to 5 switch the light patterns', done: true, page, steps: ['press 3'], expect: 'looks changed' },
      { what: 'Stop stops the music', done: true, page, steps: ['press Space', 'wait 400', 'click Stop', 'wait 600'], expect: 'sound ended' }, { what: 'Space starts the music', done: true, page, steps: ['press Space'], expect: 'sound, looks changed' });
    let j = await b.ask(lines('bad.html'));
    assert.deepEqual(j.plan!.map((l: any) => [l.done, l.by]), [[false, undefined], [false, undefined], [true, 'atlas']], b.said(j)[0]);
    assert.match(j.plan![0].failed!, /"press 2", "press 3", .*"press 1" changed at most a text/); assert.match(j.plan![1].failed!, /still to come|can still be heard/);
    j = await b.ask(lines('good.html'));
    assert.deepEqual(j.plan!.map((l: any) => [l.done, l.by]), [[true, 'atlas'], [true, 'atlas'], [true, 'atlas']], b.said(j)[0]);
    assert.match(j.plan![0].seen!, /each of 5 steps changed what one sees/); assert.match(j.plan![1].seen!, /nothing can be heard and no notes are left/);
  } finally { await b.rig.close(); }
});

test('a check that can never hold is called wrong, not the page; a page that breaks while it opens is told once', () => {
  const page = { page: 'a.html' };
  assert.throws(() => ready('At least 60 bulbs on the tree', { ...page, steps: ['press 1'], expect: ['value changed: bulbs.length'] }), /does not fit this line[^]*js: bulbs\.length > 0/);
  assert.throws(() => ready('The score is there', { ...page, steps: [], expect: ['value changed: score'] }), /nothing is done in "steps"/);
  assert.ok(ready('Add puts a new note on the list', { ...page, steps: ['click Add'], expect: ['value changed: notes.length'] }));
  const r = ready('the score goes up', { ...page, steps: ['press Space'], expect: ['value changed: score'] });
  const v = judge(r, { ...trial(view('x')), faults: [{ text: 'ReferenceError: houseH is not defined', times: 1, step: 0 }], halted: true });
  assert.equal(v.ok, false); assert.match(v.facts, /^the page broke while it was opening: ReferenceError: houseH/);
});

test('the notes a page plays are held against the tune the line names', () => {
  const notes = tuneNotes('jingle-bells'), r = ready('Play button plays Jingle Bells', { page: 'a.html', steps: ['click Play'], expect: ['sound'] });
  const heard = (n: string[]) => judge(r, trial(view('x'), view('x', 1, { sound: { heard: true, now: 1, later: 5, notes: n } })));
  assert.equal(heard(notes).ok, true); assert.match(heard(notes).facts, /51 notes are those of Jingle Bells/);
  assert.equal(heard(notes.map(n => n.replace('4', '5'))).ok, true, 'another octave is no fault');
  assert.equal(heard(notes.slice(0, 5)).ok, true, 'too few to say');
  const off = heard(notes.map((n, i) => (i % 9 === 4 ? 'A4' : n))); assert.equal(off.ok, false); assert.match(off.facts, /Compared with Jingle Bells, \d of 51 notes are wrong: note 5 is A4 and should be E4[^]*how_to "tune-jingle-bells"/);
  assert.equal(compareTune(Array.from({ length: 30 }, (_, i) => 'CDEFGAB'[(i * 5 + i * i) % 7] + '4')), null, 'it is like none of them');
});

test('what a small model writes on after a check is read as it was meant', () => {
  const page = { page: 'a.html' };
  assert.equal(ready('At least 30 bulbs', { ...page, steps: ['look'], expect: ['value changed: bulbs.length >= 30'] }).wants[0].kind, 'true');
  assert.equal(ready('a key adds up', { ...page, steps: ['press a'], expect: ['value changed: list.map(x => x.n).join()'] }).wants[0].kind, 'changed');
  const both = ready('the box opens', { ...page, steps: ['press a'], expect: ['value changed: open', 'js: the colour index changed from 0 and stored=true'] }); assert.deepEqual(both.wants.map(w => w.kind), ['changed'], 'a remark beside a check');
  assert.throws(() => ready('the box opens', { ...page, steps: ['press a'], expect: ['js: the box is open'] }), /is not a script expression/);
  const s = ready('Space stops it', { ...page, steps: ['press Space', 'press Space'], expect: ['text: Lights: stopped after first press, Lights: playing after second'] });
  assert.equal(judge(s, trial(view('Lights: playing'), view('Lights: stopped', 2), view('Lights: playing', 2))).ok, true);
  // one lamp on a page that moves all the time: the value decides, and it is said what was not measured
  const c = ready('clicking a bulb changes its color', { ...page, steps: ['click 5,5'], expect: ['value changed: c'] }), lamp = (a: string, b: string) => judge(c, trial(view('x', null, { self: 1.5 }), view('x', 0, { said: a }), view('x', 0), view('x', 0, { said: b })));
  assert.equal(lamp('0', '1').ok, true); assert.match(lamp('0', '1').facts, /could not be measured/); assert.equal(lamp('0', '0').ok, false);
});

test('when Atlas confirmed the whole list itself, no checker goes over it again', async () => {
  const b = await bench();
  try {
    const line = (n: number) => ({ what: `key ${n} switches the lights`, done: true, page: 'show.html', steps: [`press ${n}`], expect: 'looks changed' }), yes = trial(view('a'), view('b', 9)), no = trial(view('a'), view('b'));
    const checker = b.use('use_helpers', { helpers: [{ role: 'checker', task: 'Look for faults.', files: ['show.html'] }] }), said = (j: any) => j.messages.findLast((m: any) => m.role === 'tool' && m.name === 'use_helpers')?.content ?? '';
    b.state.next = [yes, yes, yes];
    let j = await b.ask(b.write('show.html', '<p>1</p>'), b.plan(line(1), line(2), line(3)), checker);
    assert.match(said(j), /^No checker was started: every line/); assert.equal(j.helpers?.length ?? 0, 0);
    // the check that Atlas asks for itself is left out as well; with a line open, or code changed since, it is not
    assert.equal(b.core.parts.plan.settled({ ...j, id: 'other' }), false, 'it was another version of the code');
    b.state.next = [yes, yes, no];
    j = await b.ask(b.write('show.html', '<p>2</p>'), b.plan(line(1), line(2), line(3)), checker); assert.doesNotMatch(said(j), /No checker was started/);
  } finally { await b.rig.close(); }
});

test('a page whose list Atlas confirmed is used once by somebody who never saw its code, and a made-up mouse event proves nothing', async () => {
  assert.throws(() => ready('a card can be dragged', { page: 'a.html', steps: ["js card.dispatchEvent(new DragEvent('drop'))"], expect: ['text: Doing (1)'] }), /made-up mouse event/);
  const b = await bench();
  try {
    const line = (n: number) => ({ what: `key ${n} switches the lights`, done: true, page: 'show.html', steps: [`press ${n}`], expect: 'looks changed' }), yes = trial(view('a'), view('b', 9)), seen: any[] = [];
    b.core.jobs.on('job', (j: any) => { if (j.helperOf && !seen.includes(j)) seen.push(j); });
    let n = 0; const go = async (check: boolean) => { b.state.next = [yes, yes, yes]; return finished(b.core, b.core.jobs.submitText({ brainId: b.brain, messages: [{ role: 'user', content: [b.write('show.html', `<p>${++n}</p>`), b.plan(line(1), line(2), line(3)), 'report'].join(' then ') }], tools: true, check, workspaceId: b.ws, space: 'workspace' }).id, 110_000); };
    assert.equal((await go(true) as any).helpers, undefined, 'off unless the owner wants it'); b.core.store.setSetting('pages.useFinished', true);
    const j: any = await go(true); assert.equal(j.result, 'ok', j.detail); assert.equal(j.helpers.length, 1, 'once');
    const [order, task] = seen[0].messages; assert.match(order.content, /cannot see its code/); assert.match(task.content, /The page to use: show\.html$/); assert.doesNotMatch(task.content, /Go through these one by one/, 'the list of the one who made it stays out');
    assert.deepEqual([...seen[0].useTools].sort(), ['calculate', 'try_page'], 'no tool that shows code');
    assert.equal((await go(false) as any).helpers, undefined);
  } finally { await b.rig.close(); }
});

test('after a change Atlas runs the checks of the list again by itself, and says when everything is done', async () => {
  const b = await bench();
  try {
    const line = (n: number) => ({ what: `key ${n} switches the lights`, done: true, page: 'show.html', steps: [`press ${n}`], expect: 'looks changed' }), yes = trial(view('a'), view('b', 9)), no = trial(view('a'), view('b'));
    const wrote = (j: any) => j.messages.filter((m: any) => m.role === 'tool' && m.name === 'write_file').map((m: any) => m.content as string);
    b.state.next = [no, no, no, yes, no, yes, yes, yes, yes];
    let j = await b.ask(b.write('show.html', '<p>1</p>'), b.plan(line(1), line(2), line(3)), b.write('show.html', '<p>2</p>'), b.write('show.html', '<p>3</p>'));
    let w = wrote(j);
    assert.match(w[1], /Atlas ran the checks of your list again[^]*These work, and are ticked: "key 1 [^]*"key 3 [^]*These do NOT work yet:\n- "key 2 switches the lights": after "press 2", ONLY THE TEXT CHANGED/, w[1]);
    assert.doesNotMatch(w[1], /has not been tried yet/);
    assert.match(w[2], /Everything is ticked[^]*write your answer now/); assert.ok(j.plan!.every((l: any) => l.done && l.by === 'atlas'));
    assert.equal(b.runs.length, 9, 'and not once more at the end');
    // a line Atlas confirmed comes back open without a word: it is tried again, not left open
    b.state.next = [yes, yes, yes, yes]; j = await b.ask(b.write('show.html', '<p>1</p>'), b.plan(line(1)), b.write('show.html', '<p>2</p>'), b.plan({ what: 'key 1 switches the lights', done: false }));
    assert.ok(j.plan![0].done && j.plan![0].by === 'atlas', JSON.stringify(j.plan));
    // few steps are left: what was confirmed on older code is tried then, not only when the answer is written
    b.state.next = [yes, no, yes]; j = await b.ask(b.write('show.html', '<p>1</p>'), b.plan(line(1)), b.write('show.html', '<p>2</p>'), ...Array.from({ length: 36 }, (_, i) => b.use('try_page', { n: i })));
    const own = j.messages.map((m: any, i: number) => (m.own && /^\[Atlas\] You changed code after these lines were ticked, and they no longer work/.test(m.content) ? i : -1)).filter((i: number) => i >= 0);
    assert.equal(own.length, 1); assert.ok(j.messages.slice(own[0]).some((m: any) => m.role === 'tool'), 'while tools can still be used');
  } finally { await b.rig.close(); }
});

test('tests among the steps count, a fixed value is a fault of the check, and a line confirmed on this code stays confirmed', async () => {
  const page = { page: 'a.html' };
  const r = ready('settings are remembered', { ...page, steps: ['press 2', 'reload', 'js: speed === 2'], expect: ['no faults'] }), end = (said: string) => judge(r, trial(view('x'), view('x', 3), view('x'), view('x', 0, { said })));
  assert.equal(r.steps.length, 3); assert.equal(end('true').ok, true); assert.equal(end('false').ok, false);
  assert.throws(() => ready('the speed slider works', { ...page, steps: ['press 2'], expect: ['value changed: 2'] }), /wrong in the check, not on the page/);
  assert.match(report('a.html', parseSteps(['js "bulbs.length"']), trial(view('x'), view('x', null, { said: '"bulbs.length"' }))), /only the text you wrote: nothing was run/);
  const b = await bench();
  try {
    const line = { what: 'key 2 switches the lights', done: true, page: 'show.html', steps: ['press 2'], expect: 'looks changed' }, other = { what: 'the lights are pretty', done: false };
    b.state.next = [trial(view('a'), view('b', 9))];
    const j = await b.ask(b.write('show.html', '<p>1</p>'), b.plan(line, other), b.plan({ ...line, expect: 'it is nice' }, other));
    assert.equal(j.plan![0].by, 'atlas'); assert.equal(b.runs.length, 1);
  } finally { await b.rig.close(); }
});

test('a check without "done" is run as well, one for a page that is not there yet is kept, and a confirmed line does not vanish', async () => {
  const b = await bench();
  try {
    const line = (n: number) => ({ what: `key ${n} switches the lights`, page: 'show.html', steps: [`press ${n}`], expect: 'looks changed' }), yes = trial(view('a'), view('b', 9)), no = trial(view('a'), view('b'));
    // sent before the page is there: kept, and run by Atlas as soon as it is written
    b.state.next = [yes, no, yes];
    const j = await b.ask(b.plan(line(1), line(2)), b.write('show.html', '<p>1</p>'), b.plan(line(2)));
    const s = b.said(j), w = j.messages.find((m: any) => m.name === 'write_file').content;
    assert.match(s[0], /2 open/); assert.match(w, /are ticked: "key 1 [^]*do NOT work yet:\n- "key 2/);
    assert.match(s[1], /key 2 switches the lights \(Atlas checked it\)/); assert.match(s[1], /key 1 switches the lights \(Atlas checked it\)/, 'left out by the model, kept by Atlas');
    assert.equal(b.runs.length, 3);
  } finally { await b.rig.close(); }
  const r = ready('the slider moves', { page: 'a.html', steps: ['press 2', 'js width'], expect: ['value: 160'] }), end = (said: string) => judge(r, trial(view('x'), view('x', 3), view('x', 0, { said })));
  assert.equal(end('160').ok, true); assert.equal(end('80').ok, false); assert.match(end('80').facts, /width gave 80, not 160/);
  assert.throws(() => ready('the slider moves', { page: 'a.html', steps: ['press 2'], expect: ['value: 160'] }), /does not say what has this value/);
});

test('lights that stand still after Play do not follow the music', () => {
  const what = 'Play button plays Jingle Bells and the lights flash in time with the notes', r = ready(what, { page: 'a.html', steps: ['click Play'], expect: ['looks changed', 'sound'] }), sound = { heard: true, now: 1, later: 5, notes: [] };
  const v = judge(r, trial(view('x'), view('y', 0, { calmer: true, sound }))); assert.equal(v.ok, false); assert.match(v.facts, /what moved or flashed before stands still/);
  assert.equal(judge(r, trial(view('x'), view('y', 0, { livelier: true, sound }))).ok, true);
  assert.equal(judge(ready('Space stops the lights', { page: 'a.html', steps: ['press Space'], expect: ['looks changed'] }), trial(view('x'), view('y', 0, { calmer: true }))).ok, true);
});

test('a list of values is compared, and two checks in one are not cut in half', () => {
  const page = { page: 'a.html' }, r = ready('colors and speed are kept', { ...page, steps: ['press 2', 'reload', 'js [c, speed]'], expect: ['js: [5, 2.35]'] }), end = (said: string) => judge(r, trial(view('x'), view('x', 3), view('x', 0), view('x', 0, { said })));
  assert.equal(end('[5,2.35]').ok, true); assert.equal(end('[5,1]').ok, false);
  assert.throws(() => ready('the notes go on', { ...page, steps: ['press 2'], expect: ['js: t < 1, then t > 1.5'] }), /asks for two things one after the other/);
  const snow = ready('House at night with falling snow', { ...page, steps: ['wait 500'], expect: ['looks changed'] }); assert.equal(judge(snow, trial(view('x', null, { self: 0.07 }), view('x'))).ok, true);
});
