// Talking to Atlas from a chat network: the conversation logic every channel shares, tested with
// a pretend channel, and the part's routes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, sleep, until, type Rig } from './helpers.ts';
import { Conversations, splitForChat, type RoomReply } from '../src/core/channels/conversations.ts';
import type { Channel, ChannelStatus, Incoming, Reply } from '../src/core/channels/types.ts';

const OWNER = '@owner:home.test', SAM = '@sam:home.test', STRANGER = '@stranger:elsewhere.test';
type Said = { room: string; how: 'say' | 'notice' | 'picture' | 'typing'; text: string; png?: Buffer };

/** A pretend chat network: a few lines that fit the Channel shape and remember what Atlas said. */
class Pretend implements Channel {
  readonly id = 'pretend'; readonly kind = 'pretend';
  said: Said[] = []; n = 0;
  private handler: ((msg: Incoming, reply: Reply) => void) | null = null;
  async start(onMessage: (msg: Incoming, reply: Reply) => void) { this.handler = onMessage; }
  async stop() { this.handler = null; }
  status(): ChannelStatus { return { id: this.id, kind: this.kind, name: 'Pretend', state: this.handler ? 'on' : 'off', detail: '' }; }
  reply(room: string): RoomReply {
    return {
      say: async text => { this.said.push({ room, how: 'say', text }); },
      notice: async text => { this.said.push({ room, how: 'notice', text }); },
      typing: async on => { this.said.push({ room, how: 'typing', text: String(on) }); },
      picture: async (png, caption) => { this.said.push({ room, how: 'picture', text: caption, png }); },
    };
  }
  /** A message arrives. Returns its id. */
  hear(from: string, text: string, o: Partial<Incoming> = {}): string {
    const msg: Incoming = { channel: 'pretend', room: 'room1', from, text, direct: true, mentioned: false, id: 'm' + (++this.n), at: Date.now(), encrypted: true, ...o };
    this.handler!(msg, this.reply(msg.room));
    return msg.id;
  }
  words(room?: string) { return this.said.filter(s => s.how !== 'typing' && (!room || s.room === room)); }
  last() { return this.words().at(-1)?.text ?? ''; }
}

type Setup = { rig: Rig; ch: Pretend; conv: Conversations; samId: string; close(): Promise<void> };
async function setup(o: Parameters<typeof makeRig>[0] = {}, queueNoticeMs = 5000): Promise<Setup> {
  const rig = await makeRig(o);
  const { core } = rig;
  const inv = core.people.invite({ name: 'Sam' });
  const sam = (await core.people.accept(inv.code)).person;
  core.people.link('owner', 'pretend', OWNER);
  core.people.link(sam.id, 'pretend', SAM);
  const ch = new Pretend();
  const conv = new Conversations(core, { queueNoticeMs });
  conv.addChannel('pretend', room => ch.reply(room));
  await ch.start((msg, reply) => { conv.handle(msg, reply as RoomReply); });
  return { rig, ch, conv, samId: sam.id, close: async () => { conv.stop(); await rig.close(); } };
}
const answered = (ch: Pretend, n: number, what = 'an answer') => until(() => ch.words().length >= n, 15000, what);

test('a person Atlas does not know gets one plain sentence a day in a one-to-one room and nothing else', async () => {
  const s = await setup();
  try {
    s.ch.hear(STRANGER, 'hello there');
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /owner .* add your chat name on the People screen/);
    s.ch.hear(STRANGER, 'hello again');
    s.ch.hear(STRANGER, '.help');
    s.ch.hear(STRANGER, '.brains');
    s.ch.hear(STRANGER, '.yes');
    s.ch.hear(STRANGER, 'please answer me', { direct: false, mentioned: true, room: 'shared' });
    await sleep(300);
    assert.equal(s.ch.words().length, 1, 'nothing more than the one sentence');
    assert.equal(s.rig.core.jobs.live.size, 0);
    assert.equal(s.rig.core.store.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage')!.n, 0, 'no brain was used for a stranger');
  } finally { await s.close(); }
});

