// The speed under the chat: tokens a second while an answer is being written.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { Pace, pieces } from '../src/core/pace.ts';
import { FAKE, finished, makeRig, until } from './helpers.ts';
import { spawn } from 'node:child_process';
import { freePort } from '../src/core/engines/supervisor.ts';

/** A meter on a clock that only moves when told to. */
const meter = () => { let t = 0; const p = new Pace(() => t); return { p, wait: (ms: number) => { t += ms; }, write(tokens: number, every: number, from = 0) { for (let i = 1; i <= tokens; i++) { t += every; p.tick(from + i); } } }; };

test('only the writing is timed: reading the question and using a tool do not make a brain look slow', () => {
  const m = meter();
  assert.equal(m.p.view().phase, 'resting');
  m.p.begin(); m.wait(4000);
  assert.deepEqual(m.p.view(), { phase: 'reading', now: null, average: null, tokens: 0, about: false, readMs: 4000 });
  m.write(100, 20);
  assert.equal(m.p.view().phase, 'writing'); assert.equal(m.p.view().now, 50); assert.equal(m.p.view().average, 50); assert.equal(m.p.view().readMs, 4020);
  m.p.end(); m.wait(60_000);
  assert.equal(m.p.view().phase, 'resting'); assert.equal(m.p.view().now, null);
  m.p.begin(); m.wait(3000); m.write(100, 20); m.p.end();
  assert.deepEqual(m.p.view(), { phase: 'resting', now: null, average: 50, tokens: 200, about: false, readMs: 4020 });
});

test('the speed now follows a change, and falls when the brain goes silent', () => {
  const m = meter(); m.p.begin(); m.write(200, 10);
  assert.equal(m.p.view().now, 100);
  m.write(40, 100, 200);
  assert.ok(m.p.view().now! < 12, String(m.p.view().now)); assert.ok(m.p.view().average! > 30, 'the average remembers the fast part');
  const before = m.p.view().now!; m.wait(8000);
  assert.ok(m.p.view().now! < before / 3, 'silence shows');
});

test('a very slow brain still gets a figure, and a very short answer gets none', () => {
  const slow = meter(); slow.p.begin(); slow.write(6, 2500);
  assert.equal(slow.p.view().now, 0.4); assert.equal(slow.p.view().average, 0.4);
  const short = meter(); short.p.begin(); short.write(2, 20); short.p.end();
  assert.equal(short.p.view().average, null); assert.equal(short.p.view().tokens, 2);
});

test('the server\'s own count at the end corrects a guess, unless it counts tokens that never arrived', () => {
  const m = meter(); m.p.begin(); for (let i = 1; i <= 101; i++) { m.wait(20); m.p.tick(i, true); }
  m.p.total(121); m.p.end();
  assert.equal(m.p.view().tokens, 121); assert.ok(Math.abs(m.p.view().average! - 59.9) < 0.2); assert.equal(m.p.view().about, true);
  const secret = meter(); secret.p.begin(); secret.write(101, 20); secret.p.total(5000); secret.p.end();
  assert.equal(secret.p.view().average, 50); assert.equal(secret.p.view().tokens, 101);
  const timed = meter(); timed.p.begin(); timed.write(10, 1); timed.p.total(300, 6000); timed.p.end();
  assert.equal(timed.p.view().average, 50, 'its own time counts when it gives one');
  assert.equal(pieces(' word'), 1); assert.equal(pieces('x'.repeat(80)), 20);
});

