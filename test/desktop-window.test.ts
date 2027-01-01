// The window of the desktop app (src/desktop/window.cjs): its place, its messages, starting the core again, the question before it closes,
// and the keys for the text size. Electron itself does not run here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { makeRig, ROOT } from './helpers.ts';
import { sizeFor } from '../src/ui/text-keys.js';

const { placeFor, placeToKeep, isAway, makeTries, makeNews, NEWS, leaveQuestion, sessionOf, startingPage } = createRequire(import.meta.url)('../src/desktop/window.cjs');
const main = fs.readFileSync(path.join(ROOT, 'src/desktop/main.cjs'), 'utf8');

test('the window opens where it was left, and never on a screen that is gone', () => {
  const one = [{ x: 0, y: 0, width: 1920, height: 1040 }], two = [...one, { x: -2560, y: -200, width: 2560, height: 1400 }];
  const fresh = { width: 1280, height: 860, maximized: false }, left = { x: -2000, y: 50, width: 1400, height: 900, maximized: true };
  for (const nothing of [undefined, null, {}, { ...left, x: 'a' }, { ...left, width: Infinity }]) assert.deepEqual(placeFor(nothing, one), fresh);
  assert.deepEqual(placeFor(left, two), left);
  assert.deepEqual(placeFor(left, one), { width: 1400, height: 900, maximized: true }, 'the size stays, the place does not');
  assert.deepEqual(placeFor({ x: 100, y: 1030, width: 1000, height: 700 }, one), { width: 1000, height: 700, maximized: false }, 'its upper edge would be out of reach');
  assert.deepEqual(placeFor({ x: 10, y: 10, width: 5000, height: 100 }, one), { x: 10, y: 10, width: 1920, height: 600, maximized: false });
});

test('a screen that is scaled does not make the window grow a little at every start', () => {
  const areas = [{ x: 0, y: 0, width: 1920, height: 1040 }]; let saved: any = { x: 100, y: 50, width: 1111, height: 700, maximized: false };
  for (let i = 0; i < 20; i++) { const { maximized, ...asked } = placeFor(saved, areas); saved = { ...placeToKeep({ x: asked.x - 1, y: asked.y, width: asked.width + 4, height: asked.height + 3 }, asked), maximized }; }
  assert.deepEqual(saved, { x: 100, y: 50, width: 1111, height: 700, maximized: false });
  assert.deepEqual(placeToKeep({ x: 300, y: 51, width: 1400, height: 703 }, { x: 100, y: 50, width: 1111, height: 700 }), { x: 300, y: 50, width: 1400, height: 700 }, 'what the owner changed is kept');
  assert.deepEqual(placeToKeep({ x: 5, y: 6, width: 1283, height: 860 }, { width: 1280, height: 860 }), { x: 5, y: 6, width: 1280, height: 860 }, 'the first start asks for no place');
});

test('away: no window in front, one that is small or hidden, and a locked screen', () => {
  const w = (small = false, seen = true) => ({ isMinimized: () => small, isVisible: () => seen });
  assert.deepEqual([isAway(w(), false), isAway(null, false), isAway(w(true), false), isAway(w(false, false), false), isAway(w(), true)], [false, true, true, true, true]);
});

test('the core is started again a few times in a while, and later again', () => {
  const t = makeTries(3, 1000);
  assert.deepEqual([0, 10, 20, 30, 999, 1001, 1005].map(now => t.may(now)), [true, true, true, false, false, true, false]);
});

