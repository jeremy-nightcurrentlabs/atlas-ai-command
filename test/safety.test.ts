// Safety: where work may be sent, the PIN, sign-in, retention, and the checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { makeRig, finished, tmpDir } from './helpers.ts';
import { reachOfAddress, reachOfUrl } from '../src/core/safety.ts';

const J = { 'Content-Type': 'application/json' };
const api = (rig: any, token = rig.core.token) => async (p: string, body?: unknown, method?: string, ticket?: string) => {
  const r = await fetch(rig.core.url + p, { method: method ?? (body === undefined ? 'GET' : 'POST'), headers: { Authorization: 'Bearer ' + token, ...J, ...(ticket ? { 'X-Atlas-Unlock': ticket } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) as any, headers: r.headers };
};

test('an address is placed correctly: this PC, the home network, or the internet', async () => {
  for (const a of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.equal(reachOfAddress(a), 'pc', a);
  for (const a of ['10.0.0.5', '172.16.0.1', '172.31.255.255', '192.168.1.20', '169.254.1.1', '100.100.1.1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.2']) assert.equal(reachOfAddress(a), 'home', a);
  for (const a of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '100.128.0.1', '2001:4860:4860::8888', 'not-an-address']) assert.equal(reachOfAddress(a), 'internet', a);
  assert.equal(await reachOfUrl('http://localhost:11434'), 'pc');
  assert.equal(await reachOfUrl('http://[::1]:8080/v1'), 'pc');
  // A name that leads to several places counts as the furthest one, so a name cannot hide an outside address behind a local one.
  assert.equal(await reachOfUrl('http://mixed.example', async () => ['127.0.0.1', '93.184.216.34']), 'internet');
  assert.equal(await reachOfUrl('http://nas.example', async () => ['192.168.1.9']), 'home');
  await assert.rejects(reachOfUrl('file:///etc/passwd'), /not a web address/);
  await assert.rejects(reachOfUrl('http://nowhere.example', async () => { throw new Error('ENOTFOUND'); }), /could not be found/);
});

test('work stays on this PC unless the owner allows more, and a tighter setting stops a brain already added', async () => {
  const rig = await makeRig();
  const call = api(rig);
  try {
    assert.equal((await call('/api/safety')).body.settings.reach, 'pc', 'the safest choice is the starting choice');
    const far = { name: 'Friend', kind: 'ollama', config: { url: 'http://192.168.250.250:9', model: 'm' } };
    const no = await call('/api/brains', far);
    assert.equal(no.status, 403);
    assert.match(no.body.error, /another computer on your network.*in Settings/);
    assert.equal((await call('/api/brains', { name: 'Cloud', kind: 'openai', config: { url: 'https://8.8.8.8/v1', model: 'm' } })).status, 403);
    assert.equal((await call('/api/discover/openai?url=' + encodeURIComponent('http://10.1.2.3:1234/v1'))).status, 403, 'looking for models elsewhere is refused too');
    assert.equal((await call('/api/safety', { reach: 'home' })).status, 200);
    const yes = await call('/api/brains', far);
    assert.equal(yes.status, 200);
    assert.equal((await call('/api/brains', { name: 'Cloud', kind: 'openai', config: { url: 'https://8.8.8.8/v1', model: 'm' } })).status, 403, 'home does not include the internet');
    // Tighten again: the brain is still listed, but nothing is sent to it.
    await call('/api/safety', { reach: 'pc' });
    const view = (await call('/api/safety')).body;
    assert.equal(view.overall, 'attention');
    assert.equal(view.brains.find((b: any) => b.name === 'Friend').allowed, false);
    const job = rig.core.jobs.submitText({ brainId: yes.body.id, messages: [{ role: 'user', content: 'hello' }] });
    const done = await finished(rig.core, job.id);
    assert.equal(done.result, 'failed');
    assert.match(done.detail, /not on this PC.*Nothing was sent/);
    assert.equal((await call('/api/safety', { reach: 'everywhere' })).status, 400);
  } finally { await rig.close(); }
});

test('a brain server that tries to pass the request on to another address is not followed', async () => {
  const rig = await makeRig();
  const hop = http.createServer((_q, s) => { s.writeHead(302, { Location: 'http://127.0.0.1:9/elsewhere' }); s.end(); });
  await new Promise<void>(r => hop.listen(0, '127.0.0.1', r));
  try {
    const r = await api(rig)('/api/discover/openai?url=' + encodeURIComponent(`http://127.0.0.1:${(hop.address() as any).port}/v1`));
    assert.equal(r.status, 400);
  } finally { hop.close(); await rig.close(); }
});

test('with a PIN set, nothing can be changed without it, but the owner switch always works', async () => {
  const rig = await makeRig();
  const call = api(rig);
  try {
    assert.equal((await call('/api/safety/pin', { pin: '1234' })).status, 400, 'an easy PIN is refused');
    assert.equal((await call('/api/safety/pin', { pin: '777777' })).status, 400);
    assert.equal((await call('/api/safety/pin', { pin: '12' })).status, 400);
    for (const easy of ['4321', '1212', '2580', '7890', 'atlas']) assert.equal((await call('/api/safety/pin', { pin: easy })).status, 400, easy + ' is too easy');
    assert.equal((await call('/api/safety/pin', { pin: '4071' })).status, 200);
    assert.equal((await call('/api/state')).body.safety.pinSet, true);
    // The PIN itself is stored nowhere readable.
    const dump = JSON.stringify(rig.core.store.all('SELECT * FROM settings')) + JSON.stringify(rig.core.store.all('SELECT * FROM change_log'));
    assert.ok(!dump.includes('4071'));
    assert.ok(!JSON.stringify((await call('/api/state')).body).includes('salt'));
    assert.match(dump, /PIN for changes turned on/);

    await call('/api/safety/lock', {});
    const brain = { name: 'B', kind: 'ollama', config: { url: 'http://127.0.0.1:9', model: 'm' } };
    for (const [p, b, m] of [['/api/brains', brain, 'POST'], ['/api/brains/' + rig.text, { name: 'x' }, 'PATCH'], ['/api/brains/' + rig.text, undefined, 'DELETE'], ['/api/settings', { marginMb: 1 }, 'POST'],
      ['/api/safety', { reach: 'internet' }, 'POST'], ['/api/safety/new-key', {}, 'POST'], ['/api/safety/delete-pictures', {}, 'POST'], ['/api/safety/delete-records', {}, 'POST']] as const) {
      const r = await call(p, b, m);
      assert.equal(r.status, 423, `${m} ${p} needs the PIN`);
    }
    assert.equal(rig.core.brains.list().length, 3);
    assert.equal((await call('/api/switch', { action: 'pause' })).status, 200, 'pausing never needs the PIN');
    assert.equal((await call('/api/switch', { action: 'resume' })).status, 200);
    assert.equal((await call('/api/safety/pin', { pin: '9753' })).status, 403, 'changing the PIN needs the old one');
    assert.equal((await call('/api/safety/pin', { remove: true, current: 'nope' })).status, 403);

    const opened = await call('/api/safety/unlock', { pin: '4071' });
    assert.equal(opened.status, 200);
    assert.equal((await call('/api/brains', brain)).status, 423, 'the PIN unlocks the screen that entered it, not every screen');
    assert.equal((await call('/api/brains', brain, 'POST', opened.body.ticket)).status, 200);
    assert.equal((await call('/api/safety', undefined, 'GET', opened.body.ticket)).body.settings.locked, false);
    assert.equal((await call('/api/safety')).body.settings.locked, true);
    await call('/api/safety/lock', {});
    assert.equal((await call('/api/brains/' + rig.text2, { name: 'y' }, 'PATCH', opened.body.ticket)).status, 423, 'Lock now ends every unlocked screen');
    // Guessing is slowed down. (A right PIN sets the count of wrong tries back to none.)
    for (let i = 0; i < 4; i++) assert.equal((await call('/api/safety/unlock', { pin: '0000' })).status, 403);
    assert.equal((await call('/api/safety/unlock', { pin: '0001' })).status, 403);
    const slowed = await call('/api/safety/unlock', { pin: '4071' });
    assert.equal(slowed.status, 429, 'even the right PIN has to wait after five wrong tries');
    assert.match(slowed.body.error, /Wait \d+ seconds/);
    // Closing and opening Atlas does not give fresh tries.
    const dir = rig.dir;
    await rig.close();
    const again = await makeRig({ dir });
    try { assert.equal((await api(again)('/api/safety/unlock', { pin: '4071' })).status, 429); } finally { await again.close(); }
  } finally { await rig.close(); }
});

test('a forgotten PIN is removed by putting a file named reset-pin in the data folder', async () => {
  const dir = tmpDir('pin');
  let rig = await makeRig({ dir });
  try { rig.core.safety.setPin('4071'); } finally { await rig.close(); }
  fs.writeFileSync(path.join(dir, 'reset-pin.txt'), '');
  rig = await makeRig({ dir });
  try {
    assert.equal(rig.core.safety.pinSet(), false);
    assert.ok(!fs.existsSync(path.join(dir, 'reset-pin.txt')));
    assert.match(JSON.stringify(rig.core.store.all('SELECT what FROM change_log')), /PIN removed with the reset file/);
  } finally { await rig.close(); }
});

test('a new sign-in key shuts out the old one, and a browser code works once', async () => {
  const rig = await makeRig();
  try {
    const old = rig.core.token;
    const made = await fetch(rig.core.url + '/api/safety/new-key', { method: 'POST', headers: { Authorization: 'Bearer ' + old } });
    assert.equal(made.status, 200);
    assert.match(made.headers.get('set-cookie') ?? '', /^atlas=.+HttpOnly; SameSite=Strict/);
    assert.ok(!(made.headers.get('set-cookie') ?? '').includes(rig.core.token), 'a browser never holds the sign-in key itself');
    assert.notEqual(rig.core.token, old);
    assert.equal(fs.readFileSync(rig.core.paths.token, 'utf8'), rig.core.token);
    assert.equal((await api(rig, old)('/api/state')).status, 401);
    let call = api(rig);
    assert.equal((await call('/api/state')).status, 200);

    const { code } = (await call('/api/safety/browser-code', {})).body;
    const first = await fetch(`${rig.core.url}/?code=${code}`, { redirect: 'manual' });
    assert.equal(first.status, 302);
    assert.match(first.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.equal((await fetch(`${rig.core.url}/?code=${code}`, { redirect: 'manual' })).status, 401, 'the same code does not work twice');
    // The browser's session works; it ends when a new key is made, and so does an open stream of updates.
    const session = (first.headers.get('set-cookie') ?? '').split(';')[0];
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Cookie: session } })).status, 200);
    const stream = await fetch(rig.core.url + '/api/events', { headers: { Cookie: session } });
    const reader = stream.body!.getReader();
    await reader.read();
    await call('/api/safety/new-key', {});
    call = api(rig);
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Cookie: session } })).status, 401);
    let ended = false;
    for (let i = 0; i < 20 && !ended; i++) ended = (await reader.read()).done;
    assert.ok(ended, 'the old stream was closed');
    // Wrong guesses are slow, and they never shut out the right key.
    const t0 = Date.now();
    for (let i = 0; i < 3; i++) assert.equal((await fetch(`${rig.core.url}/?token=guess${i}`, { redirect: 'manual' })).status, 401);
    assert.ok(Date.now() - t0 >= 800);
    assert.equal((await fetch(`${rig.core.url}/?token=${rig.core.token}`, { redirect: 'manual' })).status, 302);
  } finally { await rig.close(); }
});

