// A stand-in for an Ollama server (an external brain Atlas does not own).
import http from 'node:http';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const port = Number(arg('port')), delay = Number(arg('delay', '20')), total = Number(arg('words', '30'));
let unloads = 0;
// For tests of tool use. A first request such as:  use echo {"text":"hi"} then use other {}
// makes this stand-in ask for those tools one after the other, then answer "done: <the last tool's answer>".
function toolPlan(j) {
  if (!Array.isArray(j.tools) || !j.tools.length) return null;
  const first = j.messages.find(m => m.role === 'user');
  const steps = String(first?.content ?? '').split(' then ').map(s => /^use (\w+) (\{.*\})$/s.exec(s.trim())).filter(Boolean);
  if (!steps.length) return null;
  const done = j.messages.filter(m => m.role === 'tool');
  if (done.length < steps.length) return { call: { name: steps[done.length][1], args: steps[done.length][2] } };
  return { say: 'done: ' + (done[done.length - 1].content ?? '') };
}

http.createServer(async (req, res) => {
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.url === '/api/tags') return json(200, { models: [{ name: 'tiny:latest', size: 1000 * 1048576 }] });
  if (req.url === '/api/ps') return json(200, { models: [] });
  if (req.url === '/unloads') return json(200, { unloads });
  let body = ''; for await (const c of req) body += c;
  if (req.url === '/api/generate') { unloads++; return json(200, { done: true }); }
  if (req.url === '/api/chat') {
    const j = JSON.parse(body);
    const last = j.messages[j.messages.length - 1];
    const prefill = last.role === 'assistant' ? last.content : '';
    const done = prefill.trim() ? prefill.trim().split(/\s+/).length : 0;
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    const plan = prefill ? null : toolPlan(j);
    if (plan?.call) { res.write(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: [{ function: { name: plan.call.name, arguments: JSON.parse(plan.call.args) } }] }, done: false }) + '\n'); res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 5, eval_count: 1 }) + '\n'); res.end(); return; }
    if (plan?.say) { res.write(JSON.stringify({ message: { role: 'assistant', content: plan.say }, done: false }) + '\n'); res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 5, eval_count: 2 }) + '\n'); res.end(); return; }
    let closed = false; res.on('close', () => { closed = true; });
    let n = 0;
    for (let i = done + 1; i <= total && !closed; i++) { n++; res.write(JSON.stringify({ message: { role: 'assistant', content: (i === 1 ? '' : ' ') + 'w' + i }, done: false }) + '\n'); await new Promise(r => setTimeout(r, delay)); }
    if (!closed) { res.write(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: 11, eval_count: n }) + '\n'); res.end(); }
    return;
  }
  json(404, {});
}).listen(port, '127.0.0.1');
