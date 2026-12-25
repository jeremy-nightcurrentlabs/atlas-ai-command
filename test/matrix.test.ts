// The Matrix channel, against a stand-in homeserver on 127.0.0.1 (tools/dev/fake-matrix.mjs).
// No test here goes anywhere else, and no real account is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeRig, sleep, tmpDir, until } from './helpers.ts';
import { startFakeMatrix } from '../tools/dev/fake-matrix.mjs';
import { MatrixChannel, MatrixProblem, toHtml, type MatrixReply } from '../src/core/channels/matrix.ts';
import { MatrixCrypto } from '../src/core/channels/matrix-crypto.ts';
import type { Incoming } from '../src/core/channels/types.ts';

const C = '/_matrix/client/v3';
const enc = encodeURIComponent;
const PASSWORD = 'correct-horse-battery-staple';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAACddGYaAAAAEklEQVR4nGP4z8DwHwyBNBgAAEnsB/mJ3w3vAAAAAElFTkSuQmCC', 'base64');   // 3 by 2

/** A stand-in server with an account for Atlas and three people; Sam is known to Atlas, the stranger is not. */
async function world() {
  const hs = await startFakeMatrix({ maxPollMs: 400 });
  const atlas = hs.addUser('atlas', PASSWORD, 'Atlas'), sam = hs.addUser('sam', 'sam-password', 'Sam'), kim = hs.addUser('kim', 'kim-password', 'Kim'), stranger = hs.addUser('stranger', 'x', 'Stranger');
  const dir = tmpDir('matrix');
  const file = path.join(dir, 'matrix.json');
  fs.writeFileSync(file, JSON.stringify({ homeserver: hs.url, userId: atlas, password: PASSWORD }));
  const known = new Set([sam, kim]);
  let rooms: string[] = [];
  const heard: { msg: Incoming; reply: MatrixReply }[] = [];
  const make = () => new MatrixChannel({ dataDir: dir, knows: id => known.has(id), rooms: () => rooms, pollMs: 300, backoffMs: 40, unreadableAfterMs: 300 });
  let ch = make();
  const start = async () => { await ch.start((msg, reply) => { heard.push({ msg, reply: reply as MatrixReply }); }); await until(() => ch.status().state === 'on', 8000, 'the channel to be on'); };
  return { hs, atlas, sam, kim, stranger, dir, file, heard, start, known,
    get ch() { return ch; },
    setRooms(r: string[]) { rooms = r; },
    async restart() { await ch.stop(); ch = make(); await start(); },
    details: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    /** A room made by Sam with Atlas already in it. */
    roomWith(o: { encrypted?: boolean; also?: string[]; name?: string } = {}) {
      const id = hs.createRoom(sam, { encrypted: o.encrypted, name: o.name });
      hs.join(id, atlas);
      for (const u of o.also ?? []) hs.join(id, u);
      return id;
    },
    fromAtlas: (roomId: string, type?: string) => hs.events(roomId, type).filter((e: any) => e.sender === atlas && e.state_key === undefined),
    async close() { await ch.stop(); await hs.close(); },
  };
}

