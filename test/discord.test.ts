// Talking to Atlas from Discord, with stand-ins for Discord's https API and its Gateway on this PC (tools/dev/fake-chat-apps.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRig, sleep, tmpDir, until } from './helpers.ts';
import { GENERAL, ME, SERVER, startFakeDiscord } from '../tools/dev/fake-chat-apps.ts';
import { DiscordChannel, inviteLink, toDiscord, whenMade } from '../src/core/channels/discord.ts';
import type { AppOpts } from '../src/core/channels/apps.ts';
import { standIns } from '../src/core/parts/chat-apps.ts';
import type { Incoming } from '../src/core/channels/types.ts';

const KEY = 'made-up-for-this-test.made-up.made-up-for-this-test-made-up', OWNER = '100100200300400501', SAM = '100100200300400502', STRANGER = '100100200300406666', QUICK: Partial<AppOpts> = { backoffMs: 30, checkMs: 40 };
const dm = (id: string) => '7' + id.slice(1), inServer = { guild_id: SERVER, channel_id: GENERAL };
type Dc = Awaited<ReturnType<typeof startFakeDiscord>>;
async function channel(o: Partial<AppOpts> = {}, had?: Dc, beatMs?: number) {
  const t = had ?? await startFakeDiscord(KEY, { beatMs }), dir = o.dataDir ?? tmpDir('dc'), got: Incoming[] = [], known = new Set([OWNER, SAM]);
  const ch = new DiscordChannel({ dataDir: dir, token: () => KEY, allowed: () => true, knows: id => known.has(id), base: t.base, ...QUICK, ...o }); await ch.start(m => { got.push(m); });
  return { t, ch, got, dir, known, on: () => until(() => ch.status().state === 'on', 6000, 'Discord to be on'), close: async () => { await ch.stop(); await t.close(); } };
}

test('a link that hides where it goes is taken apart; the invitation asks for little', () => {
  assert.equal(toDiscord('**Yes** [your bank](https://evil.example) and `a[0](b:c)`'), '**Yes** [your bank] (https://evil.example) and `a[0](b:c)`'); assert.equal(toDiscord('[x]( <javascript:y>)'), '[x] ( <javascript:y>)'); assert.equal(toDiscord('f(x)[0](y)'), 'f(x)[0](y)');
  const u = new URL(inviteLink(ME)); assert.equal(u.origin, 'https://discord.com'); assert.equal(u.searchParams.get('scope'), 'bot'); const may = BigInt(u.searchParams.get('permissions')!); assert.equal(may & 8n, 0n, 'never an administrator'); assert.ok(may & 2048n); assert.equal(inviteLink('x&y'), '');
  assert.equal(whenMade('175928847299117063'), 1_462_015_105_796, 'the example of the documentation');
});