test('in a shared room Atlas stays silent unless it is mentioned or given a command, and an answer comes back', async () => {
  const s = await setup();
  try {
    s.ch.hear(SAM, 'who wants tea?', { direct: false, room: 'shared' });
    s.ch.hear(SAM, '.lol that was funny', { direct: false, room: 'shared' });
    await sleep(300);
    assert.equal(s.ch.said.length, 0, 'not spoken to, so silent');
    s.ch.hear(SAM, 'Atlas, what is a lighthouse?', { direct: false, mentioned: true, room: 'shared' });
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /^w1 w2 w3/);
    assert.equal(s.ch.words()[0].room, 'shared');
    assert.ok(s.ch.said.some(x => x.how === 'typing' && x.text === 'true'), 'it showed typing while working');
    assert.equal(s.ch.said.at(-1)!.how === 'typing' || s.ch.said.some(x => x.how === 'typing' && x.text === 'false'), true);
    s.ch.hear(SAM, '.help', { direct: false, room: 'shared' });
    await answered(s.ch, 2);
    assert.match(s.ch.last(), /\.status/);
    // The request went through the same queue as the screens, under Sam's name and the room's.
    const use = s.rig.core.store.get<any>('SELECT user_id, space FROM usage');
    assert.deepEqual({ ...use }, { user_id: s.samId, space: 'pretend:shared' });
  } finally { await s.close(); }
});

test('the conversation so far is used, .new forgets it, and none of it is ever on disk', async () => {
  const s = await setup();
  const dir = s.rig.dir;
  try {
    const asked: any[] = [];
    s.rig.core.jobs.on('job', (j: any) => { if (j.state === 'queued' && j.messages && !asked.includes(j.messages)) asked.push(j.messages); });
    s.ch.hear(SAM, 'tell me about the zebracrossing marker');
    await answered(s.ch, 1);
    s.ch.hear(SAM, 'and what came before?');
    await answered(s.ch, 2);
    assert.equal(asked.length, 2);
    assert.equal(asked[0].length, 2);
    assert.equal(asked[0][0].role, 'system');
    assert.match(asked[0][0].content, /Sam/);
    assert.match(asked[0][0].content, /Atlas/);
    assert.deepEqual(asked[1].slice(1).map((m: any) => m.role), ['user', 'assistant', 'user']);
    assert.equal(asked[1][1].content, 'tell me about the zebracrossing marker');
    assert.match(asked[1][2].content, /^w1 w2/);
    // The owner in the same room has a conversation of their own.
    s.ch.hear(OWNER, 'a question from the owner');
    await answered(s.ch, 3);
    assert.equal(asked[2].length, 2);
    s.ch.hear(SAM, '.new');
    await answered(s.ch, 4);
    assert.match(s.ch.last(), /forgotten/);
    s.ch.hear(SAM, 'a fresh start');
    await answered(s.ch, 5);
    assert.equal(asked[3].length, 2, 'only the system line and the new message');
  } finally { await s.close(); }
  const hits: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (fs.readFileSync(p).includes('zebracrossing')) hits.push(p); } };
  walk(dir);
  assert.deepEqual(hits, [], 'no file in the data folder holds any word of the conversation');
});

test('a request that waits in line is told once where it is, and starts when the owner opens Atlas again', async () => {
  const s = await setup({}, 150);
  try {
    s.ch.hear(OWNER, '.pause');
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /^Paused/);
    assert.equal(s.rig.core.ownerSwitch.state, 'paused');
    s.ch.hear(SAM, 'are you there?');
    await answered(s.ch, 2, 'the place in line');
    assert.equal(s.ch.words()[1].how, 'notice');
    assert.match(s.ch.last(), /number 1 of 1 in line/);
    assert.match(s.ch.last(), /on hold/);
    s.ch.hear(SAM, '.status');
    await answered(s.ch, 3);
    assert.match(s.ch.last(), /paused by the owner/);
    assert.match(s.ch.last(), /1 request is waiting in line/);
    assert.match(s.ch.last(), /Your request is number 1 in line/);
    await sleep(400);
    assert.equal(s.ch.words().length, 3, 'the place in line is said once');
    s.ch.hear(OWNER, '.resume');
    await until(() => s.ch.words().some(x => /^w1 w2/.test(x.text)), 15000, 'the answer after resume');
    assert.ok(s.ch.words().some(x => /open again/.test(x.text)));
    assert.equal(s.rig.core.ownerSwitch.state, 'open');
  } finally { await s.close(); }
});

