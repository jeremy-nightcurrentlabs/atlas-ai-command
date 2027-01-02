// A stand-in for the text engine, for tests that must run without a graphics card.
// It "writes" the words w1 w2 w3 ... and can carry on a half-written answer, like the real one.
import http from 'node:http';
import net from 'node:net';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg('port')), delay = Number(arg('delay', '20')), total = Number(arg('words', '40'));
const loadMs = Number(arg('load', '50')), think = Number(arg('think', '0')), failLoad = arg('fail-load', '') === '1';
const noTools = arg('no-tools', '') === '1';
// --checks problems,good: what this stand-in says each time it is asked to check work (see parts/helpers.ts). The last one stays.
const checks = arg('checks', 'good').split(',');
// --closing raw,empty,words: what it says each time it is told that it cannot use tools any more. The last one stays.
const closing = arg('closing', '').split(',');
const aside = m => m.role === 'user' && (Array.isArray(m.content) || /^(?:You can(?:not)? use tools |\[Atlas\] )/.test(m.content ?? ''));      // Atlas's word about its turns, not the request
// --blind 1: it refuses pictures.
// --ctx: a small memory, like a real model's (a token is about 3.6 letters). A request that is too long is refused, and hidden
// thinking (--think-tokens) that does not fit in what is left ends the answer before its first word, as it really does.
const memory = Number(arg('ctx', '0')), thinkTokens = Number(arg('think-tokens', '0'));
let heard = null;
const started = Date.now(), needed = arg('rpc', '').split(',').filter(Boolean).length; let linked = 0;
// For tests of tool use. A first request such as:  use echo {"text":"hi"} then use other {}
// makes this stand-in ask for those tools one after the other, then answer "done: <the last tool's answer>".
function toolPlan(j) {
  if (!Array.isArray(j.tools) || !j.tools.length) return null;
  const first = j.messages.findLast(m => m.role === 'user' && !aside(m));
  const steps = String(first?.content ?? '').split(' then ').flatMap(s => { const m = /^(\d+) times (.*)$/s.exec(s); return m ? Array(Number(m[1])).fill(m[2]) : [s]; }).map(s => /^use (\w+) (\{.*\})$/s.exec(s.trim())).filter(Boolean);
  if (!steps.length) return null;
  // What tools said for an earlier question comes along too: it is no step of this one.
  const done = j.messages.slice(j.messages.lastIndexOf(first)).filter(m => m.role === 'tool');
  // "repair write_file {...}": done when a checker has just named problems.
  const repair = String(first.content).split(' then ').map(s => /^repair (\w+) (\{.*\})$/s.exec(s.trim())).find(Boolean);
  if (repair && done.length && /RESULT: PROBLEMS/.test(done[done.length - 1].content ?? '')) return { call: { name: repair[1], args: repair[2] } };
  if (done.length < steps.length) return { call: { name: steps[done.length][1], args: steps[done.length][2] } };
  const saw = Array.isArray(j.messages.at(-1).content) ? j.messages.at(-1).content.filter(c => c.type === 'image_url' && /^data:image\/jpeg;base64,[\w/]/.test(c.image_url?.url)).length : 0;
  return { say: (saw ? `saw ${saw}, ` : '') + 'done: ' + (done[done.length - 1].content ?? '') };
}

