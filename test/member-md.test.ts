// The Markdown of an answer on the phone page: nothing in it can do harm, no word is lost, and while it is being written
// only its end changes. A very small stand-in for the page is enough for this.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';

class El {
  tag: string; data = ''; childNodes: El[] = []; parentNode: El | null = null; attrs: Record<string, string> = {}; className = '';
  classList = { add: (c: string) => { if (!this.className.split(' ').includes(c)) this.className = `${this.className} ${c}`.trim(); } };
  constructor(tag: string, data = '') { this.tag = tag; this.data = data; }
  get tabIndex() { return Number(this.attrs.tabindex); }
  set tabIndex(n: number) { this.attrs.tabindex = String(n); }
  get textContent(): string { return this.tag === '#text' ? this.data : this.childNodes.map(c => c.textContent).join(''); }
  set textContent(v: string) { for (const c of this.childNodes) c.parentNode = null; this.childNodes = v ? [new El('#text', v)] : []; }
  setAttribute(n: string, v: string) { if (n === 'class') this.className = v; else this.attrs[n] = String(v); }
  removeAttribute(n: string) { if (n === 'class') this.className = ''; else delete this.attrs[n]; }
  appendData(v: string) { this.data += v; }
  append(...kids: El[]) { for (const k of kids) { k.remove(); k.parentNode = this; this.childNodes.push(k); } }
  remove() { if (this.parentNode) { const all = this.parentNode.childNodes; all.splice(all.indexOf(this), 1); this.parentNode = null; } }
  replaceWith(o: El) { o.remove(); const p = this.parentNode!; p.childNodes[p.childNodes.indexOf(this)] = o; o.parentNode = p; this.parentNode = null; }
}
let render: (el: El, text: unknown, o?: { code?: (lang: string, text: string, before: string) => El; live?: boolean }) => void;
before(async () => {
  (globalThis as any).document = { createElement: (t: string) => new El(t), createTextNode: (d: string) => new El('#text', d) };
  ({ render } = await import(new URL('../src/ui/member/md.js', import.meta.url).href));
});

const box = (lang: string, text: string) => { const e = new El('box'); e.attrs.lang = lang; e.append(new El('#text', text)); return e; };
const show = (text: unknown, live = false) => { const el = new El('div'); render(el, text, { code: box, live }); return el; };
/** The tree as short HTML. Attributes that stand everywhere are left out. */
function html(el: El, all = false): string {
  if (el.tag === '#text') return el.data;
  const attrs = Object.entries(el.attrs).filter(([n]) => all || !['dir', 'translate', 'target', 'rel', 'tabindex', 'role'].includes(n)).map(([n, v]) => ` ${n}="${v}"`).join('');
  return `<${el.tag}${el.className ? ` class="${el.className}"` : ''}${attrs}>${el.childNodes.map(c => html(c, all)).join('')}</${el.tag}>`.replaceAll('></br>', '>').replaceAll('></hr>', '>');
}
const inner = (text: string, live = false) => show(text, live).childNodes.map(c => html(c)).join('');
const line = (text: string, live = false) => { const h = inner(text, live); assert.match(h, /^(?:<p>[^]*<\/p>)?$/); return h.slice(3, -4); };
const every = (el: El, out: El[] = []): El[] => { for (const c of el.childNodes) { out.push(c); every(c, out); } return out; };
const same = (cases: Array<[string, string]>, f: (t: string) => string) => { for (const [text, want] of cases) assert.equal(f(text), want, text); };

