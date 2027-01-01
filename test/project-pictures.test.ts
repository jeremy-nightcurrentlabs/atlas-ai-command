// Real pictures for a project (src/core/parts/project-pictures.ts): one swap of the models for all of them, saved in the project,
// asked about like any change, no made-up faces of real people, and a new one whenever the person wants it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isPng, pathOf, photoPlace, pickPainter, sizeOf, wantsFrom } from '../src/core/project-pictures.ts';
import { timeSaid } from '../src/core/project-pictures-said.ts';
import { aboutPictures, fewTools } from '../src/core/small.ts';
import type { ToolDef } from '../src/core/tools/types.ts';
import { finished, makeRig, picCfg, sleep, tmpDir, until, type Rig } from './helpers.ts';

const stage = { path: 'assets/images/stage.png', shows: 'An empty theatre stage with a wooden floor in warm light.', people: 'none', width: 1200, height: 600, place: 'top of index.html' };
const shoes = { path: '/assets/images/shoes.jpg', shows: 'A pair of black tap shoes on a wooden floor, close up.', people: 'none' };
const anna = { path: 'assets/images/anna.png', shows: 'Portrait of Anna Berg, who leads the group.', people: 'real', width: 600, height: 600 };

async function desk(o: { free?: boolean; write?: boolean } = {}, rigOpts = {}) {
  const rig = await makeRig({ delay: 2, words: 5, ...rigOpts });
  const dir = tmpDir('pictures'),
    w = rig.core.workspaces.add(dir, o.write ?? true, 'Tap site');
  if (o.free ?? true) rig.core.workspaces.update(w.id, { free: true });
  const call = async (p: string, body?: unknown, method = 'POST') => {
    const r = await fetch(`${rig.core.url}/api/project-pictures/${p}`, {
      method: body === undefined ? 'GET' : method,
      headers: { Authorization: `Bearer ${rig.core.token}`, ...(body === undefined ? {} : { 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' }) },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
    return { status: r.status, data: (await r.json()) as any };
  };
  const ask = (pictures: unknown[], brainId = rig.text) =>
    rig.core.jobs.submitText({ brainId, space: 'workspace', workspaceId: w.id, tools: true, messages: [{ role: 'user', content: `use make_pictures ${JSON.stringify({ pictures })}` }] });
  return { ...rig, dir, w, call, ask, read: (p: string) => fs.readFileSync(path.join(dir, p)) };
}
const toolText = (rig: Rig, id: string) => rig.core.jobs.get(id)?.partial ?? '';

test('what is asked for is checked, and every size is one a picture model can make', () => {
  assert.deepEqual(sizeOf(undefined, undefined), { width: 1024, height: 1024 });
  for (const [w, h] of [[1920, 1080], [4000, 200], [10, 10], [300, 3000], [800, 600], [2048, 2048]]) {
    const s = sizeOf(w, h);
    assert.ok(s.width % 16 === 0 && s.height % 16 === 0 && Math.min(s.width, s.height) >= 256 && Math.max(s.width, s.height) <= 2048 && s.width * s.height < 1_650_000, JSON.stringify([w, h, s]));
  }
  assert.ok(Math.abs(sizeOf(1920, 1080).width / sizeOf(1920, 1080).height - 16 / 9) < 0.03, 'the shape stays');
  assert.equal(pathOf(String.raw`.\img\a.webp`), 'img/a.png');
  assert.equal(pathOf('img/'), '');
  assert.throws(() => wantsFrom([]), /at least one/);
  assert.throws(() => wantsFrom([{ ...stage, shows: 'stage' }]), /needs "shows"/);
  assert.throws(() => wantsFrom([{ ...stage, people: undefined }]), /needs "people"/);
  assert.throws(() => wantsFrom([stage, { ...shoes, path: 'assets/images/STAGE.jpg' }]), /cannot both/);
  assert.throws(() => wantsFrom(Array.from({ length: 13 }, (_, i) => ({ ...stage, path: `${i}.png` }))), /At most 12/);
  assert.ok(isPng(photoPlace(256, 300)));
  assert.equal(timeSaid(61_000), 'This takes about 70 seconds.');
  assert.equal(timeSaid(130_000), 'This takes about 3 minutes.');
});

test('a model with an open licence is taken first, unless the person chose another', () => {
  const all = [{ id: 'a', name: 'A', open: false, tried: false }, { id: 'b', name: 'B', open: true, tried: false }, { id: 'c', name: 'C', open: true, tried: true }];
  assert.equal(pickPainter(all)?.id, 'c');
  assert.equal(pickPainter(all, 'a')?.id, 'a');
  assert.equal(pickPainter(all, 'gone')?.id, 'c');
  assert.equal(pickPainter([]), undefined);
});

test('all pictures are made in one swap during the work and saved in the project, and the same answer goes on', async () => {
  const d = await desk();
  const seen: string[] = [];
  try {
    const warm = d.core.jobs.submitText({ brainId: d.text, messages: [{ role: 'user', content: 'hi' }] });
    await finished(d.core, warm.id);
    d.sup.started.length = 0;
    d.core.jobs.on('job', (j: any) => { if (j.kind === 'image') seen.push(j.state); });
    const j = await finished(d.core, d.ask([stage, shoes, anna]).id);
    assert.equal(j.result, 'ok', j.detail);
    for (const p of ['stage', 'shoes', 'anna']) assert.ok(isPng(d.read(`assets/images/${p}.png`)), p);
    assert.match(toolText(d, j.id), /Made and saved 2 pictures:[^]*assets\/images\/shoes\.png, 1024 x 1024[^]*keep the place for photos of real people:\n- assets\/images\/anna\.png/);
    // The picture model once, and the writing model once again: not once for each picture.
    assert.equal(d.sup.started.length, 2, d.sup.started.join(', '));
    assert.ok(d.gpu.peakUsedMb <= d.gpu.totalMb);
    const v = (await d.call(d.w.id)).data;
    assert.deepEqual(v.pictures.map((p: any) => [p.path, !!p.photo]).sort(), [['assets/images/anna.png', true], ['assets/images/shoes.png', false], ['assets/images/stage.png', false]]);
    assert.equal(v.batches[0].phase, 'done');
    assert.equal(v.batches[0].writer, 'Text 5GB');
    // They belong to the answer: undoing it takes them away again.
    assert.equal(d.core.answers.changes(j.id, d.w.id).length, 3);
    d.core.answers.undo(j.id, d.w.id);
    assert.ok(!fs.existsSync(path.join(d.dir, 'assets')));
    assert.deepEqual((await d.call(d.w.id)).data.pictures, []);
  } finally { await d.close(); }
});

test('the person is asked first, with the pictures, the model and who waits, and a no makes nothing', async () => {
  const d = await desk({ free: false });
  try {
    const job = d.ask([stage, anna]);
    await until(() => d.core.tools.approvals().length > 0);
    const q = d.core.tools.approvals()[0];
    assert.match(q.summary, /^Make 1 picture with Picture 6GB in "Tap site"\. Places for photos of real people in "Tap site": 1\.[^]*Text 5GB makes room on the graphics card and is loaded again afterwards\./);
    assert.match(q.detail!, /An empty theatre stage/);
    d.core.tools.answer(q.id, false);
    assert.match((await finished(d.core, job.id)).partial, /did not approve/);
    assert.ok(!fs.existsSync(path.join(d.dir, 'assets')));
  } finally { await d.close(); }
});

test('in a folder that is look only the tool for the chat stays, and nobody else is offered this one', async () => {
  const d = await desk({ write: false, free: false });
  try {
    const ctx = { userId: 'owner', isOwner: true, space: 'workspace', signal: new AbortController().signal, workspaceId: d.w.id, aside: (f: any) => f() };
    const names = (c: any) => d.core.tools.offer(c).map(t => t.name).filter(n => n.startsWith('make_picture'));
    assert.deepEqual(names(ctx), ['make_picture']);
    d.core.workspaces.update(d.w.id, { write: true });
    assert.deepEqual(names(ctx), ['make_pictures']);
    assert.ok(!names({ ...ctx, remote: 'Other PC' }).includes('make_pictures'));
    assert.ok(!names({ ...ctx, isOwner: false, userId: 'x' }).includes('make_pictures'));
  } finally { await d.close(); }
});

test('without a picture model the person is asked once: a no leads to drawn pictures, a yes gets it and makes them', async () => {
  const d = await desk({ free: false });
  const { catalog, brains } = d.core;
  try {
    brains.remove(d.pic);
    const real = { list: catalog.list.bind(catalog), start: catalog.start.bind(catalog), downloads: catalog.downloads.bind(catalog) };
    catalog.list = async () => { const l = await real.list(); return { ...l, canFetch: true }; };
    let wanted: string[] = [], down: any[] = [];
    catalog.downloads = () => down;
    catalog.start = ((id: string, file: string) => {
      wanted.push(id);
      const x: any = { key: `${id}/${file}`, id, name: 'P', state: 'downloading', totalBytes: 10, doneBytes: 4 };
      down = [x];
      setTimeout(() => { x.brainId = brains.add({ name: 'New painter', kind: 'builtin-image', config: { ...picCfg(6000, ['--delay', '2']), source: `hf:${id}/${file}` } }).row.id; x.state = 'done'; }, 600);
      return x;
    }) as any;
    const no = d.ask([stage]);
    await until(() => d.core.tools.approvals().length > 0);
    const q = d.core.tools.approvals()[0];
    assert.equal(q.title, 'Get a picture model');
    assert.equal(q.yes, 'Yes, download it');
    assert.match(q.summary, /needs 1 picture,[^]*downloads Z-Image Turbo \(\d+\.\d GB\)[^]*Licence: apache-2\.0/);
    d.core.tools.answer(q.id, false);
    assert.match((await finished(d.core, no.id)).partial, /does not want to get a picture model now\. Draw simple pictures yourself as SVG/);
    assert.deepEqual(wanted, []);
    const yes = d.ask([stage]);
    await until(() => d.core.tools.approvals().length > 0);
    d.core.tools.answer(d.core.tools.approvals()[0].id, true);
    const j = await finished(d.core, yes.id);
    assert.match(j.partial, /Made and saved 1 picture/);
    assert.deepEqual(wanted, ['leejet/Z-Image-Turbo-GGUF']);
    assert.ok(isPng(d.read(stage.path)));
  } finally { await d.close(); }
});

test('a picture can be made anew in other words, the earlier one comes back, and a photo of their own takes its place', async () => {
  const d = await desk();
  try {
    await finished(d.core, d.ask([stage, anna]).id);
    const first = d.read(stage.path), over = async () => until(async () => (await d.call(d.w.id)).data.batches.every((b: any) => ['done', 'failed', 'stopped'].includes(b.phase)));
    assert.equal((await d.call(`${d.w.id}/again`, { path: 'nothing.png' })).status, 404);
    assert.equal((await d.call(`${d.w.id}/again`, { path: stage.path, shows: 'x' })).status, 400);
    const r = await d.call(`${d.w.id}/again`, { path: stage.path, shows: 'The same stage with a red curtain and dancers in the back.' });
    assert.equal(r.status, 200);
    assert.equal((await d.call(`${d.w.id}/again`, { path: stage.path })).status, 409, 'not twice at once');
    await over();
    const second = d.read(stage.path);
    assert.ok(!second.equals(first));
    let now = (await d.call(d.w.id)).data.pictures.find((p: any) => p.path === stage.path);
    assert.equal(now.back, true);
    assert.match(now.shows, /red curtain/);
    const back = await d.call(`${d.w.id}/back`, { path: stage.path });
    assert.ok(d.read(stage.path).equals(first));
    assert.equal(back.data.pictures.find((p: any) => p.path === stage.path).shows, stage.shows, 'with its own words');
    await d.call(`${d.w.id}/back`, { path: stage.path });
    assert.ok(d.read(stage.path).equals(second), 'and forth again');
    const photo = photoPlace(300, 300);
    assert.equal((await d.call(`own/${d.w.id}?path=${anna.path}`, Buffer.from('<svg/>'))).status, 400);
    assert.equal((await d.call(`own/${d.w.id}?path=${anna.path}`, photo)).status, 200);
    assert.ok(d.read(anna.path).equals(photo));
    now = (await d.call(d.w.id)).data.pictures.find((p: any) => p.path === anna.path);
    assert.deepEqual([now.own, now.photo], [true, undefined]);
    assert.equal((await d.call(d.w.id, { model: 'nope' }, 'PUT')).status, 400);
    assert.equal((await d.call(d.w.id, { model: d.pic }, 'PUT')).data.chosen, d.pic);
  } finally { await d.close(); }
});

test('stopping only the pictures lets the work go on, and stopping the work leaves no picture job behind', async () => {
  const d = await desk({}, { delay: 60 });
  const making = () => [...d.core.jobs.live.values()].some(j => j.kind === 'image' && j.state === 'running');
  try {
    const a = d.ask([stage, shoes]);
    await until(making);
    const b = (await d.call(d.w.id)).data.batches.at(-1);
    await d.call(`${d.w.id}/stop`, { id: b.id });
    const done = await finished(d.core, a.id);
    assert.equal(done.result, 'ok');
    assert.match(done.partial, /The person stopped the making of these pictures/);
    assert.doesNotMatch(done.partial, /draw something simple/);
    const c = d.ask([stage, shoes]);
    await until(making);
    await d.core.jobs.stopJob(c.id);
    assert.equal((await finished(d.core, c.id)).result, 'stopped');
    await until(() => d.core.jobs.live.size === 0);
    await sleep(50);
    assert.equal((await d.call(d.w.id)).data.pictures.find((p: any) => p.path === stage.path).due, true, 'only the plain one of the first answer is there');
  } finally { await d.close(); }
});

test('stopped pictures stay stopped: plain ones keep the places, a second call makes nothing, and the report names them until they are made', async () => {
  const d = await desk({}, { delay: 60 });
  const report = async (id: string) => ((await (await fetch(`${d.core.url}/api/jobs/${id}`, { headers: { Authorization: `Bearer ${d.core.token}` } })).json()) as any).report;
  const undo = (answer: string) => fetch(`${d.core.url}/api/workspaces/${d.w.id}/undo-answer`, { method: 'POST', headers: { Authorization: `Bearer ${d.core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ answer }) });
  try {
    const first = d.ask([anna]);
    assert.equal((await finished(d.core, first.id)).result, 'ok');
    const call = { id: 'p', name: 'make_pictures', args: { pictures: [stage, shoes] } },
      heard: string[] = [],
      steps: any[] = [call, { ...call, id: 'q', args: { pictures: [{ ...stage, path: 'other.png' }] } }, 'Done.'];
    (d.core.brains.get(d.text) as any).chat = async ({ messages }: any, ctx: any) => {
      heard.push(String(messages.at(-1).content));
      const s = steps.shift();
      if (typeof s === 'string') ctx.onDelta(s);
      else ctx.onToolCalls([s]);
      return { tokensIn: 1, tokensOut: 1 };
    };
    const j = d.core.jobs.submitText({ brainId: d.text, space: 'workspace', workspaceId: d.w.id, tools: true, messages: [{ role: 'user', content: 'a gallery' }] });
    await until(() => [...d.core.jobs.live.values()].some(x => x.kind === 'image' && x.state === 'running'));
    const no = await undo(first.id);
    assert.equal(no.status, 409, 'not under the hands of an answer that is at work');
    assert.ok(fs.existsSync(path.join(d.dir, anna.path)));
    await d.call(`${d.w.id}/stop`, { id: (await d.call(d.w.id)).data.batches.at(-1).id });
    assert.equal((await finished(d.core, j.id)).result, 'ok');
    assert.equal(heard.length, 3);
    for (const said of heard.slice(1)) assert.match(said, /missing on purpose:\n- assets\/images\/stage\.png\n- assets\/images\/shoes\.png\n[^]*no script or program/);
    assert.ok(!fs.existsSync(path.join(d.dir, 'other.png')), 'asked for again under another name');
    assert.ok(isPng(d.read(stage.path)), 'the page is whole');
    const all = (await d.call(d.w.id)).data;
    assert.equal(all.pictures.find((p: any) => p.path === stage.path).due, true);
    assert.deepEqual((await report(j.id)).missing.names, [stage.path, 'assets/images/shoes.png']);
    await d.call(`${d.w.id}/again`, { path: stage.path });
    await until(async () => (await d.call(d.w.id)).data.batches.at(-1).phase === 'done');
    assert.deepEqual((await report(j.id)).missing.names, ['assets/images/shoes.png']);
    assert.equal((await undo(first.id)).status, 200);
  } finally { await d.close(); }
});

test('a small model is told about it only when the request is about pictures, and in few words', () => {
  for (const t of ['Build a website for my group', 'Add a photo of the stage at the top', 'a gallery']) assert.ok(aboutPictures(t), t);
  for (const t of ['Repair the login', 'Make a game with a canvas', 'Write a program that sorts a list']) assert.ok(!aboutPictures(t), t);
  const tool = (name: string) => ({ name, title: name, group: 'Files', risk: 'change', description: 'x', parameters: { type: 'object', properties: {} }, run: async () => '' }) as unknown as ToolDef;
  const all = ['read_file', 'write_file', 'make_pictures'].map(tool),
    names = (pictures: boolean) => fewTools(all, { page: true, pictures, said: '' }, 32_000).map(t => t.name);
  assert.ok(names(true).includes('make_pictures'));
  assert.ok(!names(false).includes('make_pictures'));
});
