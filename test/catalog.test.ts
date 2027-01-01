// The model catalogue: advice for this computer, the refreshed list, and checked downloads.
// Hugging Face is played by a small stand-in server here: no test goes to the internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { makeRig, finished, until, textCfg } from './helpers.ts';
import { computerWords, fitOf, needMb, pictureFitOf, speedOf, videoFitOf, type Hardware } from '../src/core/catalog.ts';

const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const str = (s: string) => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s)]);
const kv = (k: string, type: number, v: Buffer) => Buffer.concat([str(k), u32(type), v]);
function model(bytes: number): Buffer {
  const meta = [kv('general.architecture', 8, str('tiny')), kv('tiny.block_count', 4, u32(2)), kv('tiny.context_length', 4, u32(4096))];
  const head = Buffer.concat([Buffer.from('GGUF'), u32(3), u64(0), u64(meta.length), ...meta]);
  return Buffer.concat([head, crypto.randomBytes(bytes - head.length)]);
}
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

/** A stand-in for Hugging Face with one honest publisher, some things that must not be listed, and one file that is not what it claims. */
async function fakeHf() {
  const files: Record<string, Buffer> = {
    'unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q8_0.gguf': model(2000), 'unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q4_K_M.gguf': model(1200),
    'unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q6_K.gguf': model(1500), 'unsloth/Tiny-Chat-GGUF/helper-Q4_0.gguf': model(200),
    'unsloth/Swapped-GGUF/Swapped-Q4_K_M.gguf': model(1200),
    'mradermacher/Huihui-Small-abliterated-GGUF/Huihui-Small-abliterated.Q4_K_M.gguf': model(1200),
    'huihui-ai/Huihui-Helper-abliterated-GGUF/Helper-Q8_0.gguf': model(1200), 'huihui-ai/Huihui-Helper-abliterated-GGUF/Helper-Q2.gguf': model(9000),
  };
  const tree = (repo: string, lie = false) => Object.entries(files).filter(([k]) => k.startsWith(repo + '/')).map(([k, b]) => ({ type: 'file', path: k.slice(repo.length + 1), size: b.length, lfs: { oid: lie ? 'ab'.repeat(32) : sha(b), size: b.length } }));
  const list = [
    { id: 'unsloth/Tiny-Chat-GGUF', downloads: 900, likes: 5, createdAt: '2026-11-01T00:00:00Z', pipeline_tag: 'text-generation', tags: ['gguf', 'license:apache-2.0', 'base_model:quantized:acme/Tiny-Chat'] },
    { id: 'unsloth/Swapped-GGUF', downloads: 800, createdAt: '2026-11-01T00:00:00Z', tags: ['gguf', 'base_model:quantized:acme/Swapped'] },
    { id: 'unsloth/Tiny-Chat-uncensored-GGUF', downloads: 99999, tags: ['gguf', 'base_model:acme/Tiny-Chat-uncensored'] },
    { id: 'unsloth/Locked-GGUF', downloads: 99999, gated: 'auto', tags: ['gguf', 'base_model:acme/Locked'] },
    { id: 'unsloth/Tiny-embed-GGUF', downloads: 99999, tags: ['gguf', 'base_model:acme/Tiny-embed'] },
    { id: 'unsloth/NoSource-GGUF', downloads: 99999, tags: ['gguf'] },
  ];
  // Abliterated models: one that passes the bar, and one for each reason to leave it out.
  const abl = (id: string, base: string, more = {}) => ({ id, downloads: 90_000, likes: 90, createdAt: '2026-11-01T00:00:00Z', tags: ['gguf', `base_model:quantized:${base}`], ...more });
  const marked = [abl('mradermacher/Huihui-Small-abliterated-GGUF', 'huihui-ai/Huihui-Small-abliterated'), abl('huihui-ai/Huihui-Helper-abliterated-GGUF', 'Qwen/Helper'),
    abl('mradermacher/Remix-abliterated-GGUF', 'somebody/Remix-abliterated'), abl('huihui-ai/Unliked-abliterated-GGUF', 'Qwen/Unliked', { likes: 3 }),
    abl('huihui-ai/Unused-abliterated-GGUF', 'Qwen/Unused', { downloads: 40 }), abl('huihui-ai/Story-abliterated-roleplay-GGUF', 'Qwen/Story'), abl('huihui-ai/Plain-GGUF', 'Qwen/Plain')];
  const seen: string[] = []; const odd: { next: ((s: http.ServerResponse, from: number, body: Buffer) => void)[] } = { next: [] }; let hold: http.ServerResponse | null = null;
  const srv = http.createServer((q, s) => {
    const u = new URL(q.url!, 'http://x'); seen.push(q.method + ' ' + u.pathname + (q.headers.range ? ' ' + q.headers.range : ''));
    if (u.pathname === '/api/models') return s.end(JSON.stringify(u.searchParams.get('search') === 'abliterated' ? marked.filter(m => m.id.startsWith(u.searchParams.get('author') + '/')) : u.searchParams.get('author') === 'unsloth' ? list : []));
    let m = /^\/api\/models\/(.+)\/tree\/main$/.exec(u.pathname);
    if (m) return s.end(JSON.stringify(tree(m[1], m[1].includes('Swapped'))));
    m = /^\/(.+)\/resolve\/main\/(.+)$/.exec(u.pathname);
    const body = m && files[`${m[1]}/${m[2]}`];
    if (!body) { s.writeHead(404); return s.end(); }
    const from = Number(/bytes=(\d+)-/.exec(String(q.headers.range ?? ''))?.[1] ?? 0);
    const trick = odd.next.shift(); if (trick) return trick(s, from, body);
    s.writeHead(from ? 206 : 200, { 'Content-Length': body.length - from });
    if (m![2].includes('Q6_K')) { s.write(body.subarray(from, from + 400)); hold = s; return; }   // this one stalls part way
    s.end(body.subarray(from));
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(srv.address() as any).port}`, files, seen, odd, close: () => { hold?.destroy(); (srv as any).closeAllConnections?.(); srv.close(); } };
}
const J = { 'Content-Type': 'application/json' };
const api = (rig: any) => async (p: string, body?: unknown) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, ...J }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};

test('advice fits the computer: runs well, only just, slower with memory, or too big', () => {
  const hw = (totalMb: number, other = 1500, ramMb = 16000): Hardware => ({ gpu: { found: totalMb > 0, name: 'card', totalMb, otherProgramsMb: other, exact: true }, ramMb, ramFreeMb: ramMb / 2, cpu: { name: 'cpu', cores: 8 }, diskFreeMb: 1e6, system: 'test' });
  const GB = 1e9;
  assert.equal(needMb(2.5 * GB), Math.ceil(2.5e9 / 1048576 * 1.08 + 8 * 45 + 350));
  assert.equal(fitOf(2.5 * GB, 0, hw(8192), 'gpu').fit, 'great');
  assert.equal(fitOf(5.0 * GB, 0, hw(8192), 'gpu').fit, 'ok');
  const big = fitOf(9.0 * GB, 0, hw(8192), 'gpu');
  assert.equal(big.fit, 'mixed'); assert.match(big.words, /only run if you allow/);
  assert.match(fitOf(9.0 * GB, 0, hw(8192), 'mixed').words, /About \d+% would run on the card/);
  assert.equal(fitOf(40 * GB, 0, hw(8192), 'mixed').fit, 'no');
  assert.equal(fitOf(5.0 * GB, 0, hw(8192, 6000), 'gpu').fit, 'mixed', 'memory other programs are using is not counted as free');
  assert.equal(fitOf(2.5 * GB, 0, hw(0), 'gpu').fit, 'slow', 'no card: the processor, slowly');
  assert.equal(fitOf(30 * GB, 0, hw(0), 'gpu').fit, 'no');
  assert.equal(fitOf(5.0 * GB, 0, hw(24576), 'gpu').fit, 'great', 'a bigger card changes the advice');
});

test('a computer without a card, and graphics built into the processor: nothing is said to fit on memory the system needs', async () => {
  const GB = 1e9, base = { ramMb: 16000, ramFreeMb: 9000, cpu: { name: 'cpu', cores: 8 }, diskFreeMb: 1e6, system: 'test' };
  const none: Hardware = { ...base, gpu: { found: false, name: 'none', totalMb: 0, otherProgramsMb: 0, exact: false } };
  assert.match(fitOf(30 * GB, 0, none, 'mixed').words, /needs about \d+ GB of memory, and this computer has 16 GB/);
  const pic = { file: 'p', quant: 'Q8_0', sizeBytes: 4 * GB, sha256: '' }, extras = [{ ...pic, role: 'llm' as const }];
  assert.equal(pictureFitOf(pic, {}, none, 'gpu').fit, 'slow'); assert.match(pictureFitOf(pic, {}, none, 'gpu').words, /many minutes/);
  assert.equal(pictureFitOf({ ...pic, sizeBytes: 6 * GB }, { extras }, none, 'gpu').fit, 'no', 'all of its files are in ordinary memory');
  assert.match(videoFitOf(pic, { extras }, none).words, /needs a graphics card, and none was found/);
  // Graphics that may borrow nearly all of the memory: the rule for the system comes first.
  const inside = (totalMb: number, ramMb = 16000): Hardware => ({ ...base, ramMb, gpu: { found: true, name: 'AMD Radeon 780M Graphics', totalMb, otherProgramsMb: 0, exact: false, builtIn: true } });
  assert.equal(fitOf(2.5 * GB, 0, inside(15000), 'gpu').fit, 'great'); assert.match(fitOf(2.5 * GB, 0, inside(15000), 'gpu').words, /built into your processor/);
  assert.equal(fitOf(10 * GB, 0, inside(15000), 'gpu').fit, 'no'); assert.equal(fitOf(10 * GB, 0, inside(15000), 'mixed').fit, 'no', 'sharing wins nothing: it is the same memory');
  assert.equal(fitOf(6 * GB, 0, inside(4000), 'mixed').fit, 'mixed', 'they may borrow only a little, and the processor can do the rest');
  assert.equal(fitOf(60 * GB, 0, inside(96000 + 16000, 32000), 'gpu').fit, 'great', 'a part set aside for graphics is not taken from the system');
  assert.equal(pictureFitOf({ ...pic, sizeBytes: 5 * GB }, { extras }, inside(15000), 'gpu').fit, 'no', 'the files wait in the same memory');
  assert.equal(videoFitOf({ ...pic, sizeBytes: 5 * GB }, { extras }, inside(15000)).fit, 'no');
  const all = [none, inside(8000)].map(h => computerWords(h)); assert.match(all[0], /No graphics card was found/); assert.match(all[1], /built into the processor/);
  assert.match(computerWords({ ...base, gpu: { found: true, name: 'NVIDIA GeForce RTX 4060', totalMb: 8188, otherProgramsMb: 0, exact: true } }), /has an NVIDIA GeForce RTX 4060 with 8 GB/);
  assert.match(fitOf(40 * GB, 0, { ...base, gpu: { found: true, name: 'Intel Arc', totalMb: 8188, otherProgramsMb: 0, exact: true } }, 'gpu').words, /needs about 40\.\d GB of graphics memory, and your graphics card has 8 GB/);
  // The measurement of a computer without a card is no card, and it still gets good choices: small ones.
  const rig = await makeRig({ hf: 'http://127.0.0.1:9', totalMb: 16000 });
  try {
    const measure = rig.gpu.measure.bind(rig.gpu); rig.gpu.measure = async (...a) => ({ ...await measure(...a), kind: 'system' as const, exact: false });
    const c = (await api(rig)('/api/catalog')).body, s = (await api(rig)('/api/setup')).body.steps;
    assert.equal(c.hardware.gpu.found, false);
    assert.ok(c.recommended.chat.length); assert.deepEqual(c.recommended.videos, []);
    for (const id of c.recommended.chat) { const m = c.models.find((x: any) => x.id === id); assert.ok(m.fit === 'slow' && m.variants.find((v: any) => v.file === m.best).sizeBytes < 3.6e9, m.name); }
    assert.match(s.find((x: any) => x.id === 'computer').words, /^No graphics card was found/);
    assert.equal(s.find((x: any) => x.id === 'brain').suggestion.id, c.recommended.chat[0]);
  } finally { await rig.close(); }
});

test('the list that ships with Atlas gives advice without going anywhere', async () => {
  const rig = await makeRig({ hf: 'http://127.0.0.1:9' });
  try {
    const c = (await api(rig)('/api/catalog')).body;
    assert.equal(c.refreshed, false); assert.equal(c.runMode, 'gpu');
    assert.ok(c.models.length >= 20, 'a useful number of models ship with Atlas');
    assert.equal(c.hardware.gpu.totalMb, 8000);
    for (const m of c.models) { assert.ok(m.variants.length && m.words && m.best, m.name); for (const v of m.variants) assert.match(v.fit, /^(great|ok|mixed|slow|no)$/); }
    assert.ok(c.models.every((m: any) => !/uncensor|nsfw/i.test(m.id)));
    const marked = c.models.filter((m: any) => /abliterat/i.test(m.id));
    assert.ok(marked.length >= 8 && marked.every((m: any) => m.abliterated && / abliterated$/.test(m.name)), 'abliterated models are marked, so the screen can hide them');
    assert.ok(!Object.values(c.recommended).flat().some(id => marked.some((m: any) => m.id === id)), 'and never recommended');
    const pics = c.models.filter((m: any) => m.kind === 'picture');
    assert.ok(pics.length >= 8, 'a choice of picture models');
    assert.equal(pics[0].name, 'Z-Image Turbo'); assert.ok(!pics[0].untried && pics.slice(1).every((m: any) => m.untried), 'only what was run on a real card goes without the note');
    for (const m of pics) if (!/^(apache-2.0|mit)$/.test(m.licence)) assert.match(m.terms, /^Licence: /, m.name + ' says what its licence does not allow');
    for (const [task] of c.tasks) for (const id of c.recommended[task]) { const m = c.models.find((x: any) => x.id === id); assert.ok(m.fit === 'great' || m.fit === 'ok', `${task}: only models that run fully on the card are recommended`); }
    assert.ok(c.recommended.chat.length && c.recommended.coding.length && c.recommended.pictures.length);
    assert.ok(c.models.find((m: any) => m.kind === 'picture').variants[0].downloadBytes > 5e9, 'a picture set counts all its files');
  } finally { await rig.close(); }
});

test('a card that is busy right now changes no advice: it is said beside it', async () => {
  const rig = await makeRig({ hf: 'http://127.0.0.1:9', totalMb: 16_376 });
  try {
    const get = async () => (await api(rig)('/api/catalog')).body, short = (c: any) => c.models.map((m: any) => [m.id, m.best, m.fit, m.usable, m.words, m.variants.map((v: any) => v.fit)]);
    for (const mode of ['gpu', 'mixed']) {
      await api(rig)('/api/settings', { runMode: mode }); rig.gpu.externalMb = 1640; const calm = await get(); rig.gpu.externalMb = 15_200; const busy = await get();
      assert.deepEqual(short(busy), short(calm), mode); assert.deepEqual(busy.recommended, calm.recommended); assert.ok(busy.recommended.chat.length);
      assert.ok(calm.models.every((m: any) => !m.busy)); assert.equal(busy.hardware.gpu.otherProgramsMb, 15_200, 'the screen still says how much is taken');
      for (const m of busy.models) for (const v of m.variants) assert.equal(v.busy, v.fit !== 'no', `${m.name} ${v.quant}`);
    }
    assert.ok((await get()).models.some((m: any) => m.fit === 'no'), 'what is really too big stays so');
  } finally { await rig.close(); }
});

test('Refresh reads the model site, keeps to trusted and suitable models, and Download checks every file', async () => {
  const hf = await fakeHf();
  const rig = await makeRig({ hf: hf.url });
  const call = api(rig);
  try {
    const r = await call('/api/catalog/refresh', {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.added.sort(), ['Swapped', 'Tiny Chat']);
    assert.deepEqual(r.body.abliterated, ['Small abliterated'], 'only the one that passes the bar');
    const c = (await call('/api/catalog')).body;
    assert.equal(c.refreshed, true);
    const ids = c.models.map((m: any) => m.id);
    for (const bad of ['unsloth/Tiny-Chat-uncensored-GGUF', 'unsloth/Locked-GGUF', 'unsloth/Tiny-embed-GGUF', 'unsloth/NoSource-GGUF']) assert.ok(!ids.includes(bad), bad + ' is not listed');
    assert.ok(c.models.filter((m: any) => m.kind === 'picture').length >= 8, 'the picture models that ship with Atlas stay in the list');
    // A list saved by an older Atlas has fewer picture models and no abliterated ones: both come from what ships.
    const saved = path.join(rig.dir, 'catalog.json'), now = fs.readFileSync(saved, 'utf8'), was = JSON.parse(now);
    fs.writeFileSync(saved, JSON.stringify({ ...was, entries: was.entries.filter((e: any) => !e.abliterated && (e.kind === 'text' || e.name === 'Z-Image Turbo')) }));
    const later = (await call('/api/catalog')).body.models;
    assert.ok(later.filter((m: any) => m.kind === 'picture').length >= 8); assert.ok(later.filter((m: any) => m.abliterated).length >= 8);
    assert.equal(new Set(later.map((m: any) => m.id)).size, later.length, 'nothing is listed twice');
    fs.writeFileSync(saved, now);
    const tiny = c.models.find((m: any) => m.id === 'unsloth/Tiny-Chat-GGUF');
    assert.deepEqual(tiny.variants.map((v: any) => v.quant), ['Q8_0', 'Q6_K', 'Q4_K_M'], 'the helper file is not offered as a model');
    assert.equal(tiny.licence, 'apache-2.0'); assert.equal(tiny.best, 'Tiny-Chat-Q8_0.gguf');

    // A download that was interrupted earlier carries on from where it stopped.
    const dest = path.join(rig.dir, 'models', 'hf', 'unsloth__Tiny-Chat-GGUF');
    fs.mkdirSync(dest, { recursive: true });
    fs.writeFileSync(path.join(dest, 'Tiny-Chat-Q8_0.gguf.part'), hf.files['unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q8_0.gguf'].subarray(0, 700));
    rig.gpu.externalMb = 7900;      // the card is busy meanwhile, and that must leave no mark on the model
    const d = await call('/api/catalog/download', { id: tiny.id, file: 'Tiny-Chat-Q8_0.gguf' });
    assert.equal(d.status, 200, JSON.stringify(d.body));
    await until(() => rig.core.catalog.downloads()[0].state === 'done', 5000, 'the download');
    assert.ok(hf.seen.includes('GET /unsloth/Tiny-Chat-GGUF/resolve/main/Tiny-Chat-Q8_0.gguf bytes=700-'));
    assert.deepEqual(fs.readFileSync(path.join(dest, 'Tiny-Chat-Q8_0.gguf')), hf.files['unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q8_0.gguf']);
    const brain = rig.core.brains.list().find(b => b.row.name === 'Tiny Chat (Q8_0)')!;
    assert.equal(brain.row.kind, 'builtin-text'); assert.equal(brain.row.config.gpuLayers, undefined, 'it fits, so all of it goes on the card');
    rig.gpu.externalMb = 0;
    const after = (await call('/api/catalog')).body.models.find((m: any) => m.id === tiny.id);
    assert.equal(after.installed, true); assert.equal(after.variants[0].brainId, brain.row.id);
    assert.equal((await call('/api/catalog/download', { id: tiny.id, file: 'Tiny-Chat-Q8_0.gguf' })).status, 409, 'not fetched twice');
    assert.equal((await call('/api/state')).body.downloads[0].state, 'done', 'screens see downloads in the pushed state');

    // A file that does not match its published fingerprint is deleted, and no brain is made from it.
    await call('/api/catalog/download', { id: 'unsloth/Swapped-GGUF', file: 'Swapped-Q4_K_M.gguf' });
    await until(() => rig.core.catalog.downloads().find(x => x.id === 'unsloth/Swapped-GGUF')!.state === 'failed', 5000, 'the refusal');
    assert.match(rig.core.catalog.downloads().find(x => x.id === 'unsloth/Swapped-GGUF')!.error!, /did not match its fingerprint/);
    assert.deepEqual(fs.readdirSync(path.join(rig.dir, 'models', 'hf', 'unsloth__Swapped-GGUF')), []);
    assert.ok(!rig.core.brains.list().some(b => /Swapped/.test(b.row.name)));

    // A download can be stopped; what arrived is kept for next time.
    const slow = await call('/api/catalog/download', { id: tiny.id, file: 'Tiny-Chat-Q6_K.gguf' });
    await until(() => rig.core.catalog.downloads().find(x => x.key === slow.body.key)!.doneBytes >= 400, 5000, 'some of the slow file');
    assert.equal((await call('/api/catalog/cancel', { key: slow.body.key })).body.cancelled, true);
    await until(() => rig.core.catalog.downloads().find(x => x.key === slow.body.key)!.state === 'cancelled');
    assert.equal((await call('/api/catalog/download', { id: 'nobody/Nothing', file: 'x.gguf' })).status, 404);

    // The owner can turn all of this off.
    assert.equal((await call('/api/safety', { modelDownloads: false })).status, 200);
    assert.equal((await call('/api/catalog/refresh', {})).status, 403);
    assert.equal((await call('/api/catalog/download', { id: tiny.id, file: 'Tiny-Chat-Q4_K_M.gguf' })).status, 403);
    assert.equal((await call('/api/catalog')).body.canFetch, false);
    // And with a PIN set, downloading needs it.
    await call('/api/safety', { modelDownloads: true });
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    assert.equal((await call('/api/catalog/download', { id: tiny.id, file: 'Tiny-Chat-Q4_K_M.gguf' })).status, 423);
  } finally { await rig.close(); hf.close(); }
});

test('"graphics card only" means a model that also needs ordinary memory is not run until the owner allows it', async () => {
  const rig = await makeRig({ hf: 'http://127.0.0.1:9' });
  const call = api(rig);
  try {
    const big = rig.core.brains.add({ name: 'Too big for the card', kind: 'builtin-text', config: { ...textCfg(3000), gpuLayers: 20 } }).row.id;
    const no = await finished(rig.core, rig.core.jobs.submitText({ brainId: big, messages: [{ role: 'user', content: 'hello' }] }).id);
    assert.equal(no.result, 'failed'); assert.match(no.detail, /graphics card only/);
    assert.equal((await call('/api/settings', { runMode: 'sideways' })).status, 400);
    assert.equal((await call('/api/settings', { runMode: 'mixed' })).status, 200);
    assert.equal((await call('/api/state')).body.runMode, 'mixed');
    const yes = await finished(rig.core, rig.core.jobs.submitText({ brainId: big, messages: [{ role: 'user', content: 'hello' }] }).id);
    assert.equal(yes.result, 'ok');
  } finally { await rig.close(); }
});

test('a download cut off by closing Atlas carries on at the next start; a stopped one waits, says what it takes, and can be deleted', async () => {
  const hf = await fakeHf();
  let rig = await makeRig({ hf: hf.url });
  const id = 'unsloth/Tiny-Chat-GGUF', dest = path.join(rig.dir, 'models', 'hf', 'unsloth__Tiny-Chat-GGUF');
  const slow = `${id}/Tiny-Chat-Q6_K.gguf`, part = path.join(dest, 'Tiny-Chat-Q6_K.gguf.part');
  const seen = () => hf.seen.filter(x => x.includes('Q6_K.gguf'));
  const find = (key: string) => rig.core.catalog.downloads().find(d => d.key === key);
  const again = async (before?: () => void) => { await rig.close(); before?.(); rig = await makeRig({ dir: rig.dir, hf: hf.url }); };
  try {
    assert.equal((await api(rig)('/api/catalog/refresh', {})).status, 200);
    await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q6_K.gguf' });
    await until(() => (find(slow)?.doneBytes ?? 0) >= 400);
    assert.equal((await api(rig)('/api/catalog/discard', { key: slow })).status, 409, 'not while it runs');

    // Closed in the middle: it goes on by itself, from where it was.
    await again();
    await until(() => (find(slow)?.doneBytes ?? 0) >= 800);
    assert.match(seen()[1], /bytes=400-$/);

    // Stopped by the owner: it stays stopped after a restart, and the space it takes is shown.
    assert.equal((await api(rig)('/api/catalog/cancel', { key: slow })).body.cancelled, true);
    await again();
    await new Promise(r => setTimeout(r, 100));
    assert.equal(find(slow)!.state, 'cancelled'); assert.equal(find(slow)!.keptBytes, 800); assert.equal(find(slow)!.doneBytes, 800); assert.equal(seen().length, 2, 'nothing was fetched');
    assert.equal((await api(rig)('/api/catalog/clear', { key: slow })).status, 409, 'files are never hidden from the owner');
    // The owner carries on, then stops and deletes at once.
    assert.equal((await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q6_K.gguf' })).status, 200);
    await until(() => (find(slow)?.doneBytes ?? 0) >= 1200);
    await api(rig)('/api/catalog/cancel', { key: slow });
    const gone = await api(rig)('/api/catalog/discard', { key: slow });
    assert.deepEqual([gone.status, gone.body.freedBytes], [200, 1200]); assert.ok(!fs.existsSync(part)); assert.equal(find(slow), undefined);

    // With downloading turned off on the Safety screen, nothing goes on by itself.
    await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q6_K.gguf' });
    await until(() => (find(slow)?.doneBytes ?? 0) >= 400);
    await api(rig)('/api/safety', { modelDownloads: false });
    await again();
    assert.equal(find(slow)!.state, 'cancelled'); assert.equal(seen().length, 4);
    await api(rig)('/api/safety', { modelDownloads: true });
    await api(rig)('/api/catalog/discard', { key: slow });
  } finally { await rig.close(); hf.close(); }
});

test('files an older Atlas left behind are found, and files a brain uses are never offered for deleting', async () => {
  const hf = await fakeHf();
  let rig = await makeRig({ hf: hf.url });
  const dir = path.join(rig.dir, 'models', 'hf', 'unsloth__Tiny-Chat-GGUF'), q8 = 'unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q8_0.gguf', q4 = 'unsloth/Tiny-Chat-GGUF/Tiny-Chat-Q4_K_M.gguf';
  const find = (key: string) => rig.core.catalog.downloads().find(d => d.key === key);
  try {
    await api(rig)('/api/catalog/refresh', {});
    await api(rig)('/api/catalog/download', { id: 'unsloth/Tiny-Chat-GGUF', file: 'Tiny-Chat-Q8_0.gguf' });
    await until(() => find(q8)?.state === 'done');
    await rig.close();
    fs.rmSync(path.join(rig.dir, 'downloads.json'));                        // as an older Atlas leaves it
    fs.writeFileSync(path.join(dir, 'Tiny-Chat-Q4_K_M.gguf.part'), hf.files[q4].subarray(0, 500));
    const odd = path.join(rig.dir, 'models', 'hf', 'gone__Old'); fs.mkdirSync(odd); fs.writeFileSync(path.join(odd, 'Old-Q4_K_M.gguf.part'), Buffer.alloc(300));
    fs.writeFileSync(path.join(odd, 'notes.txt'), 'mine');
    rig = await makeRig({ dir: rig.dir, hf: hf.url });
    assert.deepEqual(rig.core.catalog.downloads().map(d => [d.key, d.state, d.keptBytes, !!d.loose]).sort(), [['file:gone__Old/Old-Q4_K_M.gguf.part', 'cancelled', 300, true], [q4, 'cancelled', 500, false]]);
    assert.equal((await api(rig)('/api/catalog/discard', { key: 'file:gone__Old/Old-Q4_K_M.gguf.part' })).body.freedBytes, 300);
    assert.deepEqual(fs.readdirSync(odd), ['notes.txt'], 'only the model file goes');
    assert.equal((await api(rig)('/api/catalog/discard', { key: '../../token' })).status, 404);
    await api(rig)('/api/catalog/download', { id: 'unsloth/Tiny-Chat-GGUF', file: 'Tiny-Chat-Q4_K_M.gguf' });
    await until(() => find(q4)?.state === 'done');
    assert.ok(hf.seen.some(x => x.endsWith('Tiny-Chat-Q4_K_M.gguf bytes=500-')));
    // A brain that was removed leaves its file: it shows up, whole, and can be added back or deleted.
    rig.core.brains.remove(rig.core.brains.list().find(b => b.row.name === 'Tiny Chat (Q4_K_M)')!.row.id);
    await rig.close(); rig = await makeRig({ dir: rig.dir, hf: hf.url });
    assert.deepEqual(rig.core.catalog.downloads().map(d => [d.key, d.doneBytes === d.totalBytes]), [[q4, true]]);
    assert.equal((await api(rig)('/api/catalog/discard', { key: q4 })).status, 200);
    assert.deepEqual(fs.readdirSync(dir), ['Tiny-Chat-Q8_0.gguf'], 'the file a brain uses is still there');
  } finally { await rig.close(); hf.close(); }
});

test('a brain that is removed: its file stays and is listed at once, or goes too when the owner ticked that, but never one something else uses', async () => {
  const hf = await fakeHf();
  const rig = await makeRig({ hf: hf.url });
  const id = 'unsloth/Tiny-Chat-GGUF', file = 'Tiny-Chat-Q8_0.gguf', key = `${id}/${file}`, dest = path.join(rig.dir, 'models', 'hf', 'unsloth__Tiny-Chat-GGUF', file);
  const call = api(rig), find = () => rig.core.catalog.downloads().find(d => d.key === key), brain = () => rig.core.brains.list().find(b => b.row.config.source === 'hf:' + key)!.row.id;
  const remove = async (b: string, more = '') => (await fetch(`${rig.core.url}/api/brains/${b}${more}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + rig.core.token } })).json() as any;
  const get = async () => { await call('/api/catalog/download', { id, file }); await until(() => find()?.state === 'done'); return brain(); };
  const inList = async () => (await call('/api/catalog')).body.models.find((m: any) => m.id === id).variants.find((v: any) => v.file === file).installed;
  try {
    await call('/api/catalog/refresh', {});
    let b = await get(); const size = hf.files[key].length;
    assert.equal((await call(`/api/brains/${b}/files`)).body.bytes, size);
    assert.equal((await call('/api/state')).body.brains.find((x: any) => x.id === b).fileBytes, size);
    // Without the tick.
    assert.deepEqual(await remove(b), { removed: true, freedBytes: 0, left: false });
    assert.ok(fs.existsSync(dest)); assert.deepEqual([find()!.state, find()!.keptBytes, find()!.brainId], ['cancelled', size, undefined]); assert.equal(await inList(), false);
    // Also when the finished download was cleared from the list before.
    b = await get(); await call('/api/catalog/clear', { key }); assert.equal(find(), undefined);
    await remove(b); assert.deepEqual([find()!.state, find()!.keptBytes], ['cancelled', size]);
    // Another brain uses the same file: it is not offered, and not deleted when asked for all the same.
    b = await get(); const other = rig.core.brains.add({ name: 'Second', kind: 'builtin-text', config: { modelPath: dest, ctx: 2048 } }).row.id;
    assert.equal((await call(`/api/brains/${b}/files`)).body.bytes, 0);
    assert.equal((await remove(b, '?files=delete')).freedBytes, 0); assert.ok(fs.existsSync(dest));
    assert.equal((await call(`/api/brains/${other}/files`)).body.bytes, 0, 'the owner added this one by its file'); await remove(other, '?files=delete'); assert.ok(fs.existsSync(dest));
    // With the tick.
    b = await get(); assert.deepEqual(await remove(b, '?files=delete'), { removed: true, freedBytes: size, left: false });
    assert.ok(!fs.existsSync(dest)); assert.equal(find(), undefined); assert.equal(await inList(), false);
    // A file of the owner's own is never offered.
    const own = path.join(rig.dir, 'own.gguf'); fs.writeFileSync(own, model(900));
    const mine = rig.core.brains.add({ name: 'Mine', kind: 'builtin-text', config: { modelPath: own, source: 'hf:x/y/own.gguf' } }).row.id;
    assert.equal((await call(`/api/brains/${mine}/files`)).body.bytes, 0); await remove(mine, '?files=delete'); assert.ok(fs.existsSync(own));
  } finally { await rig.close(); hf.close(); }
});

