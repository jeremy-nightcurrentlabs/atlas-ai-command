// Pages that come from a server of the project: Atlas starts the server in a copy, opens the page in the closed browser, does the steps
// and judges. The servers and the browser are real. Where no window can be opened, only the reading is tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { finished, makeRig, textCfg, tmpDir } from './helpers.ts';
import { checksFrom, doneBy, testTask, type Conduct, type Part } from '../src/core/conduct.ts';
import { checkFrom } from '../src/core/gate.ts';
import { ready, type Check } from '../src/core/proof.ts';
import { addressFor, addressOf, commandOf, scriptOf, served, siteOf, startIn } from '../src/core/served.ts';
import { parseBefore } from '../src/core/trials.ts';
import { roomCommand } from '../src/core/try-page.ts';

delete process.env.NODE_TEST_CONTEXT;
const room = roomCommand(), canTry = !!room && (process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY);
const command = room && process.getuid?.() === 0 ? [room[0], '--no-sandbox', ...room.slice(1)] : room, skip = canTry ? false : 'no window can be opened here';

/** A list of tools: a server with a page that asks it for everything. */
const PAGE = '<!doctype html><title>Tools</title><h1>Tools</h1><input id="name" placeholder="Name"><button id="add">Add</button><ul id="list"></ul><script src="/app.js"></script>';
const APP = `const show = async () => { const all = await (await fetch('/api/tools')).json(); list.innerHTML = ''; for (const t of all) { const li = document.createElement('li'); li.textContent = t.name; list.append(li); } };
add.onclick = async () => { await fetch('/api/tools', { method: 'POST', body: JSON.stringify({ name: document.getElementById('name').value }) }); await show(); };
show();`;
const SERVER = `import http from 'node:http'; import fs from 'node:fs';
const F = 'tools.json', all = () => (fs.existsSync(F) ? JSON.parse(fs.readFileSync(F, 'utf8')) : []);
http.createServer(async (q, r) => {
  const file = { '/': 'public/index.html', '/app.js': 'public/app.js', '/admin': 'public/admin.html' }[q.url];
  if (file) { r.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'text/html'); r.end(fs.readFileSync(file)); return; }
  if (q.url !== '/api/tools') { r.statusCode = 404; r.end('nothing here'); return; }
  if (q.method === 'POST') { let s = ''; for await (const c of q) s += c; const t = JSON.parse(s); if (!t.name) { r.statusCode = 400; r.end('no name'); return; } fs.writeFileSync(F, JSON.stringify([...all(), t])); r.statusCode = 201; }
  r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(all()));
}).listen(process.env.PORT || 3000);`;
const FILES = { 'server.mjs': SERVER, 'public/index.html': PAGE, 'public/app.js': APP, 'public/admin.html': '<!doctype html><p>For the owner</p>' };
const put = (dir: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const copies = () => fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('atlas-trial-'));

// ---------- reading

test('a page of a server is named by its address, and the command by whatever a model wrote', () => {
  for (const [p, at] of [['/', '/'], ['/admin?day=1', '/admin?day=1'], ['http://localhost:3000/', '/'], ['http://127.0.0.1:8080/a/b', '/a/b'], ['localhost:3000', '/'], ['http://localhost:PORT/x', '/x'], ['/item/{id}', '/item/{id}']]) assert.equal(addressOf(p), at, p);
  for (const p of ['index.html', 'public/index.html', '', 'https://example.com/', '//example.com/x', '/\\example.com', 'localhost.html', 'http://localhost.example.com/']) assert.equal(addressOf(p), null, p);
  for (const [c, is] of [['node server.mjs', 'node server.mjs'], ['`npm start`', 'npm start'], ['Run `node a.js` and open http://localhost:3000', 'node a.js'], ['node server.mjs, then open http://localhost:3000/', 'node server.mjs'], ['start node server.mjs', 'node server.mjs'], ['npm install && npm start', 'npm start'], ['index.html', ''], ['open index.html', ''], ['http://localhost:3000', ''], [undefined, '']] as const) assert.equal(commandOf(c), is, c);
  assert.equal(startIn('{"scripts":{"start":"node server.mjs"}}'), 'node server.mjs'); assert.equal(startIn('{"scripts":{"start":"vite --host"}}'), 'npm start'); assert.equal(startIn('{}'), ''); assert.equal(startIn('no'), '');
  assert.equal(addressFor('public/index.html'), '/'); assert.equal(addressFor('public/admin.html'), '/admin.html'); assert.equal(addressFor('public/admin.html', 'app.get("/admin", x)'), '/admin'); assert.equal(addressFor('public/help/index.html'), '/help/');
  assert.equal(scriptOf('PORT=1 node --watch src/server.mjs --x'), 'src/server.mjs'); assert.equal(scriptOf('npm start'), '');
});

