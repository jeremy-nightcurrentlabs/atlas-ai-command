// What Atlas knows about itself when somebody asks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aboutAtlas, steps, TOPICS } from '../src/core/home/about.ts';
import { ROOT } from './helpers.ts';

test('the steps come only when somebody asks for them, and the right ones', () => {
  for (const [q, has] of [
    ['How do I set up my home assistant?', /Abilities/], ['What can you do?', /Setting up the home assistant/], ['Can I talk to you from my phone? How do I connect Telegram?', /BotFather/], ['where can I change your voice', /54 voices/], ['How do I add a model from the internet?', /Good choices|Add a brain/],
    ['How can I make you wait longer when I pause?', /how long Atlas waits/], ['how do I invite a guest', /Invite someone/], ['How do I link another PC?', /six digits/],
  ] as const) assert.match(steps(q), has, q);
  for (const q of ['Hello', 'What is 5 times 7?', 'Tell me a joke', 'The weather is nice', '']) assert.equal(steps(q), '', q);
  assert.ok(steps('how do I set up phone car voice model browser picture tools mail'.repeat(9)).length < 3500, 'never more than four of them');
  assert.match(aboutAtlas('Hello', true), /live conversation/); assert.ok(aboutAtlas('Hello', true).length < 1200); assert.match(aboutAtlas('How do I set up my home assistant?', false), /Only the owner/); assert.doesNotMatch(aboutAtlas('How do I set up my home assistant?', false), /press Connect it/);
});

test('the names it gives are those on the screens', () => {
  const dir = path.join(ROOT, 'src/ui'), all = fs.readdirSync(dir).filter(f => /\.(?:js|html)$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n').replaceAll('\\\'', '\'') + fs.readFileSync(path.join(ROOT, 'src/core/home/about.ts'), 'utf8').replace(/export const TOPICS[\s\S]*?\n\];/, '');
  const text = TOPICS.map(t => t.steps).join('\n'), names = [...text.matchAll(/"([^"]+)"/g)].map(m => m[1]).filter(n => !/^remind me/.test(n)), pressed = [...text.matchAll(/\bpress ((?:[A-Z][\w-]*)(?: (?!and |under |beside |on |for |to |in |one )[a-z][\w-]*| PC)*)/g)].map(m => m[1].replace(/ (?:there|describe it|it with).*$/, ''));
  assert.ok(names.length > 10 && pressed.length > 10); for (const n of [...names, ...pressed]) assert.ok(all.includes(n), `"${n}" is on no screen`);
});
