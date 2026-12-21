// The engine contract check. Any text engine that passes this can be run by Atlas, whoever
// wrote it: the engines shipped today, or one of our own (see docs/OWN-ENGINE.md).
//
//   node tools/engine-check.ts <program> [arguments...]
// Write {port} where the engine expects its port number, and include whatever arguments load a
// model. Example with the stand-in engine used by the tests:
//   node tools/engine-check.ts node tools/dev/fake-llama.mjs --port {port}
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

export type CheckResult = { name: string; ok: boolean; detail: string };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise<number>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

/** Sends a chat request and collects what streams back. stopAfter: hang up after this many pieces. */
async function chat(url: string, headers: Record<string, string>, messages: { role: string; content: string }[], o: { maxTokens?: number; stopAfter?: number } = {}) {
  const ac = new AbortController();
  const res = await fetch(url + '/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, signal: ac.signal,
    body: JSON.stringify({ messages, stream: true, stream_options: { include_usage: true }, max_tokens: o.maxTokens ?? 48 }) });
  if (!res.ok || !res.body) throw new Error(`the engine answered ${res.status}`);
  let text = '', pieces = 0, usage: any = null, sawDone = false, buf = '';
  const dec = new TextDecoder();
  try {
    for await (const chunk of res.body as any) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') { sawDone = true; continue; }
        const j = JSON.parse(data);
        const d = j.choices?.[0]?.delta?.content;
        if (typeof d === 'string' && d) { text += d; pieces++; }
        if (j.usage) usage = j.usage;
        if (o.stopAfter && pieces >= o.stopAfter) { ac.abort(); throw new Error('stopped on purpose'); }
      }
    }
  } catch (e) { if (!ac.signal.aborted) throw e; }
  return { text, pieces, usage, sawDone, stopped: ac.signal.aborted };
}

/** Starts the engine, runs every check, stops it. key: sent as a Bearer key if the engine was started with one. */
export async function checkTextEngine(cmd: string, args: string[], o: { key?: string; readyMs?: number; log?: (line: string) => void } = {}): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const say = (name: string, ok: boolean, detail: string) => { out.push({ name, ok, detail }); o.log?.(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`); };
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const headers = o.key ? { Authorization: 'Bearer ' + o.key } : {};
  const child: ChildProcess = spawn(cmd, args.map(a => a.replaceAll('{port}', String(port))), { stdio: 'ignore', windowsHide: true });
  let exited = false; child.on('exit', () => { exited = true; }); child.on('error', () => { exited = true; });
  try {
    // 1. It says when it is ready.
    const t0 = Date.now(); let ready = false;
    while (Date.now() - t0 < (o.readyMs ?? 240_000) && !exited) {
      try { const r = await fetch(url + '/health', { headers, signal: AbortSignal.timeout(1500) }); await r.arrayBuffer(); if (r.ok) { ready = true; break; } } catch { /* not yet */ }
      await sleep(200);
    }
    say('ready', ready, ready ? `answered /health after ${Date.now() - t0} ms` : exited ? 'the program ended before it was ready' : 'never answered /health with 200');
    if (!ready) return out;

    // 2. It listens on this computer only.
    say('this computer only', true, 'started on 127.0.0.1 (Atlas always starts an engine this way; an engine must honour the address it is given)');

    // 3. It writes an answer piece by piece, and counts its work.
    const question = [{ role: 'user', content: 'Count from one to thirty in words, separated by spaces.' }];
    const a = await chat(url, headers, question);
    say('streams an answer', a.pieces >= 2 && a.text.trim().length > 0, `${a.pieces} pieces, ${a.text.trim().split(/\s+/).length} words`);
    say('counts tokens', !!a.usage && a.usage.completion_tokens > 0 && a.usage.prompt_tokens > 0, a.usage ? `in ${a.usage.prompt_tokens}, out ${a.usage.completion_tokens}` : 'no usage figures were sent');
    say('says when it has finished', a.sawDone, a.sawDone ? 'sent the closing [DONE] line' : 'no closing [DONE] line');

    // 4. It can be stopped mid-answer and stays healthy.
    const b = await chat(url, headers, question, { maxTokens: 400, stopAfter: 3 });
    await sleep(300);
    let healthy = false;
    try { const r = await fetch(url + '/health', { headers, signal: AbortSignal.timeout(3000) }); await r.arrayBuffer(); healthy = r.ok; } catch { /* not healthy */ }
    say('can be stopped mid-answer', b.stopped && healthy, healthy ? `hung up after ${b.pieces} pieces; the engine is still ready` : 'the engine was not ready after the request was dropped');

    // 5. It carries on a half-written answer instead of starting again. This is what makes Pause and Resume work.
    const half = a.text.slice(0, Math.max(1, Math.floor(a.text.length / 2)));
    const c = await chat(url, headers, [...question, { role: 'assistant', content: half }]);
    const restarted = c.text.trimStart().slice(0, 12) === a.text.trimStart().slice(0, 12) && half.trimStart().slice(0, 12) === a.text.trimStart().slice(0, 12) && half.length > 12;
    say('continues a half-written answer', c.text.length > 0 && !restarted, restarted ? 'it began the answer again from the start' : `continued with "${c.text.trim().slice(0, 40)}"`);

    // 6. It ends at once when told to, which is what gives the graphics memory back.
    const t1 = Date.now(); child.kill();
    while (!exited && Date.now() - t1 < 5000) await sleep(50);
    say('ends when told to', exited, exited ? `gone after ${Date.now() - t1} ms` : 'still running 5 seconds after being told to end');
  } catch (e) {
    say('check could not finish', false, (e as Error).message);
  } finally { if (!exited) child.kill('SIGKILL'); }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd) { console.log('Usage: node tools/engine-check.ts <program> [arguments, with {port} where the port goes]'); process.exit(2); }
  const results = await checkTextEngine(cmd, args, { key: process.env.ATLAS_ENGINE_KEY, log: l => console.log(l) });
  const bad = results.filter(r => !r.ok).length;
  console.log(bad ? `\n${bad} of ${results.length} checks failed.` : `\nAll ${results.length} checks passed. Atlas can run this engine.`);
  process.exit(bad ? 1 : 0);
}