test('a check of such a page may bring its server and what is done before; a page that is a file stays as it was', () => {
  const l = { page: '/', start: 'node server.mjs', before: ['POST /api/tools {"name":"Saw"}'], steps: ['click Add'], expect: 'text: Saw' }, c: Check = { page: '/', steps: ['click Add'], expect: ['text: Saw'], start: 'node server.mjs', before: l.before };
  assert.deepEqual(checkFrom(l), c); assert.equal(served(c), true); assert.doesNotThrow(() => ready('a tool is shown', c));
  assert.deepEqual(checkFrom({ page: '/', try: l.before, steps: ['click Add'], expect: 'text: Saw' }), { page: '/', steps: ['click Add'], expect: ['text: Saw'], before: l.before }, 'its lines beside the steps of a page prepare it');
  assert.deepEqual(checkFrom({ page: 'index.html', steps: ['click Add'], expect: 'text: Saw' }), { page: 'index.html', steps: ['click Add'], expect: ['text: Saw'] });
  assert.equal(served({ page: '', steps: [], expect: [], program: ['run x'] }), false); assert.throws(() => ready('x', { page: 'style.css', steps: [], expect: ['text: a'] }), /the page to open/);
  const order = (...b: string[]) => parseBefore('node s.mjs', b).map(s => s.line);
  assert.deepEqual(order('file a.csv: x', 'run node seed.mjs', 'POST /a {}', 'run node b.mjs'), ['file a.csv: x', 'run node seed.mjs', 'start node s.mjs', 'POST /a {}', 'run node b.mjs']);
  assert.deepEqual(order(), ['start node s.mjs']); assert.deepEqual(order('start node other.mjs', 'GET /'), ['start node other.mjs', 'GET /']); assert.throws(() => order('GET /', 'stop'), /stopped before the page/);
});

test('a project has a page with a server only when something listens, something is a page, and the command is there', () => {
  const files = Object.entries(FILES).map(([p, text]) => ({ path: p, text }));
  assert.deepEqual(siteOf(files, 'node server.mjs', ['public/admin.html']), { start: 'node server.mjs', pages: [{ path: '/', file: 'public/index.html' }, { path: '/admin', file: 'public/admin.html' }] });
  assert.equal(siteOf(files, 'node gone.mjs', []), null); assert.equal(siteOf([...files, { path: 'package.json', text: '{"scripts":{"start":"node server.mjs"}}' }], 'node gone.mjs', [])?.start, 'node server.mjs');
  assert.equal(siteOf([{ path: 'index.html', text: '<html>' }, { path: 'a.mjs', text: 'console.log(1)' }], 'node a.mjs', []), null); assert.equal(siteOf([{ path: 's.mjs', text: 'http.createServer(x).listen(1); // {json}' }], 'node s.mjs', []), null); assert.equal(siteOf(files.filter(f => f.path !== 'server.mjs'), 'public/index.html', []), null);
});