test('the speed of a download is told only while something arrives', () => {
  const seen = [{ at: 0, bytes: 1000 }, { at: 2000, bytes: 5000 }];
  assert.equal(speedOf(seen, 2100), 2000); assert.equal(speedOf(seen, 9000), undefined, 'nothing came for a while');
  assert.equal(speedOf(seen.slice(0, 1), 100), undefined); assert.equal(speedOf([], 100), undefined);
});

test('what has arrived is never lost to a bad answer, a dropped connection or a file that cannot be written', async () => {
  const hf = await fakeHf(), rig = await makeRig({ hf: hf.url }), id = 'unsloth/Tiny-Chat-GGUF', file = 'Tiny-Chat-Q8_0.gguf', key = `${id}/${file}`;
  const whole = hf.files[key], dir = path.join(rig.dir, 'models', 'hf', 'unsloth__Tiny-Chat-GGUF'), part = path.join(dir, file + '.part');
  const job = () => rig.core.catalog.downloads().find(d => d.key === key)!, go = () => api(rig)('/api/catalog/download', { id, file });
  const fails = async (why: RegExp) => { assert.equal((await go()).status, 200); await until(() => job().state === 'failed'); assert.match(job().error!, why); };
  try {
    await api(rig)('/api/catalog/refresh', {}); rig.core.catalog.pauses = [5, 5];
    fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(part, whole.subarray(0, 700));
    hf.odd.next = [s => s.end('<html>Please sign in to this network</html>')];
    await fails(/not the file in the list/); assert.equal(fs.statSync(part).size, 700);
    hf.odd.next = [(s, from) => { s.writeHead(206, { 'Content-Range': `bytes ${from}-2999/3000` }); s.end('x'); }];
    await fails(/not the file in the list/); assert.equal(fs.statSync(part).size, 700);
    // The connection drops again and again without anything new: it gives up, keeps the part, and goes on at the next start.
    hf.odd.next = Array(3).fill((s: http.ServerResponse) => s.destroy());
    await fails(/connection was lost/); assert.equal(fs.statSync(part).size, 700);
    await until(() => /"waiting"/.test(fs.readFileSync(path.join(rig.dir, 'downloads.json'), 'utf8')));
    // It ends early once, then the rest comes.
    hf.odd.next = [(s, from, b) => { s.writeHead(206, {}); s.end(b.subarray(from, from + 100)); }];
    await go(); await until(() => job().state === 'done'); assert.deepEqual(fs.readFileSync(path.join(dir, file)), whole);
    assert.ok(hf.seen.some(x => x.endsWith('bytes=800-')));
    // A file that cannot be written is said, and Atlas goes on.
    const q4 = path.join(dir, 'Tiny-Chat-Q4_K_M.gguf.part'); fs.writeFileSync(q4, 'x'); fs.chmodSync(q4, 0o444);
    await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q4_K_M.gguf' });
    await until(() => rig.core.catalog.downloads().find(d => d.key.includes('Q4_K_M'))!.state === 'failed');
    assert.match(rig.core.catalog.downloads().find(d => d.key.includes('Q4_K_M'))!.error!, /could not be written/); fs.chmodSync(q4, 0o666);
  } finally { await rig.close(); hf.close(); }
});

