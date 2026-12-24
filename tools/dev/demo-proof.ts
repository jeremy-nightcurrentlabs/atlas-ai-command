// The Proof screen without any real model: a demonstration core, with the /api/proof addresses answered by a stand-in that
// has one proof in every state. Ask for something new and it goes through all four moments (with the word "almost" in it, nothing passes).
//   node tools/dev/demo-proof.ts [port]     ATLAS_DEMO_ROOM=off: no test room     ATLAS_DEMO_PIN=480215: a PIN is set
// `--real` leaves the addresses to the core itself (src/core/parts/proof.ts) and the real test room, with two pretend models. Words in
// the wish: "almost" nothing passes, "stubborn" three tries fail only the same secret check, "functions" a set of functions, "slow" every
// answer takes six seconds.     ATLAS_DEMO_DIR=folder: kept when it ends, so that Atlas can be closed and opened again during a run
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import zlib from 'node:zlib';
import { startCore } from '../../src/core/core.ts';
import { BASICS, type Card, type Check, type Exam, type Plan, type State, type TryNote } from '../../src/core/proof/types.ts';
import { FakeGpu, MeteredSupervisor, textCfg, tmpDir } from '../../test/helpers.ts';

const port = Number(process.argv[2]) || 47631, real = process.argv.includes('--real'), min = 60_000;
os.hostname = () => 'Home PC';
const keepDir = process.env.ATLAS_DEMO_DIR, dir = keepDir || tmpDir('proof-demo'), folder = tmpDir('proof-demo-folder'), gpu = new FakeGpu(16000);
const core = await startCore({ dataDir: dir, port: 0, gpu, supervisor: new MeteredSupervisor(gpu), quiet: true, governor: { settleMs: 50, idleUnloadMs: 120_000, marginMb: 300 } });
core.store.setSetting('setup.done', true);
const w1 = core.brains.add({ name: 'Coder 14B', kind: 'builtin-text', config: textCfg(6000, []) }).row.id, w2 = core.brains.add({ name: 'Writer 9B', kind: 'builtin-text', config: textCfg(5000, []) }).row.id;
core.workspaces.add(folder, true, 'My games');
if (process.env.ATLAS_DEMO_PIN) core.safety.setPin(process.env.ATLAS_DEMO_PIN);