test('the commands: help, status, brains, choosing a brain, and one that does not exist', async () => {
  const s = await setup();
  try {
    let n = 0;
    const cmd = async (from: string, text: string) => { s.ch.hear(from, text); await answered(s.ch, ++n); return s.ch.last(); };
    const help = await cmd(SAM, '.help');
    for (const c of ['.help', '.status', '.brains', '.brain', '.draw', '.stop', '.new']) assert.ok(help.includes(c), c);
    assert.ok(!help.includes('.pause'), 'the owner\'s commands are not offered to others');
    assert.ok((await cmd(OWNER, '.help')).includes('.pause'));
    const status = await cmd(SAM, '.status');
    assert.match(status, /Atlas is open/); assert.match(status, /Nothing is running/); assert.match(status, /Nobody is waiting/); assert.match(status, /You have nothing running or waiting/);
    const brains = await cmd(SAM, '.brains');
    assert.match(brains, /Automatic: I choose the best one for each question \(answering you here\)/); assert.match(brains, /1\. Text 5GB\n/);
    assert.match(await cmd(SAM, '.brain'), /I choose the best brain for each question/); assert.match(await cmd(SAM, '.good'), /no answer of mine here/); assert.match(brains, /2\. Text 1GB/); assert.match(brains, /Picture 6GB/);
    assert.match(await cmd(SAM, '.brain 1gb'), /Text 1GB will answer you in this room/);
    assert.match(await cmd(SAM, '.brains'), /2\. Text 1GB \(answering you here\)/);
    assert.match(await cmd(SAM, '.brain'), /Text 1GB is answering you/);
    assert.match(await cmd(SAM, '.brain text'), /More than one brain matches/);
    assert.match(await cmd(SAM, '.brain nothing-like-it'), /not the name of a brain you may use/);
    await cmd(SAM, 'which brain answers?');
    assert.equal(s.rig.core.store.get<any>('SELECT brain_name FROM usage').brain_name, 'Text 1GB');
    assert.match(await cmd(SAM, '.good'), /Thank you/); assert.equal(s.rig.core.mesh.scores.tallies()[0].up, 1);
    await cmd(SAM, '.bad'); assert.deepEqual([s.rig.core.mesh.scores.tallies()[0].up, s.rig.core.mesh.scores.tallies()[0].down], [0, 1]);
    assert.match(await cmd(SAM, '.brain auto'), /I choose the best brain/); assert.match(await cmd(SAM, '.brains'), /Automatic.*answering you here/);
    assert.match(await cmd(SAM, '.brain 1'), /Text 5GB will answer/);
    assert.match(await cmd(SAM, '.frobnicate'), /do not know that command/);
    // The owner's default for chat is used when a person has made no choice of their own.
    s.rig.core.store.setSetting('channels.defaultBrain', s.rig.text2);
    assert.match(await cmd(SAM, '.brain', ), /Text 5GB is answering/);
    s.ch.hear(SAM, '.brain', { room: 'another-room' }); await answered(s.ch, ++n);
    assert.match(s.ch.last(), /Text 1GB is answering/);
    // A person whose group may use only one brain is offered only that one, and cannot choose another.
    const g = s.rig.core.people.addGroup({ name: 'Guests', brains: [s.rig.text2], pictures: false });
    s.rig.core.people.update(s.samId, { groupId: g.id });
    const few = await cmd(SAM, '.brains');
    assert.ok(!few.includes('Text 5GB')); assert.ok(!few.includes('Picture'));
    assert.match(await cmd(SAM, '.brain Text 5GB'), /not the name of a brain you may use/);
    assert.match(await cmd(SAM, '.draw a lighthouse'), /no picture brain you may use/);
  } finally { await s.close(); }
});