/** "The person's device": a second encryption machine with its own store, talking to the same stand-in server. */
async function personDevice(hs: any, userId: string, password: string) {
  const login = await (await fetch(hs.url + C + '/login', { method: 'POST', body: JSON.stringify({ type: 'm.login.password', identifier: { type: 'm.id.user', user: userId }, password }) })).json() as any;
  const http = async (method: string, p: string, body?: unknown) => {
    const r = await fetch(hs.url + C + p, { method, headers: { Authorization: 'Bearer ' + login.access_token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return r.json() as any;
  };
  const e2e = await MatrixCrypto.open({ userId, deviceId: login.device_id, dir: tmpDir('person-device'), http });
  await e2e.flush();
  let since = '';
  const sync = async () => {
    const r = await http('GET', '/sync?timeout=0' + (since ? '&since=' + since : ''));
    since = r.next_batch;
    await e2e.afterSync({ toDevice: r.to_device.events, changed: r.device_lists.changed, left: [], oneTimeKeyCounts: r.device_one_time_keys_count, fallbackKeyTypes: r.device_unused_fallback_key_types });
    await e2e.flush();
  };
  return { e2e, sync, deviceId: login.device_id as string,
    async say(roomId: string, body: string, members: string[], more: Record<string, unknown> = {}) {
      const content = await e2e.encrypt(roomId, 'm.room.message', { msgtype: 'm.text', body, ...more }, members);
      return (await http('PUT', `/rooms/${enc(roomId)}/send/m.room.encrypted/${crypto.randomBytes(8).toString('hex')}`, content)).event_id as string;
    },
    /** Reads one of Atlas's encrypted events, after fetching any keys that are waiting. */
    async read(ev: any, roomId: string) { await sync(); return e2e.decrypt(ev, roomId); },
    close: () => e2e.close(),
  };
}

test('the first start signs in with the password, makes a new device for Atlas, and takes the password out of the file', async () => {
  const w = await world();
  try {
    await w.start();
    const d = w.details();
    assert.deepEqual(Object.keys(d).sort(), ['accessToken', 'deviceId', 'homeserver', 'userId']);
    assert.ok(!fs.readFileSync(w.file, 'utf8').includes(PASSWORD), 'the password is gone from the file');
    const devices = w.hs.devices(w.atlas);
    assert.equal(devices.length, 1);
    assert.equal(devices[0].displayName, 'Atlas AI Command');
    assert.equal(devices[0].deviceId, d.deviceId);
    assert.equal(devices[0].hasKeys, true, 'its encryption keys were uploaded');
    assert.ok(devices[0].oneTimeKeys > 0, 'and one-time keys');
    const st = w.ch.status();
    assert.equal(st.state, 'on'); assert.equal(st.encrypted, true); assert.equal(st.rooms, 0);
    assert.match(st.detail, /Signed in as @atlas:home\.test, 0 rooms/);
    assert.ok(!JSON.stringify(st).includes(d.accessToken), 'the sign-in is never in the status');
    // A second start uses the same device: no second sign-in.
    await w.restart();
    assert.equal(w.hs.seen.logins, 1);
    assert.equal(w.hs.devices(w.atlas).length, 1);
    // Stopping is clean: nothing more is asked of the server afterwards.
    await w.ch.stop();
    assert.equal(w.ch.status().state, 'off');
    await sleep(200);       // what was sent just before the stop may still be on its way
    const n = w.hs.seen.requests.length;
    await sleep(500);
    assert.equal(w.hs.seen.requests.length, n);
  } finally { await w.close(); }
});

test('a wrong password, a file that cannot be read and a missing address are said in plain words', async () => {
  const w = await world();
  try {
    const bad = async (content: string, why: RegExp) => {
      fs.writeFileSync(w.file, content);
      await assert.rejects(w.ch.start(() => {}), (e: any) => e instanceof MatrixProblem && why.test(e.message));
      assert.equal(w.ch.status().state, 'problem'); assert.match(w.ch.status().detail, why);
    };
    await bad(JSON.stringify({ homeserver: w.hs.url, userId: w.atlas, password: 'wrong' }), /did not accept that name and password/);
    await bad('{ not json', /could not be read/);
    await bad(JSON.stringify({ homeserver: 'ftp://example.invalid', userId: w.atlas, password: 'x' }), /starting with https/);
    await bad(JSON.stringify({ homeserver: 'http://example.invalid', userId: w.atlas, password: 'x' }), /starting with https/);
    await bad(JSON.stringify({ homeserver: w.hs.url, userId: 'atlas', password: 'x' }), /full name of Atlas's account/);
    await bad(JSON.stringify({ homeserver: w.hs.url, userId: w.atlas }), /needs the password/);
    assert.equal(w.hs.devices(w.atlas).length, 0);
  } finally { await w.close(); }
});

test('Atlas refuses a device it did not create when that device already has encryption keys', async () => {
  const w = await world();
  try {
    // Another program's sign-in, copied into the file: an existing device with keys on the server.
    const token = w.hs.addDevice(w.atlas, 'OTHERPROGRAM', { keys: true });
    fs.writeFileSync(w.file, JSON.stringify({ homeserver: w.hs.url, userId: w.atlas, deviceId: 'OTHERPROGRAM', accessToken: token }));
    await assert.rejects(w.ch.start(() => {}), (e: any) => e instanceof MatrixProblem && /Make a new sign-in for Atlas/.test(e.message));
    assert.equal(w.ch.status().state, 'problem');
    assert.match(w.ch.status().detail, /two programs must never share one/);
    const asked = w.hs.seen.requests.map((r: any) => r.path);
    assert.ok(!asked.some((p: string) => p.endsWith('/keys/upload')), 'no keys were uploaded for that device');
    assert.ok(!asked.some((p: string) => p.endsWith('/sync')), 'and it never listened as that device');
    assert.ok(!asked.some((p: string) => p.includes('/sendToDevice/')));
    assert.ok(!fs.existsSync(path.join(w.dir, 'matrix-crypto', 'OTHERPROGRAM')), 'no encryption store was made for it');
    // The same file with the password added still does not use that device.
    fs.writeFileSync(w.file, JSON.stringify({ homeserver: w.hs.url, userId: w.atlas, deviceId: 'OTHERPROGRAM', accessToken: token, password: PASSWORD }));
    await assert.rejects(w.ch.start(() => {}), MatrixProblem);
    assert.ok(!fs.readFileSync(w.file, 'utf8').includes(PASSWORD), 'a password left in the file is removed all the same');
    // Following the advice (password only) gives Atlas a device of its own.
    fs.writeFileSync(w.file, JSON.stringify({ homeserver: w.hs.url, userId: w.atlas, password: PASSWORD }));
    await w.start();
    assert.notEqual(w.details().deviceId, 'OTHERPROGRAM');
    assert.equal(w.hs.devices(w.atlas).length, 2);
  } finally { await w.close(); }
});

test('an invitation from a known person is accepted, and from anyone else declined', async () => {
  const w = await world();
  try {
    const waiting = w.hs.createRoom(w.sam);
    w.hs.invite(waiting, w.sam, w.atlas);                 // invited before Atlas was ever started
    await w.start();
    await until(() => w.hs.membership(waiting, w.atlas) === 'join', 5000, 'the waiting invitation to be accepted');
    const fromStranger = w.hs.createRoom(w.stranger);
    w.hs.invite(fromStranger, w.stranger, w.atlas);
    await until(() => w.hs.membership(fromStranger, w.atlas) === 'leave', 5000, 'the stranger to be declined');
    const fromKim = w.hs.createRoom(w.kim);
    w.hs.invite(fromKim, w.kim, w.atlas);
    await until(() => w.hs.membership(fromKim, w.atlas) === 'join', 5000, 'Kim\'s invitation to be accepted');
    await until(() => w.ch.status().rooms === 2, 3000, 'two rooms');
    assert.match(w.ch.status().detail, /2 rooms/);
    // With a list of rooms set by the owner, even a known person's invitation elsewhere is declined, and other rooms are not listened to.
    w.setRooms([fromKim]);
    const other = w.hs.createRoom(w.sam);
    w.hs.invite(other, w.sam, w.atlas);
    await until(() => w.hs.membership(other, w.atlas) === 'leave', 5000, 'a room outside the list to be declined');
    w.hs.text(waiting, w.sam, 'hello in a room outside the list');
    w.hs.text(fromKim, w.kim, 'hello in the listed room');
    await until(() => w.heard.length === 1, 5000, 'the message in the listed room');
    await sleep(300);
    assert.deepEqual(w.heard.map(h => h.msg.room), [fromKim]);
    assert.equal(w.ch.replyFor(waiting), null, 'and nothing can be said there');
  } finally { await w.close(); }
});

test('text, an edit, a status line, typing, a read receipt and a picture all arrive as Matrix expects', async () => {
  const w = await world();
  try {
    const room = w.roomWith({ name: 'Kitchen' });
    await w.start();
    const asked = w.hs.text(room, w.sam, 'hello');
    await until(() => w.heard.length === 1, 5000, 'the message');
    const { msg, reply } = w.heard[0];
    assert.deepEqual({ ...msg, at: 0 }, { channel: 'matrix', room, roomName: 'Kitchen', from: w.sam, text: 'hello', direct: true, mentioned: false, id: asked.event_id, at: 0, encrypted: false });
    assert.ok(Math.abs(msg.at - Date.now()) < 10_000);
    await until(() => w.hs.seen.receipts.some((r: any) => r.eventId === asked.event_id && r.type === 'm.read'), 3000, 'the read receipt');

    await reply.typing!(true); await reply.typing!(false);
    assert.deepEqual(w.hs.seen.typing, [{ roomId: room, userId: w.atlas, typing: true }, { roomId: room, userId: w.atlas, typing: false }]);

    await reply.say('Working on it');
    await reply.update!('Here is the answer:\n\n- **one**\n- two <b>not html</b>\n\n```\ncode & more\n```');
    await reply.notice('You are number 2 in line.');
    await reply.picture!(PNG, 'Here is your picture.');
    const sent = w.fromAtlas(room, 'm.room.message').map((e: any) => e.content);
    assert.equal(sent.length, 4);
    assert.deepEqual(sent[0], { msgtype: 'm.text', body: 'Working on it' });
    const first = w.fromAtlas(room)[0];
    assert.deepEqual(sent[1]['m.relates_to'], { rel_type: 'm.replace', event_id: first.event_id });
    assert.match(sent[1].body, /^\* Here is the answer/);
    assert.equal(sent[1]['m.new_content'].format, 'org.matrix.custom.html');
    assert.equal(sent[1]['m.new_content'].formatted_body, '<p>Here is the answer:</p><ul><li><strong>one</strong></li><li>two &lt;b&gt;not html&lt;/b&gt;</li></ul><pre><code>code &amp; more</code></pre>');
    assert.deepEqual(sent[2], { msgtype: 'm.notice', body: 'You are number 2 in line.' });
    assert.equal(sent[3].msgtype, 'm.image'); assert.equal(sent[3].body, 'Here is your picture.'); assert.equal(sent[3].filename, 'picture.png');
    assert.deepEqual(sent[3].info, { mimetype: 'image/png', size: PNG.length, w: 3, h: 2 });
    const stored = w.hs.media(sent[3].url);
    assert.equal(stored.type, 'image/png'); assert.ok(stored.data.equals(PNG));
    // Speaking into a room without an incoming message (reminders), also when the room's name arrives cut short.
    await w.ch.replyFor(room.slice(0, 12))!.say('A reminder');
    assert.equal(w.fromAtlas(room).at(-1).content.body, 'A reminder');
    assert.equal(w.ch.replyFor('!nowhere:home.test'), null);
  } finally { await w.close(); }
});

test('the safe HTML form keeps everything a person or a brain wrote as text', () => {
  assert.equal(toHtml('one\ntwo'), '<p>one<br>two</p>');
  assert.equal(toHtml('<script>alert(1)</script> & "quotes"'), '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;</p>');
  assert.equal(toHtml('1. first\n2. `second`'), '<ol><li>first</li><li><code>second</code></li></ol>');
  assert.equal(toHtml('```html\n<img src=x onerror=1>\n```'), '<pre><code>&lt;img src=x onerror=1&gt;</code></pre>');
  assert.equal(toHtml('[a link](javascript:alert(1))'), '<p>[a link](javascript:alert(1))</p>');
});

test('one-to-one rooms and mentions are recognised; Atlas\'s own messages, other programs\' notices and edits are ignored', async () => {
  const w = await world();
  try {
    const two = w.roomWith(), three = w.roomWith({ also: [w.kim] });
    await w.start();
    const hear = async (fn: () => void) => { const n = w.heard.length; fn(); await until(() => w.heard.length > n, 5000, 'a message'); assert.equal(w.heard.length, n + 1); return w.heard.at(-1)!.msg; };
    assert.equal((await hear(() => w.hs.text(two, w.sam, 'just us'))).direct, true);
    let m = await hear(() => w.hs.text(three, w.sam, 'anyone for tea?'));
    assert.equal(m.direct, false); assert.equal(m.mentioned, false);
    assert.equal((await hear(() => w.hs.text(three, w.sam, 'what do you think?', { 'm.mentions': { user_ids: [w.atlas] } }))).mentioned, true);
    assert.equal((await hear(() => w.hs.text(three, w.kim, 'atlas, what time is it?'))).mentioned, true);
    assert.equal((await hear(() => w.hs.text(three, w.kim, `hey ${w.atlas} are you there`))).mentioned, true);
    assert.equal((await hear(() => w.hs.text(three, w.kim, 'I bought some atlases today'))).mentioned, false);
    // A reply carries the quoted message in front: only the new words are passed on.
    m = await hear(() => w.hs.text(three, w.sam, '> <@kim:home.test> atlas is nice\n\nyes it is', { 'm.relates_to': { 'm.in_reply_to': { event_id: '$x' } } }));
    assert.equal(m.text, 'yes it is'); assert.equal(m.mentioned, false);
    // Someone leaves: the room becomes one-to-one.
    w.hs.leave(three, w.kim);
    assert.equal((await hear(() => w.hs.text(three, w.sam, 'now just us'))).direct, true);
    // Not passed on at all:
    const n = w.heard.length;
    w.hs.send(two, w.sam, { msgtype: 'm.notice', body: 'a notice from another program' });
    w.hs.send(two, w.sam, { msgtype: 'm.text', body: '* edited', 'm.new_content': { msgtype: 'm.text', body: 'edited' }, 'm.relates_to': { rel_type: 'm.replace', event_id: '$x' } });
    w.hs.send(two, w.sam, { msgtype: 'm.image', body: 'photo.png', url: 'mxc://home.test/x' });
    await w.heard[0].reply.say('Atlas speaking');
    w.hs.text(two, w.atlas, 'another of Atlas\'s own');
    await sleep(600);
    assert.equal(w.heard.length, n);
  } finally { await w.close(); }
});

test('after a restart Atlas carries on from where it stopped listening: nothing twice, and nothing old is answered', async () => {
  const w = await world();
  try {
    const room = w.roomWith();
    w.hs.text(room, w.sam, 'said before Atlas ever started');
    await w.start();
    const one = w.hs.text(room, w.sam, 'one');
    await until(() => w.heard.length === 1, 5000, 'the first message');
    assert.equal(w.heard[0].msg.id, one.event_id, 'what was in the room before the first start is not passed on');
    const pos = JSON.parse(fs.readFileSync(path.join(w.dir, 'matrix-sync.json'), 'utf8'));
    assert.equal(pos.deviceId, w.details().deviceId); assert.match(pos.since, /^s\d+$/);
    await w.ch.stop();
    const missed = w.hs.text(room, w.sam, 'sent while Atlas was closed');
    await sleep(50);
    const restartedAt = Date.now();
    await w.restart();
    const three = w.hs.text(room, w.sam, 'three');
    await until(() => w.heard.length === 2, 5000, 'the message after the restart');
    await sleep(400);
    assert.deepEqual(w.heard.map(h => h.msg.id), [one.event_id, three.event_id], 'nothing twice, and what was sent while Atlas was closed is not passed on');
    assert.ok(missed.origin_server_ts < restartedAt && w.heard[1].msg.at >= restartedAt);
    assert.equal(w.hs.seen.logins, 1);
    assert.equal(w.heard[1].msg.direct, true, 'the room is looked up again after a restart');
    // It carried on from the saved place: the server was asked for news since then, not for everything again.
    assert.ok(w.hs.seen.requests.filter((r: any) => r.path.endsWith('/sync')).length >= 3);
  } finally { await w.close(); }
});

test('when the server says "slow down" Atlas waits as long as it was asked, and carries on after errors', async () => {
  const w = await world();
  try {
    const room = w.roomWith();
    await w.start();
    w.hs.text(room, w.sam, 'hello');
    await until(() => w.heard.length === 1, 5000, 'the message');
    // Listening is told to slow down.
    const from = w.hs.seen.requests.length;
    w.hs.slowDown(1, 700, '/sync');
    await until(() => w.hs.seen.requests.slice(from).filter((r: any) => r.path.endsWith('/sync')).length >= 2, 6000, 'the next try');
    const syncs = w.hs.seen.requests.slice(from).filter((r: any) => r.path.endsWith('/sync'));
    assert.ok(syncs[1].at - syncs[0].at >= 650, `waited ${syncs[1].at - syncs[0].at} ms before trying again`);
    // Sending is told to slow down twice: the message still arrives, once.
    w.hs.slowDown(2, 250, '/send/');
    const t = Date.now();
    await w.heard[0].reply.say('after waiting');
    assert.ok(Date.now() - t >= 450);
    assert.equal(w.fromAtlas(room, 'm.room.message').length, 1);
    assert.equal(w.ch.status().state, 'on');
    // The sign-in stops working (signed out elsewhere): Atlas stops and says what to do.
    w.hs.revoke(w.details().accessToken);
    await until(() => w.ch.status().state === 'problem', 5000, 'the problem to be noticed');
    assert.match(w.ch.status().detail, /no longer accepts Atlas's sign-in/);
    const n = w.hs.seen.requests.length;
    await sleep(500);
    assert.equal(w.hs.seen.requests.length, n, 'and it does not keep knocking');
  } finally { await w.close(); }
});

test('when the server cannot be reached Atlas keeps trying, further apart each time, and picks up again', async () => {
  const w = await world();
  try {
    const room = w.roomWith();
    await w.start();
    // The server answers with errors for a while.
    const from = w.hs.seen.requests.length;
    w.hs.fail(4, '/sync');
    await until(() => w.ch.status().state === 'problem', 5000, 'the trouble to be noticed');
    assert.match(w.ch.status().detail, /cannot be reached right now/);
    await until(() => w.ch.status().state === 'on', 8000, 'listening again');
    const tries = w.hs.seen.requests.slice(from).filter((r: any) => r.path.endsWith('/sync')).map((r: any) => r.at);
    const gaps = tries.slice(1, 5).map((t: number, i: number) => t - tries[i]);
    assert.ok(gaps[2] > gaps[0], `each wait is longer than the one before: ${gaps.join(', ')}`);
    w.hs.text(room, w.sam, 'still there?');
    await until(() => w.heard.length === 1, 5000, 'a message after the trouble');
  } finally { await w.close(); }
});

test('encrypted rooms: a person\'s message is decrypted, Atlas\'s answer is encrypted for them, and nothing readable passes the server', async () => {
  const w = await world();
  const sam = await personDevice(w.hs, w.sam, 'sam-password');
  try {
    const room = w.hs.createRoom(w.sam, { encrypted: true });
    w.hs.invite(room, w.sam, w.atlas);
    await w.start();
    await until(() => w.hs.membership(room, w.atlas) === 'join', 5000, 'Atlas to join');
    const members = [w.sam, w.atlas];
    await sam.sync();
    const id = await sam.say(room, 'the heron flies at dusk', members, { 'm.mentions': { user_ids: [w.atlas] } });
    await until(() => w.heard.length === 1, 8000, 'the decrypted message');
    const { msg, reply } = w.heard[0];
    assert.deepEqual({ text: msg.text, from: msg.from, id: msg.id, direct: msg.direct, mentioned: msg.mentioned }, { text: 'the heron flies at dusk', from: w.sam, id, direct: true, mentioned: true });

    await reply.say('The **heron** is heard.');
    await reply.update!('The heron is heard twice.');
    await reply.notice('A status line');
    await reply.picture!(PNG, 'Here is your picture.');
    const sent = w.fromAtlas(room);
    assert.equal(sent.length, 4);
    for (const e of sent) {
      assert.equal(e.type, 'm.room.encrypted', 'everything Atlas says in an encrypted room is encrypted');
      assert.equal(e.content.algorithm, 'm.megolm.v1.aes-sha2');
    }
    assert.ok(!JSON.stringify(w.hs.events(room)).includes('heron'), 'the server never sees the words');
    // The person's device can read all of it.
    const said = await sam.read(sent[0], room);
    assert.deepEqual(said, { type: 'm.room.message', content: { msgtype: 'm.text', body: 'The **heron** is heard.', format: 'org.matrix.custom.html', formatted_body: '<p>The <strong>heron</strong> is heard.</p>' } });
    const edit = await sam.read(sent[1], room);
    assert.equal(edit!.content['m.new_content'].body, 'The heron is heard twice.');
    assert.deepEqual(sent[1].content['m.relates_to'], { rel_type: 'm.replace', event_id: sent[0].event_id }, 'what an edit replaces stays readable outside the encryption, as Matrix requires');
    assert.equal((await sam.read(sent[2], room))!.content.msgtype, 'm.notice');
    const pic = (await sam.read(sent[3], room))!.content;
    assert.equal(pic.msgtype, 'm.image'); assert.equal(pic.url, undefined); assert.deepEqual(pic.info, { mimetype: 'image/png', size: PNG.length, w: 3, h: 2 });
    const stored = w.hs.media(pic.file.url);
    assert.equal(stored.type, 'application/octet-stream');
    assert.ok(!stored.data.equals(PNG) && !stored.data.includes(PNG.subarray(0, 8)), 'the uploaded picture is encrypted');
    assert.ok(sam.e2e.decryptFile(stored.data, pic.file).equals(PNG), 'and the person\'s device can open it');

    // An unencrypted message slipped into an encrypted room is not listened to.
    w.hs.text(room, w.sam, '.yes');
    // A message whose key never arrives: Atlas says so, once, in plain words (encrypted too).
    w.hs.send(room, w.sam, { algorithm: 'm.megolm.v1.aes-sha2', sender_key: 'unknown', session_id: 'bm8gc3VjaCBzZXNzaW9uIGV2ZXIgZXhpc3RlZCBhdCBhbGwgbm8', device_id: sam.deviceId, ciphertext: 'AwgAEhAcbh6UpbByoyZxufQ+h2B+8XHMjhR69G8' }, 'm.room.encrypted');
    w.hs.send(room, w.sam, { algorithm: 'm.megolm.v1.aes-sha2', sender_key: 'unknown', session_id: 'bm8gc3VjaCBzZXNzaW9uIGV2ZXIgZXhpc3RlZCBhdCBhbGwgbm8', device_id: sam.deviceId, ciphertext: 'AwgBEhAcbh6UpbByoyZxufQ+h2B+8XHMjhR69G8' }, 'm.room.encrypted');
    await until(() => w.fromAtlas(room).length === 5, 6000, 'the "could not read" line');
    const sorry = await sam.read(w.fromAtlas(room)[4], room);
    assert.equal(sorry!.content.msgtype, 'm.notice'); assert.match(sorry!.content.body, /could not read a message here/);
    await sleep(700);
    assert.equal(w.fromAtlas(room).length, 5, 'said once, not for every unreadable message');
    assert.equal(w.heard.length, 1);

    // The encryption store survives a restart: same device, and a message after the restart still decrypts both ways.
    const deviceBefore = w.hs.devices(w.atlas);
    await w.restart();
    assert.equal(w.hs.seen.logins, 2, 'Sam once, Atlas once');
    assert.deepEqual(w.hs.devices(w.atlas).map((d: any) => d.deviceId), deviceBefore.map((d: any) => d.deviceId));
    await sam.say(room, 'after the restart', members);
    await until(() => w.heard.length === 2, 8000, 'a message after the restart');
    assert.equal(w.heard[1].msg.text, 'after the restart');
    await w.heard[1].reply.say('Still here.');
    assert.equal((await sam.read(w.fromAtlas(room).at(-1), room))!.content.body, 'Still here.');
    assert.equal(w.ch.status().encrypted, true);
  } finally { await sam.close(); await w.close(); }
});

test('a new member of an encrypted room can read what Atlas says from then on', async () => {
  const w = await world();
  const sam = await personDevice(w.hs, w.sam, 'sam-password');
  const kim = await personDevice(w.hs, w.kim, 'kim-password');
  try {
    const room = w.hs.createRoom(w.sam, { encrypted: true });
    w.hs.join(room, w.atlas);
    await w.start();
    await sam.say(room, 'first', [w.sam, w.atlas]);
    await until(() => w.heard.length === 1, 8000, 'the first message');
    await w.heard[0].reply.say('For two.');
    w.hs.join(room, w.kim);
    await sam.say(room, 'second', [w.sam, w.atlas, w.kim]);
    await until(() => w.heard.length === 2, 8000, 'the second message');
    assert.equal(w.heard[1].msg.direct, false);
    await w.heard[1].reply.say('For three.');
    const last = w.fromAtlas(room).at(-1);
    assert.equal((await kim.read(last, room))!.content.body, 'For three.');
    assert.equal((await sam.read(last, room))!.content.body, 'For three.');
  } finally { await sam.close(); await kim.close(); await w.close(); }
});

test('the whole way: turned on from the screens, an encrypted question is answered through the queue, and a restart answers nothing old', async () => {
  const hs = await startFakeMatrix({ maxPollMs: 400 });
  const atlasId = hs.addUser('atlas', PASSWORD, 'Atlas'), samId = hs.addUser('sam', 'sam-password', 'Sam');
  let rig = await makeRig();
  const dir = rig.dir;
  const sam = await personDevice(hs, samId, 'sam-password');
  const call = async (p: string, body?: unknown) => {
    const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() as any };
  };
  const fromAtlas = (room: string) => hs.events(room).filter((e: any) => e.sender === atlasId && e.state_key === undefined);
  const on = () => until(async () => (await call('/api/channels')).body.channels[0].state === 'on', 10_000, 'the channel to be on');
  let token = '';
  try {
    const person = (await rig.core.people.accept(rig.core.people.invite({ name: 'Sam' }).code)).person;
    rig.core.people.link(person.id, 'matrix', samId);
    fs.writeFileSync(path.join(dir, 'matrix.json'), JSON.stringify({ homeserver: hs.url, userId: atlasId, password: PASSWORD }));
    const quiet = hs.seen.requests.length;
    await sleep(400);
    assert.equal(hs.seen.requests.length, quiet, 'the file alone starts nothing: the channel is still off');
    assert.equal(hs.devices(atlasId).length, 0);
    const turned = await call('/api/channels/matrix', { on: true });
    assert.equal(turned.status, 200);
    assert.deepEqual(turned.body.matrix, { on: true, fileExists: true, filePath: path.join(dir, 'matrix.json') });
    await on();
    const st = (await call('/api/channels')).body.channels[0];
    assert.equal(st.encrypted, true);
    assert.deepEqual((await call('/api/state')).body.parts.channels, { matrix: 'on' });
    token = JSON.parse(fs.readFileSync(path.join(dir, 'matrix.json'), 'utf8')).accessToken;
    assert.ok(!JSON.stringify((await call('/api/channels')).body).includes(token), 'the sign-in is not given to the screens');

    const room = hs.createRoom(samId, { encrypted: true, name: 'Sam and Atlas' });
    hs.invite(room, samId, atlasId);
    await until(() => hs.membership(room, atlasId) === 'join', 8000, 'Atlas to join');
    const members = [samId, atlasId];
    await sam.sync();
    await sam.say(room, 'tell me about the kingfisher', members);
    await until(() => fromAtlas(room).length >= 1, 15_000, 'the answer');
    const answer = await sam.read(fromAtlas(room)[0], room);
    assert.match(answer!.content.body, /^w1 w2 w3/);
    assert.ok(hs.seen.typing.some((t: any) => t.typing), 'typing was shown');
    const use = rig.core.store.get<any>('SELECT user_id, space FROM usage');
    assert.equal(use.user_id, person.id); assert.equal(use.space, ('matrix:' + room).slice(0, 80));
    // A command, and a picture.
    await sam.say(room, '.draw a kingfisher on a branch', members);
    await until(() => fromAtlas(room).length >= 3, 20_000, 'the picture');
    const pic = (await sam.read(fromAtlas(room)[2], room))!.content;
    assert.equal(pic.msgtype, 'm.image');
    assert.equal(sam.e2e.decryptFile(hs.media(pic.file.url).data, pic.file).readUInt32BE(0), 0x89504e47);
    // Another part speaks into the room.
    assert.equal(await rig.core.parts.channels.speak('matrix:' + room, 'The bread is ready.'), true);
    assert.equal((await sam.read(fromAtlas(room).at(-1), room))!.content.body, 'The bread is ready.');

    // Turned off: a message sent meanwhile is not answered when it is turned on again.
    assert.equal((await call('/api/channels/matrix', { on: false })).body.channels[0].state, 'off');
    const before = fromAtlas(room).length;
    await sam.say(room, 'this was sent while the channel was off', members);
    await sleep(100);
    await call('/api/channels/matrix', { on: true });
    await on();
    await sleep(800);
    assert.equal(fromAtlas(room).length, before, 'an old message is not answered');
    // A whole restart of Atlas: the channel starts by itself (it was left on), on the same device, and answers only what is new.
    await rig.close();
    await sam.say(room, 'this was sent while Atlas was closed', members);
    await sleep(100);
    rig = await makeRig({ dir });
    await on();
    await sleep(800);
    assert.equal(fromAtlas(room).length, before);
    await sam.say(room, 'and this is new', members);
    await until(() => fromAtlas(room).length === before + 1, 15_000, 'the answer after the restart');
    assert.match((await sam.read(fromAtlas(room).at(-1), room))!.content.body, /^w1 w2 w3/);
    assert.equal(hs.devices(atlasId).length, 1, 'still the one device Atlas made');
    // A stranger writes in a room of their own with Atlas... which Atlas never joins.
    const stranger = hs.addUser('stranger', 'x');
    const theirs = hs.createRoom(stranger);
    hs.invite(theirs, stranger, atlasId);
    await until(() => hs.membership(theirs, atlasId) === 'leave', 8000, 'the stranger to be declined');
  } finally { await sam.close(); await rig.close(); await hs.close(); }
  // Afterwards: nothing that was said is on disk, and neither the password nor the sign-in is in the log.
  const hits: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { walk(p); continue; }
    const data = fs.readFileSync(p);
    if (data.includes('kingfisher') || data.includes('The bread is ready') || data.includes(PASSWORD)) hits.push(p);
    if (e.name !== 'matrix.json' && token && data.includes(token)) hits.push(p + ' (sign-in)'); } };
  walk(dir);
  assert.deepEqual(hits, []);
  assert.ok(fs.existsSync(path.join(dir, 'matrix-crypto')), 'the encryption store is in the data folder');
});
