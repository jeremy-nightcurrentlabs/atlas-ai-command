// "New words below" (src/ui/follow.js): only when the last words are really under the edge.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

const edge = (bottom: number) => ({ getBoundingClientRect: () => ({ bottom, top: 0, height: 300 }) });
const node = () => ({ style: {}, dataset: {}, hidden: false, parentNode: null as any, setAttribute() { /* nothing to draw */ }, append() { /* nothing to draw */ }, addEventListener() { /* never pressed */ }, remove() { this.parentNode = null; } });
/** An area 300 high that words come into. tall: how high they are; text: where the last words end, from the upper edge of the area. */
async function area() {
  const { follow } = await import('../src/ui/follow.js'), on = new Map<string, (e: any) => void>(); let holder: any = null;
  const el: any = { clientHeight: 300, scrollHeight: 0, offsetHeight: 300, top: 0, text: 0, get scrollTop() { return this.top; }, set scrollTop(v: number) { this.top = Math.max(0, Math.min(v, this.scrollHeight - 300)); }, get lastChild() { return holder?.parentNode ? holder : null; },
    append(h: any) { holder = h; h.parentNode = el; }, contains: () => true, querySelectorAll: () => [edge(el.text)], addEventListener: (n: string, f: any) => on.set(n, f), ...edge(300) };
  const f = follow(el);
  return { el, write(tall: number, text = tall - el.top) { el.scrollHeight = Math.max(300, tall); el.text = text; f.wrote(); }, up(by: number) { on.get('wheel')!({ deltaY: -by }); el.scrollTop -= by; on.get('scroll')!({}); }, offered: () => !!holder?.parentNode && !holder.hidden, f };
}

test('the way down is offered only when the newest words cannot be seen', async () => {
  const g = globalThis as any, was = g.document; g.document = { createElement: node, createElementNS: node, getSelection: () => null, addEventListener() { /* nobody selects */ } };
  try {
    // A short conversation fits as a whole: turning the wheel moves nothing, and nothing is offered.
    let a = await area(); a.write(200); a.up(50); a.write(250); assert.equal(a.offered(), false); assert.equal(a.f.following(), true);
    // Drawn again without new words.
    a = await area(); a.write(900); a.up(200); a.write(900, 500); assert.equal(a.offered(), false);
    // New, but only the buttons under the words are under the edge.
    a = await area(); a.write(900); a.up(70); a.write(930, 290); assert.equal(a.offered(), false);
    // Really under the edge; and gone again at the bottom.
    a = await area(); a.write(900); a.up(200); a.write(1100, 700); assert.equal(a.offered(), true); a.f.jump(); assert.equal(a.offered(), false); assert.equal(a.el.scrollTop, 800);
  } finally { g.document = was; }
});

test('the choices to start with are shown from their beginning', async () => {
  const g = globalThis as any, was = [g.document, g.ResizeObserver]; let resized = () => { /* set below */ };
  g.document = { createElement: node, createElementNS: node, getSelection: () => null, addEventListener() { /* nobody selects */ } }; g.ResizeObserver = class { constructor(f: () => void) { resized = f; } observe() { /* called by hand */ } };
  try {
    const { el, f, write } = await area(); let only = true; el.querySelector = () => only;
    el.scrollHeight = 400; resized(); assert.equal(el.scrollTop, 0); f.start(); assert.equal(el.scrollTop, 0);
    only = false; write(600); assert.equal(el.scrollTop, 300, 'with a conversation the newest words are followed');
  } finally { [g.document, g.ResizeObserver] = was; }
});

test('of work that is done, its buttons are in sight, and stay there when the area gets smaller', async () => {
  const g = globalThis as any, was = [g.document, g.ResizeObserver]; let resized = () => { /* set below */ };
  g.document = { createElement: node, createElementNS: node, getSelection: () => null, addEventListener() { /* nobody selects */ } }; g.ResizeObserver = class { constructor(f: () => void) { resized = f; } observe() { /* called by hand */ } };
  try {
    const { el, f, write } = await area(); write(200);
    el.scrollHeight = 1000;
    const at = (top: number, bottom: number) => ({ offsetHeight: bottom - top, getBoundingClientRect: () => ({ top: top - el.top, bottom: bottom - el.top }) });
    const part = at(100, 1000) as any, buttons = at(600, 700) as any;
    f.show(part, () => buttons); assert.equal(el.scrollTop, 700 + 8 - 300);
    el.clientHeight = 250; resized(); assert.equal(el.scrollTop, 700 + 8 - 250, 'the line with the speed came under it');
    el.scrollTop = 300; resized(); assert.equal(el.scrollTop, 300, 'the person scrolled: it stays');
    const near = await area(); near.write(200); near.el.scrollHeight = 1000; near.f.show({ offsetHeight: 900, getBoundingClientRect: () => ({ top: 100 - near.el.top }) } as any, () => ({ getBoundingClientRect: () => ({ bottom: 300 - near.el.top }) }) as any);
    assert.equal(near.el.scrollTop, 92, 'where both fit, it is read from its beginning');
  } finally { [g.document, g.ResizeObserver] = was; }
});

test('hidden names in a conversation do not make the page longer', () => {
  assert.match(fs.readFileSync(new URL('../src/ui/try.css', import.meta.url), 'utf8'), /^\.chat-log \{ position: relative;/m);
});