test('what waits for the owner is told once, only outside the window, and without what it is about', () => {
  const news = makeNews(1000), look = (o: object, away = true, now = 2000) => news({ state: { approvals: [], jobs: [] }, delivered: [], away, now, ...o });
  const ask = (id: string, space = 'home') => ({ state: { approvals: [{ id, space, summary: 'SECRET' }], jobs: [] } });
  assert.deepEqual(look(ask('1')), ['question']); assert.deepEqual(look(ask('1')), []);
  assert.deepEqual(look(ask('2', 'workspace')), ['work']);
  assert.deepEqual(look(ask('3'), false), [], 'it came while Atlas was in front'); assert.deepEqual(look(ask('3')), []);

  const due = (o: object) => ({ delivered: [{ id: 'r', userId: 'owner', dueAt: 1500, at: 1500, text: 'SECRET', ...o }] });
  assert.deepEqual(look(due({})), ['reminder']); assert.deepEqual(look(due({})), []);
  assert.deepEqual(look(due({ dueAt: 1600, at: 1600 })), ['reminder'], 'the next time of one that repeats');
  assert.deepEqual(look(due({ id: 'old', at: 900 })), []); assert.deepEqual(look(due({ id: 'kid', userId: 'kid' })), []); assert.deepEqual(look(due({ id: 'for', forId: 'kid' })), []);
  for (const n of Object.values(NEWS) as { title: string; body: string }[]) { assert.ok(n.title && n.body); assert.doesNotMatch(n.title + n.body, /SECRET|undefined/); }
});

test('the end of a long task is told, not of a short one, and not between two steps of it', () => {
  const run = (seconds: number, gapAt = -1, state = 'running') => {
    const news = makeNews(0), out: string[] = [];
    for (let s = 0; s < seconds + 20; s += 2) out.push(...news({ state: { jobs: s < seconds && s !== gapAt ? [{ workspaceId: 'w', space: 'workspace', state }] : [] }, delivered: [], away: true, now: s * 1000 }));
    return out;
  };
  assert.deepEqual(run(60), []); assert.deepEqual(run(200), ['task']); assert.deepEqual(run(200, 130), ['task']); assert.deepEqual(run(600, -1, 'paused'), []);
});

test('before Atlas closes it asks only when something would be lost', () => {
  assert.equal(leaveQuestion({ unsaved: false, working: false }), null);
  assert.equal(leaveQuestion({ unsaved: true, working: false }).detail.length, 1);
  const q = leaveQuestion({ unsaved: true, working: true, update: true }); assert.equal(q.detail.length, 2); assert.equal(q.message, 'Restart Atlas now?'); assert.equal(q.buttons[1], 'Cancel');
  // The question to the screens: the same one that a browser puts to a page that is left.
  const asked = /executeJavaScript\(`(!window\.dispatchEvent[^`]+)`\)/.exec(main)![1], page = (stays: boolean) => { const w = new EventTarget(); w.addEventListener('beforeunload', (e: any) => { if (stays) { e.preventDefault(); e.returnValue = ''; } }); return new Function('window', 'Event', `return ${asked}`)(w, Event); };
  assert.equal(page(true), true); assert.equal(page(false), false);
});

test('a window gets a sign-in of a core that was started again', async () => {
  const rig = await makeRig();
  try {
    const head = { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' };
    const { code } = await (await fetch(rig.core.url + '/api/safety/browser-code', { method: 'POST', headers: head, body: '{}' })).json() as { code: string };
    const value = sessionOf(await fetch(`${rig.core.url}/?code=${code}`, { redirect: 'manual' }));
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Cookie: 'atlas=' + value } })).status, 200);
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Cookie: 'atlas=x' } })).status, 401);
    const used = await fetch(`${rig.core.url}/?code=${code}`, { redirect: 'manual' }); assert.throws(() => sessionOf(used), /no sign-in/);
  } finally { await rig.close(); }
});

test('the small window while Atlas starts shows its words as words', () => assert.match(startingPage('a <b> & c', true), /<p role="status">a &#60;b&#62; &#38; c<\/p>$/));

test('Ctrl with plus, minus and 0 goes through the five text sizes and stops at the ends', () => {
  const to = (now: string, key: string, more = {}) => sizeFor(now, { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, code: '', key, ...more } as any);
  assert.equal(to('normal', '+'), 'large'); assert.equal(to('normal', '=', { shiftKey: true }), 'large'); assert.equal(to('larger', '+'), 'larger');
  assert.equal(to('normal', '-'), 'small'); assert.equal(to('smaller', '-'), 'smaller'); assert.equal(to('larger', '0'), 'normal'); assert.equal(to('small', 'à', { code: 'Digit0' }), 'normal');
  assert.equal(to('normal', '+', { ctrlKey: false }), null); assert.equal(to('normal', '+', { altKey: true }), null); assert.equal(to('normal', 'a'), null);
});
