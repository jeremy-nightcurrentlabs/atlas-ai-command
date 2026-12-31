// Jobs, pause and resume, and the owner switch, on a whole core with stand-in engine programs.
// These start and kill real processes; only the models and the graphics card are pretend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { makeRig, words, until, finished, sleep, FAKE, tmpDir } from './helpers.ts';
import { startCore } from '../src/core/core.ts';
import { freePort } from '../src/core/engines/supervisor.ts';

const ask = (text: string) => [{ role: 'user' as const, content: text }];
const usage = (rig: any, id: string) => rig.core.store.get('SELECT * FROM usage WHERE job_id = ?', id);

test('a text answer is written, and usage is recorded without the content', async () => {
  const rig = await makeRig();
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('MARKERWORD-zebra tell me a story') });
    const done = await finished(rig.core, job.id);
    assert.equal(done.result, 'ok');
    assert.equal(done.partial, words(40));
    const u = usage(rig, job.id);
    assert.equal(u.tokens_out, 40);
    assert.ok(u.tokens_in > 0);
    assert.equal(u.result, 'ok');
    assert.equal(u.place, 'on this PC');
    assert.equal(u.brain_name, 'Text 5GB');
    assert.ok(u.run_ms > 0 && u.wait_ms >= 0);
    // The checkpoint row is gone and the marker word is nowhere in the database files.
    assert.equal(rig.core.store.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
    for (const f of fs.readdirSync(rig.dir).filter(f => f.startsWith('atlas.db'))) {
      assert.equal(fs.readFileSync(rig.dir + '/' + f).includes('MARKERWORD'), false, `${f} must not hold the prompt`);
    }
    assert.equal(fs.readFileSync(rig.dir + '/logs/core.log', 'utf8').includes('MARKERWORD'), false, 'the log must not hold the prompt');
  } finally { await rig.close(); }
});

test('Pause stops a running answer, frees the card, and Resume continues it where it stopped', async () => {
  const rig = await makeRig({ delay: 25 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
    await until(() => job.partial.split(' ').length >= 8, 8000, 'some words');
    assert.equal(rig.gpu.used(), 5000);
    const rep = await rig.core.ownerSwitch.pause();
    assert.equal(rig.core.ownerSwitch.state, 'paused');
    assert.equal(job.state, 'paused');
    assert.equal(rig.gpu.used(), 0, 'graphics memory is free after Pause');
    assert.equal(rig.core.governor.snapshot().loaded.length, 0);
    assert.equal(rep.jobsPaused, 1);
    assert.equal(rep.enginesStopped, 1);
    assert.ok(rep.gpuAfter!.freeMb > rep.gpuBefore!.freeMb);
    const atPause = job.partial;
    assert.ok(atPause.length > 0 && atPause !== words(40));
    await sleep(120);
    assert.equal(job.partial, atPause, 'nothing is written while paused');
    await rig.core.ownerSwitch.resume();
    const done = await finished(rig.core, job.id);
    assert.equal(done.partial, words(40), 'one complete answer, no repeats and no gaps');
    const u = usage(rig, job.id);
    assert.equal(u.pauses, 1);
    assert.match(u.detail, /paused 1 time, continued where it stopped/);
    assert.equal(u.tokens_out, 40, 'tokens from before and after the pause are added up');
  } finally { await rig.close(); }
});

test('a paused picture is made again from the start with the same seed and gives the same picture', async () => {
  const rig = await makeRig({ delay: 30 });
  try {
    const plain = rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'a fox', seed: 1234 });
    const a = await finished(rig.core, plain.id);
    const job = rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'a fox', seed: 1234 });
    await until(() => (job.progress?.done ?? 0) >= 2, 8000, 'some steps');
    await rig.core.ownerSwitch.pause();
    assert.equal(job.state, 'paused');
    assert.equal(rig.gpu.used(), 0);
    await rig.core.ownerSwitch.resume();
    const b = await finished(rig.core, job.id);
    assert.equal(b.result, 'ok');
    assert.deepEqual(fs.readFileSync(b.pictureFile), fs.readFileSync(a.pictureFile));
    assert.match(usage(rig, job.id).detail, /restarted after pause/);
    assert.equal(usage(rig, job.id).pictures, 1);
  } finally { await rig.close(); }
});