test('the one who writes the checks is told about such pages, and Atlas alone says how the server is started', () => {
  const part: Part = { title: '', wishes: [1], files: [], state: 'open' }, ways = { pages: [{ path: '/', names: ['input #name'], says: 'Tools' }], program: true, start: 'node server.mjs' };
  const t = testTask({ asked: 'x', design: '', start: '', wishes: [{ n: 1, what: 'a tool is added', from: '' }] } as unknown as Conduct, part, ways); assert.match(t, /"page": "\/"[^]*starts the server[^]*"before"[^]*\/ has: input #name\nand shows when it opens: Tools/);
  const of = (c: object) => checksFrom(JSON.stringify({ checks: [{ wish: 1, steps: ['click Add'], expect: 'text: Saw', ...c }] }), part, 0, ways)[0].page!;
  assert.deepEqual(of({ page: 'http://localhost:3000/admin', start: 'rm -r x', before: ['POST /a {}'] }), { page: '/admin', steps: ['click Add'], expect: ['text: Saw'], start: 'node server.mjs', before: ['POST /a {}'] }); assert.equal(of({ page: 'index.html' }).page, '/');
  assert.match(doneBy({ wish: 1, part: 0, page: of({ page: '/', before: ['POST /a {}'] }) }), /On \/ of the server \(node server\.mjs\): first POST \/a \{\}; then click Add/);
});

// ---------- real servers in the real browser

async function bench(files: Record<string, string>, free = true) {
  const rig = await makeRig({ delay: 5 }), { core } = rig, dir = tmpDir('served'); put(dir, files); let asked = 0;
  const ws = core.workspaces.add(dir, true, 'tools').id; core.parts.terminal.allow(ws); core.tools.on('ask', () => { asked++; }); if (free) core.guards.set({ id: 'askRun', lift: true, minutes: 15 }); for (const t of ['write_file', 'edit_file']) core.tools.setPolicy(t, 'allow');
  core.parts.pages.room = command; const stop = new AbortController(), ctx: any = { userId: 'owner', isOwner: true, space: 'workspace', workspaceId: ws, signal: stop.signal }, s = core.parts.served;
  return { rig, core, dir, ws, ctx, stop, asked: () => asked, prove: async (what: string, c: Partial<Check>) => { const full = { page: '/', steps: [], expect: [], ...c }; return s.prove(what, s.of(full, ctx) ?? full, ctx, Date.now() + 60_000); } };
}

test('the page of a server is opened, used and judged, in a copy that is gone afterwards', { skip, timeout: 170_000 }, async () => {
  const b = await bench({ ...FILES, 'package.json': '{"type":"module","scripts":{"start":"node server.mjs"}}' });
  try {
    const add = { steps: ['type Saw in #name', 'click Add', 'wait 300'], expect: ['text: Saw'] };
    let r = await b.prove('a tool that is added stands on the list', add); assert.equal(r.ok, true, r.facts); assert.equal(fs.existsSync(path.join(b.dir, 'tools.json')), false, 'the project keeps its own data');
    r = await b.prove('tools that are there are shown', { before: ['file tools.json: [{"name":"Drill"}]', 'POST /api/tools {"name":"Hammer"}'], steps: ['wait 200'], expect: ['text: Drill', 'text: Hammer'] }); assert.equal(r.ok, true, r.facts);
    r = await b.prove('a tool that is added stands on the list', { ...add, expect: ['text: Hammer'] }); assert.deepEqual([r.ok, r.hint, r.cannot], [false, undefined, undefined]); assert.match(r.facts, /does not show "Hammer"/);
    // The check is at fault, and not the page.
    r = await b.prove('x is shown', { before: ['POST /api/tools {}'], expect: ['text: x'] }); assert.equal(r.hint, true); assert.match(r.facts, /could not be prepared: "POST \/api\/tools \{\}" was answered with status 400/);
    r = await b.prove('x is shown', { page: '/none', expect: ['text: x'] }); assert.equal(r.hint, true); assert.match(r.facts, /no page at \/none: it answered with status 404/);
    // The file a model names is the page of the server, because it asks for things.
    assert.deepEqual(b.core.parts.served.of({ page: 'public/index.html', ...add }, b.ctx), { page: '/', ...add, start: 'node server.mjs' }); assert.equal(b.core.parts.served.of({ page: 'public/admin.html', ...add }, b.ctx), null, 'this one can be opened as a file');
    const o = await b.core.parts.served.look('/', 'node server.mjs', b.ctx, Date.now() + 60_000); assert.equal(o.why, undefined); assert.match(o.says, /Tools/); assert.deepEqual(o.names, ['input #name', 'button #add', 'ul #list', 'button "Add"']);
    assert.equal(b.asked(), 0); if (process.platform === 'linux') assert.equal(copies().some(d => fs.existsSync(path.join(os.tmpdir(), d, path.basename(b.dir)))), false, 'no copy is left');
  } finally { await b.rig.close(); }
});

test('servers and pages with faults are told as they are, a stranger is never reached, and nothing runs without leave', { skip, timeout: 170_000 }, async () => {
  let hits = 0; const other = http.createServer((_q, r) => { hits++; r.setHeader('Access-Control-Allow-Origin', '*'); r.end('secret'); }); await new Promise<void>(r => { other.listen(0, '127.0.0.1', r); }); const far = `http://localhost:${(other.address() as any).port}`;
  const serve = (html: string, more = '') => `const http = require('http'); http.createServer((q, r) => { ${more} if (q.url !== '/') { r.statusCode = 404; return r.end(); } r.setHeader('content-type', 'text/html'); r.end(${JSON.stringify(html)}); }).listen(process.env.PORT);`;
  const b = await bench({ 'far.cjs': serve(`<p id=o>waiting</p><script>fetch('${far}/x').then(r => r.text()).then(t => o.textContent = t)</script>`), 'bad.cjs': serve('<p>hi</p><script>nothingThere()</script><script src="/gone.js"></script>'), 'down.cjs': serve('', "console.error('the shelf is empty'); r.statusCode = 500; return r.end('oh');"), 'dead.cjs': 'process.exit(3)' });
  try {
    const at = (start: string) => b.prove('hi is shown', { start, expect: ['text: secret'] }), look = (start: string) => b.core.parts.served.look('/', start, b.ctx, Date.now() + 60_000);
    let r = await at('node far.cjs'); assert.equal(hits, 0); assert.equal(r.hint, true, r.facts); assert.match(r.facts, /the page asks http:\/\/localhost:\d+, but Atlas gave the server another port/);
    r = await at('node down.cjs'); assert.ok(!r.ok && !r.hint && !r.cannot); assert.match(r.facts, /status 500[^]*The server printed: the shelf is empty/);
    r = await at('node dead.cjs'); assert.ok(!r.ok && !r.hint && !r.cannot); assert.match(r.facts, /ended by itself with exit code 3/); assert.match((await b.prove('hi is shown', { expect: ['text: hi'] })).facts, /Say in "start"/);
    assert.match((await look('node bad.cjs')).why!, /nothingThere is not defined/); assert.equal((await look('node far.cjs')).unknown, true, 'in doubt, nothing is said'); assert.match((await look('node dead.cjs')).why!, /exit code 3/);
    setTimeout(() => { b.stop.abort(); }, 1500); const began = Date.now(); r = await at('node far.cjs'); assert.equal(r.cannot, true); assert.ok(Date.now() - began < 12_000);
  } finally { other.close(); other.closeAllConnections(); await b.rig.close(); }
  const no = await bench(FILES, false); try { no.core.parts.terminal.door.free = () => false; assert.equal(no.core.parts.served.may(no.ctx), false); assert.equal(no.core.parts.served.of({ page: 'public/index.html', steps: [], expect: [] }, no.ctx), null); assert.equal(no.asked(), 0); } finally { await no.rig.close(); }
});

test('the list: a line about such a page is ticked by Atlas, and its check runs again after a change of the server', { skip, timeout: 170_000 }, async () => {
  const b = await bench({ ...FILES, 'package.json': '{"type":"module","scripts":{"start":"node server.mjs"}}' });
  try {
    const brain = b.core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000, ['--delay', '2', '--words', '5']), ctx: 32_768 } }).row.id, use = (t: string, a: object) => `use ${t} ${JSON.stringify(a)}`;
    const write = (p: string, content: string) => use('write_file', { path: p, content }), ask = (...c: string[]) => finished(b.core, b.core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content: [...c, 'report'].join(' then ') }], tools: true, workspaceId: b.ws, space: 'workspace' }).id, 110_000);
    const line = { what: 'added tools stand on the page', done: true, page: 'public/index.html', before: ['POST /api/tools {"name":"Saw"}'], steps: ['wait 200'], expect: 'text: Saw' }, told = (j: any, n: string) => j.messages.filter((m: any) => m.role === 'tool' && m.name === n).map((m: any) => m.content).join('\n');
    const small = 'import http from "node:http"; http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><p>Empty"); }).listen(process.env.PORT);';
    const j = await ask(write('note.mjs', 'export const a = 1;'), use('keep_plan', { lines: [line] }), write('server.mjs', small));
    assert.match(told(j, 'keep_plan'), /1\. \[x\] added tools stand on the page \(Atlas checked it\)/); assert.match(told(j, 'write_file'), /ran the checks of your list again[^]*do NOT work yet:\n- "added tools stand on the page": the page does not show "Saw"/);
    assert.deepEqual(j.plan!.map((l: any) => [l.done, l.check]), [[false, { page: '/', steps: ['wait 200'], expect: ['text: Saw'], start: 'node server.mjs', before: line.before }]]);
  } finally { await b.rig.close(); }
});