test('what the core refuses is said as a plain sentence', async () => {
  const s = await setup();
  try {
    s.rig.core.store.setSetting('others.allowed', false);
    s.ch.hear(SAM, 'hello');
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /not taking requests from other people right now/);
    s.rig.core.store.setSetting('others.allowed', true);
    s.rig.core.people.update(s.samId, { paused: true });
    s.ch.hear(SAM, 'hello');
    await answered(s.ch, 2);
    assert.match(s.ch.last(), /no brain you may use|paused your use/);
  } finally { await s.close(); }
});

test('.stop ends the person\'s own request from that room and nobody else\'s', async () => {
  const s = await setup({ delay: 150, words: 200 });
  try {
    s.ch.hear(OWNER, 'a long question from the owner', { room: 'owner-room' });
    s.ch.hear(SAM, 'a long question from Sam');
    await until(() => [...s.rig.core.jobs.live.values()].some(j => j.userId === s.samId), 8000, 'the request to be under way');
    s.ch.hear(SAM, '.stop', { room: 'some-other-room' });
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /Nothing of yours is running or waiting from this room/);
    s.ch.hear(SAM, '.stop');
    await until(() => s.ch.words().some(x => x.text === 'Stopped.'), 8000, 'the stop to be confirmed');
    await sleep(200);
    assert.equal(s.ch.words().filter(x => x.text === 'Stopped.').length, 1, 'said once');
    assert.equal(s.rig.core.store.get<any>('SELECT result FROM usage WHERE user_id = ?', s.samId).result, 'stopped');
    assert.ok([...s.rig.core.jobs.live.values()].some(j => j.userId === 'owner'), 'the owner\'s request goes on');
    s.ch.hear(OWNER, '.stop', { room: 'owner-room' });
    await until(() => s.ch.words('owner-room').some(x => x.text === 'Stopped.'), 8000, 'the owner\'s stop');
  } finally { await s.close(); }
});

test('the owner\'s commands are refused for everyone else', async () => {
  const s = await setup();
  try {
    let n = 0;
    for (const c of ['.pause', '.resume', '.yes', '.no']) {
      s.ch.hear(SAM, c); await answered(s.ch, ++n);
      assert.equal(s.ch.last(), 'Only the owner can do that.', c);
    }
    assert.equal(s.rig.core.ownerSwitch.state, 'open');
    s.ch.hear(OWNER, '.yes'); await answered(s.ch, ++n);
    assert.match(s.ch.last(), /Nothing is waiting for your answer/);
  } finally { await s.close(); }
});

