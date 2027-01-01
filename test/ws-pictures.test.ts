// The pictures of a project on the screen: what is said while they are made, how long it takes, and the promises the screens make.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { cropOf, farPercent, leftWords, phaseWords, roomWords } from '../src/ui/ws-pictures.js';

const read = (f: string) => fs.readFileSync(path.join(ROOT, 'src', 'ui', f), 'utf8');
const batch = (phase: string, states: string[], more = {}) => ({ id: 'b', ws: 'w', phase, model: 'Painter', items: states.map((state, i) => ({ path: `${i}.png`, state })), startedAt: 0, ...more });

test('each step says in plain words what happens', () => {
  const swap = { writer: 'Writer' };
  assert.equal(phaseWords(batch('load', ['waiting', 'waiting'], swap)), 'Loading Painter, which makes the pictures');
  assert.match(roomWords(batch('load', ['waiting'], swap)), /^Writer leaves the graphics card for a moment/);
  assert.equal(roomWords(batch('load', ['waiting'])), '', 'nothing about room where both fit');
  assert.equal(phaseWords(batch('make', ['done', 'making', 'waiting', 'photo'])), 'Making picture 2 of 3', 'a place for a photo is not one of them');
  assert.equal(phaseWords(batch('make', ['making'])), 'Painter is making the picture');
  assert.equal(phaseWords(batch('back', ['done', 'done'], swap)), '2 pictures ready. Loading Writer again');
  assert.equal(phaseWords(batch('done', ['done', 'photo'])), '1 picture made with Painter');
  assert.equal(phaseWords(batch('done', ['photo', 'photo'])), '2 places for your photos');
  assert.equal(phaseWords(batch('done', ['done', 'failed'])), '1 of 2 pictures made');
  assert.equal(phaseWords(batch('later', ['waiting', 'waiting', 'photo'])), '2 pictures to be made when the work is built');
  assert.equal(leftWords(batch('later', ['waiting'])), '');
  assert.equal(phaseWords(batch('stopped', ['done', 'failed'])), 'Stopped after 1 picture');
  assert.equal(phaseWords(batch('stopped', ['failed'])), 'No pictures were made, because this was stopped');
});

test('the time left is told when it is known, and never made up', () => {
  assert.match(leftWords(batch('load', ['waiting'])), /does not know yet/);
  assert.equal(leftWords(batch('make', ['making'], { until: 41_000 }), 0), 'About 45 seconds left');
  assert.equal(leftWords(batch('make', ['making'], { until: 150_000 }), 0), 'About 3 minutes left');
  assert.equal(leftWords(batch('make', ['making'], { until: 10 }), 500), 'Almost ready');
  assert.equal(leftWords(batch('done', ['done'])), '');
  assert.equal(leftWords(batch('download', ['waiting'])), 'Starting');
  assert.match(leftWords(batch('download', ['waiting'], { download: { done: 1e9, total: 4e9 } })), / of /);
  assert.equal(farPercent(batch('download', ['waiting'], { download: { done: 1, total: 4 } })), 25);
  assert.equal(farPercent(batch('load', ['waiting'])), undefined);
  const half = batch('make', ['done', 'making', 'photo']);
  Object.assign(half.items[1], { step: 4, of: 8 });
  assert.equal(farPercent(half), 75);
});

test('a photo fills its place without being pulled out of shape', () => {
  assert.deepEqual(cropOf(1000, 1000, 500, 500), { x: 0, y: 0, w: 1000, h: 1000 });
  const wide = cropOf(4000, 3000, 600, 600);
  assert.deepEqual([wide.x, wide.y, wide.w, wide.h], [500, 0, 3000, 3000]);
  const tall = cropOf(3000, 4000, 600, 600);
  assert.ok(tall.w === 3000 && tall.h === 3000 && tall.y < 500, 'less is cut off above a face');
});

test('the live news reaches the screen, and what a model said is never written into the page as code', () => {
  assert.match(read('app.js'), /pictures: \[\]/);
  assert.match(read('app.js'), /for \(const ev of \[[^\]]*'pictures'/);
  assert.match(read('index.html'), /ws-pictures\.css/);
  assert.doesNotMatch(read('ws-pictures.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
});
