// Tips: one a day on all screens together, a no is for good, and a feature is only offered where it can be used and is not on yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
// @ts-expect-error a page of the screens, without types
import { choose, readKept, setTips, tipsOn, used } from '../src/ui/tips.js';
// @ts-expect-error a page of the screens, without types
import { moment, workspaceFeatures } from '../src/ui/ws-features.js';

const kept = (o = {}) => readKept(JSON.stringify(o)), yes = () => true;
const A = { id: 'a', fits: yes }, B = { id: 'b', fits: yes }, DAY = '2027-1-5';

test('one tip a day, on all screens together, whether it was answered or not', () => {
  assert.equal(choose([A, B], kept(), DAY), A);
  assert.equal(choose([A, B], kept({ gone: { a: 1 }, rest: DAY }), DAY), null, 'answered today');
  assert.equal(choose([A, B], kept({ gone: { a: 1 }, rest: '2027-1-4' }), DAY), B, 'the next day');
  const seen = kept({ seen: { a: [DAY] } });
  assert.equal(choose([A, B], seen, DAY), A, 'the same one may stand there all day');
  assert.equal(choose([B], seen, DAY), null, 'but no other one, also on another screen');
});

test('a no is for good, and a tip that is not answered stops after three days', () => {
  assert.equal(choose([A], kept({ gone: { a: 1 } }), DAY), null);
  assert.equal(choose([A], kept({ seen: { a: ['1', '2'] } }), DAY), A);
  assert.equal(choose([A], kept({ seen: { a: ['1', '2', DAY] } }), DAY), A, 'the third day is not cut short');
  assert.equal(choose([A], kept({ seen: { a: ['1', '2', '3'] } }), DAY), null);
  assert.equal(choose([A], kept({ off: true }), DAY), null);
});

test('no tip for what is on already, cannot be used, does not fit or only stands in the list', () => {
  for (const no of [{ on: yes }, { cannot: () => 'Open a folder first.' }, { fits: () => false }, { fits: undefined }]) assert.equal(choose([{ ...A, ...no }], kept(), DAY), null, JSON.stringify(Object.keys(no)));
});

test('whatever was kept wrongly counts as nothing', () => {
  for (const odd of [null, '', 'x', '[]', 'null', '{"off":"yes","gone":[1],"seen":7,"rest":3}']) assert.deepEqual(readKept(odd), { off: false, gone: {}, seen: {}, rest: '' });
  assert.equal(choose([A], kept({ seen: { a: 'x' } }), DAY), A);
});

test('the switch and what the person found without help are kept with the other choices about the screens', () => {
  const store = new Map<string, string>();
  (globalThis as any).window = { atlasKeep: { get: (k: string) => store.get(k) ?? null, set: (k: string, v: string) => store.set(k, v) } };
  try {
    assert.equal(tipsOn(), true); setTips(false); assert.equal(tipsOn(), false); used('a'); setTips(true);
    assert.deepEqual([...store.keys()], ['atlas.tips']); assert.equal(choose([A], readKept(store.get('atlas.tips')!), DAY), null);
  } finally { delete (globalThis as any).window; }
});

test('each tip of the Workspace comes at its own moment', () => {
  const at: any = { turns: [], write: true, own: 1, online: false, page: '' };
  const list: any[] = []; const o: any = new Proxy({ open: yes, write: () => at.write, turns: () => at.turns, looks: () => ({ backup: false, second: false, own: at.own, online: at.online }), plans: yes, hears: yes, roomy: yes, page: () => at.page, pageOpen: () => !!at.page }, { get: (t: any, k) => t[k] ?? (() => false) });
  workspaceFeatures(o, (_: string, f: any) => list.push(f));
  const now = () => choose(list, kept(), DAY)?.id, turn = (more = {}) => ({ done: true, question: 'Hi', text: 'Hello', ...more });
  assert.equal(now(), undefined, 'nothing before the first answer');
  at.turns = [turn()]; assert.equal(now(), undefined);
  at.turns = [turn({ files: [{ path: 'a.js' }] })]; assert.equal(now(), undefined, 'one model alone has no backup');
  at.own = 2; assert.equal(now(), 'ws-backup'); at.own = 1; at.online = true; assert.equal(now(), 'ws-second');
  at.write = false; assert.equal(now(), undefined, 'a folder that may only be looked at'); at.write = true;
  at.turns = [turn({ files: [{ path: 'a.js' }], undone: { undone: ['a.js'] } })]; assert.equal(now(), undefined, 'the work was taken back');
  at.turns = [turn({ question: 'x'.repeat(200) })]; assert.equal(now(), 'ws-plan');
  at.turns = [turn({ question: 'x'.repeat(200), kind: 'build' })]; assert.equal(now(), undefined, 'it was planned already');
  at.turns = [turn({ text: 'x'.repeat(3000) })]; assert.equal(now(), 'ws-wide');
  at.turns = [turn(), turn(), turn()]; assert.equal(now(), 'ws-live');
  at.turns = []; at.page = 'index.html'; assert.equal(now(), 'ws-point');
  assert.deepEqual(moment([{ done: true, error: 'no' }, { done: false }]), { asked: 0, changed: false, longAsk: false, longAnswer: false });
  // What lets a model do more, and what the person turned off, is never pushed.
  for (const id of ['ws-free', 'ws-check']) assert.equal(list.find(f => f.id === id).fits, undefined, id);
});

test('every feature says what it is, and its words hold no long dash', () => {
  const list: any[] = []; workspaceFeatures(new Proxy({}, { get: () => () => false }), (_: string, f: any) => list.push(f));
  assert.equal(new Set(list.map(f => f.id)).size, list.length);
  for (const f of list) { for (const k of ['id', 'icon', 'title', 'text', 'button']) assert.ok(f[k], `${f.id} ${k}`); assert.doesNotMatch(f.title + f.text + f.button, /[–—!]/); assert.equal(typeof f.run, 'function', f.id); }
  const icons = fs.readFileSync(path.join(ROOT, 'src', 'ui', 'icons.js'), 'utf8'); for (const f of list) assert.match(icons, new RegExp(`^  ${f.icon}: `, 'm'), f.icon);
});