test('signing in, text, calling one person, typing, a picture and a file arrive as Discord expects', async () => {
  const c = await channel(); const { t, ch } = c;
  try {
    await c.on(); const id = t.lines[0].identified; assert.equal(id.token, KEY); assert.equal(id.intents, 1 | 512 | 4096 | 32_768, 'only what is needed'); assert.equal(ch.status().encrypted, false); assert.match(String(t.heads[0]['user-agent']), /^DiscordBot \(https:\/\/[^,]+, [\d.]+/); assert.equal(ch.bot, 'Atlas Test');
    t.message(OWNER, 'hello'); await until(() => c.got.length === 1); const m = c.got[0]; assert.equal(m.direct, true); assert.equal(m.encrypted, false); assert.equal(m.from, OWNER); assert.equal(m.room, dm(OWNER)); const r = ch.replyFor(dm(OWNER))!;
    await r.say('**Hi** @everyone <@&5> [x](https://a.example)'); let b = t.sent.at(-1)!.body; assert.equal(b.content, '**Hi** @everyone <@&5> [x] (https://a.example)'); assert.deepEqual(b.allowed_mentions, { parse: [] }); assert.equal(b.flags, 4); assert.equal(b.enforce_nonce, true); assert.ok(b.nonce.length <= 25);
    await r.say('Sam, a reminder', { ids: [SAM], name: 'Sam' }); b = t.sent.at(-1)!.body; assert.equal(b.content, `<@${SAM}>, a reminder`); assert.deepEqual(b.allowed_mentions, { parse: [], users: [SAM] });
    await r.say('Reminder for everyone', { ids: [], room: true }); assert.deepEqual(t.sent.at(-1)!.body.allowed_mentions, { parse: [] }); await r.notice!('waiting'); assert.equal(t.sent.at(-1)!.body.flags, 4 | 4096);
    await r.picture!(Buffer.from('png bytes'), 'Here'); b = t.sent.at(-1)!.body; assert.equal(b.payload_json.content, 'Here'); assert.deepEqual(b.payload_json.allowed_mentions, { parse: [] }); assert.equal(b['files[0]'].data.toString(), 'png bytes'); await r.file!({ name: 'list.md', type: 'text/markdown', data: Buffer.from('- milk') }); assert.equal(t.sent.at(-1)!.body['files[0]'].file, 'list.md');
    await r.typing!(true); await until(() => t.sent.some(x => /typing$/.test(x.method))); await r.typing!(false);
    const n = t.said().length; await r.say('Look:\n```js\n' + 'const a = 1;\n'.repeat(400) + '```'); const parts = t.said().slice(n); assert.ok(parts.length > 2); for (const p of parts) { assert.ok(p.length <= 2000); assert.equal((p.match(/^```/gm) ?? []).length, 2); }
  } finally { await c.close(); }
});

test('only people count; in a server Atlas is called by name or answered; pictures are left out and said so', async () => {
  const c = await channel(); const { t, got } = c;
  try {
    await c.on(); for (const x of [{ author: { bot: true } }, { author: { system: true } }, { webhook_id: '5555555' }, { type: 7 }, { author: { id: ME } }, { author: { id: 'x' } }, { channel_id: 5 }, { id: 'no' }, { id: t.flake(Date.now() - 60_000) }]) t.message(OWNER, 'no', x);
    t.event('MESSAGE_UPDATE', { id: t.flake(), channel_id: dm(OWNER), content: 'an edit', author: { id: OWNER }, type: 0 }); t.event('MESSAGE_CREATE', null); t.event('MESSAGE_CREATE', { author: 5 }); t.lines[0].say('{not json'); t.lines[0].say('null'); t.lines[0].say({ op: 99 });
    const hear = async (text: string, o: any = {}) => { const n = got.length; t.message(SAM, text, { ...inServer, ...o }); await until(() => got.length > n, 4000, text); return got.at(-1)!; };
    let m = await hear('who wants tea?'); assert.equal(got.length, 1); assert.equal(m.direct, false); assert.equal(m.mentioned, false); assert.equal(m.roomName, '#general, Family');
    m = await hear(`<@${ME}>, what does <@${OWNER}> like?`, { mentions: [{ id: ME, username: 'Atlas Test' }, { id: OWNER, username: 'owner' }] }); assert.equal(m.mentioned, true); assert.equal(m.text, 'what does owner like?');
    m = await hear(`<@${ME}> .remind me friday 3pm bins`, { mentions: [{ id: ME }] }); assert.equal(m.text, '.remind me friday 3pm bins'); m = await hear('and why?', { type: 19, referenced_message: { author: { id: ME } } }); assert.equal(m.mentioned, true); m = await hear('hey all', { mention_everyone: true }); assert.equal(m.mentioned, false);
    let n = t.said().length; const had = got.length; t.message(OWNER, '', { attachments: [{ id: '1', url: 'https://cdn.example/x' }] }); await until(() => t.said().length > n); assert.match(t.said().at(-1)!, /do not open pictures/); n = t.said().length;
    t.message(SAM, '', { message_reference: { type: 1 }, message_snapshots: [{ message: { content: '.yes' } }] }); await until(() => t.said().length > n); assert.match(t.said().at(-1)!, /passed on from somebody else/); assert.equal(got.length, had);
    // A thread has a name of its own; a server the bot is taken out of is forgotten, one that only has a problem is not.
    t.event('THREAD_CREATE', { id: '820100200300400500', name: 'Trip', guild_id: SERVER, type: 11 }); m = await hear('here', { channel_id: '820100200300400500' }); assert.equal(m.roomName, '#Trip, Family');
    t.event('GUILD_DELETE', { id: SERVER, unavailable: true }); await sleep(50); assert.ok(c.ch.replyFor(GENERAL)); t.event('GUILD_DELETE', { id: SERVER }); await until(() => !c.ch.replyFor(GENERAL)); assert.equal(c.ch.known().length, 2);
  } finally { await c.close(); }
});

test('a lost line is taken up where it stopped: nothing missed, nothing twice', async () => {
  const c = await channel(); const { t, got } = c;
  try {
    await c.on(); const first = t.message(OWNER, 'one'); await until(() => got.length === 1); t.line()!.cut(); t.message(OWNER, 'said meanwhile'); await until(() => got.length === 2); assert.equal(got[1].text, 'said meanwhile');
    const l = t.lines.at(-1)!; assert.equal(l.identified, null); assert.equal(l.resumed.token, KEY); assert.match(l.resumed.session_id, /^sess/); assert.ok(l.resumed.seq > 0); await until(() => c.ch.status().state === 'on');
    // Discord asks for a new line, and hands the same message out again: the conversation knows it by its number.
    l.say({ op: 7 }); await until(() => t.lines.length === 3 && !!t.lines[2].resumed); t.event('MESSAGE_CREATE', first); await until(() => got.length === 3); assert.equal(got[2].id, got[0].id);
    // The old place is gone: it signs in anew. The same after the codes that say so.
    t.refuseResume = true; t.line()!.cut(); await until(() => t.lines.filter(x => x.identified).length === 2, 6000); t.line()!.end(4009); await until(() => t.lines.filter(x => x.identified).length === 3, 6000); await until(() => c.ch.status().state === 'on'); t.message(OWNER, 'here again'); await until(() => got.at(-1)!.text === 'here again');
  } finally { await c.close(); }
});

test('beats: sent as asked, and a line that no longer answers them is given up', async () => {
  const c = await channel({}, undefined, 120); const { t } = c;
  try { await c.on(); await until(() => t.lines[0].beats >= 3); assert.equal(t.lines.length, 1); t.lines[0].mute = true; await until(() => t.lines.length === 2 && !!t.lines[1].resumed, 4000, 'a new line'); await c.on(); } finally { await c.close(); }
});

test('401, 4004, 4014, 429, a lost answer, no sign-ins left, and an address that is not Discord\'s', async () => {
  let c = await channel(); let { t, ch } = c;
  try {
    await c.on(); t.message(OWNER, 'hello'); await until(() => c.got.length === 1); const r = ch.replyFor(dm(OWNER))!;
    const from = Date.now(); t.once.push({ path: /messages/, status: 429, body: { message: 'You are being rate limited.', retry_after: 0.6, global: false } }); await r.say('patience'); assert.ok(Date.now() - from >= 580); assert.equal(t.said().filter(x => x === 'patience').length, 1);
    t.once.push({ path: /messages/, status: 0, drop: true }); await r.say('it arrived, but nobody said so'); assert.equal(t.said().filter(x => /it arrived/.test(x)).length, 1, 'its number keeps it from arriving twice');
    t.once.push({ path: /messages/, status: 403, body: { message: 'Cannot send messages to this user', code: 50_007 } }); await assert.rejects(r.say('x'), (e: any) => !String(e.stack).includes(KEY)); t.once.push({ path: /messages/, status: 404, body: { message: 'Unknown Channel', code: 10_003 } }); await assert.rejects(r.say('x')); assert.equal(ch.replyFor(dm(OWNER)), null);
    t.key = 'changed'; t.line()!.cut(); await until(() => ch.status().state === 'problem', 6000); assert.match(ch.status().detail, /did not accept the token.*Reset Token/); const n = t.lines.length; await sleep(300); assert.equal(t.lines.length, n);
  } finally { await c.close(); }
  // Message Content is not turned on for this bot: it works without, and the screen says what to turn on.
  t = await startFakeDiscord(KEY); t.content = false; c = await channel({}, t); ch = c.ch; try { await c.on(); assert.equal(t.lines.at(-1)!.identified.intents & 32_768, 0); assert.match(ch.status().detail, /turn on Message Content in the Developer Portal under Bot, Privileged Gateway Intents/); assert.equal(ch.seesAll, false); } finally { await c.close(); }
  t = await startFakeDiscord(KEY); t.left = 0; c = await channel({}, t); try { await sleep(250); assert.equal(t.lines.length, 0); assert.match(c.ch.status().detail, /tries again in 1 minutes/); assert.equal(t.heads.length, 1, 'it waits until Discord lets it in again'); } finally { await c.close(); }
  for (const bad of ['ws://127.0.0.2:9/', 'wss://discord.gg.evil.example/', 'wss://user:x@gateway.discord.gg/', 'https://gateway.discord.gg/', 'wss://gateway.discord.gg:444/']) { t = await startFakeDiscord(KEY); t.url = bad; c = await channel({}, t); try { await until(() => c.ch.status().state === 'problem'); assert.equal(t.lines.length, 0); } finally { await c.close(); } }
});

test('the owner\'s safety setting ends the open line, and stopping is quick and clean', async () => {
  let may = true; const c = await channel({ allowed: () => may }); try { await c.on(); may = false; await until(() => c.ch.status().state === 'problem'); assert.match(c.ch.status().detail, /does not allow the internet/); const n = c.t.heads.length; await sleep(200); assert.equal(c.t.heads.length, n); may = true; await c.on(); const from = Date.now(); await c.ch.stop(); assert.ok(Date.now() - from < 1000); assert.equal(c.ch.status().state, 'off'); await until(() => !c.t.line()); } finally { await c.close(); }
});

test('the whole way: a question, a code, private things refused, and a reminder after a restart; Telegram hears none of it', async () => {
  const t = await startFakeDiscord(KEY); standIns.discord = t.base; standIns.telegram = 'http://127.0.0.1:9'; standIns.opts = QUICK; let rig = await makeRig(); const dir = rig.dir;
  const call = async (p: string, body?: unknown) => { const r = await fetch(rig.core.url + p, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: 'Bearer ' + rig.core.token, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
  const app = async () => (await call('/api/chat-apps')).body.apps[1], on = () => until(async () => (await app()).state === 'on', 8000, 'Discord to be on'), next = async (from: string, text: string, o: any = {}) => { const n = t.said().length; t.message(from, text, o); await until(() => t.said().length > n, 15_000, 'an answer to ' + text); return t.said().slice(n).join('\n'); };
  try {
    assert.equal((await call('/api/chat-apps/discord', { on: true })).status, 400, 'no key yet'); assert.equal((await call('/api/chat-apps/discord/key', { key: KEY })).status, 200); assert.equal((await call('/api/chat-apps/discord', { on: true })).status, 403, 'the internet is not allowed'); assert.equal((await call('/api/chat-apps/discord/test', {})).status, 403); assert.equal(t.heads.length, 0, 'nothing was asked');
    rig.core.store.setSetting('safety.reach', 'internet'); assert.equal((await call('/api/chat-apps/discord/code', { userId: 'owner' })).status, 409); assert.match((await call('/api/chat-apps/discord/test', {})).body.said, /called Atlas Test/); assert.equal((await call('/api/chat-apps/discord', { on: true })).status, 200); await on(); assert.match((await app()).invite, /client_id=900100200300400500/);
    const { code, link } = (await call('/api/chat-apps/discord/code', { userId: 'owner' })).body.code; assert.equal(link, ''); assert.match(await next(STRANGER, 'hello'), /I do not know you yet/); const quiet = t.said().length; t.message(STRANGER, 'pssst'); await sleep(150); assert.equal(t.said().length, quiet); assert.match(await next(OWNER, code.toLowerCase()), /You are linked now/);
    assert.match(await next(OWNER, 'what is a lighthouse?'), /^w1 w2/); assert.match(await next(OWNER, '.calendar'), /private/); assert.match(await next(OWNER, '.room voice pirate'), /encrypted room/); assert.match(await next(OWNER, 'remember that my locker code is on the fridge'), /not encrypted/); assert.equal(await rig.core.parts.channels.private('discord:' + dm(OWNER)), false);
    assert.match(await next(OWNER, '.remind me in 3 hours to feed the cat'), /Set for/); await rig.close(); const n = t.said().length; rig = await makeRig({ dir }); rig.core.parts.reminders.setClock(() => Date.now() + 4 * 3_600_000); rig.core.parts.reminders.tick(); await until(() => t.said().slice(n).some(x => /feed the cat/.test(x)), 6000, 'the reminder'); await on(); rig.core.parts.reminders.setClock(Date.now);
    assert.equal((await call('/api/chat-apps/discord', { on: false })).body.apps[1].state, 'off'); await until(() => !t.line()); assert.equal(rig.core.parts.channels.isRoom('discord:' + dm(OWNER)), false); assert.equal((await call('/api/chat-apps/discord/key', { key: '' })).body.apps[1].key, false); assert.ok(!fs.readFileSync(path.join(dir, 'chat-keys.json'), 'utf8').includes('made-up'));
  } finally { await rig.close(); await t.close(); delete standIns.discord; delete standIns.telegram; }
});
