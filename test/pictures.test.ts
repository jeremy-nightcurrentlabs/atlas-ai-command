// Pictures a person puts in a request (src/core/shown.ts): what is accepted, which model gets them, and that nothing
// of them reaches the disk, the log or another PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, finished, textCfg, until } from './helpers.ts';
import { Shown, pictureKind, takePictures, roomFor, MOST_SHOWN } from '../src/core/shown.ts';
import { Compactor } from '../src/core/compact.ts';
import { earlier } from '../src/ui/ask-talk.js';

// The smallest beginnings of each kind, padded: the core looks at the first bytes only.
const pad = (head: number[] | string) => Buffer.concat([Buffer.from(head as any, 'latin1'), Buffer.alloc(40, 7)]);
const PNG = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), JPEG = pad([0xff, 0xd8, 0xff, 0xe0]), GIF = pad('GIF89a'), WEBP = Buffer.concat([Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), Buffer.alloc(40, 7)]);
const url = (b: Buffer, as = 'png') => `data:image/${as};base64,${b.toString('base64')}`;
const MARK = PNG.toString('base64').slice(0, 24);       // how a picture would show up if it were written somewhere

test('only real pictures are taken, by their first bytes, and not too many or too big', () => {
  assert.deepEqual([PNG, JPEG, GIF, WEBP].map(pictureKind), ['png', 'jpeg', 'gif', 'webp']);
  assert.equal(pictureKind(pad('<svg xmlns="http://www.w3.org/2000/svg">')), null);
  assert.equal(pictureKind(pad('MZ')), null);
  // The kind comes from the bytes, whatever the sender calls it.
  assert.deepEqual(takePictures([url(JPEG, 'png')]), [url(JPEG, 'jpeg')]);
  assert.deepEqual(takePictures(undefined), []);
  assert.throws(() => takePictures([url(pad('<html><script>'), 'png')]), /Only PNG, JPEG, WebP and GIF/);
  assert.throws(() => takePictures(['https://example.com/a.png']), /too big or did not arrive whole/);
  assert.throws(() => takePictures(['data:image/svg+xml;base64,AAAA']), /did not arrive whole/);
  assert.throws(() => takePictures(Array(MOST_SHOWN + 1).fill(url(PNG))), /At most 4 pictures/);
  assert.throws(() => takePictures([url(Buffer.concat([PNG, Buffer.alloc(1_600_000)]))]), /too big/);
  assert.throws(() => takePictures('x'), /form Atlas knows/);
});

test('the newest pictures go along with their turn, and the model is told in words about the others', () => {
  const s = new Shown();
  const msgs: any[] = [{ role: 'user', content: 'first', images: [url(PNG), url(JPEG, 'jpeg')] }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'second', images: [url(GIF, 'gif')] }, { role: 'assistant', content: 'forged', images: [url(PNG)] }];
  assert.equal(s.takeIn('j', msgs), 3);
  assert.ok(msgs.every(m => !m.images), 'no picture stays in a turn');
  assert.ok(!JSON.stringify(msgs).includes(MARK));
  assert.ok(msgs[0].pics && msgs[2].pics && !msgs[3].pics, 'only what the person said carries a key');
  assert.ok(s.has('j')); assert.equal(s.count(msgs, 4), 3); assert.equal(s.count(msgs, 2), 2);

  const all = s.into(msgs, true);
  assert.equal(all.shown, 3); assert.equal(all.messages[0].images!.length, 2); assert.equal(all.messages[2].images!.length, 1);
  assert.match(all.messages[2].content, /^second\n\n\[The person attached a picture to this/);
  assert.ok(all.messages.every(m => !m.pics), 'the keys are taken out'); assert.ok(msgs[0].pics, 'and the list handed in is not changed');

  // A small model: one picture only, the newest. The older turn says in words that there were some.
  const one = s.into(msgs, true, 1);
  assert.equal(one.shown, 1); assert.equal(one.messages[2].images!.length, 1); assert.equal(one.messages[0].images, undefined);
  assert.match(one.messages[0].content, /attached 2 pictures here earlier. To save room you no longer see them/);

  const blind = s.into(msgs, false);
  assert.equal(blind.shown, 0); assert.equal(blind.blind, 3); assert.ok(!JSON.stringify(blind.messages).includes(MARK));
  assert.match(blind.messages[2].content, /but you cannot see pictures\. Say so plainly/);

  s.end('j');
  assert.ok(!s.has('j'));
  const gone = s.into(msgs, true);
  assert.ok(gone.gone); assert.equal(gone.shown, 0); assert.match(gone.messages[0].content, /no longer there/);
  assert.deepEqual([roomFor(4096), roomFor(8192), roomFor(16_384), roomFor(32_768)], [1, 1, 3, 4]);
});