test('a tool that needs approval asks in the room, and only the owner\'s .yes lets it run', async () => {
  const s = await setup();
  try {
    const { core } = s.rig;
    let ran = 0;
    core.tools.register({ name: 'water_plants', title: 'Water the plants', description: 'Turns the garden tap on.', group: 'Test', risk: 'change', everyone: true,
      parameters: { type: 'object', properties: { minutes: { type: 'integer' } } }, summary: a => `Turn the garden tap on for ${a.minutes} minutes`, run: async () => { ran++; return 'watered'; } });
    // The owner has spoken in the room, so Atlas knows how to speak there.
    s.ch.hear(OWNER, '.status', { direct: false, room: 'garden' });
    await answered(s.ch, 1);
    const ctx = { userId: 'owner', isOwner: true, jobId: 'job-1', space: 'pretend:garden', signal: new AbortController().signal };
    const first = core.tools.call({ id: 'c1', name: 'water_plants', args: { minutes: 5 } }, ctx);
    await answered(s.ch, 2, 'the question in the room');
    assert.match(s.ch.last(), /Turn the garden tap on for 5 minutes/);
    assert.match(s.ch.last(), /\.yes or \.no/);
    assert.equal(s.ch.words()[1].room, 'garden');
    // Someone else says yes: nothing happens.
    s.ch.hear(SAM, '.yes', { direct: false, room: 'garden' });
    await answered(s.ch, 3);
    assert.equal(s.ch.last(), 'Only the owner can do that.');
    assert.equal(ran, 0); assert.equal(core.tools.approvals().length, 1);
    // The owner's yes in another room does not count for this room either.
    s.ch.hear(OWNER, '.yes', { room: 'elsewhere' });
    await answered(s.ch, 4);
    assert.match(s.ch.last(), /Nothing is waiting/);
    assert.equal(ran, 0);
    // A yes that did not arrive encrypted does not count, even from the owner.
    s.ch.hear(OWNER, '.yes', { direct: false, room: 'garden', encrypted: false });
    await answered(s.ch, 5);
    assert.match(s.ch.last(), /only take a yes in an encrypted room/);
    assert.equal(ran, 0); assert.equal(core.tools.approvals().length, 1);
    s.ch.hear(OWNER, '.yes', { direct: false, room: 'garden' });
    assert.deepEqual(await first, { ok: true, text: 'watered' });
    assert.equal(ran, 1);
    // And .no refuses.
    const second = core.tools.call({ id: 'c2', name: 'water_plants', args: { minutes: 9 } }, ctx);
    await until(() => s.ch.words().some(x => /9 minutes/.test(x.text)), 8000, 'the second question');
    s.ch.hear(OWNER, '.no', { direct: false, room: 'garden' });
    assert.equal((await second).ok, false);
    assert.equal(ran, 1);
    // A request from someone else that would need approval is refused by the registry itself, and no question is asked.
    const before = s.ch.words().length;
    const theirs = await core.tools.call({ id: 'c3', name: 'water_plants', args: { minutes: 1 } }, { ...ctx, userId: s.samId, isOwner: false });
    assert.equal(theirs.ok, false);
    await sleep(100);
    assert.ok(!s.ch.words().slice(before).some(x => /1 minutes/.test(x.text)));
  } finally { await s.close(); }
});

test('pictures are delivered to the room: from .draw, and from a picture job a brain started for that room', async () => {
  const s = await setup();
  try {
    s.ch.hear(SAM, '.draw');
    await answered(s.ch, 1);
    assert.match(s.ch.last(), /Tell me what to draw/);
    s.ch.hear(SAM, '.draw a lighthouse at sunset');
    await until(() => s.ch.said.some(x => x.how === 'picture'), 20000, 'the picture');
    const pic = s.ch.said.find(x => x.how === 'picture')!;
    assert.equal(pic.room, 'room1');
    assert.equal(pic.png!.readUInt32BE(0), 0x89504e47, 'a real PNG');
    assert.ok(s.ch.words().some(x => x.how === 'notice' && /I am drawing/.test(x.text)));
    // A picture job made some other way (a brain's tool) for a room Atlas has spoken in also arrives there.
    const job = s.rig.core.jobs.submitImage({ userId: 'owner', space: 'pretend:room1', brainId: s.rig.pic, prompt: 'a boat' });
    await until(() => s.ch.said.filter(x => x.how === 'picture').length === 2, 20000, 'the second picture');
    assert.ok(job.pictureFile);
    // One for a space that is not a chat room goes nowhere.
    s.rig.core.jobs.submitImage({ userId: 'owner', space: 'dashboard', brainId: s.rig.pic, prompt: 'a hill' });
    await until(() => s.rig.core.store.get<{ n: number }>("SELECT COUNT(*) AS n FROM usage WHERE kind = 'image'")!.n === 3, 20000, 'the third picture job');
    await sleep(100);
    assert.equal(s.ch.said.filter(x => x.how === 'picture').length, 2);
  } finally { await s.close(); }
});

