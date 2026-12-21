// A stand-in connector program for tests: speaks the Model Context Protocol on its input and output.
// It reports the arguments and environment it was started with, so tests can see what Atlas hands a connector.
import readline from 'node:readline';
const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const tools = [
  { name: 'echo', description: 'Says back what it was given.', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  { name: 'started-with', description: 'Reports how this program was started.', inputSchema: { type: 'object' } },
  { name: 'fail', description: 'Always reports a problem.', inputSchema: { type: 'object' } },
];
readline.createInterface({ input: process.stdin }).on('line', line => {
  let m; try { m = JSON.parse(line); } catch { return; }
  if (m.id === undefined) return;
  if (m.method === 'initialize') return send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Stand-in connector', version: '1' } } });
  if (m.method === 'tools/list') return send({ jsonrpc: '2.0', id: m.id, result: m.params?.cursor ? { tools: tools.slice(2) } : { tools: tools.slice(0, 2), nextCursor: 'more' } });
  if (m.method === 'tools/call') {
    const { name, arguments: a } = m.params;
    if (name === 'echo') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'you said: ' + a.text }] } });
    if (name === 'started-with') return send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ args: process.argv.slice(2), env: Object.keys(process.env), cwd: process.cwd() }) }] } });
    if (name === 'fail') return send({ jsonrpc: '2.0', id: m.id, result: { isError: true, content: [{ type: 'text', text: 'it did not work' }] } });
  }
  send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no such method' } });
});