test('words in a line: bold, italic, code, links and what only looks like them', () => {
  same([
    ['a **b** c', 'a <strong>b</strong> c'], ['__b c__ and *i* and _i_', '<strong>b c</strong> and <em>i</em> and <em>i</em>'], ['***both***', '<em><strong>both</strong></em>'],
    ['**a *b* c**', '<strong>a <em>b</em> c</strong>'], ['~~gone~~ but ~5', '<s>gone</s> but ~5'],
    ['`a*b*` and ``x ` y``', '<code>a*b*</code> and <code>x ` y</code>'], ['`` `ls` ``', '<code>`ls`</code>'],
    ['snake_case_word 2*3*4 2**3**4 x**2 + y**2 a * b * c', 'snake_case_word 2*3*4 2**3**4 x**2 + y**2 a * b * c'], ['open __init__.py', 'open __init__.py'],
    ['这是**重点**内容，**重点：**内容', '这是<strong>重点</strong>内容，<strong>重点：</strong>内容'], ['**Note:**text', '<strong>Note:</strong>text'], ['(**a**) *(**b**)*', '(<strong>a</strong>) <em>(<strong>b</strong>)</em>'],
    [String.raw`\*no\* 1\. C:\Users`, '*no* 1. C:\\Users'], ['$a_1$ and $$x_{i}^{*} * y_*$$', '$a_1$ and $$x_{i}^{*} * y_*$$'], [String.raw`\(x_1\) \[x^2\] \[a\]`, String.raw`\(x_1\) \[x^2\] [a]`], ['$5 or **$6**', '$5 or <strong>$6</strong>'],
    ['one\ntwo  \nthree<br>four', 'one<br>two<br>three<br>four'], ['a & b &amp; c&nbsp;d &x;', 'a & b & c\u00A0d &x;'],
    ['open ** and ` and [ and ]( and *', 'open ** and ` and [ and ]( and *'], ['a[0] and [1]', 'a[0] and [1]'],
    ['[a **b**](https://x.y/z_(q) "t").', '<a href="https://x.y/z_(q)">a <strong>b</strong></a>.'], ['**[a](https://x.y)**', '<strong><a href="https://x.y">a</a></strong>'],
    ['See https://x.y/a_b_c?d=1, or (https://x.y/(z)). www.x.org!', 'See <a href="https://x.y/a_b_c?d=1">https://x.y/a_b_c?d=1</a>, or (<a href="https://x.y/(z)">https://x.y/(z)</a>). <a href="https://www.x.org">www.x.org</a>!'],
    ['**https://x.y** <https://x.y/*> <me@x.y>', '<strong><a href="https://x.y">https://x.y</a></strong> <a href="https://x.y/*">https://x.y/*</a> <a href="mailto:me@x.y">me@x.y</a>'],
    ['[https://x.y](https://x.y) [m](mailto:me@x.y)', '<a href="https://x.y">https://x.y</a> <a href="mailto:me@x.y">m</a>'],
  ], line);
});

test('nothing in an answer can do harm, and what is refused can still be read', () => {
  same([
    ['<img src=x onerror=alert(1)><script>x</script>', '<img src=x onerror=alert(1)><script>x</script>'],
    ['[a](javascript:alert(1)) [b](JaVaScript:x) [c](data:text/html,x)', 'a (javascript:alert(1)) b (JaVaScript:x) c (data:text/html,x)'],
    ['[a.ts](src/a.ts) [same.ts](same.ts) [part](#part) [n](<javascript:x>)', 'a.ts (src/a.ts) same.ts part n (javascript:x)'],
    ['![a cat](https://x.y/c.png) ![](https://x.y) ![b](data:image/png;base64,AAAA)', '<a href="https://x.y/c.png">a cat</a> <a href="https://x.y">https://x.y</a> b'],
    ['[![alt](https://x.y/i.png)](https://x.y)', '<a href="https://x.y">alt</a>'], ['[https://bad.x](https://x.y)', '<a href="https://x.y">https://bad.x</a>'],
  ], line);
  const all = every(show('<b>x</b> [a](https://x.y) ![p](https://x.y/p.png)\n\n```html\n<script>\n```\n\n<iframe src="https://x.y"></iframe>'));
  for (const e of all) assert.ok(['p', 'a', 'box', '#text'].includes(e.tag), e.tag);
  for (const a of all.filter(e => e.tag === 'a')) assert.deepEqual([a.attrs.target, a.attrs.rel], ['_blank', 'noopener noreferrer']);
});

test('headings, lines, quotes and tables', () => {
  same([
    ['# A\n## B ##\n#### C#\n#no\nBig\n===\n---\n***', '<h2 class="md-h1">A</h2><h3 class="md-h2">B</h3><h5 class="md-h3">C#</h5><p>#no</p><h2 class="md-h1">Big</h2><hr><hr>'.replace('<p>#no</p><h2 class="md-h1">Big</h2>', '<p>#no<br>Big<br>===</p>')],
    ['Big\n===\nx', '<h2 class="md-h1">Big</h2><p>x</p>'],
    ['> a\n> b\n>\n> > c\nd', '<blockquote><p>a<br>b</p><blockquote><p>c</p></blockquote></blockquote><p>d</p>'],
    ['T:\n| a | b | c |\n|:--|:-:|--:|\n| `x|y` | p \\| q | **3** |\n| 1 |\nend', '<p>T:</p><div class="md-table" aria-label="Table"><table><thead><tr><th>a</th><th class="md-center">b</th><th class="md-end">c</th></tr></thead><tbody><tr><td><code>x|y</code></td><td class="md-center">p | q</td><td class="md-end"><strong>3</strong></td></tr><tr><td>1</td></tr></tbody></table></div><p>end</p>'],
    ['a | b\n--- | ---\n1 | 2', '<div class="md-table" aria-label="Table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>'],
    ['a | b\nc | d', '<p>a | b<br>c | d</p>'],
  ], inner);
});

