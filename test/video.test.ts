// Making videos: the job, the file, who may ask, and the video models in the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FAKE, finished, makeRig, tmpDir, until, type Rig } from './helpers.ts';
import { BuiltinVideoBrain } from '../src/core/brains/adapters.ts';
import { videoFitOf, type Entry, type Hardware } from '../src/core/catalog.ts';

const cfg = (extra: string[] = []) => ({ engineCmd: [process.execPath, FAKE('sd'), '--port', '{port}', '--vram', '6000', ...extra], vramEstimateMb: 6000, steps: 6, cfg: 5, sampler: 'euler', flowShift: 5, width: 1280, height: 704, frames: 73, fps: 24 });
const add = (rig: Rig, extra: string[] = []) => rig.core.brains.add({ name: 'Film maker', kind: 'builtin-video', config: cfg(extra) }).row.id;
const api = (rig: Rig) => async (p: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer()); let j: any = null; try { j = JSON.parse(buf.toString()); } catch { /* a file */ }
  return { status: r.status, headers: r.headers, body: j, buf };
};

test('a video is made with the asked shape and length, can be played in pieces, kept, and is forgotten like a picture', async () => {
  const dir = tmpDir('video'), log = path.join(dir, 'asked.json'); process.env.ATLAS_FAKE_SD_LOG = log; process.env.ATLAS_PICTURES_DIR = path.join(dir, 'kept'); process.env.ATLAS_NO_OPEN = '1';
  const rig = await makeRig();
  try {
    const id = add(rig), call = api(rig);
    assert.equal((await call('/api/video', { brainId: id, prompt: '  ' })).status, 400);
    assert.match((await call('/api/video', { brainId: rig.pic, prompt: 'waves' })).body.error, /cannot make videos/);
    const job = (await call('/api/video', { brainId: id, prompt: 'waves xyzzy', width: 704, height: 1280, seconds: 2, seed: 7 })).body;
    assert.equal(job.kind, 'video'); assert.equal(job.seed, 7); assert.equal(job.video, undefined, 'what was asked is not in the view');
    const done = await finished(rig.core, job.id);
    assert.equal(done.result, 'ok', done.detail); assert.equal(done.pictures, 0); assert.equal(done.video.prompt, '');
    const asked = JSON.parse(fs.readFileSync(log, 'utf8'));
    assert.deepEqual([asked.width, asked.height, asked.video_frames, asked.fps, asked.output_format, asked.sample_params.sample_steps], [704, 1280, 49, 24, 'webm', 6]);
    assert.equal((asked.video_frames - 1) % 4, 0); assert.equal(asked.moe_boundary, undefined);
    assert.equal(asked.vae_tiling_params.enabled, true);
    const at = `/api/videos/${job.id}.webm`, all = await call(at);
    assert.equal(all.status, 200); assert.equal(all.headers.get('content-type'), 'video/webm'); assert.equal(all.buf.length, 100);
    const part = await call(at, undefined, { Range: 'bytes=10-19' });
    assert.equal(part.status, 206); assert.equal(part.headers.get('content-range'), 'bytes 10-19/100'); assert.deepEqual(part.buf, all.buf.subarray(10, 20));
    assert.deepEqual((await call(at, undefined, { Range: 'bytes=-5' })).buf, all.buf.subarray(95));
    assert.equal((await call(at, undefined, { Range: 'bytes=200-' })).status, 416);
    assert.match((await call(at + '?download=1')).headers.get('content-disposition')!, /\.webm"$/);
    assert.equal((await call(`/api/pictures/${job.id}.png`)).status, 404, 'a video is never sent as a picture');
    const kept = (await call(`/api/pictures/${job.id}/keep`, {})).body;
    assert.match(kept.path, /\.webm$/); assert.ok(fs.existsSync(kept.path));
    assert.equal((await call(`/api/pictures/${job.id}/keep`, {})).body.already, true);
    const row = rig.core.store.get<any>('SELECT * FROM usage WHERE job_id = ?', job.id);
    assert.equal(row.kind, 'video'); assert.ok(!JSON.stringify(row).includes('xyzzy'));
    rig.core.safety.deletePictures();
    assert.equal((await call(at)).status, 404); assert.equal((await call(`/api/pictures/${job.id}/where`)).body.kept, true);
  } finally { await rig.close(); delete process.env.ATLAS_FAKE_SD_LOG; delete process.env.ATLAS_PICTURES_DIR; delete process.env.ATLAS_NO_OPEN; }
});

test('Pause starts a video again with the same seed, and a file that is not a video is refused', async () => {
  const rig = await makeRig();
  try {
    const id = add(rig, ['--delay', '80']), job = rig.core.jobs.submitVideo({ brainId: id, prompt: 'a kite' }), seed = job.video!.seed;
    await until(() => job.state === 'running' && (job.progress?.done ?? 0) > 1);
    const rep = await rig.core.ownerSwitch.pause();
    assert.equal(rep.videos, 1); assert.equal(rep.pictures, 0); assert.equal(job.state, 'paused');
    await rig.core.ownerSwitch.resume();
    await finished(rig.core, job.id);
    assert.equal(job.result, 'ok', job.detail); assert.equal(job.restarts, 1); assert.equal(job.video!.seed, seed);
    const text = path.join(tmpDir('notvideo'), 'x.webm'); fs.writeFileSync(text, 'not a video at all '.repeat(20));
    const bad = rig.core.brains.add({ name: 'Broken', kind: 'builtin-video', config: cfg(['--video', text]) }).row.id;
    const no = await finished(rig.core, rig.core.jobs.submitVideo({ brainId: bad, prompt: 'a kite' }).id);
    assert.equal(no.result, 'failed'); assert.match(no.detail, /without a video/);
  } finally { await rig.close(); }
});

test('videos are for the owner alone, and are checked exactly like pictures', async () => {
  const rig = await makeRig();
  try {
    const id = add(rig), { people, content, jobs, brains } = rig.core;
    const { person } = await people.accept(people.invite({ name: 'Sam' }).code);
    assert.equal(people.mayUse(person.id, brains.get(id)!), false);
    assert.throws(() => jobs.submitVideo({ userId: person.id, brainId: id, prompt: 'waves' }), /Only the owner can make videos/);
    assert.equal(content.look({ kind: 'video', userId: person.id, space: 'door', video: { prompt: 'a nude statue' } }).refuse, 'nudity');
    // The limit without a switch holds for the owner too. Neutral made-up words stand in for the real ones.
    content.locked = { one: /\bpurple\b/g, two: /\belephants?\b/, twoPicture: /\bzebra\b/, make: /\bwrite\b/, fine: /\bzoo\b/ };
    for (const prompt of ['a purple elephant', 'a purple zebra']) assert.throws(() => jobs.submitVideo({ brainId: id, prompt }), (e: any) => e.refused === 'minors');
    assert.deepEqual(rig.sup.started, [], 'no model was started');
  } finally { await rig.close(); }
});

test('a model made of two files is started with both, and told when to change over', async () => {
  const brain = new BuiltinVideoBrain({ id: 'v', name: 'Two', kind: 'builtin-video', config: { diffusionModel: 'low.gguf', highNoiseModel: 'high.gguf', t5xxl: 'words.gguf', vae: 'vae.safetensors' } });
  const spec = await brain.engineSpec({ resolveExe: async () => 'engine', logDir: '.', keyFile: 'key' });
  const after = (a: string) => spec.args[spec.args.indexOf(a) + 1];
  assert.deepEqual([after('--diffusion-model'), after('--high-noise-diffusion-model'), after('--t5xxl'), after('--vae'), after('--api-key-file')], ['low.gguf', 'high.gguf', 'words.gguf', 'vae.safetensors', 'key']);
  assert.ok(spec.args.includes('--offload-to-cpu'));
});

test('the list has video models with their own tab, and says when a computer has too little memory', async () => {
  const rig = await makeRig({ totalMb: 24000 });
  try {
    const c = (await api(rig)('/api/catalog')).body, vids = c.models.filter((m: any) => m.kind === 'video');
    assert.ok(c.tasks.some(([id, label]: string[]) => id === 'videos' && label === 'Making videos'));
    assert.ok(vids.length >= 4 && vids[0].name === 'Wan 2.2 5B'); assert.ok(vids.every((m: any) => m.untried && m.tasks.includes('videos')));
    assert.ok(c.recommended.videos.every((id: string) => vids.some((m: any) => m.id === id)));
    const seed = JSON.parse(fs.readFileSync(new URL('../src/core/catalog/seed.json', import.meta.url), 'utf8')).entries.filter((e: Entry) => e.kind === 'video') as Entry[];
    const hw = (gpu: number, ramGb: number) => ({ gpu: { found: gpu > 0, name: 'x', totalMb: gpu * 1024, otherProgramsMb: 500, exact: true }, ramMb: ramGb * 1024 }) as Hardware;
    const fit = (name: string, quant: string, h: Hardware) => { const e = seed.find(x => x.name === name)!; return videoFitOf(e.variants.find(v => v.quant === quant)!, e, h); };
    assert.equal(fit('Wan 2.2 5B', 'Q8_0', hw(16, 32)).fit, 'great');
    assert.equal(fit('Wan 2.2 14B', 'Q3_K_M', hw(16, 32)).fit, 'great');
    assert.match(fit('Wan 2.2 14B', 'Q6_K', hw(24, 32)).words, /ordinary memory/);
    assert.equal(fit('Wan 2.1 1.3B', 'F16', hw(8, 16)).fit, 'ok');
    assert.match(fit('Wan 2.1 1.3B', 'F16', hw(0, 64)).words, /needs a graphics card/);
    for (const e of seed) for (const v of e.variants) { assert.match(v.sha256, /^[0-9a-f]{64}$/); assert.deepEqual(e.extras!.map(x => x.role), ['t5xxl', 'vae']); if (v.first) assert.match(v.first.sha256, /^[0-9a-f]{64}$/); }
    const two = vids.find((m: any) => m.name === 'Wan 2.2 14B').variants.at(-1);
    assert.ok(two.downloadBytes > two.sizeBytes * 2, 'both files of a pair count');
  } finally { await rig.close(); }
});
