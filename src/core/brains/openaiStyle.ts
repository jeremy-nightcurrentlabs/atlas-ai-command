// Talks to any server that speaks the OpenAI-style chat API: the built-in text engine
// (llama-server), LM Studio, vLLM and many others.
import crypto from 'node:crypto';
import { toldAs } from '../effort.ts';
import { pieces } from '../pace.ts';
import { type ChatMessage, type ChatRequest, type RunCtx, streamLines, httpError } from './types.ts';

const wire = (m: ChatMessage, thoughts = false): Record<string, unknown> => m.role === 'tool' ? { role: 'tool', tool_call_id: m.toolCallId, content: m.content }
  : m.toolCalls?.length ? { role: 'assistant', content: m.content ?? '', ...(thoughts && m.thought ? { reasoning_content: m.thought } : {}), tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) } })) }
  : m.images?.length ? { role: m.role, content: [{ type: 'text', text: m.content }, ...m.images.map(url => ({ type: 'image_url', image_url: { url } }))] }
  : { role: m.role, content: m.content, ...(thoughts && m.thought ? { reasoning_content: m.thought } : {}) };

/** How freely a model picks its words, with and without hidden thinking. */
export type Made = { thinking: Record<string, number>; plain: Record<string, number> };
/** What the makers of a model recommend on its page, by the kind and the name in its file. Without it the engine's own values count, which are made for no model in particular.
 *  Qwen also recommends a penalty for words that were used before when it does not think. Code and requests for tools repeat words all the time, so that one is left out. */
const MADE: [RegExp, Made][] = [
  [/qwen[-_ ]?4(?!b)/i, { thinking: { temperature: 1, top_p: 0.95, top_k: 20, min_p: 0 }, plain: { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0 } }],
];
/**
 * How a small model picks its words when it writes code and asks for tools (strength.ts), instead of its makers' values, which are made for talk.
 * temperature: lower, because one unlikely sign in a path, in a copied line or in JSON spoils the whole step; not 0, because then a small model that begins to repeat itself never gets out.
 * top_k and min_p: unlikely signs are not taken at all. Strong compression makes just those a little more likely than they were.
 * repeat_penalty 1 is none, and is said because some servers have one: code and JSON say the same words again and again, and with a penalty names and brackets go wrong.
 */
export const CAREFUL: Made = { thinking: { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0.05, repeat_penalty: 1 }, plain: { temperature: 0.3, top_p: 0.9, top_k: 20, min_p: 0.05, repeat_penalty: 1 } };
export const madeFor = (kind: string): Made | undefined => MADE.find(([re]) => re.test(kind))?.[1];

export type OpenAiOpts = {
  baseUrl: string;                 // ends before /chat/completions, for example http://127.0.0.1:1234/v1
  model?: string;
  apiKey?: string;
  llamaExtras?: boolean;           // the built-in engine understands a few extra request fields
  thinking?: boolean;              // false: ask the model to skip its hidden thinking phase
  levels?: string[];               // the levels of thinking its own template knows (see effort.ts)
  canSkip?: boolean;               // its own template can leave the thinking out
  lora?: number;                   // how strongly the add-on of a built-in model counts, 1 = as it was made. Sent with every request: the engine's own option for it cannot take a Windows path
  ownValues?: boolean;             // the owner gave the engine settings of their own: Atlas sends none
  made?: Made;                     // the settings its makers recommend, where Atlas knows them
};