test('pictures are kept only as long as chosen; pictures and records can be deleted; answers carry protective headers', async () => {
  const rig = await makeRig({ delay: 2, words: 5 });
  const call = api(rig);
  try {
    const dir = path.join(rig.core.paths.spaces, 'dashboard', 'pictures');
    const oldPic = path.join(dir, 'old.png'), newPic = path.join(dir, 'new.png');
    fs.writeFileSync(oldPic, 'x'); fs.writeFileSync(newPic, 'x');
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
    fs.utimesSync(oldPic, threeDaysAgo, threeDaysAgo);
    assert.equal((await call('/api/safety', { keepPicturesDays: 2 })).status, 400);
    assert.equal((await call('/api/safety', { keepPicturesDays: 1 })).status, 200);
    assert.ok(!fs.existsSync(oldPic) && fs.existsSync(newPic));
    assert.equal((await call('/api/safety/delete-pictures', {})).body.deleted, 1);
    assert.equal(fs.readdirSync(dir).length, 0);

    await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: [{ role: 'user', content: 'hi' }] }).id);
    assert.equal((await call('/api/safety')).body.records, 1);
    const [one] = rig.core.store.all('SELECT * FROM usage'), old = (id: string, at: number) => { const r = { ...one, job_id: id, at }; rig.core.store.run(`INSERT INTO usage (${Object.keys(r).join()}) VALUES (${Object.keys(r).map(() => '?').join()})`, ...Object.values(r)); }, H = 3_600_000;
    old('a', Date.now() - 2 * H); old('b', Date.now() - 48 * H); old('c', Date.now() - 31 * 24 * H);
    const ids = () => rig.core.store.all('SELECT job_id FROM usage ORDER BY at').map(r => r.job_id);
    assert.equal((await call('/api/safety/delete-records', { which: 'week' })).status, 400); assert.equal(ids().length, 4);
    assert.equal((await call('/api/safety/delete-records', { which: 'old' })).body.deleted, 1); assert.deepEqual(ids(), ['b', 'a', one.job_id]);
    assert.equal((await call('/api/safety/delete-records', { which: 'hour' })).body.deleted, 1); assert.deepEqual(ids(), ['b', 'a']);
    assert.equal((await call('/api/safety/delete-records', { which: 'day' })).body.deleted, 1); assert.deepEqual(ids(), ['b']);
    assert.equal((await call('/api/safety/delete-records', {})).body.deleted, 1);
    assert.equal((await call('/api/activity')).body.length, 0);
    assert.match(JSON.stringify((await call('/api/safety')).body.changes), /all activity records deleted/);

    const st = await call('/api/state');
    assert.equal(st.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(st.headers.get('cache-control'), 'no-store');
    assert.equal(st.headers.get('x-frame-options'), 'DENY');
    const page = await fetch(rig.core.url + '/', { headers: { Authorization: 'Bearer ' + rig.core.token } });
    const csp = page.headers.get('content-security-policy') ?? '';
    for (const part of ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(csp.includes(part), part);
    assert.ok(!/script-src[^;]*unsafe/.test(csp) && !csp.includes('http'), 'no outside address and no loose script rule');
  } finally { await rig.close(); }
});