test('lists: numbers, nesting, things to do, more than one paragraph, and code inside', () => {
  same([
    ['- a\n* b\n\ntext', '<ul><li><p>a</p></li><li><p>b</p></li></ul><p>text</p>'],
    ['Do:\n1. a\n  - b\n    - c\n2. d', '<p>Do:</p><ol><li><p>a</p><ul><li><p>b</p><ul><li><p>c</p></li></ul></li></ul></li><li><p>d</p></li></ol>'],
    ['1. a\n- x\n2. b', '<ol><li><p>a</p></li></ol><ul><li><p>x</p></li></ul><ol start="2"><li><p>b</p></li></ol>'],
    ['1. a\n```sh\nls\n```\n2. b\n3. c', '<ol><li><p>a</p></li></ol><box lang="sh">ls</box><ol start="2"><li><p>b</p></li><li><p>c</p></li></ol>'],
    ['1. a\n1. b\n5) c', '<ol><li><p>a</p></li><li><p>b</p></li><li value="5"><p>c</p></li></ol>'],
    ['- a\n\n  more\n- b\nlazy', '<ul class="md-loose"><li><p>a</p><p>more</p></li><li><p>b<br>lazy</p></li></ul>'],
    ['1. a\n\n   ```js\n   x\n     y\nz\n   ```\n\n2. b', '<ol class="md-loose"><li><p>a</p><box lang="js">x\n  y\nz</box></li><li><p>b</p></li></ol>'],
    ['- ```\n  x\n  ```\n- y', '<ul><li><box lang="">x</box></li><li><p>y</p></li></ul>'],
    ['- [x] a\n- [ ] b', '<ul><li class="md-task"><span class="md-box md-done" aria-label="Done"></span><div><p>a</p></div></li><li class="md-task"><span class="md-box" aria-label="To do"></span><div><p>b</p></div></li></ul>'],
    ['9. a\n10. b', '<ol class="md-tens" start="9"><li><p>a</p></li><li><p>b</p></li></ol>'], ['It was in\n2024. Then', '<p>It was in<br>2024. Then</p>'], ['-5 and +1', '<p>-5 and +1</p>'],
  ], inner);
});

test('code goes to the page with its language and the words above it', () => {
  const calls: string[][] = [];
  const run = (text: string, live = false) => { calls.length = 0; const el = new El('div'); render(el, text, { live, code: (...a) => { calls.push(a); return box(a[0], a[1]); } }); return calls; };
  assert.deepEqual(run('In `a.js`:\n```js title=x\na\n\n\tb\n```\nthen\n  ~~~~ PY\n  ```\n   c\n    ~~~~'), [['js', 'a\n\n\tb', 'In `a.js`:'], ['PY', '```\n c', 'then']].map((c, i) => (i === 0 ? [c[0], c[1], '\nIn `a.js`:'] : c)));
  assert.deepEqual(run('```\nnever closed'), [['', 'never closed', '\n']]);
  assert.deepEqual(run('**b.py**\n\n1. x\n   ```py\n   y\n   ```')[0].slice(0, 2), ['py', 'y']);
  assert.match(calls[0][2], /\*\*b\.py\*\*\n\nx$/);
  // A box that can't be made, or no maker of boxes at all: the code is still there.
  const el = new El('div'), { error } = console; console.error = () => { /* expected */ };
  try { render(el, '```\nx\n```', { code: () => { throw new Error('no'); } }); } finally { console.error = error; }
  assert.equal(html(el), '<div class="md"><div class="code"><pre><code>x</code></pre></div></div>');
});

test('while an answer is written, open marks are closed or not shown', () => {
  same([
    ['a **b', 'a <strong>b</strong>'], ['a **b*', 'a <strong>b</strong>'], ['a **', 'a'], ['a *', 'a'], ['***a**', '<em><strong>a</strong></em>'], ['a `b', 'a <code>b</code>'], ['a ``b`', 'a <code>b</code>'], ['a `', 'a'],
    ['a [b', 'a b'], ['a [b]', 'a b'], ['a [**b**](https://x', 'a <strong>b</strong>'], ['a ![b](data:image/png;base64,AAA', 'a b'], ['a ~~b~', 'a <s>b</s>'], ['x[0', 'x[0'], ['text\n-', 'text'], ['text\n1.', 'text'], ['text\n##', 'text'], ['a\\', 'a'],
  ], t => line(t, true).replace(/ $/, ''));
  for (const half of ['#', '-', '**', '`', '``', '|', '>', '---'.slice(1)]) assert.equal(inner(half, true), '', half);
  assert.equal(inner('| a | **b', true), '<div class="md-table" aria-label="Table"><table><thead><tr><th>a</th><th><strong>b</strong></th></tr></thead></table></div>');
  assert.equal(inner('| a | b |\n|--', true), inner('| a | b |\n|---|---|\n|', true));
  assert.equal(inner('open **mark\n\nnext', true), '<p>open **mark</p><p>next</p>');
  assert.equal(inner('```js\na\n``', true), '<div class="code live"><pre aria-label="Code"><code>a</code></pre></div>');
});

