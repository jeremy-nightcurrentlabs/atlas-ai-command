// What the pages say about Atlas must be what Atlas's own code says: the names of its buttons, and how many models its list has.
//   node --test website/test/facts.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), atlas = path.join(root, '..');
const under = (dir, ends) => fs.readdirSync(dir, { recursive: true }).map(String).filter(f => ends.test(f)).map(f => ({ f: f.replace(/\\/g, '/'), s: fs.readFileSync(path.join(dir, f), 'utf8') }));
const decode = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const pages = under(path.join(root, 'content'), /\.html$/), code = decode(under(path.join(atlas, 'src'), /\.(?:js|ts|mjs|cjs|html)$/).map(x => x.s).join('\n') + fs.readFileSync(path.join(atlas, 'mobile/src-tauri/src/on-pc.js'), 'utf8')).replace(/\\'/g, "'");

// Labels that are not in Atlas's source word for word. A pattern is the piece of Atlas's code that puts the text together, so it is noticed when that changes.
const ELSEWHERE = new Set([
  'More info', 'Run anyway', // The warning of Windows before a program that is not signed
  'Windows Security', 'App & browser control', // Settings of Windows
  'Performance', 'GPU', 'Dedicated GPU memory', // Task Manager of Windows
  'Additional Drivers', 'Apply changes', 'Driver Manager', 'Apply Changes', // The driver programs of Ubuntu and Linux Mint
  'Report a vulnerability', // A button of GitHub
  'Share', // A button of Tailscale
]);
const TOGETHER = {
  'Automatic': ["'Automatic (Atlas chooses)'"],
  'Seed': ["'Seed (optional)'"],
  'Checked by Atlas': ['`Checked by Atlas: ${'],
  'Not checked by Atlas': ['`Not checked by Atlas. The model says: ${'],
  'Not possible yet': ['`Not possible yet: Atlas on ${'],
  'What Atlas compared': ['`What Atlas compared (${'],
  'Run with reduced rights': ["'Run with reduced rights in'"],
  'Run with FULL rights': ["'Run with FULL rights in'"],
  'Keep this picture': ['Keep this ${thing}', "'picture'"],
  'Keep this video': ['Keep this ${thing}', "'video'"],
  'Step 3 of 8, drawing': ["`Step ${p.done} of ${p.total}${st ? ', ' + st : ''}`", "'drawing'"],
  'Turn it off for 15 minutes': ['`Turn it off ${forWords(m)}`', "'for 15 minutes'"],
  'Yes, my work may be sent to OpenAI when I choose this brain': ['Yes, my work may be sent to ${w.to} when I choose this brain', "to: 'OpenAI'"],
  'Yes, my work may be sent to xAI when I choose this brain': ['Yes, my work may be sent to ${w.to} when I choose this brain', "to: 'xAI'"],
};

test('the name of every button and screen is written as in Atlas', () => {
  const labels = new Map(), wrong = [];
  for (const { f, s } of pages) for (const [, x] of s.matchAll(/<b class="ui">([\s\S]*?)<\/b>/g)) { const t = decode(x.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim(); labels.set(t, [...(labels.get(t) ?? []), f]); }
  assert.ok(labels.size > 300);
  // The whole label, between two quotes or between two tags. "Open" in the middle of a sentence is not a button.
  const whole = t => new RegExp(`['"\`>]\\s*${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*['"\`<]`).test(code);
  for (const [t, where] of labels) if (!ELSEWHERE.has(t) && !(Object.hasOwn(TOGETHER, t) ? TOGETHER[t].every(x => code.includes(x)) : whole(t))) wrong.push(`"${t}" on ${[...new Set(where)].join(', ')}`);
  assert.deepEqual(wrong, []);
  for (const t of [...ELSEWHERE, ...Object.keys(TOGETHER)]) assert.ok(labels.has(t), `"${t}" is on no page any more: take it off the list in this test`);
});

test('the numbers of models are those of the list that Atlas comes with', () => {
  const { entries } = JSON.parse(fs.readFileSync(path.join(atlas, 'src/core/catalog/seed.json'), 'utf8')), n = k => entries.filter(e => e.kind === k).length;
  const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'], word = x => WORDS[x] ?? String(x);
  const said = (f, ...texts) => { const s = pages.find(p => p.f === f).s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' '); for (const t of texts) assert.ok(s.toLowerCase().includes(t.toLowerCase()), `${f} must say "${t}"`); };
  said('index.html', `${entries.length} models: ${n('text')} for text, ${n('picture')} for pictures and ${n('video')} for videos`);
  said('features.html', `${n('text')} text, ${n('picture')} picture and ${n('video')} video models`);
  said('guides/models.html', `Atlas lists ${word(n('picture'))} picture models`, `There are ${word(n('video'))} video models`);
  said('tested.html', `of the ${word(n('picture'))} picture models in the list`);
});
