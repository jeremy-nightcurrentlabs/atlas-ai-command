// Things with the same name are told apart, the code that fits a request is picked, and an edit says who else uses what it changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, tmpDir } from './helpers.ts';
import { relevant } from '../src/core/relevant.ts';
import { viewOf } from '../src/core/codemap.ts';
import { mapsOf } from '../src/core/parts/code-map.ts';

const FILES: Record<string, string> = {
  'src/cart.js': 'import { round } from "./money.js";\nexport class Cart {\n  constructor() { this.items = []; }\n  total() {\n    return round(this.items.reduce((n, i) => n + i.price * i.count, 0));\n  }\n  addDiscount(percent) {\n    this.discount = percent;\n  }\n}\n',
  'src/order.js': 'export class Order {\n  total() { return 1; }\n  print() { return this.total(); }\n}\n',
  'src/money.js': 'export function round(n) {\n  return Math.round(n * 100) / 100;\n}\n',
  'src/shape.js': 'export function round(corner) {\n  return corner + 1;\n}\n',
  'src/index.js': 'export * from "./money.js";\nexport { Order } from "./order.js";\n',
  'src/checkout.js': 'import { Cart } from "./cart.js";\nimport {\n  Order,\n  round,\n} from "./index.js";\nconst cart = new Cart();\nconst o = new Order();\nexport function checkout() {\n  return round(cart.total()) + o.total();\n}\nexport function odd(x) { return x.total(); }\n',
  'src/draw.js': 'import * as shape from "./shape.js";\nexport const box = () => shape.round(3);\n',
  'src/weather.js': 'export function forecast(city) {\n  return fetch("/weather?" + city);\n}\n',
  'src/clock.js': 'export function tick(now) {\n  return now + 1;\n}\n',
  'test/cart.test.js': 'import { Cart } from "../src/cart.js";\nnew Cart().total();\n',
  'index.html': '<h1>Shop</h1><p>total</p><button onclick="pay()">Pay</button><script type="module" src="src/checkout.js"></script>\n<script>\nfunction pay() { alert("paid"); }\n</script>\n',
  'py/a.py': 'class Dog:\n    def speak(self):\n        return self.name()\n    def name(self):\n        return "d"\n', 'py/b.py': 'class Cat:\n    def speak(self):\n        return 1\n',
  'py/main.py': 'from a import Dog\nfrom b import Cat\nrex = Dog()\nrex.speak()\ndef hear(c: Cat):\n    return c.speak()\n',
};
async function setup() {
  const rig = await makeRig(), dir = tmpDir('relevant');
  for (const [f, t] of Object.entries(FILES)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  const w = rig.core.workspaces.add(dir, true, 'shop'); let n = 0;
  const use = async (name: string, args: any) => (await rig.core.tools.call({ id: String(++n), name, args }, { userId: 'owner', isOwner: true, space: 'test', signal: new AbortController().signal, workspaceId: w.id } as any)).text;
  return { rig, dir, w, use, map: () => mapsOf(rig.core)!.get(rig.core.workspaces.get(w.id)) };
}

test('two things with the same name are told apart by class, by what a variable was made from, and by imports', async () => {
  const b = await setup();
  try {
    const v = viewOf(await b.map()), who = (f: string, l: number, n: string) => { const r = v.who(f, l, n); return `${r.hits.map(h => h.f + (h.d.in ? `#${h.d.in}` : '')).join()}${r.sure ? '' : ' ?'}`; };
    assert.equal(who('src/checkout.js', 9, 'round'), 'src/money.js', 'through index.js, which passes it on');
    assert.equal(who('src/cart.js', 5, 'round'), 'src/money.js'); assert.equal(who('src/draw.js', 2, 'round'), 'src/shape.js', 'import * as shape');
    assert.equal(who('src/order.js', 3, 'total'), 'src/order.js#Order', 'this.total()');
    assert.match(who('src/checkout.js', 11, 'total'), /#\w+,.*#\w+ \?$/, 'x can be anything');
    assert.equal(who('py/main.py', 4, 'speak'), 'py/a.py#Dog'); assert.equal(who('py/main.py', 6, 'speak'), 'py/b.py#Cat');

    const r = await b.use('code_find', { name: 'round' });
    assert.match(r, /The one in src\/money\.js:1 is used in 3 places:\n- src\/cart\.js: .*\n- src\/checkout\.js|The one in src\/money\.js:1 is used in 4 places:/); assert.match(r, /The one in src\/shape\.js:1 is used in 1 place:\n- src\/draw\.js/);
    assert.match(await b.use('code_find', { name: 'total' }), /Not certain which one is meant in \d places?:\n(?:.*\n)*?- src\/checkout\.js: .*in odd \(11\)/);
    const i = await b.use('code_impact', { name: 'Order.total' }); assert.match(i, /Order\.print \(line 3\)/); assert.doesNotMatch(i, /cart\.test\.js: /);
    const only = await b.use('code_impact', { name: 'round', file: 'src/shape.js' }); assert.match(only, /src\/draw\.js/); assert.doesNotMatch(only, /checkout/);
    assert.match(await b.use('code_find', { name: 'pay' }), /index\.html:3 function: function pay\(\).*\n.*\n- index\.html: top level \(1\)/, 'pages are in the map too, with what their buttons call');
    assert.match(await b.use('code_outline', { file: 'src/checkout.js' }), /Imported by 1 file: index\.html/);
  } finally { await b.rig.close(); }
});

test('the code that fits a request is picked, with who uses it and its tests, and nothing is picked where nothing fits', async () => {
  const b = await setup();
  try {
    const m = await b.map(), pick = (q: string, room = 6000) => relevant(m, b.dir, q, { room });
    const r = pick('The cart ignores the discount when it adds up the prices of all items');
    assert.match(r, /files\. It can be wrong.*\n- src\/cart\.js, used by src\/checkout\.js, tested by test\/cart\.test\.js: /); assert.match(r, /\n7:   addDiscount\(percent\) \{\n8:     this\.discount = percent;/);
    assert.doesNotMatch(r, /weather|clock/);
    assert.match(pick('Why does `forecast()` fail?'), /\n- src\/weather\.js: forecast \(lines 1 to 3\)/);
    assert.equal(pick('Hello, how are you today?'), ''); assert.equal(pick('discount', 300), ''); assert.ok(pick('cart discount total', 1200).length <= 1200);
    const job: any = { id: 'x', workspaceId: b.w.id, messages: [{ role: 'user', content: 'The cart ignores the discount' }] };
    assert.match(await b.rig.core.parts.codeMap.told(job, { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: b.w.id }, 20_000), /src\/cart\.js/);
  } finally { await b.rig.close(); }
});

test('an edit that declares something differently says which other files use it', async () => {
  const b = await setup();
  try {
    await b.map(); b.rig.core.tools.setPolicy('edit_file', 'allow');
    let r = await b.use('edit_file', { path: 'src/money.js', find: 'return Math.round(n * 100) / 100;', replace: 'return Math.round(n * 1000) / 1000;' }); assert.doesNotMatch(r, /declared differently/);
    r = await b.use('edit_file', { path: 'src/money.js', find: 'function round(n)', replace: 'function round(n, digits)' });
    assert.match(r, /round is declared differently now \(before: export function round\(n\) \{\), and these use it: .*src\/cart\.js \(lines? /); assert.doesNotMatch(r, /draw\.js/);
    r = await b.use('edit_file', { path: 'src/cart.js', find: 'addDiscount(percent)', replace: 'setDiscount(percent)' }); assert.doesNotMatch(r, /\[Atlas\]/, 'nobody uses it');
    r = await b.use('edit_file', { path: 'src/order.js', find: 'class Order', replace: 'class Purchase' }); assert.match(r, /Order is not in this file any more, and these use it: .*src\/checkout\.js/);
  } finally { await b.rig.close(); }
});
