// The boxes that ask something must always fit the window, at every text size. One that was wider than
// its own frame once hid its only Close button. These rules keep that from coming back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(import.meta.dirname, '..', 'src', 'ui');
const rules = fs.readdirSync(dir).filter(f => f.endsWith('.css')).flatMap(file => {
  const css = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ file, sel: m[1].trim(), body: m[2] }));
});

test('only the common rule sizes a box; one kind of box may only say how wide it would like to be', () => {
  const own = rules.filter(r => r.sel.split(',').some(s => /^dialog\.confirm(\.[\w-]+|\[[^\]]*\]|:has\([^)]*\))*$/.test(s.trim())));
  const common = own.filter(r => r.sel === 'dialog.confirm');
  assert.equal(common.length, 1);
  assert.match(common[0].body, /max-height: calc\(var\(--vh\)/);
  assert.match(common[0].body, /width: min\(var\(--box-w, \d+px\), calc\(var\(--vw\)/);
  assert.match(common[0].body, /overflow: hidden auto/);
  assert.ok(own.length > 5, 'the rules for the other boxes were found');
  for (const r of own) if (r !== common[0]) assert.doesNotMatch(r.body, /(^|[\s;])(min-|max-)?(width|height|overflow)\s*:/, `${r.file}: ${r.sel}`);
});

test('nothing in the picture box asks for more room than the box has', () => {
  const pic = rules.filter(r => r.sel.includes('.pic-dialog'));
  assert.ok(pic.length);
  for (const r of pic) assert.doesNotMatch(r.body, /min-width/, r.sel);
});
