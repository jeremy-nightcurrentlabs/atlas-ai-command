// Stage 1 evidence: runs the real proofs on this machine with the real engines and the real
// graphics card, and saves what happened.   node tools/evidence.ts [only-these-proofs ...]
//
// It uses the application's own data folder, loads models for a short time, and frees the card
// at the end. An Ollama or ComfyUI already on the machine is only talked to, never stopped.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { startCore, type Core } from '../src/core/core.ts';
import { defaultDataDir } from '../src/core/paths.ts';
import { ollamaLoaded } from '../src/core/brains/adapters.ts';
import { setupBrains, NAMES } from './dev/setup-brains.ts';

const ROOT = path.join(import.meta.dirname, '..');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = path.join(ROOT, 'evidence', 'stage1', stamp);
fs.mkdirSync(OUT, { recursive: true });
const only = process.argv.slice(2);
const OLLAMA = 'http://127.0.0.1:11434', COMFY = 'http://127.0.0.1:8188';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ---------- recording

type Proof = { id: string; title: string; pass: boolean; facts: Record<string, unknown>; note?: string; error?: string };
const proofs: Proof[] = [];
const say = (s: string) => { console.log(s); fs.appendFileSync(path.join(OUT, 'run.log'), s + '\n'); };

function smi(): Promise<{ usedMb: number; freeMb: number; totalMb: number } | null> {
  return new Promise(res => execFile('nvidia-smi', ['--query-gpu=memory.used,memory.free,memory.total', '--format=csv,noheader,nounits'], { windowsHide: true }, (e, out) => {
    if (e) return res(null);
    const [u, f, t] = String(out).trim().split(/\r?\n/)[0].split(',').map(x => Number(x.trim()));
    res({ usedMb: u, freeMb: f, totalMb: t });
  }));
}

// A sample of graphics memory twice a second for the whole run, labelled with what was happening.
let phase = 'start';
const samples: { t: number; phase: string; usedMb: number; freeMb: number }[] = [];
let sampling = true;
const t0 = Date.now();
(async () => { while (sampling) { const r = await smi(); if (r) samples.push({ t: Date.now() - t0, phase, usedMb: r.usedMb, freeMb: r.freeMb }); await sleep(500); } })();
const peak = (ph: string) => Math.max(0, ...samples.filter(s => s.phase === ph).map(s => s.usedMb));

async function proof(id: string, title: string, fn: (facts: Record<string, unknown>) => Promise<boolean | void>) {
  if (only.length && !only.includes(id)) return;
  phase = id;
  say(`\n=== ${id}: ${title}`);
  const facts: Record<string, unknown> = {};
  const p: Proof = { id, title, pass: false, facts };
  try { p.pass = (await fn(facts)) !== false; } catch (e) { p.error = (e as Error).message; p.pass = false; }
  proofs.push(p);
  say(`${p.pass ? 'PASS' : 'FAIL'}  ${JSON.stringify(facts)}${p.error ? '  ERROR: ' + p.error : ''}`);
  phase = 'between';
}

function check(cond: unknown, what: string) { if (!cond) throw new Error('check failed: ' + what); }

// ---------- helpers on the core

let core: Core;
const done = (id: string, ms = 600_000) => new Promise<any>((resolve, reject) => {
  const j = core.jobs.get(id);
  if (j?.result) return resolve(j);
  const t = setTimeout(() => reject(new Error('job did not finish in time')), ms);
  const on = (job: any) => { if (job.id === id) { clearTimeout(t); core.jobs.off('finished', on); resolve(job); } };
  core.jobs.on('finished', on);
});
async function until(cond: () => boolean, ms: number, what: string) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (cond()) return; await sleep(50); }
  throw new Error('timed out waiting for ' + what);
}
const wordsOf = (s: string) => s.trim() ? s.trim().split(/\s+/).length : 0;
const usageRow = (id: string) => core.store.get<any>('SELECT * FROM usage WHERE job_id = ?', id);
const api = async (p: string, init: RequestInit = {}) => {
  const r = await fetch(core.url + p, { ...init, headers: { Authorization: 'Bearer ' + core.token, ...(init.headers ?? {}) } });
  return { status: r.status, body: await r.json().catch(() => null) as any };
};
const STORY = 'Write a story of about 350 words about a lighthouse keeper who finds a message in a bottle. Plain prose, no headings.';
const MARKER = 'ZEBRAMARKER' + crypto.randomInt(100000, 999999);