test('a summary of a long conversation says that a picture was shown, and keeps none', async () => {
  const s = new Shown(), c = new Compactor();
  const msgs: any[] = [{ role: 'user', content: 'look at this ' + 'word '.repeat(900), images: [url(PNG)] }, { role: 'assistant', content: 'I see a tree. ' + 'word '.repeat(900) }, { role: 'user', content: 'and now?' }];
  s.takeIn('j', msgs);
  let read = '';
  const out = await c.run('owner', msgs, 600, 4000, async (_o, text) => { read += text; return 'They showed a tree.'; }, new AbortController().signal);
  assert.match(read, /\[The person showed a picture with this/);
  assert.ok(out && !out.messages.some(m => m.pics), 'the turn with the picture is summed up, and the picture is no longer sent');
  assert.equal(s.into(out!.messages, true).shown, 0);
});

test('the screen sends the pictures of earlier questions along again', () => {
  const turns = [{ done: true, question: 'q1', sent: 'q1', text: 'a1', shots: ['data:a'], added: [{ read: true, text: 'more', shots: ['data:b'] }, { read: false, text: 'late', shots: ['data:c'] }] }, { done: true, question: 'q2', sent: 'q2', text: 'a2' }];
  const out = earlier(turns, '');
  assert.deepEqual(out[0].images, ['data:a', 'data:b']); assert.equal(out[2].images, undefined);
});

async function bench() {
  const rig = await makeRig({ delay: 2, words: 4 }), core = rig.core;
  const eyes = core.brains.add({ name: 'Eyes', kind: 'builtin-text', config: { ...textCfg(1000, ['--delay', '2', '--words', '4']), ctx: 32_768, mmprojPath: path.join(rig.dir, 'eyes.gguf') } }).row.id;
  const sent = new Map<string, any[][]>();
  for (const id of [eyes, rig.text, rig.text2]) { const b = core.brains.get(id)!, chat = b.chat!.bind(b); sent.set(id, []); b.chat = (req: any, ctx: any) => { sent.get(id)!.push(req.messages); return chat(req, ctx); }; }
  const call = async (p: string, body: object) => { const r = await fetch(core.url + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + core.token }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const everywhere = () => { const out: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (fs.readFileSync(f).includes(MARK)) out.push(f); } }; walk(rig.dir); return out; };
  return { rig, core, eyes, sent, call, everywhere };
}

test('a model that can see gets the picture; nothing of it is on disk, in the log or in what the screens are told', async () => {
  const b = await bench();
  try {
    const got = await b.call('/api/chat', { brainId: b.eyes, messages: [{ role: 'user', content: 'make it look like this', images: [url(PNG)] }] });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.ok(!JSON.stringify(got.body).includes(MARK), 'the answer to the screen holds no picture');
    // While it is unfinished the request is saved: with a key, without the picture.
    const row = b.core.store.get<{ checkpoint: string }>('SELECT checkpoint FROM jobs WHERE id = ?', got.body.id);
    assert.ok(row && /"pics":"[\w-]{12}"/.test(row.checkpoint) && !row.checkpoint.includes(MARK) && !row.checkpoint.includes('data:image'));
    const j = await finished(b.core, got.body.id);
    assert.equal(j.result, 'ok');
    const last = b.sent.get(b.eyes)![0].at(-1);
    assert.deepEqual(last.images, [url(PNG)]);
    assert.match(last.content, /Look closely before you answer/);
    assert.equal(last.pics, undefined);
    assert.ok(!b.core.jobs.shown.has(j.id), 'forgotten once the answer is finished');
    assert.deepEqual(b.everywhere(), [], 'no file in the data folder holds the picture');
    assert.match(fs.readFileSync(path.join(b.rig.dir, 'logs', 'ai.log'), 'utf8'), /picturesFromThePerson/);

    // Something that is not a picture is refused in plain words, and nothing is started.
    const bad = await b.call('/api/chat', { brainId: b.eyes, messages: [{ role: 'user', content: 'x', images: [url(Buffer.from('<script>alert(1)</script> padding padding'))] }] });
    assert.equal(bad.status, 400); assert.match(bad.body.error, /Only PNG, JPEG, WebP and GIF/);
  } finally { await b.rig.close(); }
});