test('Finish-then-hold lets running work finish, holds new work, then frees the card', async () => {
  const rig = await makeRig({ delay: 15 });
  try {
    const first = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('one') });
    await until(() => first.state === 'running' && first.partial.length > 0);
    await rig.core.ownerSwitch.drain();
    assert.equal(rig.core.ownerSwitch.state, 'draining');
    const second = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('two') });
    const d1 = await finished(rig.core, first.id);
    assert.equal(d1.partial, words(40), 'the running answer was allowed to finish');
    await until(() => rig.core.ownerSwitch.state === 'held');
    assert.equal(second.state, 'queued');
    assert.equal(rig.gpu.used(), 0, 'memory freed after the last job');
    assert.match(rig.core.governor.snapshot().queue[0].reason, /until the owner presses Open/);
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, second.id)).result, 'ok');
  } finally { await rig.close(); }
});

test('Stop ends running work at once and says so in the record', async () => {
  const rig = await makeRig({ delay: 25 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
    const waiting = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('later') });
    await until(() => job.partial.length > 0);
    await rig.core.ownerSwitch.stop();
    assert.equal(rig.core.ownerSwitch.state, 'held');
    assert.equal(job.state, 'stopped');
    assert.equal(usage(rig, job.id).result, 'stopped');
    assert.equal(usage(rig, job.id).detail, 'stopped by the owner');
    assert.equal(rig.gpu.used(), 0);
    assert.equal(waiting.state, 'queued', 'work that was only waiting is kept');
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, waiting.id)).result, 'ok');
  } finally { await rig.close(); }
});

test('a text answer and a picture asked for together both finish without ever overfilling the card', async () => {
  const rig = await makeRig({ delay: 10 });
  try {
    const ids = [
      rig.core.jobs.submitText({ brainId: rig.text, messages: ask('a') }).id,
      rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'p1' }).id,
      rig.core.jobs.submitText({ brainId: rig.text, messages: ask('b') }).id,
      rig.core.jobs.submitImage({ brainId: rig.pic, prompt: 'p2' }).id,
    ];
    const done = await Promise.all(ids.map(id => finished(rig.core, id, 30000)));
    assert.deepEqual(done.map(d => d.result), ['ok', 'ok', 'ok', 'ok']);
    assert.ok(rig.gpu.peakUsedMb <= 8000, `peak was ${rig.gpu.peakUsedMb} MB on an 8000 MB card`);
    assert.ok(rig.gpu.peakUsedMb <= 6000, 'the 5 GB and 6 GB models were never loaded together');
  } finally { await rig.close(); }
});

test('an engine that crashes mid-answer is noticed and the answer is finished after one retry', async () => {
  const rig = await makeRig({ delay: 25 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
    await until(() => job.partial.split(' ').length >= 5);
    process.kill(rig.sup.procs[0].pid);
    const done = await finished(rig.core, job.id);
    assert.equal(done.result, 'ok');
    assert.equal(done.partial, words(40));
    assert.match(usage(rig, job.id).detail, /retried after an engine failure/);
    assert.ok(rig.core.governor.snapshot().events.some(e => /stopped unexpectedly/.test(e.what)));
  } finally { await rig.close(); }
});

test('a pause during the hidden thinking phase restarts the answer and says so', async () => {
  const rig = await makeRig({ delay: 20, think: 30 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
    await until(() => job.thinking === true);
    await rig.core.ownerSwitch.pause();
    assert.equal(job.partial, '');
    await rig.core.ownerSwitch.resume();
    const done = await finished(rig.core, job.id, 20000);
    assert.equal(done.partial, words(40));
    assert.match(usage(rig, job.id).detail, /restarted after pause/);
  } finally { await rig.close(); }
});

test('the switch position, the queue and a paused answer survive a restart of the core', async () => {
  const dir = tmpDir('restart');
  let rig = await makeRig({ dir, delay: 25 });
  const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
  const queued = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('next') });
  await until(() => job.partial.split(' ').length >= 6);
  await rig.core.ownerSwitch.pause();
  const atPause = job.partial;
  await rig.close();

  rig = await makeRig({ dir, delay: 5 });
  try {
    assert.equal(rig.core.ownerSwitch.state, 'paused');
    assert.equal(rig.core.jobs.live.size, 2, 'both unfinished jobs came back');
    assert.equal(rig.core.jobs.get(job.id)!.partial, atPause);
    assert.equal(rig.gpu.used(), 0, 'still paused: nothing is loaded');
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, job.id)).partial, words(40));
    assert.equal((await finished(rig.core, queued.id)).result, 'ok');
  } finally { await rig.close(); }
});