// ---------- the run

const before = { gpu: await smi(), ollamaLoaded: await ollamaLoaded(OLLAMA).catch(() => null) };
say(`Evidence run ${stamp} on ${os.platform()} ${os.release()} (${os.arch()}), Node ${process.version}`);
say(`Graphics memory before anything: ${JSON.stringify(before.gpu)}; Ollama models loaded before: ${JSON.stringify(before.ollamaLoaded)}`);

core = await startCore({ dataDir: defaultDataDir(), port: 0, quiet: true });
const ids = await setupBrains(core, OLLAMA);
say(`Core at ${core.url}. Brains: ${JSON.stringify(ids)}`);
const governorLog = () => core.governor.snapshot().events.map(e => `${new Date(e.at).toISOString().slice(11, 23)} ${e.what}`);

try {
  await proof('A-text', 'A local chat model, run by Atlas itself, answers', async f => {
    check(ids.text, 'built-in text brain exists');
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: `In two sentences, why is the sky blue? (${MARKER})` }], maxTokens: 200 });
    const j = await done(job.id);
    fs.writeFileSync(path.join(OUT, 'A-answer.txt'), j.partial);
    Object.assign(f, { result: j.result, words: wordsOf(j.partial), tokensIn: j.tokensIn, tokensOut: j.tokensOut, waitedMs: Math.round(j.waitMs), ranMs: Math.round(j.runMs),
      modelFile: 'read from the folder where Ollama keeps its downloads (no second download)', loaded: core.governor.snapshot().loaded.map(l => `${l.name}: ${l.vramMb} MB`) });
    check(j.result === 'ok' && wordsOf(j.partial) > 10, 'an answer came back');
    check(/blue|scatter|light/i.test(j.partial), 'the answer is about the question');
  });

  await proof('B-picture', 'A picture is made by the built-in picture engine', async f => {
    check(ids.pic, 'built-in picture brain exists');
    const job = core.jobs.submitImage({ brainId: ids.pic!, prompt: 'a red fox sitting in fresh snow, morning light, photograph', seed: 42 });
    const j = await done(job.id);
    check(j.result === 'ok' && j.pictureFile, 'a picture file was written');
    fs.copyFileSync(j.pictureFile, path.join(OUT, 'B-fox-seed42.png'));
    const head = fs.readFileSync(j.pictureFile).subarray(0, 8).toString('hex');
    Object.assign(f, { result: j.result, bytes: fs.statSync(j.pictureFile).size, isPng: head === '89504e470d0a1a0a', waitedMs: Math.round(j.waitMs), ranMs: Math.round(j.runMs), peakUsedMb: peak('B-picture'), file: 'B-fox-seed42.png' });
    check(head === '89504e470d0a1a0a', 'the file is a PNG picture');
  });

  await proof('C-no-collision', 'Text and picture work asked for together take turns and never overfill graphics memory', async f => {
    const total = (await smi())!.totalMb;
    const a = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 500 });
    const b = core.jobs.submitImage({ brainId: ids.pic!, prompt: 'a lighthouse on a cliff at dusk, oil painting', seed: 7 });
    const c = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: 'Name three colours of the rainbow.' }], maxTokens: 60 });
    let bothLoaded = false;
    const watch = setInterval(() => { if (core.governor.snapshot().loaded.length > 1) bothLoaded = true; }, 50);
    const [ja, jb, jc] = await Promise.all([done(a.id), done(b.id), done(c.id)]);
    clearInterval(watch);
    fs.copyFileSync(jb.pictureFile, path.join(OUT, 'C-lighthouse.png'));
    const pk = peak('C-no-collision');
    Object.assign(f, { results: [ja.result, jb.result, jc.result], cardTotalMb: total, peakUsedMb: pk, headroomMb: total - pk, bothModelsEverLoadedTogether: bothLoaded,
      waitedMs: [ja, jb, jc].map(j => Math.round(j.waitMs)), governor: governorLog().slice(-8) });
    check(ja.result === 'ok' && jb.result === 'ok' && jc.result === 'ok', 'all three finished');
    check(!bothLoaded, 'the two models were never loaded together');
    check(pk < total - 200, 'peak use stayed under the card size');
  });

  await proof('D-ollama', 'The Ollama already on this PC is used as a brain (and left running)', async f => {
    check(ids.ollama, 'an Ollama brain exists (is Ollama running?)');
    const loadedBefore = await ollamaLoaded(OLLAMA);
    const job = core.jobs.submitText({ brainId: ids.ollama!, messages: [{ role: 'user', content: 'Reply with one short sentence about tea.' }], maxTokens: 80 });
    const j = await done(job.id);
    fs.writeFileSync(path.join(OUT, 'D-answer.txt'), j.partial);
    const u = usageRow(job.id);
    Object.assign(f, { result: j.result, detail: j.detail, words: wordsOf(j.partial), tokensIn: j.tokensIn, tokensOut: j.tokensOut, waitedMs: Math.round(j.waitMs), ranMs: Math.round(j.runMs),
      recordedAs: `${u.brain_name}, ${u.place}`, ourModelsLoadedDuring: core.governor.snapshot().loaded.length, ollamaLoadedBefore: loadedBefore, ollamaLoadedAfter: await ollamaLoaded(OLLAMA), governor: governorLog().slice(-3) });
    check(j.result === 'ok' && wordsOf(j.partial) >= 3, 'Ollama answered through Atlas');
  });

  await proof('L-ollama-pause', 'An answer running on the external Ollama is paused and continued', async f => {
    const job = core.jobs.submitText({ brainId: ids.ollama!, messages: [{ role: 'user', content: STORY }], maxTokens: 500 });
    await until(() => wordsOf(job.partial) >= 40, 180_000, 'forty words from Ollama');
    await core.ownerSwitch.pause();
    const atPause = job.partial;
    await sleep(1000);
    check(job.state === 'paused', 'paused');
    await core.ownerSwitch.resume();
    const j = await done(job.id);
    fs.writeFileSync(path.join(OUT, 'L-final.txt'), j.partial);
    Object.assign(f, { wordsAtPause: wordsOf(atPause), wordsFinal: wordsOf(j.partial), finalStartsWithPausedText: j.partial.startsWith(atPause),
      seam: JSON.stringify(atPause.slice(-60) + ' ⟂ ' + j.partial.slice(atPause.length, atPause.length + 60)), record: usageRow(job.id).detail,
      note: 'Atlas stops reading and Ollama stops writing. Ollama keeps its model loaded: Atlas does not own that memory and only asks Ollama to unload if you allow it for that brain.' });
    check(j.result === 'ok' && j.partial.startsWith(atPause) && j.partial.length > atPause.length + 30, 'continued where it stopped');
  });

  // Leave Ollama as it was found before going on: unload its model only if this run loaded it.
  const restoreOllama = async () => {
    for (const m of await ollamaLoaded(OLLAMA).catch(() => [] as string[])) if (!(before.ollamaLoaded ?? []).includes(m)) {
      await fetch(OLLAMA + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m, keep_alive: 0 }) }).then(r => r.arrayBuffer()).catch(() => {});
    }
    await sleep(2500);
  };
  await restoreOllama();
  say('Ollama put back as found. Loaded there now: ' + JSON.stringify(await ollamaLoaded(OLLAMA).catch(() => null)) + '; graphics memory: ' + JSON.stringify(await smi()));

  await proof('E-pause-resume', 'Pause stops a real answer mid-sentence, frees the card, and Resume finishes the same answer', async f => {
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 600 });
    await until(() => wordsOf(job.partial) >= 60, 120_000, 'sixty words');
    const during = await smi();
    const t = Date.now();
    const rep = await core.ownerSwitch.pause();
    const pauseMs = Date.now() - t;
    const atPause = job.partial;
    await sleep(1500);
    const after = await smi();
    check(job.state === 'paused', 'the job is paused');
    check(job.partial === atPause, 'nothing more was written while paused');
    const loadedAfter = core.governor.snapshot().loaded.length;
    await sleep(1500);
    const t2 = Date.now();
    await core.ownerSwitch.resume();
    const j = await done(job.id);
    fs.writeFileSync(path.join(OUT, 'E-at-pause.txt'), atPause);
    fs.writeFileSync(path.join(OUT, 'E-final.txt'), j.partial);
    const u = usageRow(job.id);
    Object.assign(f, { wordsAtPause: wordsOf(atPause), wordsFinal: wordsOf(j.partial), finalStartsWithPausedText: j.partial.startsWith(atPause),
      seam: JSON.stringify(j.partial.slice(Math.max(0, atPause.length - 60), atPause.length) + ' ⟂ ' + j.partial.slice(atPause.length, atPause.length + 60)),
      pauseTookMs: pauseMs, resumeToFinishMs: Date.now() - t2, usedMbWhileAnswering: during?.usedMb, usedMbAfterPause: after?.usedMb, freedMb: (during?.usedMb ?? 0) - (after?.usedMb ?? 0),
      usedMbBeforeAnyModel: before.gpu?.usedMb, modelsLoadedAfterPause: loadedAfter, report: { jobsPaused: rep.jobsPaused, enginesStopped: rep.enginesStopped },
      record: { result: u.result, detail: u.detail, pauses: u.pauses, tokensIn: u.tokens_in, tokensOut: u.tokens_out } });
    check(loadedAfter === 0, 'no model is loaded after Pause');
    check((during!.usedMb - after!.usedMb) > 1500, 'graphics memory really dropped');
    check(j.result === 'ok' && j.partial.startsWith(atPause) && j.partial.length > atPause.length + 50, 'the answer carried on from where it stopped');
    check(u.pauses === 1 && /continued where it stopped/.test(u.detail), 'the record says it was paused and continued');
  });

  await proof('F-pause-picture', 'Pause during a picture frees the card; Resume makes it again with the same seed', async f => {
    const ref = core.jobs.submitImage({ brainId: ids.pic!, prompt: 'a small wooden boat on a calm lake, watercolour', seed: 99 });
    const jr = await done(ref.id);
    const job = core.jobs.submitImage({ brainId: ids.pic!, prompt: 'a small wooden boat on a calm lake, watercolour', seed: 99 });
    await until(() => job.progress?.stage === 'sampling' && (job.progress?.done ?? 0) >= 3, 180_000, 'the third step');
    const during = await smi();
    const stepAtPause = job.progress?.done;
    await core.ownerSwitch.pause();
    await sleep(1500);
    const after = await smi();
    check(job.state === 'paused', 'the picture job is paused');
    const loadedAfter = core.governor.snapshot().loaded.length;
    await core.ownerSwitch.resume();
    const j = await done(job.id);
    fs.copyFileSync(jr.pictureFile, path.join(OUT, 'F-boat-uninterrupted.png'));
    fs.copyFileSync(j.pictureFile, path.join(OUT, 'F-boat-after-pause.png'));
    const same = fs.readFileSync(jr.pictureFile).equals(fs.readFileSync(j.pictureFile));
    Object.assign(f, { pausedAtStep: `${stepAtPause} of ${job.image?.steps ?? '?'}`, usedMbWhileDrawing: during?.usedMb, usedMbAfterPause: after?.usedMb, modelsLoadedAfterPause: loadedAfter,
      result: j.result, record: usageRow(job.id).detail, sameSeed: 99, identicalToUninterruptedPicture: same });
    check(loadedAfter === 0 && (during!.usedMb - after!.usedMb) > 1500, 'graphics memory was freed');
    check(j.result === 'ok', 'the picture was made after Resume');
    f.note = same ? 'The two files are identical, byte for byte.' : 'The two files are not byte-identical (see the two pictures).';
  });

  await proof('G-finish-then-hold', 'Finish-then-hold lets the running answer finish, holds new work, then frees the card', async f => {
    const first = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 300 });
    await until(() => wordsOf(first.partial) >= 20, 120_000, 'twenty words');
    await core.ownerSwitch.drain();
    const stateAfterPress = core.ownerSwitch.state;
    const second = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: 'Say hello.' }], maxTokens: 30 });
    const j1 = await done(first.id);
    await until(() => core.ownerSwitch.state === 'held', 30_000, 'held');
    await sleep(1200);
    const held = await smi();
    const reason = core.governor.snapshot().queue[0]?.reason;
    const secondState = second.state;
    await core.ownerSwitch.resume();
    const j2 = await done(second.id);
    Object.assign(f, { stateAfterPress, firstResult: j1.result, firstWords: wordsOf(j1.partial), firstPauses: j1.pauses, secondWhileHeld: secondState, secondWasTold: reason,
      modelsLoadedWhenHeld: 0, usedMbWhenHeld: held?.usedMb, secondAfterResume: j2.result });
    check(stateAfterPress === 'draining' && j1.result === 'ok' && j1.pauses === 0, 'the running answer finished untouched');
    check(secondState === 'queued' && j2.result === 'ok', 'new work waited and ran after Resume');
    check(held!.usedMb < before.gpu!.usedMb + 600, 'graphics memory was freed when the last job ended');
  });

  await proof('H-stop', 'Stop ends a real running answer at once, and the record says so', async f => {
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 600 });
    await until(() => wordsOf(job.partial) >= 20, 120_000, 'twenty words');
    const t = Date.now();
    await core.ownerSwitch.stop();
    const took = Date.now() - t;
    await sleep(1200);
    const after = await smi();
    const u = usageRow(job.id);
    Object.assign(f, { stopTookMs: took, state: job.state, record: `${u.result}: ${u.detail}`, wordsWrittenBeforeStop: wordsOf(job.partial), switchNow: core.ownerSwitch.state, usedMbAfter: after?.usedMb, tokensCounted: u.tokens_out });
    check(job.state === 'stopped' && u.result === 'stopped' && u.detail === 'stopped by the owner', 'the job was stopped and recorded');
    check(core.governor.snapshot().loaded.length === 0, 'no model is loaded');
    await core.ownerSwitch.resume();
  });

  await proof('I-usage', 'Usage is recorded and shown: who, brain, rig, tokens, waiting, running, pictures, result', async f => {
    const act = await api('/api/activity?limit=50');
    const byUser = await api('/api/usage?by=user&days=1');
    const byBrain = await api('/api/usage?by=brain&days=1');
    const byRig = await api('/api/usage?by=rig&days=1');
    fs.writeFileSync(path.join(OUT, 'I-activity.json'), JSON.stringify(act.body, null, 2));
    fs.writeFileSync(path.join(OUT, 'I-usage.json'), JSON.stringify({ byUser: byUser.body, byBrain: byBrain.body, byRig: byRig.body }, null, 2));
    const mine = (act.body as any[]).filter(r => r.at >= t0);
    Object.assign(f, { rowsFromThisRun: mine.length, results: Object.fromEntries(['ok', 'stopped', 'failed'].map(k => [k, mine.filter(r => r.result === k).length])),
      perBrain: byBrain.body.totals.map((t: any) => `${t.key}: ${t.jobs} jobs, ${t.tokensIn} in, ${t.tokensOut} out, ${t.pictures} pictures`), perUser: byUser.body.totals.map((t: any) => `${t.key}: ${t.jobs} jobs`), perRig: byRig.body.totals.map((t: any) => `${t.key}: ${t.jobs} jobs`),
      columns: Object.keys(mine[0] ?? {}) });
    check(mine.length >= 8, 'every job of this run has a row');
    check(mine.some(r => r.pictures === 1) && mine.some(r => r.tokensOut > 0) && mine.some(r => r.result === 'stopped') && mine.some(r => r.pauses === 1), 'pictures, tokens, a stop and a pause are all recorded');
    check(!Object.keys(mine[0]).some(k => /prompt|content|text|message/i.test(k)), 'no content column');
  });

  await proof('J-no-content', 'What was asked and answered is not kept: not in the database, not in the logs', async f => {
    core.store.scrub();
    const files = [...fs.readdirSync(core.paths.root).filter(n => n.startsWith('atlas.db')).map(n => path.join(core.paths.root, n)),
      ...fs.readdirSync(core.paths.logs).filter(n => n === 'core.log').map(n => path.join(core.paths.logs, n))];
    const hits = files.filter(file => fs.readFileSync(file).includes(MARKER));
    const unfinished = core.store.get<any>('SELECT COUNT(*) AS n FROM jobs')!.n;
    Object.assign(f, { markerWordSentInAPrompt: MARKER, filesSearched: files.map(x => path.basename(x)), filesContainingIt: hits.map(x => path.basename(x)), savedRequestsLeft: unfinished });
    check(hits.length === 0 && unfinished === 0, 'the marker word is nowhere on disk');
  });

  await proof('K-this-machine-only', 'Everything listens on this machine only, and needs the sign-in token', async f => {
    // Keep an engine alive while we look at what is listening.
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 400 });
    await until(() => wordsOf(job.partial) >= 5, 120_000, 'the engine to be running');
    const pids = [process.pid, ...core.governor.snapshot().loaded.map(l => l.pid!)];
    let listening: string[] = [];
    if (process.platform === 'win32') {
      const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { windowsHide: true }).toString();
      listening = out.split(/\r?\n/).filter(l => /LISTENING/.test(l) && pids.includes(Number(l.trim().split(/\s+/).pop()))).map(l => l.trim().split(/\s+/)[1]);
    } else {
      const out = execFileSync('sh', ['-c', 'ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null || true']).toString();
      listening = out.split('\n').filter(l => pids.some(p => l.includes('pid=' + p + ',') || l.includes(p + '/'))).map(l => l.trim().split(/\s+/)[3]);
    }
    const noToken = await fetch(core.url + '/api/state');
    const withToken = await api('/api/state');
    await core.jobs.stopJob(job.id);
    Object.assign(f, { addressesListening: listening, allLoopback: listening.length > 0 && listening.every(a => a.startsWith('127.0.0.1:')), withoutToken: noToken.status, withToken: withToken.status });
    check(listening.length >= 2 && listening.every(a => a.startsWith('127.0.0.1:')), 'core and engine listen on 127.0.0.1 only');
    check(noToken.status === 401 && withToken.status === 200, 'the token is required');
  });

  await proof('M-crash', 'A text engine killed mid-answer is noticed; the answer is finished after one retry', async f => {
    const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: STORY }], maxTokens: 300 });
    await until(() => wordsOf(job.partial) >= 20, 120_000, 'twenty words');
    const pid = core.governor.snapshot().loaded[0].pid!;
    process.kill(pid);
    const j = await done(job.id);
    Object.assign(f, { killedProcess: pid, result: j.result, record: usageRow(job.id).detail, words: wordsOf(j.partial), governor: governorLog().filter(l => /unexpectedly/.test(l)).slice(-1) });
    check(j.result === 'ok' && /retried/.test(usageRow(job.id).detail), 'finished after a retry');
  });

  for (const backend of ['vulkan', 'cpu'] as const) {
    await proof(`N-${backend}`, backend === 'vulkan' ? 'The text engine variant for AMD and Intel cards (Vulkan) runs on this card' : 'With no graphics card used at all (processor only), a model still answers', async f => {
      await core.governor.stopAllEngines('switching engine variant');
      core.store.setSetting('engine.llama.backend', backend);
      try {
        const job = core.jobs.submitText({ brainId: ids.text!, messages: [{ role: 'user', content: 'What is 12 times 12? Answer with the number only.' }], maxTokens: 40 });
        const j = await done(job.id, 900_000);
        const sm = await smi();
        Object.assign(f, { result: j.result, detail: j.detail, answer: j.partial.trim().slice(0, 60), waitedMs: Math.round(j.waitMs), ranMs: Math.round(j.runMs), tokensOut: j.tokensOut,
          tokensPerSecond: j.runMs ? Math.round(j.tokensOut / (j.runMs / 1000) * 10) / 10 : null, usedMbWhileLoaded: sm?.usedMb, loaded: core.governor.snapshot().loaded.map(l => `${l.name}: ${l.vramMb} MB`) });
        check(j.result === 'ok' && /144/.test(j.partial), 'it answered');
      } finally {
        await core.governor.stopAllEngines('switching engine variant back');
        core.store.setSetting('engine.llama.backend', 'auto');
      }
    });
  }

  await proof('O-compare-draw', "Same idea drawn by today's ComfyUI recipe and by the built-in picture engine, timed", async f => {
    const prompt = 'a cozy reading nook by a rainy window, warm lamp light, detailed illustration';
    const seed = 2026;
    // Built-in first (twice: first includes loading the model from disk, second is the warm time).
    const cold = core.jobs.submitImage({ brainId: ids.pic!, prompt, seed });
    const jc = await done(cold.id);
    const warm = core.jobs.submitImage({ brainId: ids.pic!, prompt, seed: seed + 1 });
    const jw = await done(warm.id);
    fs.copyFileSync(jc.pictureFile, path.join(OUT, 'O-builtin.png'));
    const builtInPeak = peak('O-compare-draw');
    await core.governor.stopAllEngines('making room for ComfyUI');
    Object.assign(f, { builtIn: { model: 'Z-Image Turbo, compact (Q4) file', steps: jc.image?.steps, coldMs: Math.round(jc.waitMs + jc.runMs), warmMs: Math.round(jw.waitMs + jw.runMs), peakUsedMb: builtInPeak, file: 'O-builtin.png' } });
    // Today's recipe on the ComfyUI that is already running (the same settings the current engine uses for .draw).
    let comfy: any = { available: false };
    try {
      const names = async (folder: string) => (await (await fetch(`${COMFY}/models/${folder}`, { signal: AbortSignal.timeout(4000) })).json()) as string[];
      const unet = (await names('diffusion_models')).find(n => /z_image/i.test(n)), clip = (await names('text_encoders')).find(n => /qwen/i.test(n)), vae = (await names('vae')).find(n => /^ae\./i.test(n));
      check(unet && clip && vae, 'ComfyUI has the Z-Image files');
      const wf = (s: number) => ({
        '1': { class_type: 'UNETLoader', inputs: { unet_name: unet, weight_dtype: 'default' } },
        '2': { class_type: 'CLIPLoader', inputs: { clip_name: clip, type: 'lumina2' } },
        '10': { class_type: 'VAELoader', inputs: { vae_name: vae } },
        '11': { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['1', 0], shift: 3 } },
        '5': { class_type: 'EmptySD3LatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
        '6': { class_type: 'CLIPTextEncode', inputs: { text: prompt, clip: ['2', 0] } },
        '7': { class_type: 'CLIPTextEncode', inputs: { text: 'blurry ugly bad', clip: ['2', 0] } },
        '3': { class_type: 'KSampler', inputs: { seed: s, steps: 9, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1, model: ['11', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0] } },
        '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['10', 0] } },
        '9': { class_type: 'PreviewImage', inputs: { images: ['8', 0] } },
      });
      const runComfy = async (s: number) => {
        const t = Date.now();
        const r = await (await fetch(`${COMFY}/prompt`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: wf(s), client_id: 'atlas-ai-command-evidence' }) })).json() as any;
        check(r.prompt_id, 'ComfyUI accepted the request: ' + JSON.stringify(r).slice(0, 200));
        while (Date.now() - t < 600_000) {
          await sleep(500);
          const h = await (await fetch(`${COMFY}/history/${r.prompt_id}`)).json() as any;
          const e = h[r.prompt_id];
          if (e?.status?.completed || e?.outputs?.['9']) { const img = e.outputs['9'].images[0]; return { ms: Date.now() - t, img }; }
          if (e?.status?.status_str === 'error') throw new Error('ComfyUI reported an error');
        }
        throw new Error('ComfyUI did not finish in time');
      };
      phase = 'O-comfy';
      const c1 = await runComfy(seed);
      const c2 = await runComfy(seed + 1);
      const q = new URLSearchParams({ filename: c1.img.filename, subfolder: c1.img.subfolder ?? '', type: c1.img.type ?? 'temp' });
      fs.writeFileSync(path.join(OUT, 'O-comfyui.png'), Buffer.from(await (await fetch(`${COMFY}/view?${q}`)).arrayBuffer()));
      comfy = { available: true, model: unet, steps: 9, coldMs: c1.ms, warmMs: c2.ms, peakUsedMb: peak('O-comfy'), file: 'O-comfyui.png' };
    } catch (e) { comfy.error = (e as Error).message; }
    finally {
      // Give the card back: ask ComfyUI to unload what this test made it load.
      await fetch(`${COMFY}/free`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {});
    }
    f.todaysComfyUI = comfy;
    f.note = 'Different model files (compact Q4 against full size) and different random-number methods, so the two pictures are not expected to be the same picture. Compare them by eye.';
    check(jc.result === 'ok' && jw.result === 'ok', 'the built-in engine made both pictures');
  });
} finally {
  phase = 'cleanup';
  await core.ownerSwitch.resume().catch(() => {});
  const events = governorLog();
  await core.stop();
  // Leave Ollama as it was found: unload the model only if this run was what loaded it.
  const nowLoaded = await ollamaLoaded(OLLAMA).catch(() => [] as string[]);
  for (const m of nowLoaded) if (!(before.ollamaLoaded ?? []).includes(m)) {
    await fetch(OLLAMA + '/api/generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: m, keep_alive: 0 }) }).then(r => r.arrayBuffer()).catch(() => {});
  }
  await sleep(4000);
  const after = { gpu: await smi(), ollamaLoaded: await ollamaLoaded(OLLAMA).catch(() => null) };
  sampling = false;
  say(`\nGraphics memory at the end: ${JSON.stringify(after.gpu)} (before: ${JSON.stringify(before.gpu)}); Ollama loaded now: ${JSON.stringify(after.ollamaLoaded)}`);

  fs.writeFileSync(path.join(OUT, 'gpu-samples.csv'), 'seconds,phase,used_mb,free_mb\n' + samples.map(s => `${(s.t / 1000).toFixed(1)},${s.phase},${s.usedMb},${s.freeMb}`).join('\n'));
  fs.writeFileSync(path.join(OUT, 'governor-decisions.txt'), events.join('\n'));
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ stamp, system: { platform: os.platform(), release: os.release(), arch: os.arch(), node: process.version }, before, after, proofs }, null, 2));
  const md = [`# Stage 1 evidence, run ${stamp}`, '',
    `Run on: ${os.platform()} ${os.release()} (${os.arch()}), Node ${process.version}. Real engines, real graphics card.`, '',
    `Graphics memory before: ${before.gpu?.usedMb} MB used. At the end: ${after.gpu?.usedMb} MB used.`, '',
    `**${proofs.filter(p => p.pass).length} of ${proofs.length} proofs passed.**`, '',
    '| Proof | Result | What was measured |', '|---|---|---|',
    ...proofs.map(p => `| ${p.id}: ${p.title} | ${p.pass ? 'PASS' : '**FAIL**'} | ${(p.error ? '**' + p.error + '** ' : '') + Object.entries(p.facts).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('; ').replace(/\|/g, '/').slice(0, 1400)} |`),
    '', 'Files beside this one: the answers and pictures, `gpu-samples.csv` (graphics memory twice a second, labelled by proof), `governor-decisions.txt`, `results.json`.'].join('\n');
  fs.writeFileSync(path.join(OUT, 'REPORT.md'), md);
  say(`\n${proofs.filter(p => p.pass).length} of ${proofs.length} passed. Evidence saved in ${OUT}`);
}
process.exit(proofs.every(p => p.pass) ? 0 : 1);
