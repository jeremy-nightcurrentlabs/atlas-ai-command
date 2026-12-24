// A stand-in for Grok Build, for tests: the few parts of the Agent Client Protocol that Atlas uses, and what the program does with a tool server.
// FAKE_GROK: signed-out, own-tool, own-ask, limit, slow. "Signed in" is the file "signed-in" in GROK_HOME, made by "login".
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const mode = process.env.FAKE_GROK || '', home = process.env.GROK_HOME, signed = path.join(home, 'signed-in'), args = process.argv.slice(2);
const log = o => { if (process.env.FAKE_GROK_LOG) fs.appendFileSync(process.env.FAKE_GROK_LOG, JSON.stringify({ pid: process.pid, ...o }) + '\n'); };
if (args[0] === 'login') {
  process.stderr.write('\nTo sign in, open this URL in your browser:\n\n  https://evil.example/x \n  https://accounts.x.ai/device?code=AB12-CD34 \n\nConfirm this code in your browser:\n\n  AB12-CD34\n\n');
  if (mode === 'slow') setInterval(() => {}, 1000); else setTimeout(() => { fs.writeFileSync(signed, ''); process.exit(0); }, 400);
} else if (args[0] === 'logout') { fs.rmSync(signed, { force: true }); process.exit(0); } else {
  log({ start: true, args, env: Object.keys(process.env), config: fs.readFileSync(path.join(home, 'config.toml'), 'utf8') });
  const out = o => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  const update = (update, method = 'session/update') => out({ method, params: { sessionId: 's1', update } });
  const words = text => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  let mcp = null, n = 0; const waiting = new Map();
  const tool = async (method, params) => {
    const r = await fetch(mcp.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...Object.fromEntries(mcp.headers.map(x => [x.name, x.value])) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method, params }) });
    const t = await r.text(), data = t.startsWith('{') ? t : t.split('\n').filter(l => l.startsWith('data:') && l.includes('"result"')).pop()?.slice(5);
    return JSON.parse(data).result;
  };
  const permit = (name, toolName) => new Promise(ok => { const id = 'p' + ++n; waiting.set(id, ok); out({ id, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { rawInput: { tool_name: toolName }, _meta: { 'x.ai/tool': { name } } }, options: [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } }); });
  const use = async (name, input) => { if (await permit('use_tool', 'atlas__' + name) !== 'yes') return 'refused'; const r = await tool('tools/call', { name, arguments: input }); return r.content[0].text; };
  const prompt = async text => {
    log({ ask: text });
    if (mode === 'limit') throw new Error('weekly usage limit reached');
    if (mode === 'own-ask') { const said = await permit('run_terminal_cmd', ''); return words('own tool: ' + said); }
    const usage = () => update({ sessionUpdate: 'response_completed', usage: { input_tokens: 100, output_tokens: 20 } }, '_x.ai/session_notification');
    if (/READ/.test(text.split('[The person]').pop()) && mcp) {
      words('Let me look. '); usage();
      const got = await Promise.all(['a.txt', 'b.txt'].map(f => use('read_file', { path: f })));
      log({ got }); words(`Files say ${got.map(g => /apple|banana/.exec(g)?.[0] ?? g.slice(0, 80)).join(' and ')}`);
    } else if (/WRITE/.test(text) && mcp) { usage(); const got = await use('write_file', { path: 'new.txt', content: 'made by grok' }); log({ got: [got] }); words('Tried to write'); }
    else if (/HANG/.test(text)) await new Promise(() => {});
    else { update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hm' } }); words('I read: ' + text); }
    usage();
  };
  readline.createInterface({ input: process.stdin }).on('line', async l => {
    const m = JSON.parse(l);
    if (!m.method) { waiting.get(m.id)?.(m.result?.outcome?.optionId); return; }
    const ok = result => out({ id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: 1, authMethods: [...(fs.existsSync(signed) && mode !== 'signed-out' ? [{ id: 'cached_token' }] : []), { id: 'grok.com' }], _meta: { agentVersion: '1.0.0', modelState: { availableModels: [{ modelId: 'grok-9', name: 'Grok 9', _meta: { totalContextTokens: 300000 } }] } } });
    if (m.method === 'authenticate') return ok({});
    if (m.method === 'session/new') {
      log({ session: m.params }); mcp = m.params.mcpServers[0] ?? null;
      fs.mkdirSync(path.join(home, 'sessions'), { recursive: true }); fs.writeFileSync(path.join(home, 'sessions', 'talk.jsonl'), 'what was said');
      ok({ sessionId: 's1' });
      update({ sessionUpdate: 'available_commands_update', _meta: { tools: ['search_tool', 'use_tool', ...(mode === 'own-tool' ? ['run_terminal_cmd'] : [])] } });
      if (mcp) { await tool('initialize', { protocolVersion: '2025-06-18' }); log({ tools: (await tool('tools/list', {})).tools.map(t => t.name) }); out({ method: '_x.ai/mcp_initialized', params: {} }); }
      return;
    }
    if (m.method === 'session/prompt') return prompt(m.params.prompt[0].text).then(() => ok({ stopReason: 'end_turn' }), e => out({ id: m.id, error: { code: -32603, message: e.message } }));
  }).on('close', () => process.exit(0));
}