test('a second core cannot use the same data folder', async () => {
  const rig = await makeRig();
  try {
    // The lock holds this process id, so pretend another live process owns it.
    await assert.rejects(startCore({ dataDir: rig.dir, port: 0, quiet: true }), /already running/, 'even from inside the same program');
    fs.writeFileSync(rig.core.paths.lock, String(process.ppid));
    await assert.rejects(startCore({ dataDir: rig.dir, port: 0, quiet: true }), /already running/);
    fs.writeFileSync(rig.core.paths.lock, String(process.pid));
  } finally { await rig.close(); }
});

test('an external Ollama-style server is used as a brain, paused and continued, and never stopped by Atlas', async () => {
  const port = await freePort();
  const srv = spawn(process.execPath, [FAKE('ollama'), '--port', String(port), '--delay', '25'], { stdio: 'ignore' });
  const rig = await makeRig();
  try {
    await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/tags`)).ok; } catch { return false; } });
    const b = rig.core.brains.add({ name: 'Ollama tiny', kind: 'ollama', config: { url: `http://127.0.0.1:${port}`, model: 'tiny:latest', sizeBytes: 1000 * 1048576, politeUnload: true } });
    assert.equal(rig.core.brains.view(b).where, 'on this PC');
    const job = rig.core.jobs.submitText({ brainId: b.row.id, messages: ask('go') });
    await until(() => job.partial.split(' ').length >= 5);
    await rig.core.ownerSwitch.pause();
    assert.equal(job.state, 'paused');
    assert.equal(srv.exitCode, null, 'the external server is still running');
    const un = await (await fetch(`http://127.0.0.1:${port}/unloads`)).json() as any;
    assert.equal(un.unloads, 1, 'it was asked, politely, to unload (because that was allowed for this brain)');
    await rig.core.ownerSwitch.resume();
    const done = await finished(rig.core, job.id);
    assert.equal(done.partial, words(30));
    const u = usage(rig, job.id);
    assert.equal(u.tokens_out, 30);
    assert.equal(u.brain_name, 'Ollama tiny');
  } finally { await rig.close(); srv.kill(); }
});

test('the local address needs the sign-in token and answers this machine only', async () => {
  const rig = await makeRig();
  try {
    const url = rig.core.url;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(url + '/api/state')).status, 401);
    assert.equal((await fetch(url + '/api/state', { headers: { Authorization: 'Bearer wrong' } })).status, 401);
    const auth = { Authorization: 'Bearer ' + rig.core.token };
    const ok = await fetch(url + '/api/state', { headers: auth });
    assert.equal(ok.status, 200);
    const st = await ok.json() as any;
    assert.equal(st.switch.state, 'open');
    assert.equal(st.brains.length, 3);
    const foreign = await new Promise<number>(res => http.get(url + '/api/state', { headers: { ...auth, Host: 'evil.example' } }, r => { r.resume(); res(r.statusCode!); }));
    assert.equal(foreign, 403, 'a request that names another host is refused');
    assert.equal((await fetch(url + '/api/switch', { method: 'POST', headers: { ...auth, Origin: 'https://evil.example' }, body: '{"action":"pause"}' })).status, 403);
    assert.equal(rig.core.ownerSwitch.state, 'open');
    // A page on another port of this same machine is another site too.
    assert.equal((await fetch(url + '/api/switch', { method: 'POST', headers: { ...auth, Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: '{"action":"pause"}' })).status, 403);
    // A plain form post (which a browser sends without asking first) is refused.
    assert.equal((await fetch(url + '/api/switch', { method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain' }, body: '{"action":"pause"}' })).status, 415);
    assert.equal(rig.core.ownerSwitch.state, 'open');
    // Settings that would run another program cannot be set through the web address.
    const bad = await fetch(url + '/api/brains', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', kind: 'builtin-text', config: { engineCmd: ['calc.exe'], extraArgs: ['--host', '0.0.0.0'] } }) });
    assert.equal(bad.status, 400);
    assert.match((await bad.json() as any).error, /cannot be set from here: engineCmd, extraArgs/);
    assert.equal((await fetch(url + '/')).status, 401, 'the screens also need the token');
    const signIn = await fetch(url + '/?token=' + rig.core.token, { redirect: 'manual' });
    assert.equal(signIn.status, 302);
    assert.match(signIn.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Strict/);
  } finally { await rig.close(); }
});

test('usage is reported per user, per brain and per rig, and every settings change is logged', async () => {
  const rig = await makeRig({ delay: 2, words: 5 });
  try {
    rig.core.store.run("INSERT INTO users (id, name, role, priority) VALUES ('kid', 'Kid', 'member', 3)");
    const ids = [
      rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('a') }).id,
      rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('b'), userId: 'kid' }).id,
      rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('c'), userId: 'kid' }).id,
    ];
    await Promise.all(ids.map(id => finished(rig.core, id)));
    const auth = { Authorization: 'Bearer ' + rig.core.token };
    const get = async (p: string) => (await fetch(rig.core.url + p, { headers: auth })).json() as Promise<any>;
    const byUser = await get('/api/usage?by=user&days=1');
    assert.deepEqual(byUser.totals.map((t: any) => [t.key, t.jobs, t.tokensOut]), [['Kid', 2, 10], ['Owner', 1, 5]]);
    assert.equal((await get('/api/usage?by=brain')).totals[0].key, 'Text 1GB');
    assert.equal((await get('/api/usage?by=rig')).totals.length, 1);
    const act = await get('/api/activity');
    assert.equal(act.length, 3);
    assert.deepEqual(Object.keys(act[0]).filter(k => /prompt|content|text|message/i.test(k)), [], 'no content fields in the activity list');
    await fetch(rig.core.url + '/api/settings', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ idleUnloadMs: 60000 }) });
    const changes = await get('/api/changes');
    assert.ok(changes.some((c: any) => c.what === 'setting governor.idleUnloadMs' && c.after === '60000'));
    assert.ok(changes.some((c: any) => /^brain added: Text 5GB/.test(c.what)));
  } finally { await rig.close(); }
});

