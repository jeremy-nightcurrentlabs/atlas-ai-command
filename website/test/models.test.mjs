// The page "Which models fit your PC?" must say what Atlas says. Build first, then:   node --test website/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JS_STRINGS } from '../src/top.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), atlas = path.join(root, '..'), dist = path.resolve(process.env.SITE_DIST ?? path.join(root, 'dist'));
const page = fs.readFileSync(path.join(dist, 'models.html'), 'utf8'), seed = JSON.parse(fs.readFileSync(path.join(atlas, 'src/core/catalog/seed.json'), 'utf8'));
const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const rows = [...page.matchAll(/<tr data-kind="(\w+)" data-answers="([^"]+)" data-at="([^"]+)"><th scope="row"><code[^>]*>([^<]+)<\/code>([\s\S]*?)<\/tr>/g)].map(m => ({ kind: m[1], answers: decode(m[2]).split(';').map(a => a.split('|')), at: m[3].split(' '), name: decode(m[4]), rest: m[5] }));
let core, own, why = false;
try { core = { ...await import('../../src/core/catalog.ts'), ...await import('../../src/core/experts.ts') }; own = await import('../src/models.mjs'); } catch (e) { if (e.code !== 'ERR_UNKNOWN_FILE_EXTENSION') throw e; why = 'this Node.js cannot read Atlas\'s code'; }

test('every model in Atlas\'s list is on the page once, with its label', () => {
  assert.deepEqual(rows.map(r => r.name).sort(), seed.entries.map(e => e.name).sort());
  for (const e of seed.entries) { const r = rows.find(r => r.name === e.name); assert.equal(r.kind, e.kind, e.name); assert.equal(r.rest.includes('Not tried by us'), !!e.untried, e.name); assert.equal(r.rest.includes('Limits for business'), !!e.terms, e.name); }
  assert.ok(page.includes(`datetime="${seed.updatedAt.slice(0, 10)}"`));
});

test('each verdict is the one that Atlas\'s own functions give', { skip: why }, () => {
  for (const e of seed.entries) {
    const r = rows.find(r => r.name === e.name); let i = 0; assert.equal(r.at.length, own.CARDS.length * own.MEMORY.length);
    for (const card of own.CARDS) for (const memory of own.MEMORY) {
      const [word, , need] = r.answers[r.at[i++]], hw = own.pc(card, memory), said = e.variants.map(v => {
        const x = v.experts ?? core.guessExperts(e.base ?? e.id, v.sizeBytes);
        const f = e.kind === 'video' ? core.videoFitOf(v, e, hw) : e.kind === 'picture' ? core.pictureFitOf(v, e, hw, 'gpu') : core.fitOf(v.sizeBytes, e.mmproj?.sizeBytes ?? 0, hw, 'gpu', undefined, x);
        return `${f.fit === 'mixed' && x ? 'shared' : f.fit} ${(f.needMb / 1024).toFixed(1)} GB`;
      });
      assert.ok(said.includes(`${word} ${need}`), `${e.name}, ${card} and ${memory} GB: the page says "${word} ${need}", Atlas ${said}`);
      // A download that fits with room to spare is always the one that Atlas offers first.
      if (word !== 'great') assert.ok(!said.some(s => s.startsWith('great ')), `${e.name}, ${card} and ${memory} GB: another download runs well`);
    }
  }
});

test('the words are those of Atlas\'s Models screen, and all can be translated', { skip: why }, () => {
  const ui = fs.readFileSync(path.join(atlas, 'src/ui/models.js'), 'utf8'), js = fs.readFileSync(path.join(root, 'assets/site.js'), 'utf8');
  for (const [k, w] of Object.entries(own.FIT)) {
    assert.equal(new RegExp(`^  ${k}: \\{ label: '([^']+)'`, 'm').exec(ui)?.[1], w); assert.ok(JS_STRINGS.includes(w), w); assert.ok(js.includes(`${k}: '${w}'`), `site.js: ${w}`);
  }
});