test('large work: such a page is opened after each part, its faults go to repair, and its checks are carried out', { skip, timeout: 170_000 }, async () => {
  const b = await bench({}), { core } = b, seen: string[] = []; let n = 0, built = 0, task = '';
  try {
    core.parts.terminal.door.free = () => true; const brain = core.brains.add({ name: 'Coder', kind: 'builtin-text', config: { ...textCfg(5000), ctx: 32_768, strength: 'small' } }).row.id;
    (core.brains.get(brain) as any).chat = async (req: any, ctx: any) => {
      const first = req.messages.find((m: any) => m.role === 'user')?.content ?? '', system = req.messages[0].content, files = (l: Record<string, string>) => { ctx.onToolCalls(Object.entries(l).map(([p, content]) => ({ id: `c${++n}`, name: 'write_file', args: { path: p, content } }))); };
      const kind = /^You plan work/.test(system) ? 'plan' : /^You write checks/.test(system) ? 'check' : /^You compare/.test(system) ? 'weigh' : /YOUR PART: repair/.test(first) ? 'repair' : /YOUR PART,/.test(first) ? 'build' : 'answer';
      if (req.messages.at(-1).role === 'tool' && kind !== 'answer') { ctx.onDelta('Written.'); return; }
      seen.push(kind); if (kind === 'check') task = first; if (kind === 'repair') seen.push(first.slice(first.indexOf('YOUR PART')));
      if (kind === 'build') files({ ...FILES, 'public/app.js': built++ ? APP : `${APP}\nboom();` }); else if (kind === 'repair') files({ 'public/app.js': APP });
      else ctx.onDelta(kind === 'plan' ? '{"design": "", "start": "node server.mjs", "parts": [{"title": "All", "wishes": "1-7", "files": ["server.mjs"]}]}' : kind === 'check' ? '{"checks": [{"wish": 2, "page": "/", "steps": ["type Saw in #name", "click Add", "wait 300"], "expect": "text: Saw"}]}' : kind === 'weigh' ? 'NO' : 'There it is.');
    };
    const j = await finished(core, core.jobs.submitText({ brainId: brain, messages: [{ role: 'user', content: 'Make a small server with a page for tools.\n- a tool can be added\n- all tools are shown\n- the page has a title\n- tools are kept\n- a tool has a name\n- a tool without a name is refused' }], tools: true, workspaceId: b.ws, space: 'workspace' }).id, 150_000);
    assert.equal(j.result, 'ok', j.detail); assert.match(task, /\/ has: input #name, button #add[^]*and shows when it opens: Tools/);
    const repair = seen[seen.indexOf('repair') + 1]; assert.match(repair, /The page \/ of the server \(node server\.mjs\), which is public\/index\.html, has a fault as soon as it is opened: ReferenceError: boom is not defined \(\/app\.js line 4\)/); assert.equal(seen.filter(s => s === 'repair').length, 1);
    const line: any = j.plan!.find((l: any) => l.by === 'atlas'); assert.match(line.what, /a tool can be added/); assert.equal(line.check.page, '/'); assert.equal(line.check.start, 'node server.mjs'); assert.equal(j.parts![0].state, 'done');
  } finally { await b.rig.close(); }
});
