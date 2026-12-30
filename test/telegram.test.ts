// Talking to Atlas from Telegram, with a stand-in for Telegram's Bot API on this PC (tools/dev/fake-chat-apps.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { makeRig, sleep, tmpDir, until, type Rig } from './helpers.ts';
import { BOT, startFakeTelegram } from '../tools/dev/fake-chat-apps.ts';
import { TelegramChannel, toTelegram } from '../src/core/channels/telegram.ts';
import { LinkCodes, pieces, readKey, writeKey, type AppOpts } from '../src/core/channels/apps.ts';
import { standIns } from '../src/core/parts/chat-apps.ts';
import { mask } from '../src/core/log.ts';
import type { Incoming } from '../src/core/channels/types.ts';

const KEY = `${BOT.id}:made-up-for-this-test-made-up-for-this-test`, OWNER = 1001, SAM = 1002, STRANGER = 6666;
const QUICK: Partial<AppOpts> = { backoffMs: 30, gapMs: 0, checkMs: 40, pollS: 2 };
const GROUP = { id: -100_500, type: 'supergroup', title: 'Family <b>' };
const AT = '@' + BOT.username, named = (text: string) => ({ entities: [{ type: 'mention', offset: text.indexOf(AT), length: AT.length }] });

type Tg = Awaited<ReturnType<typeof startFakeTelegram>>;
async function channel(o: Partial<AppOpts> = {}, tg?: Tg) {
  const t = tg ?? await startFakeTelegram(KEY), dir = o.dataDir ?? tmpDir('tg'), got: Incoming[] = []; let key = KEY; const known = new Set([OWNER, SAM].map(String));
  const ch = new TelegramChannel({ dataDir: dir, token: () => key, allowed: () => true, knows: id => known.has(id), base: t.base, ...QUICK, ...o });
  await ch.start(m => { got.push(m); });
  return { t, ch, got, dir, known, setKey: (k: string) => { key = k; }, on: () => until(() => ch.status().state === 'on', 5000, 'Telegram to be on'), close: async () => { await ch.stop(); await t.close(); } };
}
const caller = (rig: Rig) => async (p: string, body?: unknown) => { const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
/** A whole core with Telegram on, the owner and Sam linked. */
async function whole(dir?: string, tg?: Tg) {
  const t = tg ?? await startFakeTelegram(KEY); standIns.telegram = t.base; standIns.opts = QUICK;
  const rig = await makeRig({ dir }), { core } = rig, call = caller(rig), H = core.parts.home;
  H.hooks.fetch = async () => { throw new Error('nothing goes out in a test'); };
  let sam = core.people.list().find(p => p.name === 'Sam')?.id ?? '';
  if (!sam) { core.store.setSetting('safety.reach', 'internet'); sam = (await core.people.accept(core.people.invite({ name: 'Sam' }).code)).person.id; core.people.link('owner', 'telegram', String(OWNER)); core.people.link(sam, 'telegram', String(SAM)); assert.equal((await call('/api/chat-apps/telegram/key', { key: KEY })).status, 200); assert.equal((await call('/api/chat-apps/telegram', { on: true })).status, 200); }
  await until(async () => (await call('/api/chat-apps')).body.apps[0].state === 'on', 8000, 'Telegram to be on');
  const next = async (from: number, text: string, o: any = {}) => { const had = t.said().length; t.message(from, text, o); await until(() => t.said().length > had, 15_000, 'an answer to ' + text); return t.said().slice(had).join('\n'); };
  return { t, rig, core, call, next, sam };
}

test('the few signs of an answer become the form Telegram reads, and hostile text stays text', () => {
  assert.equal(toTelegram('**Yes** and `a<b`'), '<b>Yes</b> and <code>a&lt;b</code>');
  assert.equal(toTelegram('<a href="tg://user?id=1">hi</a> & <script>'), '&lt;a href=&quot;tg://user?id=1&quot;&gt;hi&lt;/a&gt; &amp; &lt;script&gt;');
  assert.equal(toTelegram('```js\nif (a < b) **x** @name\n```'), '<pre>if (a &lt; b) **x** @name</pre>');
  assert.equal(toTelegram('# A **big** title\ntext'), '<b>A big title</b>\ntext');
  assert.equal(toTelegram('ask @everybody_here or sam@example.org'), 'ask @\u2060everybody_here or sam@example.org', 'an @name in an answer calls nobody');
  // Every tag that is opened is closed, whatever comes in.
  for (const s of ['**a `b** c`', '`**`**', '**<b>**', '# **x', '```\nopen', '**a\nb**', '****', '&lt;b&gt;']) { const h = toTelegram(s), open: string[] = []; for (const m of h.matchAll(/<(\/?)(\w+)>/g)) if (m[1]) assert.equal(open.pop(), m[2], h); else open.push(m[2]); assert.deepEqual(open, [], h); }
});

test('a long text is cut into parts, a block of code is closed and opened again, and no sign is cut in two', () => {
  const code = '```js\n' + 'const a = 1;\n'.repeat(400) + '```', l = pieces('Here:\n\n' + code + '\n\nDone.', 1900);
  assert.ok(l.length > 2); for (const p of l) { assert.ok(p.length <= 1900); assert.equal((p.match(/^```/gm) ?? []).length % 2, 0, p.slice(0, 80)); }
  assert.match(l[1], /^```js\n/);
  const signs = pieces('a' + '😀'.repeat(3000), 1900); assert.equal(signs.join(''), 'a' + '😀'.repeat(3000)); for (const p of signs) assert.ok(p.isWellFormed());
});

test('codes: short, once, ten minutes, few tries, and tied to one person', () => {
  let now = 1000; const c = new LinkCodes(() => now), wrong = 'ABCD2345';
  const a = c.make('telegram', 'p-1'); assert.match(a.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/); assert.equal(a.until, now + 600_000);
  assert.equal(c.take('discord', '5', a.code), null, 'a code of one app is nothing in the other');
  assert.equal(c.take('telegram', '5', a.code.toLowerCase().replace('-', ' ')), 'p-1'); assert.equal(c.take('telegram', '6', a.code), null, 'it works once');
  const b = c.make('telegram', 'p-1'), b2 = c.make('telegram', 'p-1'); assert.equal(c.take('telegram', '7', b.code), null, 'a new code ends the old one'); assert.equal(c.take('telegram', '7', '/start ' + b2.code.replace('-', '')), 'p-1');
  const d = c.make('telegram', 'p-2'); now += 600_001; assert.equal(c.take('telegram', '8', d.code), null, 'too late'); assert.deepEqual(c.waiting('telegram'), []);
  const e = c.make('telegram', 'p-2'); for (let i = 0; i < 5; i++) assert.equal(c.take('telegram', '9', wrong), null); assert.equal(c.take('telegram', '9', e.code), null, 'five wrong tries, and nothing more is looked at'); assert.equal(c.waiting('telegram').length, 1);
  assert.equal(c.take('telegram', '9', 'hello there'), null); for (let i = 0; i < 5; i++) c.take('telegram', '1' + i, wrong); assert.deepEqual(c.waiting('telegram'), [], 'ten wrong tries of anybody end the code'); assert.equal(c.take('telegram', '30', e.code), null);
});

test('signing in, text, a quiet line, typing, a picture and a file all arrive as Telegram expects', async () => {
  const c = await channel(); const { t, ch } = c;
  try {
    await c.on(); assert.equal(ch.bot, AT); assert.equal(ch.status().encrypted, false); assert.equal(ch.replyFor(String(OWNER)), null, 'a chat it has not heard from cannot be spoken to');
    assert.deepEqual(t.polls[0].allowed_updates, ['message', 'my_chat_member']); assert.equal(t.polls[0].timeout, 0);
    t.message(OWNER, 'hello'); await until(() => c.got.length === 1); const r = ch.replyFor(String(OWNER))!;
    await r.say('**Hi** <Sam> https://example.org'); let s = t.sent.at(-1)!; assert.deepEqual(s.body, { chat_id: OWNER, text: '<b>Hi</b> &lt;Sam&gt; https://example.org', parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    await r.notice!('waiting'); assert.equal(t.sent.at(-1)!.body.disable_notification, true);
    await r.say('Sam, a reminder', { ids: [String(SAM)], name: 'Sam' }); assert.equal(t.sent.at(-1)!.body.text, `<a href="tg://user?id=${SAM}">Sam</a>, a reminder`);
    await r.say('Reminder for everyone', { ids: [], room: true }); assert.equal(t.sent.at(-1)!.body.text, 'Reminder for everyone');
    await r.say('b, look', { ids: ['"><b>'], name: 'b' }); assert.equal(t.sent.at(-1)!.body.text, 'b, look', 'only a number is a person');
    await r.picture!(Buffer.from('png bytes'), 'Here'); s = t.sent.at(-1)!; assert.equal(s.method, 'sendPhoto'); assert.equal(s.body.caption, 'Here'); assert.equal(s.body.photo.data.toString(), 'png bytes'); assert.equal(s.body.chat_id, String(OWNER));
    await r.file!({ name: 'shopping "list".md', type: 'text/markdown', data: Buffer.from('- milk') }); s = t.sent.at(-1)!; assert.equal(s.method, 'sendDocument'); assert.equal(s.body.document.data.toString(), '- milk'); assert.match(s.body.document.file, /shopping/);
    await r.typing!(true); await until(() => t.sent.some(x => x.method === 'sendChatAction' && x.body.action === 'typing')); await r.typing!(false);
    await r.say('x '.repeat(6000)); const long = t.sent.slice(-4).filter(x => x.method === 'sendMessage'); assert.ok(long.length >= 3); for (const x of long) assert.ok(x.body.text.length <= 4096);
    // What Telegram cannot read as marked text goes as plain text.
    t.once.push({ method: 'sendMessage', status: 400, body: { ok: false, error_code: 400, description: "Bad Request: can't parse entities: unclosed tag" } }); await r.say('**odd**'); assert.equal(t.sent.at(-1)!.body.text, '**odd**'); assert.equal(t.sent.at(-1)!.body.parse_mode, undefined);
  } finally { await c.close(); }
});

test('only people count: strangers, bots, channels, edits, words of others, repeats and things out of order', async () => {
  const c = await channel(); const { t, got } = c;
  try {
    await c.on(); const chat = GROUP;
    t.push({ edited_message: { message_id: 1, date: Date.now() / 1000 | 0, from: { id: OWNER, is_bot: false }, chat: { id: OWNER, type: 'private' }, text: 'an edit' } });
    t.message(OWNER, 'a bot', { from: { id: OWNER, is_bot: true } }); t.message(OWNER, 'in the name of a group', { chat, sender_chat: { id: chat.id } }); t.message(OWNER, 'by way of a bot', { via_bot: { id: 5, is_bot: true } });
    t.message(OWNER, 'a chat that is not theirs', { chat: { id: SAM, type: 'private' } }); t.message(OWNER, 'a channel', { chat: { id: -5, type: 'channel' } }); t.message(OWNER, 'a number as text', { from: { id: String(OWNER), is_bot: false } }); t.message(OWNER, 'old', { date: (Date.now() / 1000 | 0) - 60 });
    for (const u of [{}, { message: null }, { message: 'x' }, { message: { chat: {}, from: {} } }, { my_chat_member: { chat: null } }]) t.push(u);
    await until(() => t.waiting() === 0); await sleep(100); assert.deepEqual(got.map(m => m.text), []);
    // Three at once, the last first; one twice, under two numbers.
    const base = 90_000, msg = (id: number, text: string) => ({ message: { message_id: id, date: Date.now() / 1000 | 0, from: { id: OWNER, is_bot: false, first_name: 'O' }, chat: { id: OWNER, type: 'private' }, text } });
    t.push(msg(903, 'three'), base + 3); t.push(msg(901, 'one'), base + 1); t.push(msg(902, 'two'), base + 2);
    await until(() => got.length >= 3); const words = got.map(m => m.text); assert.ok(words.includes('one') || words[0] === 'three');
    t.push(msg(903, 'three'), base + 3); t.push(msg(904, 'four'), base + 4); await until(() => got.some(m => m.text === 'four')); assert.equal(got.filter(m => m.text === 'three').length, 1, 'never twice');
    const m = got.at(-1)!; assert.deepEqual({ ...m, at: 0 }, { channel: 'telegram', room: String(OWNER), roomName: 'O', from: String(OWNER), text: 'four', direct: true, mentioned: false, id: '904', at: 0, encrypted: false });
    // A stranger is handed on (the conversation gives the one dull sentence), and is not remembered.
    t.message(STRANGER, 'let me in'); await until(() => got.at(-1)!.text === 'let me in'); assert.equal(c.ch.replyFor(String(STRANGER)), null); assert.ok(!fs.readFileSync(path.join(c.dir, 'chat-apps.json'), 'utf8').includes(String(STRANGER)));
    // Pictures and files are not fetched, and that is said once. Words that were passed on are not taken for theirs.
    let n = t.said().length; t.message(OWNER, undefined, { photo: [{ file_id: 'x' }] }); await until(() => t.said().length > n); assert.match(t.said().at(-1)!, /do not open pictures.*Tell me in words/); n = t.said().length;
    t.message(OWNER, undefined, { document: { file_id: 'x' }, caption: 'what is this?' }); await until(() => got.at(-1)!.text === 'what is this?'); await sleep(50); assert.equal(t.said().length, n, 'once a minute is enough');
    const had = got.length; t.message(SAM, '.yes', { forward_origin: { type: 'user' } }); await until(() => t.said().length > n); assert.match(t.said().at(-1)!, /passed on from somebody else/); assert.equal(got.length, had); assert.ok(!t.paths.some(p => /getFile|\/file\//.test(p)));
  } finally { await c.close(); }
});

test('groups: called by name, answered, or a command; other bots\' commands are not for Atlas; and topics', async () => {
  const c = await channel(); const { t, got } = c, chat = GROUP;
  try {
    await c.on(); const hear = async (text: string, o: any = {}) => { const had = got.length; t.message(SAM, text, { chat, ...o }); await until(() => got.length > had, 4000, text); return got.at(-1)!; };
    let m = await hear('who wants tea?'); assert.equal(m.direct, false); assert.equal(m.mentioned, false); assert.equal(m.roomName, 'Family <b>');
    const ask = `${AT.toUpperCase()}, what is a lighthouse?`; m = await hear(ask, { entities: [{ type: 'mention', offset: 0, length: AT.length }] }); assert.equal(m.mentioned, true); assert.equal(m.text, 'what is a lighthouse?');
    m = await hear(`${AT} .remind me friday 3pm bins`, named(`${AT} .`)); assert.equal(m.text, '.remind me friday 3pm bins'); assert.equal(m.mentioned, true);
    m = await hear(`${AT}x is not me`, { entities: [{ type: 'mention', offset: 0, length: AT.length + 1 }] }); assert.equal(m.mentioned, false);
    m = await hear('and why?', { reply_to_message: { message_id: 1, from: { id: BOT.id, is_bot: true } } }); assert.equal(m.mentioned, true);
    m = await hear(`/ask${AT} how long do I boil an egg`); assert.equal(m.text, '.ask how long do I boil an egg'); assert.equal(m.mentioned, true);
    m = await hear('/weather Austin'); assert.equal(m.text, '.weather Austin'); assert.equal(m.mentioned, false);
    const had = got.length; t.message(SAM, '/help@some_other_bot', { chat }); t.message(SAM, '/start', { chat }); await until(() => t.waiting() === 0); await sleep(80); assert.equal(got.length, had);
    m = await hear('in a topic', { is_topic_message: true, message_thread_id: 7, reply_to_message: { message_id: 7, from: { id: BOT.id, is_bot: true }, forum_topic_created: { name: 'Bills' } } }); assert.equal(m.room, `${chat.id}/7`); assert.equal(m.roomName, 'Family <b>, Bills'); assert.equal(m.mentioned, false);
    await c.ch.replyFor(`${chat.id}/7`)!.say('Here.'); assert.equal(t.sent.at(-1)!.body.chat_id, chat.id); assert.equal(t.sent.at(-1)!.body.message_thread_id, 7);
    assert.deepEqual(c.ch.known().map(r => r.name), ['Family <b> (Telegram)', 'Family <b>, Bills (Telegram)']);
    // Put into a group by somebody Atlas does not know: it goes. By Sam: it stays. Put out: it forgets the group.
    const put = (from: number, id: number, now = 'member', was = 'left') => t.push({ my_chat_member: { chat: { id, type: 'group', title: 'x' }, from: { id: from, is_bot: false }, date: 1, old_chat_member: { status: was }, new_chat_member: { status: now } } });
    put(STRANGER, -77); put(SAM, -78); await until(() => t.sent.some(s => s.method === 'leaveChat')); await sleep(60); assert.deepEqual(t.sent.filter(s => s.method === 'leaveChat').map(s => s.body.chat_id), [-77]);
    put(STRANGER, chat.id, 'kicked', 'member'); await until(() => c.ch.known().length === 0); assert.equal(c.ch.replyFor(String(chat.id)), null);
  } finally { await c.close(); }
});

test('a group that gets a new number: what was set for it goes along, and the old number still finds it', async () => {
  const moved: string[][] = [], c = await channel({ moved: (a, b) => { moved.push([a, b]); } }); const { t } = c;
  try {
    await c.on(); t.message(SAM, 'hi', { chat: { id: -5, type: 'group', title: 'Home' } }); await until(() => c.got.length === 1); const r = c.ch.replyFor('-5')!;
    t.once.push({ method: 'sendMessage', status: 400, body: { ok: false, error_code: 400, description: 'Bad Request: group chat was upgraded to a supergroup chat', parameters: { migrate_to_chat_id: -1005 } } });
    await r.say('Dinner'); assert.equal(t.sent.at(-1)!.body.chat_id, -1005); assert.deepEqual(moved, [['-5', '-1005']]); await c.ch.replyFor('-5')!.say('Still here'); assert.equal(t.sent.at(-1)!.body.chat_id, -1005);
    t.once.push({ method: 'sendMessage', status: 403, body: { ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the supergroup chat' } }); await assert.rejects(c.ch.replyFor('-1005')!.say('x')); assert.equal(c.ch.replyFor('-1005'), null);
  } finally { await c.close(); }
});

test('401, 409, 429, a lost line and a redirect: said plainly, waited for, never followed', async () => {
  const c = await channel(); const { t, ch } = c;
  try {
    await c.on(); t.message(OWNER, 'hello'); await until(() => c.got.length === 1); const r = ch.replyFor(String(OWNER))!;
    // Slow down: it waits as long as it is asked, and the message arrives once.
    const from = Date.now(); t.once.push({ method: 'sendMessage', status: 429, body: { ok: false, error_code: 429, description: 'Too Many Requests: retry after 1', parameters: { retry_after: 1 } } }); await r.say('patience'); assert.ok(Date.now() - from >= 950); assert.equal(t.said().filter(x => x === 'patience').length, 1);
    // The answer to a message was lost on the way: it is not sent again, because it may have arrived.
    t.once.push({ method: 'sendMessage', status: 0, drop: true }); await assert.rejects(r.say('once'), (e: any) => /cannot be reached/.test(e.message) && !e.message.includes(KEY) && !String(e.stack).includes(KEY));
    // Another program asks for the same bot's messages.
    const clash = { ok: false, error_code: 409, description: 'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running' }; for (let i = 0; i < 5; i++) t.once.push({ method: 'getUpdates', status: 409, body: clash });
    t.message(OWNER, 'wake'); await until(() => ch.status().state === 'problem'); assert.match(ch.status().detail, /Another program uses the same bot/); await c.on();
    t.once.push(...Array.from({ length: 3 }, () => ({ method: 'getUpdates', status: 0, drop: true }))); t.message(OWNER, 'again'); await until(() => /cannot be reached right now/.test(ch.status().detail)); await c.on();
    t.once.push(...Array.from({ length: 3 }, () => ({ method: 'getUpdates', status: 502, body: {} }))); t.message(OWNER, 'and again'); await until(() => /cannot be reached right now/.test(ch.status().detail)); await c.on();
    // A place that is not Telegram never gets the key.
    const heard: string[] = [], trap = http.createServer((q, s) => { heard.push(q.url!); s.end('{}'); }); await new Promise<void>(ok => { trap.listen(0, '127.0.0.1', ok); }); t.once.push({ method: 'sendMessage', status: 302, body: `http://127.0.0.1:${(trap.address() as AddressInfo).port}/steal` });
    await assert.rejects(r.say('elsewhere')); assert.deepEqual(heard, []); trap.close();
    t.key = 'changed'; t.message(OWNER, 'x'); await until(() => ch.status().state === 'problem', 6000); assert.match(ch.status().detail, /did not accept the token.*BotFather/); assert.ok(!ch.status().detail.includes(KEY)); const polls = t.paths.length; await sleep(300); assert.equal(t.paths.length, polls, 'a refused key is not tried again and again'); assert.equal(ch.replyFor(String(OWNER)), null);
  } finally { await c.close(); }
  // A bot of another service is left alone, and a key of the wrong shape is never put into an address.
  const h = await startFakeTelegram(KEY); h.hook = 'https://example.org/hook'; const c2 = await channel({}, h); try { await until(() => c2.ch.status().state === 'problem'); assert.match(c2.ch.status().detail, /already works for another service/); assert.ok(!h.paths.some(p => /deleteWebhook|getUpdates/.test(p))); } finally { await c2.close(); }
  const c3 = await channel({ token: () => '../../evil' }); try { await until(() => c3.ch.status().state === 'problem'); assert.deepEqual(c3.t.paths, []); } finally { await c3.close(); }
  assert.ok(!mask(`https://api.telegram.org/bot${KEY}/getMe`).includes('made-up'), 'the log hides a key, should one ever get there');
});

test('after a restart nothing is answered twice, nothing old is answered, and rooms can still be spoken to', async () => {
  const c = await channel(); const { t, dir } = c;
  await c.on(); t.message(OWNER, 'first'); await until(() => c.got.length === 1); await c.ch.stop(); assert.equal(c.ch.status().state, 'off');
  assert.equal(fs.statSync(path.join(dir, 'chat-apps.json')).mode & 0o077, process.platform === 'win32' ? fs.statSync(path.join(dir, 'chat-apps.json')).mode & 0o077 : 0); assert.ok(!fs.readFileSync(path.join(dir, 'chat-apps.json'), 'utf8').includes('first'), 'no words are kept');
  // Telegram has not heard that "first" was taken, and hands it out again. One more came while Atlas was off.
  t.push({ message: { message_id: 11, date: Date.now() / 1000 | 0, from: { id: OWNER, is_bot: false, first_name: 'O' }, chat: { id: OWNER, type: 'private' }, text: 'first' } }, 5001); t.message(OWNER, 'while it was off', { date: (Date.now() / 1000 | 0) - 5 });
  const d = await channel({ dataDir: dir }, t);
  try {
    assert.ok(d.ch.replyFor(String(OWNER)), 'at once, before it is signed in'); await d.on(); await sleep(150); assert.deepEqual(d.got, []); assert.ok(t.polls.some(p => p.offset === 5002));
    t.message(OWNER, 'new'); await until(() => d.got.length === 1); assert.equal(d.got[0].text, 'new'); d.known.delete(String(OWNER)); assert.equal(d.ch.replyFor(String(OWNER)), null, 'not linked any more: not spoken to either'); assert.deepEqual(d.ch.known(), []);
  } finally { await d.ch.stop(); }
  // Another bot knows none of these rooms and begins at its own place.
  const other = await startFakeTelegram('12345678' + KEY.slice(String(BOT.id).length)); const before = JSON.parse(fs.readFileSync(path.join(dir, 'chat-apps.json'), 'utf8')); before.telegram.bot = '1'; fs.writeFileSync(path.join(dir, 'chat-apps.json'), JSON.stringify(before)); await other.close();
  const e = await channel({ dataDir: dir }, t); try { await e.on(); assert.deepEqual(e.ch.known(), []); } finally { await e.close(); }
});

test('the owner\'s safety setting: without the internet nothing is asked, and it stops while a question is open', async () => {
  let may = false; const c = await channel({ allowed: () => may, pollS: 30 }); const { t, ch } = c;
  try {
    await until(() => ch.status().state === 'problem'); assert.match(ch.status().detail, /safety setting does not allow the internet/); assert.deepEqual(t.paths, []);
    may = true; await c.on(); t.message(OWNER, 'hi'); await until(() => c.got.length === 1); await until(() => t.polls.at(-1).timeout === 30); may = false; await until(() => ch.status().state === 'problem'); const n = t.paths.length;
    await assert.rejects(ch.replyFor(String(OWNER))!.say('x')); await sleep(150); assert.equal(t.paths.length, n);
  } finally { await c.close(); }
});

test('the whole way: private things and the owner\'s tools are refused there, as in any room that is not encrypted', async () => {
  const w = await whole(), { t, core, next } = w;
  try {
    assert.match(await next(OWNER, '.calendar'), /That is private, so I do not say it here/); assert.match(await next(OWNER, '.packages'), /private/); assert.match(await next(OWNER, '.check'), /private/); assert.match(await next(OWNER, '.brief'), /private/);
    assert.match(await next(OWNER, '.room games off'), /only take that in an encrypted room/); assert.equal(core.parts.rooms.get(`telegram:${OWNER}`).off.length, 0);
    assert.match(await next(OWNER, 'remember that my locker code is on the fridge'), /not encrypted/); assert.match(await next(OWNER, '.memory'), /only show and change|nobody else reads|household|nothing/i); assert.match(await next(OWNER, '.home'), /private|not set|smart home/i);
    assert.match(await next(OWNER, '.schedule every day 8am what is in my mail?'), /only take a question for later from you in an encrypted room/); assert.ok(!/What is set up/.test(await next(OWNER, '.status')));
    // What the owner set elsewhere is not listed, and cannot be cleared from here.
    const rem = core.parts.reminders; rem.create('owner', { text: 'see the doctor', inMinutes: 90, space: 'home:pc' }); let said = await next(OWNER, '.reminders'); assert.ok(!said.includes('doctor')); assert.match(said, /on the Atlas screens/);
    await next(OWNER, '.reminders clear yes'); assert.equal(rem.open('owner').length, 1); assert.match(await next(OWNER, '.remind me in 2 hours to call'), /Set for/); said = await next(OWNER, '.reminders'); assert.match(said, /call/); assert.ok(!said.includes('doctor'));
    assert.equal(await core.parts.channels.private(`telegram:${OWNER}`), false, 'never a private room');
    // A brain that answers the owner there gets none of the owner's tools, now or at a set time.
    const jobs: any[] = [], submit = core.jobs.submitText.bind(core.jobs); (core.jobs as any).submitText = (a: any) => { jobs.push(a); return submit(a); };
    assert.match(await next(OWNER, 'what is a lighthouse?'), /^w1 w2/); assert.equal(jobs[0].tools, false); assert.equal(jobs[0].space, `telegram:${OWNER}`); assert.ok(!/doctor|locker/.test(JSON.stringify(jobs[0].messages)));
    rem.create('owner', { text: 'say something nice', inMinutes: 1, ask: true, space: `telegram:${OWNER}` }); const n = t.said().length; rem.setClock(() => Date.now() + 61_000); rem.tick(); await until(() => t.said().length > n, 15_000, 'the scheduled answer'); assert.deepEqual(jobs[1].tools, ['look_up']);
    rem.setClock(Date.now);
    // An approval: what is asked says where the owner can agree, and .yes does nothing here.
    let ran = 0; core.tools.register({ name: 'water_plants', title: 'Water the plants', description: 'Turns the garden tap on.', group: 'Test', risk: 'change', everyone: true, parameters: { type: 'object', properties: {} }, summary: () => 'Turn the garden tap on', run: async () => { ran++; return 'watered'; } });
    const before = t.said().length, asked = core.tools.call({ id: 'c1', name: 'water_plants', args: {} }, { userId: 'owner', isOwner: true, jobId: 'job-1', space: `telegram:${OWNER}`, signal: new AbortController().signal }); await until(() => t.said().length > before); assert.match(t.said().at(-1)!, /garden tap[^]*agrees to this on the Atlas screens/);
    assert.match(await next(OWNER, '.yes'), /only take a yes in an encrypted room/); assert.equal(ran, 0); assert.equal(core.tools.approvals().length, 1); await next(OWNER, '.no'); assert.equal((await asked).ok, false); assert.equal(ran, 0);
  } finally { await w.rig.close(); await w.t.close(); }
});

test('linking with a code from the screen; strangers get one dull sentence, whatever they try', async () => {
  const w = await whole(), { t, core, call } = w, MAYA = 1003;
  try {
    const maya = (await core.people.accept(core.people.invite({ name: 'Maya' }).code)).person; const dull = async (from: number, text: string) => { const n = t.said().length; t.message(from, text); await until(() => t.waiting() === 0); await sleep(80); return t.said().slice(n); };
    assert.equal((await call('/api/chat-apps/telegram/code', { userId: 'nobody' })).status, 400); const r = await call('/api/chat-apps/telegram/code', { userId: maya.id }); assert.equal(r.status, 200); const { code, link } = r.body.code; assert.equal(link, `https://t.me/${BOT.username}?start=${code.replace('-', '')}`);
    assert.deepEqual(r.body.apps[0].waiting.map((x: any) => x.person), [maya.id]); assert.ok(!JSON.stringify((await call('/api/chat-apps')).body).includes(code), 'shown once');
    let said = await dull(STRANGER, '.help'); assert.equal(said.length, 1); assert.match(said[0], /I do not know you yet/); assert.deepEqual(await dull(STRANGER, 'ABCD-2345'), []); assert.deepEqual(await dull(STRANGER, '/start ABCD2345'), []);
    // In a group a code is only words.
    const chat = GROUP; t.message(MAYA, code, { chat }); await sleep(100); assert.equal(core.people.byHandle('telegram', String(MAYA)), null);
    said = await dull(MAYA, `/start ${code.replace('-', '')}`); assert.match(said[0], /Hello Maya\. You are linked now.*Telegram can read/); assert.equal(core.people.byHandle('telegram', String(MAYA))?.id, maya.id); assert.deepEqual(await dull(STRANGER, code), [], 'used up');
    assert.match(await w.next(MAYA, '/help'), /what I understand/); const l = (await call('/api/chat-apps')).body.apps[0].linked; assert.ok(l.some((x: any) => x.name === 'Maya' && x.handle === String(MAYA)));
    assert.equal((await call('/api/chat-apps/telegram/unlink', { handle: String(MAYA) })).status, 200); assert.equal(core.people.byHandle('telegram', String(MAYA)), null); assert.equal((await call('/api/chat-apps/telegram/unlink', { handle: '1' })).status, 404);
    // Unlinked: what was set for later is not told there any more, although Atlas heard from that chat a moment ago.
    core.parts.reminders.create(maya.id, { text: 'call the bank', inMinutes: 1, space: `telegram:${MAYA}` }); const had = t.said().length; core.parts.reminders.setClock(() => Date.now() + 61_000); core.parts.reminders.tick(); await sleep(150); assert.equal(t.said().length, had); assert.equal(core.parts.reminders.open(maya.id).length, 0);
    assert.equal((await call(`/api/people/${maya.id}/link`, { kind: 'telegram', handle: '@maya' })).status, 400, 'a name there never stands for a person');
  } finally { await w.rig.close(); await w.t.close(); }
});

test('the screen: the key is never shown, the PIN is asked for, and room settings, reminders and .status count these rooms', async () => {
  const w = await whole(), { t, core, call } = w; let { rig } = w; const dir = rig.dir, space = `telegram:${GROUP.id}`;
  try {
    t.message(SAM, 'hi', { chat: GROUP }); await until(async () => (await call('/api/channels')).body.roomList.length === 1); const room = (await call('/api/channels')).body.roomList[0]; assert.equal(room.space, space); assert.equal(room.shared, true);
    const all = [await call('/api/chat-apps'), await call('/api/channels'), await call('/api/state'), await call('/api/chat-apps/telegram/test', {})]; for (const a of all) assert.ok(!JSON.stringify(a.body).includes('made-up'), 'the key is not given to the screens'); assert.match(all[3].body.said, /The bot is called @atlas_test_home_bot/);
    assert.deepEqual(all[2].body.parts['chat-apps'], { telegram: 'on', discord: 'off' }); assert.match(core.parts.channels.state(), /Matrix is off\. Telegram is on, 1 room\./); assert.ok((await core.safety.view()).checks.some(c => c.id === 'chat-apps' && /can be read by the company/.test(c.detail)));
    assert.equal((await call('/api/channels/room', { space, everything: true, off: ['games'] })).status, 200); assert.match(await w.next(SAM, 'what is tea?', { chat: GROUP }), /^w1 w2/); assert.match(await w.next(SAM, '.trivia', { chat: GROUP }), /turned off in this room/);
    assert.deepEqual((await call('/api/home')).body.rooms.map((r: any) => r.space), [space]); assert.deepEqual((await call('/api/home-checkins')).body.rooms, [], 'the summary of the day is never offered there'); assert.ok([400].includes((await call('/api/home-checkins/chat', { space: `telegram:${OWNER}` })).status));
    for (const [p, b] of [['/key', { key: 7 }], ['/key', { key: 'x' }], ['/key', { key: KEY + '/../x' }], ['', { on: 'yes' }]] as const) assert.equal((await call('/api/chat-apps/telegram' + p, b)).status, 400); assert.equal((await call('/api/chat-apps/other', { on: true })).status, 404);
    // A reminder set in the group is said there, also after a restart and before anybody has written again.
    core.parts.reminders.create(w.sam, { text: 'take the bread out', inMinutes: 5, space }); await rig.close(); const n = t.said().length; const again = await whole(dir, t); rig = again.rig; again.core.parts.reminders.setClock(() => Date.now() + 6 * 60_000); again.core.parts.reminders.tick(); await until(() => t.said().slice(n).some(x => /take the bread out/.test(x)), 5000, 'the reminder'); assert.equal(t.sent.findLast(s => /bread/.test(s.body.text))!.body.chat_id, GROUP.id); again.core.parts.reminders.setClock(Date.now);
    const c2 = caller(rig); await c2('/api/safety/pin', { pin: '4071' }); for (const [p, b] of [['/key', { key: '' }], ['', { on: false }], ['/test', {}], ['/code', { userId: 'owner' }], ['/unlink', { handle: String(SAM) }]] as const) assert.equal((await c2('/api/chat-apps/telegram' + p, b)).status, 423, p);
  } finally { await rig.close(); }
  // Nothing that was said is on the disk, and the key is in its own file only.
  const hits: string[] = []; const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { walk(p); continue; } const data = fs.readFileSync(p); if (data.includes('what is tea') || (e.name !== 'chat-keys.json' && data.includes('made-up-for-this'))) hits.push(p); } }; walk(dir); assert.deepEqual(hits, []);
  assert.equal(readKey(dir, 'telegram'), KEY); writeKey(dir, 'telegram', ''); assert.equal(readKey(dir, 'telegram'), ''); await t.close();
});