export async function openAiChat(o: OpenAiOpts, req: ChatRequest, ctx: RunCtx): Promise<void> {
  const messages = req.messages.map(m => wire(m, o.llamaExtras));
  const continuing = req.partial.length > 0;
  // Continuing a half-written answer: hand the words so far back as the start of the reply.
  if (continuing) messages.push({ role: 'assistant', content: req.partial });
  const body: Record<string, unknown> = {
    messages, stream: true, stream_options: { include_usage: true },
    ...(o.model ? { model: o.model } : {}),
    ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.seed !== undefined ? { seed: req.seed } : {}),
    ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
  };
  if (o.llamaExtras) {
    body.timings_per_token = true;
    body.cache_prompt = true;
    if (o.lora !== undefined) body.lora = [{ id: 0, scale: o.lora }];
    // A reply that is being continued must not start a new hidden thinking phase.
    const plain = continuing || o.thinking === false || req.think === false;
    const level = plain ? undefined : toldAs(req.effort, o.levels ?? []);
    // One that cannot do without thinking, but knows levels of it, is told the least. One that can is not: Qwen4 refuses a level beside "no thinking".
    const least = req.think === false && !continuing && !o.canSkip && (o.levels?.length ?? 0) > 1 ? o.levels!.find(l => l === 'minimal' || l === 'low') : undefined;
    if (plain) body.chat_template_kwargs = { enable_thinking: false, ...(least ? { reasoning_effort: least } : {}) }; else if (level) body.chat_template_kwargs = { reasoning_effort: level };
    // Someone who asks for a temperature of their own gets that one, and the engine's other values with it.
    const made = req.careful && !o.ownValues ? CAREFUL : o.made; if (made && req.temperature === undefined) Object.assign(body, plain ? made.plain : made.thinking);
  }
  const ask = () => fetch(o.baseUrl.replace(/\/$/, '') + '/chat/completions', { redirect: 'error',
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(o.apiKey ? { Authorization: `Bearer ${o.apiKey}` } : {}) },
    body: JSON.stringify(body),
    signal: ctx.signal,
  });
  let res = await ask();
  // The template of a model may refuse what it is told about thinking, and says so before it writes a word. Then it is told less: an answer with some thinking is better than none.
  while (!res.ok && body.chat_template_kwargs && /jinja|chat.?template/i.test(await res.clone().text().catch(() => ''))) {
    const { reasoning_effort: level, ...rest } = body.chat_template_kwargs as Record<string, unknown>;
    if (level !== undefined && Object.keys(rest).length) body.chat_template_kwargs = rest; else delete body.chat_template_kwargs;
    await res.body?.cancel().catch(() => {}); res = await ask();
  }
  if (!res.ok) throw await httpError(res, 'The model server');
  let tin = 0, tout = 0, chunks = 0, exact = false, arrived = 0, finish: string | undefined, counts = o.llamaExtras === true;     // counts: the server says how many tokens it wrote with every piece
  // A request for tools arrives in pieces: the name once, the details as fragments of JSON text.
  const asked = new Map<number, { id: string; name: string; args: string }>();
  for await (const line of streamLines(res)) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (data === '[DONE]') break;
    let j: any;
    try { j = JSON.parse(data); } catch { continue; }
    if (j.error) throw new Error('The model server reported an error');
    const d = j.choices?.[0]?.delta;
    if (typeof j.choices?.[0]?.finish_reason === 'string') finish = j.choices[0].finish_reason;
    if (j.choices?.[0]?.finish_reason === 'length') ctx.onNote?.('reached the length limit');
    if (o.llamaExtras && typeof d?.reasoning_content === 'string') ctx.onThought?.(d.reasoning_content);
    if (d?.reasoning_content) { ctx.onThinking?.(typeof d.reasoning_content === 'string' ? pieces(d.reasoning_content) : 0); ctx.onWriting?.(); }
    if (typeof d?.content === 'string' && d.content) { chunks++; ctx.onDelta?.(d.content); }
    if (Array.isArray(d?.tool_calls)) ctx.onWriting?.();
    if (Array.isArray(d?.tool_calls)) for (const t of d.tool_calls) {
      const i = Number.isInteger(t?.index) ? t.index : 0;
      const cur = asked.get(i) ?? { id: '', name: '', args: '' };
      if (typeof t?.id === 'string' && t.id) cur.id = t.id;
      if (typeof t?.function?.name === 'string' && t.function.name && !cur.name) cur.name = t.function.name;
      if (typeof t?.function?.arguments === 'string') cur.args += t.function.arguments;
      if (cur.args.length < 200_000) asked.set(i, cur);
    }
    // Thinking and requests for tools are written at the same speed as words, so they count for the speed.
    for (const t of [d?.reasoning_content, d?.content, ...(Array.isArray(d?.tool_calls) ? d.tool_calls.map((c: any) => c?.function?.arguments) : [])]) if (typeof t === 'string' && t) arrived += pieces(t);
    if (typeof j.timings?.predicted_n === 'number') { counts = true; ctx.onPace?.(j.timings.predicted_n, false); }
    else if (!counts) ctx.onPace?.(arrived, true);
    if (j.timings) {
      tin = (j.timings.prompt_n ?? 0) + (j.timings.cache_n ?? 0);
      tout = j.timings.predicted_n ?? tout;
      exact = true;
    }
    if (j.usage) { tin = j.usage.prompt_tokens ?? tin; tout = j.usage.completion_tokens ?? tout; exact = true; if (typeof j.usage.completion_tokens === 'number') ctx.onPaceTotal?.(j.usage.completion_tokens); }
    ctx.onUsage?.(tin, exact ? tout : chunks);
  }
  const unreadable: { tool: string; chars: number }[] = [];
  if (asked.size && req.tools?.length) {
    ctx.onToolCalls?.([...asked.values()].filter(c => c.name).slice(0, 8).map(c => {
      let args: Record<string, any> = {}, bad = false;
      try { const p = JSON.parse(c.args || '{}'); if (p && typeof p === 'object' && !Array.isArray(p)) args = p; } catch { bad = true; unreadable.push({ tool: c.name.slice(0, 64), chars: c.args.length }); /* the tool will say what it needs */ }
      return { id: c.id || 'call_' + crypto.randomBytes(6).toString('hex'), name: c.name.slice(0, 64), args, ...(bad ? { bad: 'unreadable' as const } : {}) };
    }));
  }
  ctx.onEnd?.({ finish, unreadable });
}

export async function openAiListModels(baseUrl: string, apiKey?: string): Promise<string[]> {
  const res = await fetch(baseUrl.replace(/\/$/, '') + '/models', { redirect: 'error',
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {}, signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw await httpError(res, 'The model server');
  const j: any = await res.json();
  return (j.data ?? []).map((m: any) => String(m.id));
}
