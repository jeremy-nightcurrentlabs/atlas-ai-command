// Claude, through Anthropic's own Messages API: https://platform.claude.com/docs/en/api/messages
// Atlas uses no packages in the core, so the requests are written out here.
import { pieces } from '../pace.ts';
import type { ToolCall } from '../tools/types.ts';
import { broke, brokeOff, declined, handOver, keepRound, keptRound, levelFor, readCall, safeId, send, turnsOf, type Knows, type OnlineError, type OnlineModel, type Price, type Turn } from './online-shared.ts';
import { streamLines, type ChatRequest, type RunCtx } from './types.ts';

// Which other Claude model may step in when the safety check of the chosen one declines, and that a thought which no longer fits the conversation is left out, not refused.
const STEP_IN = 'server-side-fallback-2026-07-01', BINDING = 'thinking-binding-controls-2026-08-01';
const ROOM_TO_THINK = 16_000;
type Block = Record<string, any> & { type: string };

/** US dollars for a million tokens, from Anthropic's price list of December 2026. The API does not say them. Haiku 5.5 costs five times this for requests over 100,000 tokens. */
const PRICES: Record<string, Price> = {
  'claude-fable-5-2': { in: 8, out: 40 }, 'claude-fable-5-1': { in: 10, out: 50 }, 'claude-fable-5': { in: 10, out: 50 },
  'claude-opus-5-6': { in: 4, out: 20 }, 'claude-opus-5-5': { in: 4, out: 20 }, 'claude-opus-5': { in: 5, out: 25 }, 'claude-opus-4-8': { in: 5, out: 25 }, 'claude-opus-4-7': { in: 5, out: 25 }, 'claude-opus-4-6': { in: 5, out: 25 },
  'claude-sonnet-5-6': { in: 2, out: 10 }, 'claude-sonnet-5-5': { in: 2, out: 10 }, 'claude-sonnet-5': { in: 2, out: 10 }, 'claude-sonnet-4-6': { in: 3, out: 15 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 }, 'claude-haiku-4-5': { in: 1, out: 5 },
};

export async function claudeModels(key: string | undefined, signal: AbortSignal): Promise<OnlineModel[]> {
  const get = (more: Record<string, string>) => send('anthropic', '/models?limit=1000', { key, signal, headers: more });
  // Asked with this name, the list also says for which models another one may step in.
  const res = await get({ 'anthropic-beta': STEP_IN }).catch((e: OnlineError) => { if (!e.bare) throw e; return get({}); });
  const list = (await res.json() as any)?.data;
  return (Array.isArray(list) ? list : []).filter((m: any) => typeof m?.id === 'string').map((m: any) => {
    const can = m.capabilities ?? {}, price = PRICES[m.id.replace(/-\d{8}$/, '')];
    const levels = Object.entries(can.effort ?? {}).filter(([, v]) => (v as any)?.supported === true).map(([k]) => k);
    const knows: Knows = { ...(levels.length ? { levels } : {}), ...(can.thinking?.types?.adaptive?.supported ? { thinks: true } : {}), ...(m.allowed_fallback_models?.length ? { stepIn: true } : {}), sees: can.image_input?.supported !== false, ...(m.max_tokens > 0 ? { out: m.max_tokens } : {}) };
    return { id: m.id, name: m.display_name || m.id, ...(m.max_input_tokens > 0 ? { ctx: m.max_input_tokens } : {}), ...(price ? { price } : {}), knows };
  });
}

const picture = (url: string): Block[] => { const m = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(url); return m ? [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }] : []; };

/** The conversation as Claude reads it. bare: without what only the model itself understands (its sealed thoughts). */
function wire(turns: Turn[], of: string, bare: boolean): { role: 'user' | 'assistant'; content: Block[] }[] {
  const out: { role: 'user' | 'assistant'; content: Block[] }[] = [];
  let mark = -1;                       // the last message that will still be there in the next round
  for (const t of turns) {
    if (t.who === 'person') out.push({ role: 'user', content: [...t.images.flatMap(picture), ...(t.text.trim() || !t.images.length ? [{ type: 'text', text: t.text }] : [])] });
    else {
      out.push({ role: 'assistant', content: (bare ? undefined : keptRound<Block[]>(of, t)) ?? [...(t.text ? [{ type: 'text', text: t.text }] : []), ...t.calls.map(c => ({ type: 'tool_use', id: safeId(c.id), name: c.name, input: c.args ?? {} }))] });
      // All answers of one round go back in one message.
      if (t.calls.length) out.push({ role: 'user', content: t.calls.map((c, i) => ({ type: 'tool_result', tool_use_id: safeId(c.id), content: t.answers[i] })) });
    }
    if (t.who === 'model' || !t.own) mark = out.length - 1;
  }
  // Everything up to here is read from Anthropic's cache in the next round, for a small part of the price. What Atlas says for one round only comes after it.
  const last = out[mark]?.content;
  if (last?.length) last[last.length - 1] = { ...last.at(-1)!, cache_control: { type: 'ephemeral' } };
  return out;
}

/** What goes back in the next round. After another model stepped in, only words stay of what the first one began. */
function toKeep(blocks: Block[]): Block[] {
  const at = blocks.findLastIndex(b => b.type === 'fallback');
  return blocks.filter((b, i) => (b.type !== 'text' || b.text) && (i >= at || ['text', 'fallback'].includes(b.type)));
}