test('the safety check reports good by default, and notices an engine file that was changed', async () => {
  const rig = await makeRig();
  const call = api(rig);
  try {
    const v = (await call('/api/safety')).body;
    const by = Object.fromEntries(v.checks.map((c: any) => [c.id, c.state]));
    assert.equal(by.local, 'good'); assert.equal(by.key, 'good'); assert.equal(by.content, 'good'); assert.equal(by.reach, 'good'); assert.equal(by.pin, 'info');
    for (const c of v.checks) assert.ok(c.title && c.detail && !/[\u2014]/.test(c.title + c.detail), 'plain words, no long dashes');

    const eng = path.join(rig.core.paths.engines, 'llama-test-cpu');
    fs.mkdirSync(path.join(eng, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(eng, 'bin', 'engine.exe'), 'genuine');
    fs.writeFileSync(path.join(eng, '.installed'), '{}');
    assert.equal((await call('/api/safety/check-engines', {})).body.ok, true, 'the first check makes the record');
    assert.equal((await call('/api/safety/check-engines', {})).body.ok, true);
    fs.writeFileSync(path.join(eng, 'bin', 'engine.exe'), 'tampered');
    fs.writeFileSync(path.join(eng, 'bin', 'extra.dll'), 'planted');
    const bad = (await call('/api/safety/check-engines', {})).body;
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.changed.sort(), ['llama-test-cpu/bin/engine.exe', 'llama-test-cpu/bin/extra.dll (added)']);
    const after = (await call('/api/safety')).body;
    assert.equal(after.overall, 'attention');
    assert.equal(after.checks.find((c: any) => c.id === 'engines').state, 'attention');
  } finally { await rig.close(); }
});

