// A stand-in for the companies whose models work with a key: Anthropic, OpenAI, xAI, Google and OpenRouter, each in its own way of talking.
// For tests and for looking at the screens:   node tools/dev/fake-online.mjs [port]   prints its address. The key it takes is "good-key-123".
//
// What it does goes by the last words of the person: READ asks for two files at once and then says what they hold; anything else is repeated.
// It is as strict as the companies are about what has to come back: Claude's thoughts, OpenAI's reasoning, Gemini's signature.
import http from 'node:http';

export const GOOD = 'good-key-123';
const FILES = ['a.txt', 'b.txt'];

export async function onlineService(port = 0) {
  /** odd.answer(who, body, res) may answer instead. seen: every request that got in. */
  const odd = {}, seen = { bodies: [], heads: [], paths: [], refused: 0 };
  let n = 0;
  const srv = http.createServer(async (q, s) => {
    let raw = ''; for await (const c of q) raw += c;
    const u = new URL(q.url, 'http://x'), who = u.pathname.split('/')[1], at = u.pathname.slice(who.length + 1), h = q.headers;
    const json = (code, o, more = {}) => { s.writeHead(code, { 'Content-Type': 'application/json', ...more }); s.end(JSON.stringify(o)); };
    seen.paths.push(who + at); seen.heads.push(h);
    if ((h['x-api-key'] ?? h['x-goog-api-key'] ?? h.authorization?.slice(7)) !== GOOD) {
      seen.refused++;
      if (who === 'google') return json(400, { error: { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } });
      return json(401, { error: { type: 'authentication_error', code: 'invalid_api_key', message: `Incorrect API key provided: ${h.authorization}` } });
    }
    if (q.method === 'GET') return json(200, LISTS[who + at] ?? {});
    const b = JSON.parse(raw); seen.bodies.push(b);
    if (await odd.answer?.(who, b, s)) return;
    s.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const ev = o => s.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`), no = why => { ev({ error: { code: 400, message: why }, type: 'error' }); s.end(); };
    const id = ++n;

    if (who === 'anthropic') {
      const last = b.messages.at(-1), text = last.content.filter(x => x.type === 'text').map(x => x.text).join(' '), got = b.messages.flatMap(m => m.content).filter(x => x.type === 'tool_result');
      ev({ type: 'message_start', message: { model: odd.by ?? b.model, usage: { input_tokens: 10, cache_creation_input_tokens: 30, cache_read_input_tokens: 60, output_tokens: 1 } } });
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }); ev({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: `seal-${id}` } }); ev({ type: 'content_block_stop', index: 0 });
      const say = t => { ev({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }); for (const p of t.split(/(?<= )/)) ev({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: p } }); ev({ type: 'content_block_stop', index: 1 }); };
      const end = stop => { ev({ type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 20 } }); ev({ type: 'message_stop' }); s.end(); };
      if (last.content.some(x => x.type === 'tool_result')) { say(files(got.map(x => x.content))); return end('end_turn'); }
      if (/READ/.test(text) && b.tools) {
        say('I look.');
        for (const [i, f] of FILES.entries()) { ev({ type: 'content_block_start', index: i + 2, content_block: { type: 'tool_use', id: `toolu_${id}_${i}`, name: 'read_file', input: {} } }); for (const p of [`{"pa`, `th":"${f}"}`]) ev({ type: 'content_block_delta', index: i + 2, delta: { type: 'input_json_delta', partial_json: p } }); ev({ type: 'content_block_stop', index: i + 2 }); }
        return end('tool_use');
      }
      say(`I read: ${text}`); return end('end_turn');
    }

    if (who === 'openai' || who === 'xai') {
      const last = b.input.at(-1), text = typeof last.content === 'string' ? last.content : (last.content ?? []).filter(x => x.type === 'input_text').map(x => x.text).join(' ');
      const done = () => { ev({ type: 'response.completed', response: { usage: { input_tokens: 100, output_tokens: 20 } } }); s.end(); }, say = t => ev({ type: 'response.output_text.delta', delta: t });
      if (last.type === 'function_call_output') { say(files(b.input.filter(x => x.type === 'function_call_output').map(x => x.output))); return done(); }
      if (/READ/.test(text) && b.tools) {
        ev({ type: 'response.output_item.done', item: { type: 'reasoning', id: `rs_${id}`, encrypted_content: `seal-${id}`, summary: [] } });
        for (const [i, f] of FILES.entries()) ev({ type: 'response.output_item.done', item: { type: 'function_call', id: `fc_${id}_${i}`, call_id: `call_${id}_${i}`, name: 'read_file', arguments: JSON.stringify({ path: f }) } });
        return done();
      }
      say('I read: '); say(text); return done();
    }

    // Google and OpenRouter
    const last = b.messages.at(-1), text = typeof last.content === 'string' ? last.content : (last.content ?? []).filter(x => x.type === 'text').map(x => x.text).join(' ');
    const bit = (delta, more = {}) => ev({ choices: [{ index: 0, delta, ...more }] }), done = finish => { bit({ content: '' }, { finish_reason: finish }); ev({ choices: [], usage: { prompt_tokens: 100, completion_tokens: who === 'google' ? 15 : 20, total_tokens: 120 } }); ev('[DONE]'); s.end(); };
    if (who === 'google' && b.messages.some(m => m.tool_calls && !m.tool_calls[0].extra_content?.google?.thought_signature)) return no('Function call is missing a thought_signature');
    s.write(': OPENROUTER PROCESSING\n\n');
    if (last.role === 'tool') { bit({ content: files(b.messages.filter(m => m.role === 'tool').map(m => m.content)) }); return done('stop'); }
    if (/READ/.test(text) && b.tools) {
      if (who === 'openrouter') { bit({ reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'I will ' }] }); bit({ reasoning_details: [{ type: 'reasoning.text', index: 0, text: 'look', signature: `seal-${id}` }] }); }
      // Google sends every request with the number 0, OpenRouter counts them and sends the details in pieces.
      for (const [i, f] of FILES.entries()) {
        if (who === 'google') bit({ tool_calls: [{ index: 0, id: `g-${id}-${i}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: f }) }, ...(i ? {} : { extra_content: { google: { thought_signature: `seal-${id}` } } }) }] });
        else { bit({ tool_calls: [{ index: i, id: `functions.read_file:${id}${i}`, type: 'function', function: { name: 'read_file', arguments: '{"pa' } }] }); bit({ tool_calls: [{ index: i, function: { arguments: `th":"${f}"}` } }] }); }
      }
      return done('tool_calls');
    }
    bit({ content: 'I read: ' }); bit({ content: text }); return done('stop');
  });
  await new Promise(r => srv.listen(port, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${srv.address().port}`;
  return { origin, at: { ...Object.fromEntries(['anthropic', 'openai', 'google', 'openrouter', 'xai'].map(w => [w, `${origin}/${w}`])), waitMs: 5 }, odd, seen, close: () => { srv.closeAllConnections(); srv.close(); } };
}
const files = all => `Files say ${all.map(x => /apple|banana/.exec(x)?.[0] ?? 'nothing').join(' and ')}`;

const yes = { supported: true }, can = { effort: { supported: true, low: yes, medium: yes, high: yes, xhigh: yes, max: yes }, thinking: { supported: true, types: { adaptive: yes, enabled: { supported: false } } }, image_input: yes };
const LISTS = {
  'anthropic/models': { data: [{ id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6', max_input_tokens: 1_000_000, max_tokens: 128_000, capabilities: can, allowed_fallback_models: ['claude-opus-5-5'] }, { id: 'claude-sonnet-5-6', display_name: 'Claude Sonnet 5.6', max_input_tokens: 1_000_000, max_tokens: 128_000, capabilities: can, allowed_fallback_models: ['claude-sonnet-5-5'] },
    { id: 'claude-haiku-4-5-20251001', display_name: 'Claude Haiku 4.5', max_input_tokens: 200_000, max_tokens: 64_000, capabilities: { effort: { supported: false }, thinking: { supported: true, types: { adaptive: { supported: false }, enabled: yes } }, image_input: yes } }] },
  'openai/models': { data: [{ id: 'gpt-4o', created: 1 }, { id: 'gpt-6.2-sol', created: 5 }, { id: 'gpt-6-luna', created: 4 }, { id: 'gpt-6.2-sol-2026-11-20', created: 5 }, { id: 'gpt-realtime-2', created: 6 }, { id: 'text-embedding-3-large', created: 1 }] },
  'google/models': { models: [{ name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', inputTokenLimit: 1_048_576, outputTokenLimit: 65_536, thinking: true, supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-4-neon', displayName: 'Gemini 4 Neon', inputTokenLimit: 1_048_576, outputTokenLimit: 65_536, thinking: true, supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] }] },
  'xai/models': { data: [{ id: 'grok-4.7', created: 9, context_length: 500_000, prompt_text_token_price: 20_000, completion_text_token_price: 60_000, capabilities: { reasoning_effort: ['low', 'medium', 'high', 'xhigh'] } }, { id: 'grok-imagine-image', created: 9 }] },
  'openrouter/key': { data: { label: 'x', limit_remaining: 5 } },
  'openrouter/models': { data: [{ id: 'deepseek/deepseek-v4', name: 'DeepSeek: DeepSeek V4', context_length: 163_840, pricing: { prompt: '0.0000003', completion: '0.0000012' }, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, top_provider: { max_completion_tokens: 32_000 }, supported_parameters: ['tools', 'reasoning', 'temperature', 'seed', 'top_p'] },
    { id: 'someone/poet:free', name: 'Poet (free)', context_length: 32_000, pricing: { prompt: '0', completion: '0' }, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['max_tokens'] }, { id: 'openrouter/auto', name: 'Auto Router', context_length: 2_000_000, pricing: { prompt: '-1', completion: '-1' }, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'] },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `lab/model-${i + 1}`, name: `Lab: Model ${i + 1}`, context_length: 128_000, pricing: { prompt: '0.000001', completion: '0.000002' }, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'] }))] },
};

if (process.argv[1]?.endsWith('fake-online.mjs')) console.log((await onlineService(Number(process.argv[2] ?? 0))).origin);