test('downloads turned off stop the running one and those behind it', async () => {
  const hf = await fakeHf(), rig = await makeRig({ hf: hf.url }), id = 'unsloth/Tiny-Chat-GGUF';
  const state = (q: string) => rig.core.catalog.downloads().find(d => d.key.includes(q))?.state;
  try {
    await api(rig)('/api/catalog/refresh', {});
    hf.odd.next = [(s, from, b) => { s.writeHead(200, { 'Content-Length': b.length }); let i = 0; const t = setInterval(() => { s.write(b.subarray(i, i + 100)); i += 100; if (i >= 1400) clearInterval(t); }, 100); }];
    await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q6_K.gguf' }); await api(rig)('/api/catalog/download', { id, file: 'Tiny-Chat-Q8_0.gguf' });
    await api(rig)('/api/safety', { modelDownloads: false });
    await until(() => state('Q6_K') === 'cancelled' && state('Q8_0') === 'cancelled');
    assert.ok(!hf.seen.some(x => /resolve.*Q8_0/.test(x)));
  } finally { await rig.close(); hf.close(); }
});

test('a file a brain reaches by another path is known to be in use', async () => {
  const rig = await makeRig({ hf: 'http://127.0.0.1:9' }), root = path.join(rig.dir, 'models', 'hf'), dir = path.join(root, 'a__B'), link = path.join(rig.dir, 'elsewhere');
  let again: any;
  try {
    fs.mkdirSync(dir, { recursive: true }); for (const f of ['one', 'two', 'three']) fs.writeFileSync(path.join(dir, f + '.gguf'), model(300));
    fs.symlinkSync(root, link, 'junction');
    rig.core.brains.add({ name: 'Linked', kind: 'builtin-text', config: { modelPath: path.join(link, 'a__B', 'one.gguf') } });
    rig.core.brains.add({ name: 'Deep', kind: 'builtin-text', config: { ...textCfg(100), extraArgs: ['--lora', path.join(dir, 'two.gguf')] } });
    await rig.close(); again = await makeRig({ dir: rig.dir, hf: 'http://127.0.0.1:9' });
    assert.deepEqual(again.core.catalog.downloads().map((d: any) => d.key), ['file:a__B/three.gguf']);
  } finally { await (again ?? rig).close(); }
});
