// A stand-in for the Claude Code program, for tests: the same switches, the same lines in and out, and a real use of the tools it is given.
// What it does follows from the newest words it was sent. FAKE_CLAUDE names a state: signed-out, old, key, own-tools.
import fs from 'node:fs';
import readline from 'node:readline';
const args = process.argv.slice(2), state = process.env.FAKE_CLAUDE ?? '';
const val = f => args[args.indexOf(f) + 1];
if (args[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (args[0] === '--help') { console.log(state === 'old' ? '--tools --mcp-config' : '--restricted --tools --strict-mcp-config --mcp-config --allowedTools --permission-prompts --no-session-persistence --include-partial-messages --setting-sources'); process.exit(0); }
if (args[0] === 'auth') { const out = state === 'signed-out'; console.log(JSON.stringify(out ? { loggedIn: false, authMethod: 'none' } : { loggedIn: true, authMethod: state === 'key' ? 'api_key' : 'claude.ai', email: 'someone@example.com', subscriptionType: 'max' })); process.exit(out ? 1 : 0); }

const LOG = process.env.FAKE_CLAUDE_LOG;
const note = o => { if (LOG) fs.appendFileSync(LOG, JSON.stringify({ pid: process.pid, ...o }) + '\n'); };
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const mcp = JSON.parse(fs.readFileSync(val('--mcp-config'), 'utf8')).mcpServers.atlas;
note({ start: true, args, system: fs.readFileSync(val('--system-prompt-file'), 'utf8'), env: Object.keys(process.env), cwd: fs.readdirSync(process.cwd()) });
let n = 0, tools = [];
async function rpc(method, params, id = ++n) {
  const r = await fetch(mcp.url, { method: 'POST', headers: { ...mcp.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
  const t = await r.text();
  const m = t.startsWith('{') ? [JSON.parse(t)] : t.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
  return m.find(x => x.id === id)?.result;
}
if (mcp) { await rpc('initialize', { protocolVersion: '2025-11-25' }); tools = (await rpc('tools/list')).tools.map(t => t.name); }

const ev = event => out({ type: 'stream_event', event, parent_tool_use_id: null });
let msg = 0;
/** One answer of the model: words, and the tools it wants. Gives back what the tools said. */
async function say(text, uses = []) {
  const id = 'msg_' + process.pid + '_' + ++msg;
  ev({ type: 'message_start', message: { id, usage: { input_tokens: 100, output_tokens: 1 } } });
  for (const w of text.match(/\S+\s*/g) ?? []) ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } });
  const calls = uses.map(([name, input], i) => ({ id: `${id}_use${i}`, name: 'mcp__atlas__' + name, input }));
  for (const c of calls) { ev({ type: 'content_block_start', content_block: { type: 'tool_use', id: c.id, name: c.name, input: {} } }); ev({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } }); }
  ev({ type: 'message_delta', delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } });
  ev({ type: 'message_stop' });
  const got = [];
  for (const c of calls) got.push((await rpc('tools/call', { name: c.name.slice(12), arguments: c.input, _meta: { 'claudecode/toolUseId': c.id, progressToken: 1 } })).content[0].text);
  if (got.length) note({ got });
  return got;
}
for await (const l of readline.createInterface({ input: process.stdin })) {
  const ask = JSON.parse(l).message.content; note({ ask });
  out({ type: 'system', subtype: 'init', tools: [...tools.map(t => 'mcp__atlas__' + t), ...(state === 'own-tools' ? ['Bash'] : [])], mcp_servers: mcp ? [{ name: 'atlas', status: 'connected' }] : [], apiKeySource: 'none' });
  if (state === 'own-tools') await new Promise(r => setTimeout(r, 300));
  const last = ask.split('\n').at(-1);
  if (/LIMIT/.test(last)) { out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 } }); out({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit: secret words" }); continue; }
  if (/LOGIN/.test(last)) { out({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }); continue; }
  if (/DIE/.test(last)) process.exit(3);
  if (/SLOW/.test(last)) { await say('Slow'); await new Promise(r => setTimeout(r, 60_000)); }
  let words = `I read: ${last}`;
  if (/READ/.test(last)) { const got = await say('I look first.', [['read_file', { path: 'a.txt' }], ['read_file', { path: 'b.txt' }]]); words = `Files say ${got.map(g => /(apple|banana)/.exec(g)?.[0] ?? 'nothing').join(' and ')}`; }
  if (/WRITE/.test(last)) { const got = await say('', [['write_file', { path: 'made.txt', content: 'made by claude' }]]); words = `Written: ${got[0].slice(0, 60)}`; }
  if (/ENDLESS/.test(last)) for (let i = 0; i < 100; i++) await say('', [['read_file', { path: 'a.txt' }]]);
  await say(words);
  out({ type: 'result', subtype: 'success', is_error: false, result: words, stop_reason: 'end_turn' });
}