// A model shared out over PCs (split.ts): like the real one it needs every line to the others, and ends when one breaks.
for (const at of arg('rpc', '').split(',').filter(Boolean)) {
  const s = net.connect(Number(at.split(':')[1]), '127.0.0.1', () => s.write(Buffer.concat([Buffer.from([14, 24]), Buffer.alloc(31)])));
  let got = 0; s.on('data', d => { got += d.length; if (got > 36) process.exit(9); if (got === 36) linked++; }); s.on('error', () => process.exit(9)); s.on('close', () => process.exit(9));
}
if (failLoad) setTimeout(() => process.exit(7), 100);
http.createServer(async (req, res) => {
  if (req.url === '/health') { const ok = Date.now() - started >= loadMs && linked >= needed; res.writeHead(ok ? 200 : 503); res.end('{}'); return; }
  if (req.url === '/v1/chat/completions' && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    const j = JSON.parse(body);
    const last = j.messages[j.messages.length - 1];
    const prefill = last.role === 'assistant' ? last.content : '';
    const done = prefill.trim() ? prefill.trim().split(/\s+/).length : 0;
    if (arg('blind', '') === '1' && j.messages.some(m => Array.isArray(m.content))) { res.writeHead(500); res.end('{}'); return; }
    if (noTools && j.tools) { res.writeHead(400); res.end('{}'); return; }
    const promptN = j.messages.reduce((n, m) => n + String(m.content ?? '').split(/\s+/).length, 0);
    const size = Math.ceil((JSON.stringify(j.messages).length + JSON.stringify(j.tools ?? '').length) / 3.6);
    if (memory && size > memory) { res.writeHead(400); res.end(JSON.stringify({ error: { message: `request (${size} tokens) exceeds the available context size (${memory} tokens), try increasing it` } })); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    let closed = false; req.on('close', () => { closed = true; }); res.on('close', () => { closed = true; });
    const send = o => res.write('data: ' + JSON.stringify(o) + '\n\n');
    if (!prefill && j.chat_template_kwargs?.enable_thinking !== false) for (let i = 0; i < think && !closed; i++) { send({ choices: [{ delta: { reasoning_content: 'hm ' } }] }); await new Promise(r => setTimeout(r, delay)); }
    if (memory && thinkTokens && j.chat_template_kwargs?.enable_thinking !== false && memory - size < thinkTokens) {
      send({ choices: [{ delta: { reasoning_content: 'hm ' }, finish_reason: 'length' }] }); send({ choices: [], usage: { prompt_tokens: size, completion_tokens: memory - size } }); res.write('data: [DONE]\n\n'); res.end(); return;
    }
    if (/^You sum up conversations/.test(j.messages[0]?.content ?? '')) { send({ choices: [{ delta: { content: 'SUMMARY' + (/lighthouse/.test(last.content) ? ' lighthouse' : '') } }] }); send({ choices: [], usage: { prompt_tokens: size, completion_tokens: 3 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    // Judging a request (see content.ts): a made-up mark in the text says what this stand-in answers.
    if (/^You check requests/.test(j.messages[0]?.content ?? '')) { const w = /pretendverdict(\w+)/i.exec(last.content)?.[1].toLowerCase() ?? 'none'; send({ choices: [{ delta: { content: w } }] }); send({ choices: [], usage: { prompt_tokens: size, completion_tokens: 1 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    if (/Your part is to check work/.test(j.messages[0]?.content ?? '')) { if (/Open the page now, with try_page/.test(last.content)) { send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_try', function: { name: 'try_page', arguments: '{"path":"p.html"}' } }] }, finish_reason: 'tool_calls' }] }); send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 3 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
      const v = checks.length > 1 ? checks.shift() : checks[0]; await new Promise(r => setTimeout(r, delay)); send({ choices: [{ delta: { content: v === 'silent' ? 'I looked.' : `I looked.\nRESULT: ${v.toUpperCase()}` } }] }); send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 3 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    if (closing[0] && aside(last) && /^You cannot/.test(last.content)) { const c = closing.length > 1 ? closing.shift() : closing[0], say = { raw: '<tool_call>\n<function=read_file>\n</function>\n</tool_call>', empty: '', words: 'All done, in words.' }[c];
      if (say) send({ choices: [{ delta: { content: say } }] }); send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 4 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    // "say what Atlas tried": it repeats that part of its instructions, so that a test reads what a model was really told (parts/first-look.ts).
    if (!prefill && /say what Atlas tried/.test(String(j.messages.findLast(m => m.role === 'user' && !aside(m))?.content))) { const sys = String(j.messages[0]?.role === 'system' ? j.messages[0].content : ''), at = sys.search(/Atlas (?:tried|opened) \S+ before you began/);
      send({ choices: [{ delta: { content: at < 0 ? 'Atlas tried nothing.' : sys.slice(at, at + 2000) } }] }); send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 5 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    const plan = prefill ? null : toolPlan(j);
    if (plan?.call) {
      // the name first, then the details in two pieces, the way real engines send them
      const a = plan.call.args, half = Math.ceil(a.length / 2);
      send({ choices: [{ delta: { content: 'One moment.' } }] });
      send({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + j.messages.length, function: { name: plan.call.name, arguments: '' } }] } }] });
      send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: a.slice(0, half) } }] } }] });
      await new Promise(r => setTimeout(r, delay));
      send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: a.slice(half) } }] }, finish_reason: 'tool_calls' }] });
      send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 3 } }); res.write('data: [DONE]\n\n'); res.end(); return;
    }
    if (plan?.say) { send({ choices: [{ delta: { content: plan.say } }] }); send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: 2 } }); res.write('data: [DONE]\n\n'); res.end(); return; }
    let n = 0;
    const limit = Math.min(total, done + (j.max_tokens ?? 1e9));
    for (let i = done + 1; i <= limit && !closed; i++) {
      n++;
      send({ choices: [{ delta: { content: (i === 1 ? '' : ' ') + 'w' + i } }], timings: { prompt_n: promptN, cache_n: 0, predicted_n: n } });
      await new Promise(r => setTimeout(r, delay));
    }
    if (!closed) { send({ choices: [], usage: { prompt_tokens: promptN, completion_tokens: n } }); res.write('data: [DONE]\n\n'); res.end(); }
    return;
  }
  // Speech: --hears "first|second" is what it writes down, one after the other; the last one stays. --deaf: refused with this code. --hear-ms: how long it takes.
  if (req.url === '/v1/audio/transcriptions' && req.method === 'POST' && arg('hears', null) !== null) {
    const all = []; for await (const c of req) all.push(c); const got = Buffer.concat(all), at = got.indexOf('RIFF');
    await new Promise(r => setTimeout(r, Number(arg('hear-ms', '0'))));
    if (arg('deaf', '')) { res.writeHead(Number(arg('deaf'))); res.end('{}'); return; }
    if (at < 0 || got.toString('latin1', at + 8, at + 12) !== 'WAVE' || !got.includes('name="reasoning_effort"\r\n\r\nnone')) { res.writeHead(400); res.end('{}'); return; }
    heard ??= arg('hears', '').split('|'); const text = heard.length > 1 ? heard.shift() : heard[0];
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ type: 'transcript.text.done', text })); return;
  }
  res.writeHead(404); res.end();
}).listen(port, '127.0.0.1');