test('an empty or damaged sign-in key file never means that no key is needed', async () => {
  const dir = tmpDir('key');
  fs.writeFileSync(path.join(dir, 'token'), '');
  const rig = await makeRig({ dir });
  try {
    assert.match(rig.core.token, /^[A-Za-z0-9_-]{32,}$/);
    assert.equal((await fetch(rig.core.url + '/api/state')).status, 401);
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Cookie: 'atlas=' } })).status, 401);
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { Authorization: 'Bearer ' } })).status, 401);
    assert.equal((await fetch(rig.core.url + '/api/safety/pin', { method: 'POST', headers: J, body: '{"pin":"4071"}' })).status, 401);
  } finally { await rig.close(); }
});

test('brain settings are checked value by value; a page on another port cannot read or use anything', async () => {
  const rig = await makeRig();
  const call = api(rig);
  try {
    const add = (config: any, kind = 'openai') => call('/api/brains', { name: 'x', kind, config });
    assert.equal((await add({ url: ['http://93.184.216.34:9/v1'], model: 'm' })).status, 400, 'an address that is not text');
    assert.equal((await add({ url: 'http://127.0.0.1:9/v1', model: 'm', place: 'this-pc' })).status, 400, 'a brain cannot label itself as being on this PC');
    assert.equal((await add({ url: 'http://127.0.0.1:9/v1', model: 'm', vramEstimateMb: -999999 })).status, 400);
    assert.equal((await add({ url: 'http://127.0.0.1:9/v1', model: 'm', ctx: '8192' })).status, 400);
    assert.equal((await add({ modelPath: '\\\\evil-host\\share\\model.gguf' }, 'builtin-text')).status, 400, 'a network share is not a model file');
    assert.equal((await add({ modelPath: path.join(rig.dir, 'token') }, 'builtin-text')).status, 400, 'only model files');
    const junk = path.join(rig.dir, 'junk.gguf');
    fs.writeFileSync(junk, 'not really a model, just a file with the right ending');
    const refused = await add({ modelPath: junk }, 'builtin-text');
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /not a model file Atlas can read/);
    assert.equal((await call('/api/model-info?path=' + encodeURIComponent(junk))).status, 400);
    assert.equal(rig.core.brains.list().length, 3);
    const auth = { Authorization: 'Bearer ' + rig.core.token };
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { ...auth, Origin: 'http://127.0.0.1:8188' } })).status, 403, 'reading from another port is refused too');
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { ...auth, 'Sec-Fetch-Site': 'same-site' } })).status, 403);
    assert.equal((await fetch(rig.core.url + '/api/state', { headers: { ...auth, 'Sec-Fetch-Site': 'same-origin' } })).status, 200);
    // The desktop app can check that the core knows the key, without either side sending it.
    const crypto = await import('node:crypto');
    const hello = await (await fetch(rig.core.url + '/api/hello?nonce=abcdefghijklmnop1234')).json() as any;
    assert.equal(hello.proof, crypto.createHmac('sha256', rig.core.token).update('abcdefghijklmnop1234').digest('hex'));
    // A picture request with absurd numbers falls back to sensible ones.
    const job = rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'p', width: 999999 as any, height: 'big' as any, steps: -4, seed: 1.5 as any });
    const img = (rig.core.jobs as any).live.get(job.id).image;
    assert.ok(img.width === 1024 && img.height === 1024 && img.steps === 8 && Number.isInteger(img.seed));
    await rig.core.jobs.stopJob(job.id);
  } finally { await rig.close(); }
});