test('what did not change keeps its place on the page', () => {
  const el = new El('div'); let made = 0;
  const step = (text: string, live = true) => render(el, text, { live, code: (l, t) => { made++; return box(l, t); } });
  step('# T\n\none *two* thr'); const [h, p] = el.childNodes, [first, em, last] = p.childNodes;
  step('# T\n\none *two* three\n\n- a\n  ```js\n  x');
  assert.ok(el.childNodes[0] === h && el.childNodes[1] === p && p.childNodes[0] === first && p.childNodes[1] === em && p.childNodes[2] === last);
  assert.equal(last.data, ' three'); assert.equal(made, 0);
  const [, , ul] = el.childNodes, live = every(ul).find(e => e.tag === 'pre')!;
  step('# T\n\none *two* three\n\n- a\n  ```js\n  xy'); assert.ok(every(ul).includes(live) && made === 0);
  step('# T\n\none *two* three\n\n- a\n  ```js\n  xy\n  ```'); const code = every(ul).find(e => e.tag === 'box')!;
  step('# T\n\none *two* three\n\n- a\n  ```js\n  xy\n  ```\n- b **c'); assert.ok(every(el).includes(code) && el.childNodes[2] === ul);
  const all = every(el);
  step('# T\n\none *two* three\n\n- a\n  ```js\n  xy\n  ```\n- b **c**', false); assert.equal(made, 1); assert.deepEqual(every(el).map((e, i) => e === all[i]), all.map(() => true));
  step('Something else', false); assert.equal(html(el), '<div class="md"><p>Something else</p></div>');
  // The page emptied the element itself.
  el.textContent = ''; step('Something else', false); assert.equal(el.childNodes.length, 1);
  step('', false); assert.equal(el.childNodes.length, 0);
});

const LONG = `# Plan for \`atlas\`

Here is **bold**, *it*, a [link](https://x.y/a_b) and https://x.y/z.
A new line with \`co\` and ~~old~~ and $x_1$ ![pic](https://x.y/p.png)

1. First
   - one **two**
     1. deep
2. Second

   \`\`\`js
   const a = '**';

   go();
   \`\`\`
3. Third
~~~
free
~~~
- [ ] todo
- [x] done

> quote *a*
> - in it

| a | b |
|:--|--:|
| 1 | \`2|3\` |

---
Last (**end**) 中文**重点：**完 🎉 __x y__`;