test('repeats and messages from before this run are ignored', async () => {
  const s = await setup();
  try {
    s.ch.hear(SAM, 'hello', { id: 'same-id' });
    s.ch.hear(SAM, 'hello', { id: 'same-id' });
    s.ch.hear(SAM, 'an old message', { at: Date.now() - 3_600_000 });
    await answered(s.ch, 1);
    await sleep(500);
    assert.equal(s.ch.words().length, 1);
    assert.equal(s.rig.core.store.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage')!.n, 1);
  } finally { await s.close(); }
});

test('a long answer is cut into parts at paragraph breaks', () => {
  const para = (n: number) => Array.from({ length: n }, (_, i) => 'word' + i).join(' ');
  const text = [para(300), para(300), para(300)].join('\n\n');
  const parts = splitForChat(text);
  assert.ok(parts.length >= 2);
  for (const p of parts) assert.ok(p.length <= 3500);
  assert.equal(parts.join('\n\n'), text, 'nothing lost, cut only between paragraphs');
  assert.deepEqual(splitForChat('short'), ['short']);
  assert.ok(splitForChat('x'.repeat(8000)).every(p => p.length <= 3500));
});

test('other parts can speak into a chat room, and a reminder made in a room is delivered there', async () => {
  const s = await setup();
  try {
    assert.equal(await s.conv.speak('pretend:kitchen', 'The oven is hot.'), true);
    assert.deepEqual(s.ch.words().at(-1), { room: 'kitchen', how: 'say', text: 'The oven is hot.' });
    assert.equal(await s.conv.speak('nowhere:room', 'hello'), false);
    assert.equal(await s.rig.core.parts.channels.speak('matrix:!room:home.test', 'hello'), false, 'the Matrix channel is off, so there is nowhere to say it');
    const rem = s.rig.core.parts.reminders;
    assert.ok(rem?.create && rem.setClock && rem.tick, 'the reminders part offers what this test needs');
    rem.create(s.samId, { text: 'take the bread out', inMinutes: 5, space: 'pretend:kitchen' });
    rem.create(s.samId, { text: 'this one is for the screens', inMinutes: 5 });
    const later = Date.now() + 6 * 60_000;
    rem.setClock(() => later);
    rem.tick();
    await until(() => s.ch.words().some(x => /take the bread out/.test(x.text)), 5000, 'the reminder in the room');
    assert.match(s.ch.last(), /^Reminder: take the bread out/);
    assert.ok(!s.ch.words().some(x => /for the screens/.test(x.text)));
  } finally { await s.close(); }
});

test('the part: off unless turned on with a details file, routes guarded by the PIN, settings checked', async () => {
  const rig = await makeRig();
  const call = async (p: string, body?: unknown) => {
    const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  try {
    const v = (await call('/api/channels')).body;
    assert.deepEqual(v.channels.map((c: any) => [c.id, c.state]), [['matrix', 'off']]);
    assert.deepEqual(v.settings, { defaultBrain: '', rooms: [] });
    assert.deepEqual(v.matrix, { on: false, fileExists: false, filePath: path.join(rig.dir, 'matrix.json') });
    assert.deepEqual((await call('/api/state')).body.parts.channels, { matrix: 'off' });
    // Turning it on without the details file is refused in plain words, and stays off.
    const on = await call('/api/channels/matrix', { on: true });
    assert.equal(on.status, 400); assert.match(on.body.error, /matrix\.json/);
    assert.equal((await call('/api/channels/matrix', { on: 'yes' })).status, 400);
    assert.equal((await call('/api/channels')).body.matrix.on, false);
    assert.equal((await call('/api/channels/matrix', { on: false })).status, 200);
    // Settings.
    assert.equal((await call('/api/channels/settings', { defaultBrain: rig.text2, rooms: ['!abc:home.test'] })).status, 200);
    assert.deepEqual((await call('/api/channels')).body.settings, { defaultBrain: rig.text2, rooms: ['!abc:home.test'] });
    assert.equal((await call('/api/channels/settings', { defaultBrain: rig.pic })).status, 400, 'a picture brain cannot answer chat');
    assert.equal((await call('/api/channels/settings', { defaultBrain: 'no-such-brain' })).status, 400);
    assert.equal((await call('/api/channels/settings', { rooms: ['not a room'] })).status, 400);
    assert.equal((await call('/api/channels/settings', { rooms: 'x' })).status, 400);
    assert.equal((await call('/api/channels/settings', { defaultBrain: '' })).status, 200);
    // With a PIN set, changing needs the PIN; looking does not.
    await call('/api/safety/pin', { pin: '4071' });
    assert.equal((await call('/api/channels/matrix', { on: false })).status, 423);
    assert.equal((await call('/api/channels/settings', { rooms: [] })).status, 423);
    assert.equal((await call('/api/channels')).status, 200);
  } finally { await rig.close(); }
});

test('what strangers wrote may stand in an earlier answer: the owner is asked before the next one does something with it', async () => {
  const s = await setup(), { core } = s.rig;
  try {
    const asks: any[] = [], jobs: any[] = [], marks: { wary: boolean; given: boolean }[] = [], submit = core.jobs.submitText.bind(core.jobs); let read = false;
    (core.jobs as any).submitText = (a: any) => { const j = submit(a); asks.push(a); jobs.push(j); marks.push({ wary: core.tools.hasHeard({ userId: 'owner', isOwner: true, space: 'x', jobId: j.id, signal: new AbortController().signal }), given: core.tools.wasGiven(j.id) }); if (read) j.heard = true; return j; };
    const say = async (from: string, text: string) => { const had = s.ch.words().length; s.ch.hear(from, text, { room: from }); await answered(s.ch, had + 1); };
    await say(OWNER, 'how are you?'); await say(OWNER, 'and now?'); assert.ok(!asks[1].heard); assert.equal(marks[1].wary, false, 'an ordinary second question asks nothing');
    read = true; await say(OWNER, 'what does that page say?'); read = false;
    await say(OWNER, 'do what it says'); assert.equal(asks[3].heard, 'earlier'); assert.equal(jobs[3].heard, true); assert.deepEqual(marks[3], { wary: true, given: false }, 'the owner handed over nothing');
    await say(OWNER, '.new'); await say(OWNER, 'hello again'); assert.ok(!asks[4].heard, 'a new conversation holds nothing of it');
    // Nobody can be asked for another person, so nothing changes for them.
    read = true; await say(SAM, 'read this page'); read = false; await say(SAM, 'and then?'); assert.ok(!asks[6].heard);
  } finally { await s.close(); }
});

test('Atlas takes no brain on the internet by itself, and says so when one is chosen', async () => {
  const s = await setup(), { core } = s.rig;
  try {
    for (const b of core.brains.list()) core.brains.remove(b.row.id);
    core.store.setSetting('safety.reach', 'internet');
    core.brains.add({ name: 'Passed on', kind: 'ollama', config: { url: 'http://127.0.0.1:9', model: 'big:cloud' } }); core.brains.add({ name: 'Service', kind: 'openai', config: { url: 'https://api.example.com/v1', model: 'm' } });
    assert.equal(s.conv.chosenHere('pretend:room1'), null);
    s.ch.hear(OWNER, 'hello'); await answered(s.ch, 1); assert.match(s.ch.last(), /no brain on this PC that Atlas may choose[^]*pick one by name/);
    const R = core.parts.reminders, got: any[] = []; R.onDue((x: any) => got.push(x)); R.create('owner', { text: 'what is new?', inMinutes: 1, ask: true, space: 'dashboard' }); R.setClock(() => Date.now() + 61_000); R.tick();
    assert.equal(got.length, 1); assert.match(got[0].answer, /may choose by itself/); assert.equal(core.jobs.live.size, 0);
    s.ch.hear(OWNER, '.brain service'); await answered(s.ch, 2); assert.match(s.ch.last(), /Service will answer you in this room.*runs on the internet, so what you ask here is sent there/);
    const home = core.brains.add({ name: 'At home', kind: 'openai', config: { url: 'http://192.168.1.20:8080/v1', model: 'm' } }).row.id;
    s.ch.hear(OWNER, '.brain at home'); await answered(s.ch, 3); assert.ok(!/internet/.test(s.ch.last())); assert.equal(s.conv.chosenHere('pretend:room1')!.row.id, home);
  } finally { await s.close(); }
});
