// The second opinion on the screen: what is said about each file, the price and the result, and the promises the screens make.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { costWords, fileWords, firstTicks, headWords, money } from '../src/ui/ws-second.js';

const read = (f: string) => fs.readFileSync(path.join(ROOT, 'src', 'ui', f), 'utf8');

test('a price is told when it is known, and never made up', () => {
  assert.equal(money(0.004), 'less than $0.01');
  assert.equal(money(1.5), '$1.50');
  assert.match(costWords({ online: true, company: 'Acme', cost: 0.08 }), /^Costs about \$0\.08 .* Acme\.$/);
  assert.match(costWords({ online: true, company: 'Acme' }), /does not know the price/);
  assert.match(costWords({ online: false }), /costs nothing/);
});

test('each file says whether it goes along, how much of it, and what was blacked out', () => {
  assert.equal(fileWords({ send: 'no', off: 'you' }), 'Stays here');
  assert.match(fileWords({ send: 'no', off: 'data' }), /looks like data/);
  assert.equal(fileWords({ send: 'no', off: 'room' }), 'Too long to go along');
  assert.equal(fileWords({ send: 'whole', why: 'changed', change: 'made' }), 'New');
  assert.equal(fileWords({ send: 'changes', why: 'changed', change: 'changed', hidden: 2 }), 'Only the changed places. 2 passwords or keys blacked out');
});

test('the result is no better than what was said, and only faults Atlas found in the files are ticked', () => {
  const r = (verdict: string, findings: object[] = []) => ({ model: 'Big', opinion: { verdict }, findings });
  assert.equal(headWords(r('good')).tone, 'good');
  assert.equal(headWords(r('unclear')).text, 'Big gave no clear answer');
  assert.equal(headWords(r('good', [{ id: '1' }])).text, 'Big found 1 fault');
  assert.equal(headWords(r('problems')).tone, 'warn');
  assert.deepEqual(firstTicks({ findings: [{ id: '1', placed: true }, { id: '2', placed: false }] }), ['1']);
});

test('the live news reaches the screen, and nothing a model said is written into the page as code', () => {
  const app = read('app.js');
  assert.match(app, /'second-look': \[\]/);
  assert.match(app, /for \(const ev of \[[^\]]*'second-look'/);
  // Words of a model are not put through the translator of the screens.
  for (const said of ['f.title', 'f.why', 'f.how', 'opinion.summary', 'w.why']) assert.match(read('ws-second.js'), new RegExp(String.raw`\.\.\.SAID, text: ${said.replace('.', '\\.')}\b`));
  assert.doesNotMatch(read('ws-second.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
});