test('written letter by letter it ends the same as drawn at once', () => {
  for (const text of [LONG, LONG.replaceAll('\n', '\r\n'), '[a [b](c *d* `e` ![f](g "h") ](https://x.y)\n===\n**__*~~`', '1. a\n\n\n- \n  - \n1.\n\n   ```\n```\n```']) {
    const el = new El('div');
    for (let i = 0; i <= text.length; i++) render(el, text.slice(0, i), { code: box, live: true });
    render(el, text, { code: box });
    assert.equal(html(el, true), html(show(text), true));
  }
  // Also with every kind of odd text, put together by chance but the same each time.
  const bits = ['*', '**', '_', '`', '``', '```', '~~~', '[', '](', ')', '![', 'https://x.y', ' ', ' ', '\n', '\n\n', '- ', '1. ', '> ', '|', '|--|--|', '# ', 'word', '\\', '$', '<', '&amp;', '\t', '  ', '🎉', '中'];
  let seed = 7; const next = (n: number) => { seed = seed * 16_807 % 2_147_483_647; return seed % n; };
  const { error } = console; const errors: unknown[] = []; console.error = e => { errors.push(e); };
  try {
    for (let round = 0; round < 1500; round++) {
      const el = new El('div'); let text = '';
      for (let i = 0; i < 24; i++) { text += bits[next(bits.length)]; render(el, text, { code: box, live: true }); }
      render(el, text, { code: box });
      assert.equal(html(el, true), html(show(text), true), JSON.stringify(text));
      // No letter is lost. (The language of a piece of code is handed to the page, and a picture without a place has no words.)
      const has = (s: string) => s.split('word').length, langs = every(el).filter(e => e.tag === 'box').map(e => e.attrs.lang).join(' ');
      if (!/[`~]{3}/.test(text)) assert.ok(has(html(el, true) + langs) >= has(text), JSON.stringify(text) + html(el));
    }
  } finally { console.error = error; }
  assert.deepEqual(errors, []);
});

test('a hostile text is drawn in a moment, and odd input does not throw', () => {
  const n = 50_000, r = (s: string, times = n) => s.repeat(times);
  const texts: Record<string, string> = {
    stars: r('*'), 'stars and words': r('*a '), 'closing stars': r('a* '), nested: r('*a ', 16_000) + r('a* ', 16_000), 'nested strong': r('**a ', 12_000) + r('a** ', 12_000), 'under and stars': r('*a _b '), tight: r('a*b_'), brackets: r('['), 'closing brackets': r(']'), links: r('[a](', 25_000), 'links with a late end': r('[a](', 25_000) + ')', titles: r('[a](b "', 14_000), pictures: r('![', 25_000) + r('](u)', 12_000), 'data pictures': r('![a](data:', 10_000),
    bars: r('|'), 'bar lines': r('|\n'), 'table lines': r('|-|-\n', 20_000), 'wide table': `${r('|a', 25_000)}\n${r('|-', 25_000)}\n${r('|b', 25_000)}`, quotes: r('>'), 'quote lines': r('> > > >\n', 12_000), lists: r('- '), 'list lines': r('- a\n', 25_000), 'deep list': Array.from({ length: 440 }, (_, i) => ' '.repeat(i) + '- a').join('\n'), 'open fences': r('- ```\n', 17_000), 'open fences 2': r('1. a\n   ```x\n', 8000), fences: r('```\n', 25_000), ticks: Array.from({ length: 440 }, (_, i) => r('`', i + 1)).join(' '), 'tick cells': r('|`', 25_000) + '\n|-|-|\n' + r('|`', 25_000),
    spaces: r(' ', 100_000) + 'x', 'spaces inside': '# a' + r(' ', 100_000) + 'x #', 'dashes and spaces': r('- ') + 'x', tabs: r('\t', 100_000) + 'x', dollars: r('$a_'), 'open formula': r('\\('), 'far formula': r('\\(') + '\\)', slashes: r('\\', 100_000), angles: r('<'), mails: r('<a@', 33_000), addresses: r('https://', 12_500), www: r('www.-', 20_000), 'address of brackets': 'https://x.y/' + r('('), 'address of dots': 'https://x.y/' + r('.', 100_000), lines: r('\n', 100_000), 'text lines': r('a\n'), tildes: r('~~a '), heads: r('# a\n', 25_000), equals: r('a\n===\n', 16_000), entities: r('&amp;', 20_000),
  };
  for (const [name, text] of Object.entries(texts)) for (const live of [true, false]) {
    // The best of up to three tries, in time of the processor: a busy computer does not count.
    const best = (t: string, tries: number) => Math.min(...Array.from({ length: tries }, () => { const c = process.cpuUsage(); show(t, live); const { user, system } = process.cpuUsage(c); return (user + system) / 1000; }));
    if (best(text, 1) < 900) continue;
    // A slow computer takes longer for everything. What must not be is that twice the text takes four times as long.
    const whole = best(text, 3), half = best(text.slice(0, text.length / 2), 3);
    assert.ok(whole < 900 || (whole < 5000 && whole < half * 3), `${name}, live ${live}: ${whole} ms, and ${half} ms for half of it`);
  }
  for (const odd of [null, undefined, 0, '\0', '\uD800', '\u2028', {}]) assert.doesNotThrow(() => show(odd));
});

test('the page never puts the words of an answer into another language, and each block finds its own direction', () => {
  const el = show(LONG);
  for (const b of el.childNodes) if (!['box', 'hr'].includes(b.tag)) assert.equal(b.attrs.dir, 'auto', b.tag);
  for (const t of every(el).filter(e => e.tag === '#text')) {
    let e: El | null = t; while (e && e.attrs.translate !== 'no' && e.tag !== 'box') e = e.parentNode;
    assert.ok(e, t.data);
  }
  // The box around code is left to the page: its buttons do have to be translated.
  for (const b of every(el).filter(e => e.tag === 'box')) for (let e = b.parentNode; e; e = e.parentNode) assert.equal(e.attrs.translate, undefined);
  for (const c of every(el).filter(e => e.tag === 'code')) assert.equal(c.attrs.dir, 'ltr');
});