export async function claudeChat(model: string, knows: Knows, req: ChatRequest, ctx: RunCtx): Promise<void> {
  const { system, turns } = turnsOf(req), of = 'anthropic ' + model, out = knows.out ?? 64_000;
  const ask = (bare: boolean) => {
    const level = levelFor(req, knows.levels), betas = bare ? [] : [...(knows.thinks ? [BINDING] : []), ...(knows.stepIn ? [STEP_IN] : [])];
    return send('anthropic', '/messages', { signal: ctx.signal, headers: betas.length ? { 'anthropic-beta': betas.join(',') } : {}, body: {
      // Thinking counts toward the limit, so a wish for a short answer leaves room for it. Claude takes no temperature and no seed.
      model, stream: true, max_tokens: Math.min(out, req.maxTokens ? req.maxTokens + (knows.thinks ? ROOM_TO_THINK : 0) : req.tools?.length ? 128_000 : 64_000),
      ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}),
      // The same order each time: a list in another order is read anew, at the full price.
      ...(req.tools?.length ? { tools: req.tools.toSorted((a, b) => (a.name < b.name ? -1 : 1)).map(t => ({ name: t.name, description: t.description, input_schema: t.parameters, ...(bare ? {} : { eager_input_streaming: true }) })) } : {}),
      messages: wire(turns, of, bare),
      ...(bare ? {} : { ...(knows.thinks ? { thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } } } : {}), ...(level ? { output_config: { effort: level } } : {}), ...(knows.stepIn ? { fallbacks: 'default' } : {}) }),
    } });
  };
  // A refusal can be about one of the extras, for example on an account that does not have them. The plain request is tried once.
  const res = await ask(false).catch((e: OnlineError) => { if (!e.bare) throw e; return ask(true); });

  const blocks: Block[] = [], raw = new Map<number, string>(), unreadable: { tool: string; chars: number }[] = [];
  let tin = 0, tout = 0, arrived = 0, ended = false, stop = '', words = '', told = false;
  const pace = (t: string) => { if (t) { arrived += pieces(t); ctx.onPace?.(arrived, true); } };
  const usage = (u: any) => { if (!u) return; if (typeof u.input_tokens === 'number') tin = u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0); tout = u.output_tokens ?? tout; ctx.onUsage?.(tin, tout); };
  const other = (name: unknown) => { if (told || typeof name !== 'string') return; told = true; ctx.onNote?.(`${name.slice(0, 60)} answered, because the safety check of the model you chose declined`); };
  for await (const line of streamLines(res)) {
    if (!line.startsWith('data:')) continue;
    let e: any; try { e = JSON.parse(line.slice(5)); } catch { continue; }
    if (e.type === 'error') throw brokeOff('anthropic', e.error);
    if (e.type === 'message_start') { usage(e.message?.usage); const by = e.message?.model; if (knows.stepIn && typeof by === 'string' && by !== model && !by.startsWith(model + '-20')) other(by); }
    else if (e.type === 'content_block_start' && e.content_block) {
      const b = blocks[e.index] = { ...e.content_block };
      if (b.type === 'fallback') other(b.to?.model);
      else if (b.type === 'text') { if (words && !/\n\s*$/.test(words)) { words += '\n\n'; ctx.onDelta?.('\n\n'); } if (b.text) { words += b.text; ctx.onDelta?.(b.text); } }
      else { if (b.type !== 'tool_use') ctx.onThinking?.(); ctx.onWriting?.(); }
    } else if (e.type === 'content_block_delta' && blocks[e.index]) {
      const b = blocks[e.index], d = e.delta ?? {};
      if (d.type === 'text_delta') { b.text += d.text; words += d.text; if (d.text) ctx.onDelta?.(d.text); pace(d.text); }
      else if (d.type === 'input_json_delta') { raw.set(e.index, (raw.get(e.index) ?? '') + d.partial_json); ctx.onWriting?.(); pace(d.partial_json); }
      else if (d.type === 'thinking_delta') { b.thinking = (b.thinking ?? '') + (d.thinking ?? ''); ctx.onThinking?.(); ctx.onWriting?.(); }
      else if (d.type === 'signature_delta') b.signature = d.signature;
    } else if (e.type === 'message_delta') { stop = e.delta?.stop_reason ?? stop; usage(e.usage); }
    else if (e.type === 'message_stop') { ended = true; break; }
  }
  if (!ended) throw broke('anthropic');
  // Half of an answer the safety check stopped is no answer, and nothing it asked for is done.
  if (stop === 'refusal') throw declined('anthropic');
  if (tout) ctx.onPaceTotal?.(tout);
  const full = stop === 'max_tokens' || stop === 'model_context_window_exceeded', calls: ToolCall[] = [], final = blocks.findLastIndex(b => b?.type === 'fallback');
  for (const [i, b] of blocks.entries()) if (b?.type === 'tool_use' && i > final) { const c = readCall(String(b.id), String(b.name), raw.get(i) || JSON.stringify(b.input ?? {}), unreadable); b.input = c.args; calls.push(c); }
  if (full) ctx.onNote?.('reached the length limit');
  if (calls.length && req.tools?.length && (stop === 'tool_use' || full)) { if (!full) keepRound(of, calls, words, toKeep(blocks.filter(Boolean))); ctx.onToolCalls?.(handOver(calls)); }
  ctx.onEnd?.({ finish: full ? 'length' : calls.length ? 'tool_calls' : stop || 'stop', unreadable });
}