test('the screens hear the speed while an answer is written, and only figures are sent', async () => {
  const rig = await makeRig({ delay: 25, words: 80, think: 20 });
  const ac = new AbortController();
  try {
    const res = await fetch(rig.core.url + '/api/events', { headers: { Authorization: 'Bearer ' + rig.core.token }, signal: ac.signal });
    const heard: any[] = [];
    (async () => { let buf = ''; const dec = new TextDecoder(); try { for await (const c of res.body as any) { buf += dec.decode(c, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const e = /^event: pace\ndata: (.*)$/s.exec(buf.slice(0, i)); if (e) heard.push(JSON.parse(e[1])); buf = buf.slice(i + 2); } } } catch { /* closed */ } })();
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: [{ role: 'user', content: 'a private question' }] });
    const done = await finished(rig.core, job.id);
    await until(() => heard.length >= 3, 3000, 'the speed');
    assert.ok(heard.every(x => x.jobId === job.id));
    assert.ok(heard.some(x => x.phase === 'writing' && x.now > 5 && x.now < 45), JSON.stringify(heard));
    assert.deepEqual([...new Set(heard.flatMap(x => Object.keys(x)))].sort(), ['about', 'average', 'jobId', 'now', 'phase', 'readMs', 'thinking', 'tokens']);
    const p = rig.core.jobs.view(done).pace!;
    assert.equal(p.phase, 'resting'); assert.equal(p.tokens, 80); assert.equal(p.about, false); assert.ok(p.average! > 5 && p.average! < 45, String(p.average));
    assert.ok(!('meter' in rig.core.jobs.view(done)));
    await new Promise(r => setTimeout(r, 300)); // the last figures may still be on the way here
    const n = heard.length; await new Promise(r => setTimeout(r, 1200)); assert.equal(heard.length, n, 'nothing more after the end');
  } finally { ac.abort(); await rig.close(); }
});

test('a paused answer keeps its figures and the time it stood still does not count', async () => {
  const rig = await makeRig({ delay: 25, words: 80 });
  try {
    const job = rig.core.jobs.submitText({ brainId: rig.text, messages: [{ role: 'user', content: 'hello' }] });
    await until(() => (rig.core.jobs.get(job.id)?.meter?.view().tokens ?? 0) > 20);
    await rig.core.ownerSwitch.pause();
    assert.equal(job.meter!.view().phase, 'resting');
    await new Promise(r => setTimeout(r, 2500));
    await rig.core.ownerSwitch.resume();
    await finished(rig.core, job.id);
    const p = job.meter!.view();
    assert.ok(p.tokens >= 78 && p.tokens <= 81, String(p.tokens)); assert.ok(p.average! > 15, String(p.average));
  } finally { await rig.close(); }
});

test('servers that do not count along are counted by what arrives, thinking included', async () => {
  // An OpenAI-style server without timings: hidden thinking, then words, then its own total.
  const srv = http.createServer(async (req, res) => {
    for await (const _ of req) { /* read */ }
    const send = (o: unknown) => res.write('data: ' + JSON.stringify(o) + '\n\n');
    for (let i = 0; i < 40; i++) { send({ choices: [{ delta: i < 20 ? { reasoning_content: 'hm ' } : { content: 'w ' } }] }); await new Promise(r => setTimeout(r, 15)); }
    send({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 40 } }); res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', r));
  const port = await freePort();
  const ollama = spawn(process.execPath, [FAKE('ollama'), '--port', String(port)], { stdio: 'ignore' });
  const rig = await makeRig();
  try {
    await until(async () => { try { return (await fetch(`http://127.0.0.1:${port}/api/tags`)).ok; } catch { return false; } });
    const a = rig.core.brains.add({ name: 'Other', kind: 'openai', config: { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`, model: 'm' } });
    const b = rig.core.brains.add({ name: 'Ollama', kind: 'ollama', config: { url: `http://127.0.0.1:${port}`, model: 'tiny:latest' } });
    for (const [id, tokens] of [[a.row.id, 40], [b.row.id, 30]] as const) {
      const job = await finished(rig.core, rig.core.jobs.submitText({ brainId: id, messages: [{ role: 'user', content: 'hello' }] }).id);
      assert.equal(job.result, 'ok', job.detail);
      const p = job.meter.view(); assert.equal(p.tokens, tokens); assert.equal(p.about, true); assert.ok(p.average > 5, String(p.average));
    }
  } finally { await rig.close(); ollama.kill(); srv.closeAllConnections(); srv.close(); }
});