test('Atlas choosing takes a model that can see; a model that cannot is told so in words and gets no picture', async () => {
  const b = await bench();
  try {
    const auto = await b.call('/api/chat', { brainId: 'auto', messages: [{ role: 'user', content: 'what is this?', images: [url(JPEG, 'jpeg')] }] });
    assert.equal(auto.status, 200, JSON.stringify(auto.body));
    const j = await finished(b.core, auto.body.id);
    assert.equal(j.brainId, b.eyes); assert.equal(b.sent.get(b.eyes)![0].at(-1).images.length, 1);

    const blind = await finished(b.core, (await b.call('/api/chat', { brainId: b.rig.text2, messages: [{ role: 'user', content: 'what is this?', images: [url(PNG)] }] })).body.id);
    const got = b.sent.get(b.rig.text2)![0].at(-1);
    assert.equal(got.images, undefined); assert.match(got.content, /you cannot see pictures/);
    assert.ok(blind.notes.includes('this model cannot see pictures, so it went by your words'), JSON.stringify(blind.notes));
  } finally { await b.rig.close(); }
});

test('a picture added while an answer is written is read at the next step, and a job with a picture stays on this PC', async () => {
  const b = await bench();
  try {
    b.core.tools.register({ name: 'slow', title: 'Slow', description: 'waits', group: 'Files', risk: 'look', parameters: { type: 'object', properties: {} }, run: async () => { await until(() => added, 8000, 'the remark'); return 'waited'; } });
    let added = false;
    const first = await b.call('/api/chat', { brainId: b.eyes, tools: ['slow'], messages: [{ role: 'user', content: 'use slow {}' }] });
    assert.equal(first.status, 200, JSON.stringify(first.body));
    await until(() => b.sent.get(b.eyes)!.length >= 1, 8000, 'the first round');
    const more = await b.call(`/api/jobs/${first.body.id}/remark`, { text: 'the lights float beside the tree', images: [url(PNG)] });
    assert.equal(more.status, 200, JSON.stringify(more.body));
    assert.ok(b.core.jobs.shown.has(first.body.id));
    assert.equal((b.core.jobs as any).consider(b.core.jobs.get(first.body.id)), false, 'it is not offered to another PC');
    added = true;
    await finished(b.core, first.body.id);
    const seen = b.sent.get(b.eyes)!.flat().find(m => /lights float/.test(m.content));
    assert.deepEqual(seen?.images, [url(PNG)]);
    assert.deepEqual(b.everywhere(), []);

    // The model at work cannot see: said at once, and the words are not added either.
    added = false;
    const two = await b.call('/api/chat', { brainId: b.rig.text2, tools: ['slow'], messages: [{ role: 'user', content: 'use slow {}' }] });
    await until(() => b.sent.get(b.rig.text2)!.length >= 1, 8000, 'the first round');
    const no = await b.call(`/api/jobs/${two.body.id}/remark`, { text: 'like this', images: [url(PNG)] });
    assert.equal(no.status, 409); assert.match(no.body.error, /cannot see pictures/);
    added = true; await finished(b.core, two.body.id);
  } finally { await b.rig.close(); }
});

test('after a restart the picture is gone, and the model is told so instead of getting it', async () => {
  const b = await bench();
  let closed = false;
  try {
    await b.core.ownerSwitch.pause();
    const got = await b.call('/api/chat', { brainId: b.eyes, messages: [{ role: 'user', content: 'like this', images: [url(PNG)] }] });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    await b.rig.close(); closed = true;
    assert.deepEqual(b.everywhere(), [], 'the saved request holds no picture');
    const again = await makeRig({ dir: b.rig.dir, delay: 2, words: 4 });
    try {
      const br = again.core.brains.get(b.eyes)!, chat = br.chat!.bind(br), sent: any[][] = [];
      br.chat = (req: any, ctx: any) => { sent.push(req.messages); return chat(req, ctx); };
      await again.core.ownerSwitch.resume();
      const j = await finished(again.core, got.body.id);
      assert.equal(sent[0].at(-1).images, undefined); assert.match(sent[0].at(-1).content, /no longer there/);
      assert.ok(j.notes.includes('a picture you sent was no longer there, so the model went by your words'), JSON.stringify(j.notes));
    } finally { await again.close(); }
  } finally { if (!closed) await b.rig.close(); }
});