if (real) {
  // Two pretend models behind a small server, for the core's own proofs in the real test room: a tip calculator that is wrong at first,
  // and with the word "almost" in the wish it stays wrong.
  const P = { title: 'Tip calculator', kind: 'page', done: ['Typing a bill and pressing Work it out shows the tip', 'The tip is 15 percent'], names: [{ name: 'bill', is: 'field', means: 'the bill' }, { name: 'go', is: 'button', means: 'works it out' }, { name: 'tip', is: 'output', means: 'the tip' }] };
  const exams = [100, 20, 0, 60, 200, 12, 40, 8].map(n => ({ says: `A bill of ${n} gives a tip of ${n * 15 / 100}`, steps: [{ do: 'type', on: 'bill', text: String(n) }, { do: 'click', on: 'go' }, { see: 'number', on: 'tip', is: 'equal', than: n * 15 / 100 }] }));
  const html = (sum: string) => '```html\n<!doctype html><html><body style="font:22px system-ui;padding:40px;background:#eef3f8"><h1>Tip calculator</h1><p>Bill <input id="bill" style="font:inherit"> <button id="go" style="font:inherit">Work it out</button></p><h2>Tip: <span id="tip">none yet</span></h2><script>document.getElementById("go").onclick = () => { const n = Number(document.getElementById("bill").value); document.getElementById("tip").textContent = ' + sum + '; };</script></body></html>\n```';
  const F = { title: 'Tip functions', kind: 'functions', done: ['tip gives 15 percent of the bill', 'share gives what each person pays'], names: [{ name: 'tip', is: 'function', means: 'takes the bill, gives the tip' }, { name: 'share', is: 'function', means: 'takes the bill and the number of people, gives what each one pays' }] };
  const calls = [...[100, 20, 60, 12, 40].map(n => ({ says: `The tip for ${n} is ${n * 15 / 100}`, steps: [{ call: 'tip', with: [n], gives: n * 15 / 100 }] })), ...[[100, 4], [90, 3], [50, 1]].map(([n, k]) => ({ says: `${n} shared by ${k} is ${n / k} each`, steps: [{ call: 'share', with: [n, k], gives: n / k }] }))];
  const js = (sum: string) => '```js\nfunction tip(n) {\n  return ' + sum + ';\n}\nfunction share(n, people) {\n  return n / people;\n}\n```';
  // Stubborn work does everything but one amount that it was not shown as an example, so only a secret check fails.
  const unseen = (said: string) => [200, 12, 8, 40, 60].find(x => !new RegExp(`type "${x}"`).test(said));
  let n = 0;
  const models = http.createServer(async (req, res) => {
    let b = ''; for await (const c of req) b += c;
    const said = (JSON.parse(b || '{}').messages ?? []).map((m: any) => m.content).join('\n'), wish = /<wish>[^]*?<\/wish>/.exec(said)?.[0] ?? '';
    const word = (w: string) => new RegExp(w, 'i').test(said), sum = () => ['oops(n)', 'n * .1', 'n > 50 ? 9 : n * .15'][n++ >> 1] ?? 'n * .15';
    const text = /^You turn a wish/.test(said) ? JSON.stringify(((x: typeof F) => ({ ...x, done: [...x.done, ...['almost', 'stubborn', 'slow'].filter(w => new RegExp(w, 'i').test(wish)).map(w => `It is ${w} finished`)] }))(/functions/i.test(wish) ? F : P as any))
      : /^You write tests/.test(said) ? JSON.stringify({ checks: word('share \\(function') ? calls : exams })
      : /^You (?:look for mistakes|compare)/.test(said) ? 'FINE'
      : /^You work out exactly/.test(said) ? [...said.matchAll(/type "([\d.]+)" in bill[^]*?\n(\d+a):/g)].map(m => `${m[2]}: 15 percent => ${Number(m[1]) * .15}`).concat([...said.matchAll(/(\d+a): (tip|share)\((\d+)(?:, (\d+))?\)/g)].map(m => `${m[1]}: worked out => ${m[2] === 'tip' ? Number(m[3]) * .15 : Number(m[3]) / Number(m[4])}`)).join('\n')
      : /JavaScript/.test(said.split('\n')[0]) ? js(word('stubborn') ? `n === ${[60, 12, 40].find(x => !said.includes(`tip(${x})`))} ? "ask the waiter" : n * .15` : sum()) : html(word('almost') ? 'n > 90 ? 1 : n * .15' : word('stubborn') ? `n === ${unseen(said)} ? "ask the waiter" : n * .15` : sum());
    if (word('slow')) await new Promise(r => setTimeout(r, 5000));
    await new Promise(r => setTimeout(r, 900));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`);
  });
  await new Promise<void>(r => models.listen(port + 1, '127.0.0.1', () => r())); models.unref();
  const there = core.brains.list().some(x => x.row.name === 'Pretend coder');      // opened again: the brains of the last time are used
  for (const x of core.brains.list()) if (!x.row.name.startsWith('Pretend')) core.brains.remove(x.row.id);
  if (!there) for (const [name, model] of [['Pretend coder', 'qwen-coder-32b'], ['Pretend examiner', 'gemma-9b']]) core.brains.add({ name, kind: 'openai', config: { url: `http://127.0.0.1:${(models.address() as any).port}/v1`, model } });
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const plan: Plan = { title: 'Catch the falling apples', kind: 'page', done: ['The game starts when I press Start', 'The basket moves left and right with the arrow keys', 'Catching an apple adds one to the score', 'After three missed apples it says the game is over', 'Play again sets the score back to zero'],
  names: [{ name: 'start', is: 'button', means: 'Starts the game' }, { name: 'board', is: 'area', means: 'Where the game is played' }, { name: 'score', is: 'output', means: 'How many apples were caught' }, { name: 'misses', is: 'output', means: 'How many apples were missed' }, { name: 'again', is: 'button', means: 'Starts over after the game has ended' }] };
const asked = 'A game where I steer a basket with the arrow keys and catch falling apples. Show the score. Three missed apples and the game is over, with a button to play again.';
const checks: Check[] = ['Pressing Start makes the board change', 'The right arrow key moves the basket', 'The score begins at zero', 'The left arrow key moves the basket back', 'Holding the right arrow does not push the basket off the board', 'The game is over after three missed apples, and says so', 'Pressing Play again puts the score back to zero', 'Nothing moves before Start is pressed', 'The number of misses goes up when an apple falls past']
  .map((says, i) => ({ id: 'c' + (i + 1), says, steps: [{ do: 'click', on: 'start' }] as Check['steps'] }));
const exam: Exam = { v: 1, planPrint: sha('plan'), seal: sha('seal'), checks, open: ['c1', 'c2', 'c3'] }, examPrint = sha(JSON.stringify(exam));
const brains = [{ id: w1, name: 'Coder 14B', family: 'Qwen', place: 'this PC', internet: false }, { id: 'mesh-1', name: 'Writer 9B', family: 'Gemma', place: 'Study PC', internet: false }, { id: w2, name: 'Coder 14B', family: 'Qwen', place: 'Workshop Linux', internet: false }, { id: 'net', name: 'Big Model', family: 'Other', place: 'the internet', internet: true }];
const by = (id: string) => { const b = brains.find(x => x.id === id) ?? brains[0]; return { model: b.name, family: b.family, place: b.place }; };
const note = (n: number, at: number, basics: number, open: number, secret: number, trouble?: string): TryNote => ({ n, at, ms: 70_000 + n * 9100 % 60_000, mended: n % 3, basics, basicsOf: 5, open, openOf: 3, secret, secretOf: basics === 5 && open === 3 ? 6 : 0, passed: basics + open + secret === 14, ...(trouble ? { trouble } : {}) });
const SCORES = [[2, 0, 0], [5, 1, 0], [5, 3, 3], [4, 0, 0], [5, 3, 4], [5, 2, 0], [5, 3, 5], [5, 3, 4]];
const notes = (k: number, from: number) => Array.from({ length: k }, (_, i) => note(i + 1, from + i * 2 * min, ...(SCORES[i % SCORES.length] as [number, number, number]), i % 8 === 3 ? 'The page reported an error: basket is not defined' : undefined));

type P = { id: string; title: string; state: State; createdAt: number; ask: string; plan?: Plan; worker?: any; examiner?: any; sealed?: number; notes: TryNote[]; doing?: { what: string; since: number }; endsAt?: number; triesOf?: number; disputed?: string[]; dropped: string[]; trouble?: string };
const now = Date.now(), all = new Map<string, P>();
const base = (id: string, state: State, ago: number, o: Partial<P> = {}): P => { const p = { id, title: plan.title, state, createdAt: now - ago * min, ask: asked, plan, worker: by(w1), examiner: by('mesh-1'), sealed: now - (ago - 2) * min, notes: [], dropped: [], ...o }; all.set(id, p); return p; };
base('trying', 'trying', 26, { title: 'Tip calculator', notes: notes(6, now - 22 * min), doing: { what: 'Coder 14B is writing try 7', since: now - 48_000 }, endsAt: now + 500 * min, triesOf: 200 });
base('agree', 'agree', 3, { worker: undefined, examiner: undefined, sealed: undefined });
base('done', 'done', 600, { notes: [...notes(5, now - 590 * min), note(6, now - 578 * min, 5, 3, 6)] });
base('almost', 'almost', 1500, { title: 'Shopping list that remembers', notes: notes(20, now - 1490 * min), disputed: ['c5', 'c9'] });
base('asks', 'almost', 90, { title: 'Snake', notes: [note(1, now - 80 * min, 5, 2, 0), note(2, now - 70 * min, 5, 3, 5), note(3, now - 60 * min, 5, 3, 5), note(4, now - 50 * min, 5, 3, 5)], disputed: ['c5'], trouble: 'The last three tries that took the whole exam failed only the same one or two checks. So either the work has a stubborn fault or the exam is wrong. Atlas cannot tell, so it stopped to ask you.' });
base('sealing', 'exam', 5, { title: 'Days between two dates', sealed: undefined, doing: { what: 'Writer 9B on Study PC is writing the exam', since: now - 20_000 } });
base('stopped', 'stopped', 4000, { title: 'Memory game with sixteen cards', notes: notes(2, now - 3990 * min), disputed: ['c3'] });
base('failed', 'failed', 5000, { title: 'Word counter', trouble: 'The brain could not write a plan Atlas understands. It was asked three times. A larger brain may do better.', plan: undefined, sealed: undefined });
base('planning', 'planning', 1, { title: 'Dice roller', plan: undefined, sealed: undefined, doing: { what: 'Coder 14B is working out what "done" means', since: now - 9000 } });

const best = (p: P) => [...p.notes].sort((a, b) => b.basics + b.open + b.secret - a.basics - a.open - a.secret)[0];
const row = (p: P) => ({ id: p.id, title: p.title, state: p.state, createdAt: p.createdAt, tries: p.notes.length, best: best(p), trouble: p.trouble });
function card(p: P): Card {
  const kept = checks.filter(c => !p.dropped.includes(c.id));
  return { v: 1, id: p.id, app: 'Atlas AI Command 0.1.0', madeAt: p.notes.at(-1)!.at, ask: p.ask, plan: p.plan!, exam, examPrint, examSealedAt: p.sealed!, firstTryAt: p.notes[0].at, workPrint: sha(p.id), tries: p.notes.length, wonAt: best(p).n,
    worker: p.worker, examiner: p.examiner, sameModel: false, results: { basics: Object.keys(BASICS).map(id => ({ id, ok: true })), checks: kept.map(c => ({ id: c.id, ok: true })), room: 'Atlas test room 1, Chromium 142' },
    dropped: p.dropped.map(id => ({ says: checks.find(c => c.id === id)!.says, by: 'owner', at: now })), notChecked: ['How it looks and whether you like it', 'Anything not on the list of checks', 'Atlas did not look for hidden bad intentions in the code'], strength: { made: 20, noticed: 15 }, key: sha('key'), sig: sha('a') + sha('b') };
}
const viewOf = (p: P) => ({ ...row(p), ask: p.ask, plan: p.plan, worker: p.worker, examiner: p.examiner, examPrint: p.sealed && examPrint, examSealedAt: p.sealed, notes: p.notes, doing: p.doing, endsAt: p.endsAt, triesOf: p.triesOf, disputed: p.disputed?.filter(x => !p.dropped.includes(x)), passed: p.notes.length ? checks.map(c => c.id).filter(x => !p.disputed?.includes(x)) : [], size: 8421,
  ...(p.disputed ? { results: { basics: [], checks: checks.filter(c => p.state === 'almost' || p.disputed!.includes(c.id)).map(c => ({ id: c.id, ok: !p.disputed!.includes(c.id), ...(p.disputed!.includes(c.id) ? { why: '"score" shows 1, and the check wants 0' } : {}) })) } } : {}),
  checks: p.sealed ? { open: checks.slice(0, 3), secretCount: 6, ...(['done', 'almost', 'stopped'].includes(p.state) ? { secret: checks.slice(3).filter(c => !p.dropped.includes(c.id)) } : {}) } : undefined, card: p.state === 'done' ? card(p) : undefined });

/** A small picture of the pretend game: sky, grass, apples and a basket. */
function picture(): Buffer {
  const W = 960, H = 600, raw = Buffer.alloc((W * 3 + 1) * H);
  const dot = (x: number, y: number, c: number[]) => { const i = y * (W * 3 + 1) + 1 + x * 3; raw[i] = c[0]; raw[i + 1] = c[1]; raw[i + 2] = c[2]; };
  const apples = [[180, 120], [420, 260], [690, 170], [560, 420]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) dot(x, y, y > 540 ? [96, 150, 92] : apples.some(([a, b]) => (x - a) ** 2 + (y - b) ** 2 < 484) ? [196, 52, 58] : y > 490 && x > 470 + (y - 490) / 3 && x < 620 - (y - 490) / 3 ? [150, 104, 60] : [204 - y / 12, 224 - y / 24, 240]);
  const part = (t: string, d: Buffer) => { const b = Buffer.concat([Buffer.from(t), d]), o = Buffer.alloc(8 + b.length); o.writeUInt32BE(d.length, 0); b.copy(o, 4); o.writeUInt32BE(zlib.crc32(b), 4 + b.length); return o; };
  const head = Buffer.alloc(13); head.writeUInt32BE(W, 0); head.writeUInt32BE(H, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', zlib.deflateSync(raw)), part('IEND', Buffer.alloc(0))]);
}
const png = picture();

const screens = new Set<http.ServerResponse>();
const tell = (id: string) => { for (const s of screens) s.write(`event: proof\ndata: ${JSON.stringify({ id })}\n\n`); };
const later = (ms: number, p: P, fn: () => void) => setTimeout(() => { if (all.get(p.id) === p && !['stopped'].includes(p.state)) { fn(); tell(p.id); } }, ms).unref();
const doing = (what: string) => ({ what, since: Date.now() });
function work(p: P, tries: number, hours: number) {
  p.state = 'trying'; p.endsAt = Date.now() + hours * 60 * min; p.triesOf = p.notes.length + tries;
  const step = () => { p.doing = doing(`${p.worker.model} is writing try ${p.notes.length + 1}`); later(1600, p, () => {
    const n = p.notes.length + 1, win = n >= 5 && !/almost/i.test(p.ask), s = SCORES[(n - 1) % SCORES.length];
    p.notes.push(win ? note(n, Date.now(), 5, 3, 6) : note(n, Date.now(), s[0], s[1], s[2]));
    if (win) { p.state = 'done'; p.doing = undefined; } else if (n >= p.triesOf! || n >= 12) { p.state = 'almost'; p.disputed = ['c5']; p.doing = undefined; } else step();
  }); };
  step();
}
class No extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status; } }
function answer(req: http.IncomingMessage, res: http.ServerResponse, where: string, b: any): unknown {
  const [, id, what = ''] = /^\/api\/proof(?:\/([\w-]+))?(?:\/(\w+))?$/.exec(where) ?? [], key = req.method + ' ' + (id ? what : '*');
  const room = process.env.ATLAS_DEMO_ROOM === 'off' ? { can: false, why: 'Atlas runs as a service here, and the test room needs the desktop app.' } : { can: true };
  if (req.method !== 'GET') core.safety.needUnlocked(req.headers['x-atlas-unlock'] as string | undefined);
  if (key === 'GET *') return { room, brains, suggest: { worker: w1, examiner: 'mesh-1' }, proofs: [...all.values()].sort((x, y) => y.createdAt - x.createdAt).map(row) };
  if (key === 'POST *') {
    const p: P = { id: crypto.randomUUID().slice(0, 8), title: String(b.ask).split(/[:.,]/)[0].slice(0, 60), state: 'planning', createdAt: Date.now(), ask: b.ask, notes: [], dropped: [], doing: doing('Coder 14B is working out what "done" means') };
    all.set(p.id, p); later(2500, p, () => { p.plan = { ...plan, title: p.title }; p.state = 'agree'; p.doing = undefined; }); return { id: p.id };
  }
  if (id === 'check') {
    const c: Card = b.card, bad = b.work?.content?.includes('changed');
    return { signed: true, mine: false, sameWork: !bad, sameExam: true, ...(bad ? { why: 'The work in this file is not the one the card was made for.' } : {}), card: c, report: bad ? undefined : { basics: c.results.basics, checks: c.results.checks, errors: [], picture: png.toString('base64'), ms: 9000, room: c.results.room } };
  }
  const p = all.get(id!); if (!p) throw new No(404, 'That proof is not there');
  const file = (type: string, name: string, data: string | Buffer) => { res.writeHead(200, { 'Content-Type': type, ...(name ? { 'Content-Disposition': `attachment; filename="${name}"` } : {}) }); res.end(data); };
  if (key === 'GET ') return viewOf(p);
  if (key === 'GET picture') return p.notes.length ? file('image/png', '', png) : (() => { throw new No(404, 'No picture'); })();
  if (key === 'GET work') return file('application/octet-stream', 'work.html', '<!doctype html><title>Demo</title>');
  if (key === 'GET file') return file('application/octet-stream', `${p.title}.atlasproof`, JSON.stringify({ atlasProof: 1, card: card(p), work: { kind: 'page', content: '<!doctype html><title>Demo</title>' } }));
  if (key === 'POST agree') {
    Object.assign(p, { plan: b.plan, worker: by(b.worker), examiner: by(b.examiner), state: 'exam', doing: doing(`${by(b.examiner).model} is writing the exam`) });
    later(2500, p, () => { p.sealed = Date.now(); work(p, b.tries, b.hours); });
  } else if (key === 'POST stop') { p.state = 'stopped'; p.doing = undefined; p.disputed ??= []; } else if (key === 'POST again') work(p, b.tries, b.hours);
  else if (key === 'POST drop') { p.dropped.push(...b.checks); if (p.dropped.length > 1) { const t = best(p); t.passed = true; p.state = 'done'; } } else if (key === 'POST save') return { path: b.path };
  else if (key === 'DELETE ') { all.delete(p.id); tell(p.id); return { ok: true }; } else throw new No(404, 'No such address');
  tell(p.id);
  return viewOf(p);
}

const inner = new URL(core.url);
const server = http.createServer((req, res) => {
  const at = new URL(req.url!, 'http://x');
  if (!real && at.pathname.startsWith('/api/proof')) {
    const parts: Buffer[] = []; req.on('data', d => parts.push(d));
    req.on('end', () => {
      const send = (s: number, v: unknown) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
      try { const out = answer(req, res, at.pathname, parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {}); if (!res.headersSent) send(200, out); } catch (e: any) { send(e.status ?? 400, { error: e.message }); }
    });
    return;
  }
  const mine = `127.0.0.1:${port}`, theirs = inner.host, headers = { ...req.headers, host: theirs };
  for (const k of ['origin', 'referer'] as const) if (headers[k]) headers[k] = String(headers[k]).replace(mine, theirs);
  const go = http.request({ host: '127.0.0.1', port: inner.port, path: req.url, method: req.method, headers }, r => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
  go.on('error', () => res.destroy()); req.pipe(go);
  if (at.pathname === '/api/events' && !real) { screens.add(res); res.on('close', () => { screens.delete(res); go.destroy(); }); }
});
server.listen(port, '127.0.0.1', () => console.log(`DEMO http://127.0.0.1:${port}/?token=${fs.readFileSync(core.paths.token, 'utf8')}`));
const stop = async () => { server.close(); await core.stop().catch(() => {}); for (const d of keepDir ? [folder] : [dir, folder]) fs.rmSync(d, { recursive: true, force: true }); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