test('engines left running by a core that died are stopped at the next start', async () => {
  const dir = tmpDir('orphan');
  const { ProcessSupervisor } = await import('../src/core/engines/supervisor.ts');
  const file = dir + '/engines-running.json';
  const sup = new ProcessSupervisor(file);
  const proc = await sup.start({ label: 'left over', cmd: process.execPath, args: [FAKE('llama'), '--port', '{port}'], healthPath: '/health' });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[0].pid, proc.pid);
  // Pretend the core died here: a new supervisor finds the note and clears up.
  const next = new ProcessSupervisor(file);
  const cleared = next.cleanupOrphans();
  if (cleared !== 1) await proc.stop();          // never leave the stand-in running if the check below fails
  assert.equal(cleared, 1);
  await until(() => !proc.alive, 5000, 'the leftover engine to stop');
  assert.equal(fs.existsSync(file) && fs.readFileSync(file, 'utf8') !== '[]', false);
  // A process id that now belongs to some other program is left alone.
  fs.writeFileSync(file, JSON.stringify([{ pid: process.pid, name: 'llama-server.exe' }]));
  assert.equal(new ProcessSupervisor(file).cleanupOrphans(), 0);
});

test('an engine program that cannot be started fails the job plainly and nothing hangs', async () => {
  const rig = await makeRig();
  try {
    const b = rig.core.brains.add({ name: 'Broken', kind: 'builtin-text', config: { engineCmd: [rig.dir + '/no-such-program', '--port', '{port}', '--vram', '1000'], vramEstimateMb: 1000 } });
    const job = rig.core.jobs.submitText({ brainId: b.row.id, messages: ask('go') });
    const done = await finished(rig.core, job.id, 10000);
    assert.equal(done.result, 'failed');
    assert.match(done.detail, /could not be started/);
    await rig.core.ownerSwitch.pause();            // must return, not hang
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('ok') }).id)).result, 'ok');
  } finally { await rig.close(); }
});

test('Pause pressed while a model is still loading keeps the job, which runs after Resume', async () => {
  const rig = await makeRig();
  try {
    const b = rig.core.brains.add({ name: 'Slow loader', kind: 'builtin-text', config: { engineCmd: [process.execPath, FAKE('llama'), '--port', '{port}', '--vram', '1000', '--load', '1500', '--words', '5', '--delay', '5'], vramEstimateMb: 1000 } });
    const job = rig.core.jobs.submitText({ brainId: b.row.id, messages: ask('go') });
    await until(() => rig.core.governor.snapshot().loaded.some(l => l.state === 'loading'));
    await sleep(300);
    await rig.core.ownerSwitch.pause();
    assert.equal(rig.gpu.used(), 0);
    assert.equal(job.state, 'queued', 'the job is still waiting, not failed');
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, job.id)).partial, words(5));
  } finally { await rig.close(); }
});