test('other people get the brains on the owner\'s computer; an online brain on the owner\'s account only if shared on purpose; and the owner can stop taking their requests', async () => {
  const rig = await makeRig();
  const call = api(rig);
  try {
    rig.core.store.run('INSERT INTO users (id, name, role, priority) VALUES (?,?,?,?)', 'guest', 'Guest', 'member', 5);
    await call('/api/safety', { reach: 'internet' });
    const cloud = (await call('/api/brains', { name: 'Online service', kind: 'openai', config: { url: 'https://8.8.8.8/v1', model: 'm' } })).body;
    const ask = (userId: string | undefined, brainId: string) => call('/api/chat', { brainId, userId, messages: [{ role: 'user', content: 'hello' }] });
    const no = await ask('guest', cloud.id);
    assert.equal(no.status, 403); assert.match(no.body.error, /not shared with other people/);
    assert.equal((await ask(undefined, cloud.id)).status, 200, 'the owner may use their own online brain');
    assert.equal((await ask('guest', rig.text2)).status, 200, 'a brain on the owner\'s computer is open to people the owner let in');
    // Sharing is a choice per brain, off until made.
    assert.equal((await call('/api/brains/' + cloud.id, { config: { shareWithOthers: 'yes' } }, 'PATCH')).status, 400);
    assert.equal((await call('/api/brains/' + cloud.id, { config: { url: 'https://8.8.8.8/v1', model: 'm', shareWithOthers: true } }, 'PATCH')).status, 200);
    assert.equal((await ask('guest', cloud.id)).status, 200);
    // The owner stops taking requests from others: theirs are refused, the owner's own still run.
    assert.equal((await call('/api/settings', { othersAllowed: false })).status, 200);
    assert.equal((await call('/api/state')).body.othersAllowed, false);
    const closed = await ask('guest', rig.text2);
    assert.equal(closed.status, 403); assert.match(closed.body.error, /not taking requests from other people/);
    assert.equal((await ask(undefined, rig.text2)).status, 200);
    assert.equal((await call('/api/settings', { othersAllowed: 'no' })).status, 400);
  } finally { await rig.close(); }
});
