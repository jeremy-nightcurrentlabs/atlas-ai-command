// A stand-in Matrix homeserver for tests. It listens on 127.0.0.1 only and keeps everything in
// memory. It speaks just enough of the client-server API for Atlas's channel: sign-in, sync,
// rooms, invitations, messages, typing, receipts, uploads, and the relaying of encryption keys
// and device-to-device messages. It does no encryption itself and checks no signatures: like a
// real homeserver, it only stores and passes on what clients give it.
//
// Use from a test:   const hs = await startFakeMatrix();  ...  await hs.close();
// Run by hand:       node tools/dev/fake-matrix.mjs --port 8448
import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const C = '/_matrix/client/v3';
const id = n => crypto.randomBytes(n).toString('hex');

export async function startFakeMatrix(o = {}) {
  const serverName = o.serverName ?? 'home.test';
  const users = new Map();        // userId -> { password, displayName, devices: Map(deviceId -> { token, displayName, keys, otks: Map, fallback: Map }) }
  const tokens = new Map();       // token -> { userId, deviceId }
  const rooms = new Map();        // roomId -> { state: Map("type|key" -> event), timeline: [events], typing: Set }
  const stream = [];              // everything that happened, in order: { pos, kind, ... }
  const media = new Map();        // mediaId -> { type, data }
  const txns = new Map();         // "token|txn" -> event id (a repeated send is the same message)
  let waiters = [];
  const seen = { requests: [], logins: 0, typing: [], receipts: [], toDevice: 0, claims: 0 };
  let slow = { left: 0, ms: 0, match: null };
  let broken = { left: 0, match: null };

  const push = e => { e.pos = stream.length + 1; stream.push(e); const w = waiters; waiters = []; for (const f of w) f(); return e; };
  const membersOf = (room, how = 'join') => [...room.state.values()].filter(e => e.type === 'm.room.member' && e.content.membership === how).map(e => e.state_key);
  const membership = (room, userId) => room.state.get('m.room.member|' + userId)?.content.membership;

  function addEvent(roomId, sender, type, content, stateKey) {
    const room = rooms.get(roomId);
    const ev = { type, content, sender, event_id: '$' + id(12), origin_server_ts: Date.now(), room_id: roomId, ...(stateKey !== undefined ? { state_key: stateKey } : {}) };
    if (stateKey !== undefined) room.state.set(type + '|' + stateKey, ev);
    room.timeline.push(ev);
    push({ kind: 'event', roomId, ev });
    return ev;
  }

  // ---------- what a test can do directly

  const hs = {
    url: '', serverName, seen,
    /** A person with a password. */
    addUser(localpart, password, displayName) {
      const userId = `@${localpart}:${serverName}`;
      users.set(userId, { password, displayName: displayName ?? localpart, devices: new Map() });
      return userId;
    },
    /** A device that already exists (as another program's would), optionally with encryption keys on the server. */
    addDevice(userId, deviceId, { keys = false } = {}) {
      const token = 'tok_' + id(16);
      users.get(userId).devices.set(deviceId, { token, displayName: 'Another program', keys: keys ? { user_id: userId, device_id: deviceId, algorithms: ['m.olm.v1.curve25519-aes-sha2'], keys: { ['curve25519:' + deviceId]: 'AAAA', ['ed25519:' + deviceId]: 'BBBB' }, signatures: {} } : null, otks: new Map(), fallback: new Map() });
      tokens.set(token, { userId, deviceId });
      return token;
    },
    devices(userId) { return [...users.get(userId).devices.entries()].map(([deviceId, d]) => ({ deviceId, displayName: d.displayName, hasKeys: !!d.keys, oneTimeKeys: d.otks.size })); },
    createRoom(creator, { encrypted = false, name } = {}) {
      const roomId = `!${id(9)}:${serverName}`;
      rooms.set(roomId, { state: new Map(), timeline: [], typing: new Set() });
      addEvent(roomId, creator, 'm.room.create', { creator }, '');
      addEvent(roomId, creator, 'm.room.member', { membership: 'join' }, creator);
      if (name) addEvent(roomId, creator, 'm.room.name', { name }, '');
      if (encrypted) addEvent(roomId, creator, 'm.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' }, '');
      return roomId;
    },
    invite(roomId, from, to) { return addEvent(roomId, from, 'm.room.member', { membership: 'invite' }, to); },
    join(roomId, userId) { return addEvent(roomId, userId, 'm.room.member', { membership: 'join' }, userId); },
    leave(roomId, userId) { return addEvent(roomId, userId, 'm.room.member', { membership: 'leave' }, userId); },
    membership(roomId, userId) { return membership(rooms.get(roomId), userId) ?? null; },
    /** Puts an event in a room as if that person's program had sent it. */
    send(roomId, sender, content, type = 'm.room.message', extra = {}) { const ev = addEvent(roomId, sender, type, content); Object.assign(ev, extra); return ev; },
    text(roomId, sender, body, more = {}) { return hs.send(roomId, sender, { msgtype: 'm.text', body, ...more }); },
    /** Everything in a room's timeline, oldest first. */
    events(roomId, type) { return rooms.get(roomId).timeline.filter(e => !type || e.type === type); },
    media(mxc) { return media.get(String(mxc).split('/').pop()); },
    /** The next `count` requests (whose path matches, if given) are answered "slow down, wait this long". */
    slowDown(count, ms, match = null) { slow = { left: count, ms, match }; },
    /** The next `count` requests (whose path matches, if given) fail, as when the server is in trouble. */
    fail(count, match = null) { broken = { left: count, match }; },
    /** Makes a sign-in stop working, as when the owner signs the device out elsewhere. */
    revoke(token) { tokens.delete(token); },
    close() { for (const f of waiters) f(); waiters = []; return new Promise(r => { server.closeAllConnections(); server.close(() => r()); }); },
  };

  // ---------- sync

  function syncFor(who, since) {
    const fresh = stream.filter(e => e.pos > since);
    const out = { next_batch: 's' + stream.length, rooms: { join: {}, invite: {}, leave: {} }, to_device: { events: [] }, device_lists: { changed: [], left: [] },
      device_one_time_keys_count: { signed_curve25519: users.get(who.userId).devices.get(who.deviceId)?.otks.size ?? 0 }, device_unused_fallback_key_types: [] };
    const dev = users.get(who.userId).devices.get(who.deviceId);
    if (dev?.fallback.size) out.device_unused_fallback_key_types = ['signed_curve25519'];
    if (since === 0) {
      // The first sync: every room with its whole state and its recent messages, and waiting invitations.
      for (const [roomId, room] of rooms) {
        const m = membership(room, who.userId);
        if (m === 'join') out.rooms.join[roomId] = { state: { events: [...room.state.values()] }, timeline: { events: room.timeline.filter(e => e.state_key === undefined).slice(-10) }, ephemeral: { events: [] } };
        if (m === 'invite') out.rooms.invite[roomId] = { invite_state: { events: [...room.state.values()].filter(e => e.type !== 'm.room.member' || e.state_key === who.userId) } };
      }
    }
    let any = since === 0;
    for (const e of fresh) {
      if (e.kind === 'todevice' && e.userId === who.userId && e.deviceId === who.deviceId) { out.to_device.events.push(e.ev); any = true; }
      if (e.kind === 'devices' && e.userId !== who.userId) { if (!out.device_lists.changed.includes(e.userId)) out.device_lists.changed.push(e.userId); any = true; }
      if (e.kind === 'typing' && since !== 0 && membership(rooms.get(e.roomId), who.userId) === 'join') {
        (out.rooms.join[e.roomId] ??= { state: { events: [] }, timeline: { events: [] }, ephemeral: { events: [] } }).ephemeral.events.push({ type: 'm.typing', content: { user_ids: [...rooms.get(e.roomId).typing] } });
        any = true;
      }
      if (e.kind !== 'event' || since === 0) continue;
      const room = rooms.get(e.roomId), m = membership(room, who.userId);
      const aboutMe = e.ev.type === 'm.room.member' && e.ev.state_key === who.userId;
      if (aboutMe && e.ev.content.membership === 'invite' && m === 'invite') {
        out.rooms.invite[e.roomId] = { invite_state: { events: [...room.state.values()].filter(x => x.type !== 'm.room.member' || x.state_key === who.userId) } }; any = true;
      } else if (aboutMe && e.ev.content.membership === 'join') {
        // Newly joined: the whole state comes with it, as a real server sends it.
        out.rooms.join[e.roomId] = { state: { events: [...room.state.values()] }, timeline: { events: [e.ev] }, ephemeral: { events: [] } }; any = true;
      } else if (aboutMe && e.ev.content.membership === 'leave') {
        out.rooms.leave[e.roomId] = { timeline: { events: [e.ev] } }; delete out.rooms.join[e.roomId]; delete out.rooms.invite[e.roomId]; any = true;
      } else if (m === 'join') {
        (out.rooms.join[e.roomId] ??= { state: { events: [] }, timeline: { events: [] }, ephemeral: { events: [] } }).timeline.events.push(e.ev); any = true;
      }
    }
    return { out, any };
  }

  // ---------- the address

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);
    const reply = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const json = () => { try { return JSON.parse(raw.toString('utf8') || '{}'); } catch { return {}; } };
    seen.requests.push({ method: req.method, path: p, at: Date.now() });
    if (seen.requests.length > 5000) seen.requests.splice(0, 1000);

    if (slow.left > 0 && (!slow.match || p.includes(slow.match))) {
      slow.left--;
      return reply(429, { errcode: 'M_LIMIT_EXCEEDED', error: 'Too many requests', retry_after_ms: slow.ms }, { 'Retry-After': String(Math.ceil(slow.ms / 1000)) });
    }
    if (broken.left > 0 && (!broken.match || p.includes(broken.match))) { broken.left--; return reply(502, { errcode: 'M_UNKNOWN', error: 'The server is in trouble' }); }
    if (p === '/.well-known/matrix/client') return reply(404, { errcode: 'M_NOT_FOUND' });

    if (req.method === 'POST' && p === C + '/login') {
      const b = json();
      const userId = String(b.identifier?.user ?? '').startsWith('@') ? b.identifier.user : `@${b.identifier?.user}:${serverName}`;
      const u = users.get(userId);
      if (b.type !== 'm.login.password' || !u || u.password !== b.password) return reply(403, { errcode: 'M_FORBIDDEN', error: 'Invalid username or password' });
      const deviceId = b.device_id ?? id(5).toUpperCase(), token = 'tok_' + id(16);
      u.devices.set(deviceId, { token, displayName: b.initial_device_display_name ?? '', keys: null, otks: new Map(), fallback: new Map() });
      tokens.set(token, { userId, deviceId });
      seen.logins++;
      return reply(200, { user_id: userId, access_token: token, device_id: deviceId });
    }

    const who = tokens.get((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    if (!who) return reply(401, { errcode: 'M_UNKNOWN_TOKEN', error: 'Unrecognised access token' });
    const me = users.get(who.userId), dev = me.devices.get(who.deviceId);
    let m;

    if (req.method === 'GET' && p === C + '/sync') {
      const since = Number((url.searchParams.get('since') ?? 's0').slice(1)) || 0;
      const timeout = Math.min(Number(url.searchParams.get('timeout') ?? 0), o.maxPollMs ?? 30_000);
      let r = syncFor(who, since);
      if (!r.any && timeout > 0) {
        await new Promise(done => { const t = setTimeout(done, timeout); waiters.push(() => { clearTimeout(t); done(); }); req.on('close', () => { clearTimeout(t); done(); }); });
        if (!tokens.has(dev.token)) return reply(401, { errcode: 'M_UNKNOWN_TOKEN', error: 'Unrecognised access token' });
        r = syncFor(who, since);
      }
      return reply(200, r.out);
    }
    if (req.method === 'GET' && p === C + '/account/whoami') return reply(200, { user_id: who.userId, device_id: who.deviceId });
    if (req.method === 'GET' && p === C + '/joined_rooms') return reply(200, { joined_rooms: [...rooms].filter(([, r]) => membership(r, who.userId) === 'join').map(([k]) => k) });
    if (req.method === 'GET' && (m = /^\/_matrix\/client\/v3\/profile\/([^/]+)\/displayname$/.exec(p))) return users.has(m[1]) ? reply(200, { displayname: users.get(m[1]).displayName }) : reply(404, { errcode: 'M_NOT_FOUND' });
    if (req.method === 'GET' && (m = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/state$/.exec(p))) {
      const room = rooms.get(m[1]);
      if (!room || membership(room, who.userId) !== 'join') return reply(403, { errcode: 'M_FORBIDDEN', error: 'Not in that room' });
      return reply(200, [...room.state.values()]);
    }
    if (req.method === 'POST' && (m = /^\/_matrix\/client\/v3\/(?:join|rooms)\/([^/]+?)(?:\/join)?$/.exec(p)) && (p.startsWith(C + '/join/') || p.endsWith('/join'))) {
      const room = rooms.get(m[1]);
      if (!room || !['invite', 'join'].includes(membership(room, who.userId))) return reply(403, { errcode: 'M_FORBIDDEN', error: 'Not invited' });
      if (membership(room, who.userId) !== 'join') hs.join(m[1], who.userId);
      return reply(200, { room_id: m[1] });
    }
    if (req.method === 'POST' && (m = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/leave$/.exec(p))) {
      if (!rooms.has(m[1])) return reply(404, { errcode: 'M_NOT_FOUND' });
      hs.leave(m[1], who.userId);
      return reply(200, {});
    }
    if (req.method === 'PUT' && (m = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/send\/([^/]+)\/([^/]+)$/.exec(p))) {
      const room = rooms.get(m[1]);
      if (!room || membership(room, who.userId) !== 'join') return reply(403, { errcode: 'M_FORBIDDEN', error: 'Not in that room' });
      const key = dev.token + '|' + m[3];
      if (!txns.has(key)) txns.set(key, addEvent(m[1], who.userId, m[2], json()).event_id);
      return reply(200, { event_id: txns.get(key) });
    }
    if (req.method === 'PUT' && (m = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/typing\/([^/]+)$/.exec(p))) {
      const room = rooms.get(m[1]); const b = json();
      if (!room) return reply(404, { errcode: 'M_NOT_FOUND' });
      if (b.typing) room.typing.add(m[2]); else room.typing.delete(m[2]);
      seen.typing.push({ roomId: m[1], userId: m[2], typing: !!b.typing });
      push({ kind: 'typing', roomId: m[1] });
      return reply(200, {});
    }
    if (req.method === 'POST' && (m = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\/receipt\/([^/]+)\/([^/]+)$/.exec(p))) {
      seen.receipts.push({ roomId: m[1], type: m[2], eventId: m[3], userId: who.userId });
      return reply(200, {});
    }
    if (req.method === 'POST' && p === '/_matrix/media/v3/upload') {
      const mediaId = id(10);
      media.set(mediaId, { type: req.headers['content-type'] ?? '', name: url.searchParams.get('filename') ?? '', data: raw });
      return reply(200, { content_uri: `mxc://${serverName}/${mediaId}` });
    }

    // ---------- encryption: the server only stores and passes on
    if (req.method === 'POST' && p === C + '/keys/upload') {
      const b = json();
      if (b.device_keys) { dev.keys = b.device_keys; push({ kind: 'devices', userId: who.userId }); }
      for (const [k, v] of Object.entries(b.one_time_keys ?? {})) dev.otks.set(k, v);
      for (const [k, v] of Object.entries(b.fallback_keys ?? {})) { dev.fallback.clear(); dev.fallback.set(k, v); }
      return reply(200, { one_time_key_counts: { signed_curve25519: dev.otks.size } });
    }
    if (req.method === 'POST' && p === C + '/keys/query') {
      const out = { device_keys: {}, failures: {} };
      for (const userId of Object.keys(json().device_keys ?? {})) {
        const u = users.get(userId); if (!u) continue;
        out.device_keys[userId] = {};
        for (const [deviceId, d] of u.devices) if (d.keys) out.device_keys[userId][deviceId] = { ...d.keys, unsigned: { device_display_name: d.displayName } };
      }
      return reply(200, out);
    }
    if (req.method === 'POST' && p === C + '/keys/claim') {
      const out = { one_time_keys: {}, failures: {} };
      for (const [userId, devs] of Object.entries(json().one_time_keys ?? {})) for (const deviceId of Object.keys(devs)) {
        const d = users.get(userId)?.devices.get(deviceId); if (!d) continue;
        const first = d.otks.entries().next().value ?? d.fallback.entries().next().value;
        if (!first) continue;
        d.otks.delete(first[0]);
        ((out.one_time_keys[userId] ??= {})[deviceId] ??= {})[first[0]] = first[1];
        seen.claims++;
      }
      return reply(200, out);
    }
    if (req.method === 'PUT' && (m = /^\/_matrix\/client\/v3\/sendToDevice\/([^/]+)\/([^/]+)$/.exec(p))) {
      for (const [userId, devs] of Object.entries(json().messages ?? {})) for (const [deviceId, content] of Object.entries(devs)) {
        const targets = deviceId === '*' ? [...(users.get(userId)?.devices.keys() ?? [])] : [deviceId];
        for (const t of targets) { push({ kind: 'todevice', userId, deviceId: t, ev: { type: m[1], sender: who.userId, content } }); seen.toDevice++; }
      }
      return reply(200, {});
    }
    if (req.method === 'POST' && p === C + '/keys/signatures/upload') return reply(200, { failures: {} });

    return reply(404, { errcode: 'M_UNRECOGNIZED', error: 'This stand-in does not know ' + req.method + ' ' + p });
  });

  await new Promise(r => server.listen(o.port ?? 0, '127.0.0.1', r));
  hs.url = `http://127.0.0.1:${server.address().port}`;
  return hs;
}

// Run by hand: one person "sam" (password "sam-password") and one account for Atlas ("atlas", password "atlas-password").
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--port');
  const hs = await startFakeMatrix({ port: i > 0 ? Number(process.argv[i + 1]) : 0 });
  hs.addUser('sam', 'sam-password', 'Sam'); hs.addUser('atlas', 'atlas-password', 'Atlas');
  console.log('Stand-in chat server on ' + hs.url);
}