test('Stop also ends work that was paused earlier; the switch does not hang if an engine dies while it is pressed', async () => {
  const rig = await makeRig({ delay: 25 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
    await until(() => job.partial.length > 0);
    await rig.core.ownerSwitch.pause();
    const rep = await rig.core.ownerSwitch.stop();
    assert.equal(job.state, 'stopped');
    assert.equal(rep.jobsStopped, 1);
    await rig.core.ownerSwitch.resume();
    await sleep(200);
    assert.equal(rig.gpu.used(), 0, 'the stopped job did not come back');
    // An engine killed, then Pause pressed inside the retry wait.
    const j2 = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('again') });
    await until(() => j2.partial.split(' ').length >= 4);
    process.kill(rig.sup.procs[0].pid);
    await until(() => j2.state === 'queued', 3000, 'the job to go back in line');
    await rig.core.ownerSwitch.pause();
    await rig.core.ownerSwitch.resume();
    assert.equal((await finished(rig.core, j2.id)).partial, words(40));
  } finally { await rig.close(); }
});

test('a job whose brain was removed while it was paused is recorded as failed after a restart, not lost', async () => {
  const dir = tmpDir('lost');
  let rig = await makeRig({ dir, delay: 25 });
  const job = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('go') });
  await until(() => job.partial.length > 0);
  await rig.core.ownerSwitch.pause();
  rig.core.brains.remove(rig.text);
  await rig.close();
  rig = await makeRig({ dir });
  try {
    const u = usage(rig, job.id);
    assert.equal(u?.result, 'failed');
    assert.match(u.detail, /brain was removed/);
    assert.equal(rig.core.store.get('SELECT COUNT(*) AS n FROM jobs').n, 0);
  } finally { await rig.close(); }
});

test('stopping one job works while it is being paused and while it waits to retry; a finished request leaves the disk at once', async () => {
  const rig = await makeRig({ delay: 25, words: 60 });
  try {
    const long = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('long one') });
    const marked = rig.core.jobs.submitText({ brainId: rig.text2, messages: ask('SECRETMARK'), maxTokens: 3 });
    await finished(rig.core, marked.id, 20000);
    assert.equal(long.result, undefined, 'another job is still unfinished');
    for (const f of fs.readdirSync(rig.dir).filter(f => f.startsWith('atlas.db'))) assert.equal(fs.readFileSync(rig.dir + '/' + f).includes('SECRETMARK'), false, f + ' still holds a finished request');
    await finished(rig.core, long.id, 20000);
    // Stop asked for at the very moment Pause is stopping the job.
    const a = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('a') });
    await until(() => a.partial.length > 0);
    a.ac!.signal.addEventListener('abort', () => { rig.core.jobs.stopJob(a.id); });
    await rig.core.ownerSwitch.pause();
    assert.equal(a.state, 'stopped');
    await rig.core.ownerSwitch.resume();
    // Stop asked for while the job waits to try again after its engine died.
    const b = rig.core.jobs.submitText({ brainId: rig.text, messages: ask('b') });
    await until(() => b.partial.split(' ').length >= 4);
    process.kill(rig.sup.procs[0].pid);
    await until(() => b.state === 'queued' && !b.ticketLive, 3000, 'the retry wait');
    assert.equal(await rig.core.jobs.stopJob(b.id), true);
    await sleep(600);
    assert.equal(b.state, 'stopped');
    assert.equal(rig.core.store.get('SELECT COUNT(*) AS n FROM usage WHERE job_id = ?', b.id).n, 1);
  } finally { await rig.close(); }
});

test('the queue can be cleared, and one waiting request stopped, also while Atlas is on hold; running work and newer requests stay', async () => {
  const r = await makeRig({ words: 400 });
  const post = async (p: string, body: any = {}) => (await fetch(r.core.url + p, { method: 'POST', headers: { Authorization: `Bearer ${r.core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
  const add = (brainId: string) => r.core.jobs.submitText({ brainId, messages: ask('go') }).id;
  const inLine = () => r.core.governor.snapshot().queue.map(q => q.id);
  try {
    const runs = add(r.text); await until(() => r.core.jobs.get(runs)?.state === 'running');
    const a = add(r.text), b = add(r.text), seen = [runs, a, b], later = add(r.text);
    assert.deepEqual(await post('/api/queue/clear', { ids: seen }), { removed: 2 });
    assert.deepEqual(inLine(), [later]); assert.equal(r.core.jobs.get(runs)?.state, 'running');
    await post('/api/switch', { action: 'stop' }); assert.equal(r.core.ownerSwitch.state, 'held');
    const c = add(r.text2); assert.equal(inLine().length, 2);
    assert.deepEqual(await post(`/api/jobs/${later}/stop`), { stopped: true }); assert.deepEqual(inLine(), [c]);
    assert.deepEqual(await post('/api/queue/clear', { ids: [c] }), { removed: 1 }); assert.deepEqual(inLine(), []);
    assert.equal(r.core.store.all('SELECT id FROM jobs').length, 0, 'nothing comes back after a restart');
  } finally { await r.close(); }
});
