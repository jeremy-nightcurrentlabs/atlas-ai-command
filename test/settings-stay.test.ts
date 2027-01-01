// A setting stays where it is when it is changed. Columns that a browser balances by itself move whole groups as soon as one of them grows.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('the groups of the Settings screen have columns of their own', () => {
  const css = fs.readFileSync(new URL('../src/ui/page-settings.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '');
  for (const [, name, rules] of css.matchAll(/([^{}]*\.set-[^{}]*)\{([^{}]*)\}/g)) assert.doesNotMatch(rules, /(?:^|[;\s])(?:columns|column-count|column-width)\s*:/, name.trim());
});
