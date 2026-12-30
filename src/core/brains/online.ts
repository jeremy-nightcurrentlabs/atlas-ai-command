// Models of companies on the internet, with a key of the owner's own. Claude has a file of its own (claude.ts). The others speak one of two ways here:
//
//   responses   OpenAI and xAI. Their older way of talking lets a model use tools or think, but not both at once.
//   chat        Google (its OpenAI-compatible address) and OpenRouter.
//
// What the companies say about it: developers.openai.com/api/docs/guides/reasoning, docs.x.ai (reasoning), ai.google.dev (thought signatures),
// openrouter.ai/docs (reasoning tokens, errors). Nothing is stored there on Atlas's wish (store: false), so each request carries what it needs.
import { pieces } from '../pace.ts';
import type { ToolCall } from '../tools/types.ts';
import { claudeChat, claudeModels } from './claude.ts';
import { broke, brokeOff, declined, handOver, isProvider, keepRound, keptRound, levelFor, newId, PROVIDERS, readCall, safeId, send, turnsOf, type Knows, type OnlineError, type OnlineModel, type Price, type ProviderId } from './online-shared.ts';
import { streamLines, type Brain, type BrainRow, type ChatRequest, type Place, type RunCtx } from './types.ts';

/** A longer conversation is summed up first. Most of these models could keep five times as much in mind, but every step is paid for by its length. The owner can set another number (ctx). */
export const ONLINE_CTX = 200_000;
/** Where the company does not say it. */
const UNKNOWN_CTX = 128_000;
export const ctxFor = (m: OnlineModel): number => Math.min(m.ctx ?? UNKNOWN_CTX, ONLINE_CTX);

// ---------- which models there are

// OpenAI and Google do not say their prices over the API. US dollars for a million tokens, from their price lists of December 2026, for requests of an ordinary length.
const OPENAI_PRICES: Record<string, [number, number]> = {
  'gpt-6.3-astra': [8, 40], 'gpt-6.2-astra': [8, 40], 'gpt-6-astra': [10, 50], 'gpt-6.2-sol': [2, 10], 'gpt-6.1-sol': [2, 10], 'gpt-6-sol': [2, 10], 'gpt-6.1-terra': [1, 5], 'gpt-6-luna': [0.1, 0.5],
  'gpt-5.6-sol': [5, 30], 'gpt-5.6-terra': [2, 12], 'gpt-5.6-luna': [0.2, 1.2], 'gpt-5.5': [5, 30], 'gpt-5.4': [2.5, 15], 'gpt-5.4-mini': [0.75, 4.5], 'gpt-5.4-nano': [0.2, 1.25],
  'gpt-5.3-codex': [1.75, 14], 'gpt-5.2': [1.75, 14], 'gpt-5.1': [1.25, 10], 'gpt-4.1': [2, 8], 'gpt-4.1-mini': [0.4, 1.6], 'gpt-4o': [2.5, 10], 'gpt-4o-mini': [0.15, 0.6],
};
const GOOGLE_PRICES: Record<string, [number, number]> = {
  'gemini-4-carbon': [4, 20], 'gemini-4-neon': [3, 15], 'gemini-4-hydrogen': [1.5, 7.5], 'gemini-helium': [1.5, 7.5], 'gemini-3.8-flash': [1.5, 7.5], 'gemini-3.6-flash': [1.5, 7.5],
  'gemini-3.1-pro-preview': [2, 12], 'gemini-3.5-flash-lite': [0.3, 2.5], 'gemini-3-flash-preview': [0.5, 3], 'gemini-3.1-flash-lite': [0.25, 1.5], 'gemini-2.5-flash-lite': [0.1, 0.4],
};
const listed = (all: Record<string, [number, number]>, id: string): { price?: Price } => (Object.hasOwn(all, id) ? { price: { in: all[id][0], out: all[id][1] } } : {});
const NOT_FOR_WORDS = /audio|realtime|image|imagine|video|tts|transcribe|embed|instruct|search|moderation|live|deep-research|robotics|computer-use|native|omni|-\d{4}-\d{2}-\d{2}$/i;
const OPENAI_THINKS = /^(?:gpt-(?:[5-9]|\d\d)(?!.*(?:-pro|chat))|o\d)/;
const nice = (id: string) => id.replace(/^gpt-([\d.]+o?)/, 'GPT-$1').replace(/^grok-/, 'Grok ').replace(/-([a-z])/g, (_, c: string) => ' ' + c.toUpperCase());
const round = (n: number) => Math.round(n * 10_000) / 10_000;

const LISTS: Record<ProviderId, (key: string | undefined, signal: AbortSignal) => Promise<OnlineModel[]>> = {
  anthropic: claudeModels,
  async openai(key, signal) {
    const list = (await (await send('openai', '/models', { key, signal })).json() as any)?.data;
    return items(list).filter(m => /^(?:gpt-[4-9]|gpt-\d\d|o\d)/.test(m.id) && !NOT_FOR_WORDS.test(m.id)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
      .map(m => ({ id: m.id, name: nice(m.id), ...(/^gpt-(?:6|5\.[4-9])/.test(m.id) ? { ctx: 1_050_000 } : {}), ...listed(OPENAI_PRICES, m.id), knows: { sees: true, ...(OPENAI_THINKS.test(m.id) ? { levels: ['low', 'medium', 'high'] } : {}) } }));
  },
  async google(key, signal) {
    const list = (await (await send('google', '/models?pageSize=1000', { key, signal })).json() as any)?.models;
    return items(list, 'name').map(m => ({ ...m, id: m.name.replace(/^models\//, '') })).filter(m => m.id.startsWith('gemini-') && !NOT_FOR_WORDS.test(m.id) && (m.supportedGenerationMethods ?? ['generateContent']).includes('generateContent')).reverse()
      .map(m => ({ id: m.id, name: m.displayName || m.id, ...(m.inputTokenLimit > 0 ? { ctx: m.inputTokenLimit } : {}), ...listed(GOOGLE_PRICES, m.id), knows: { sees: true, ...(m.outputTokenLimit > 0 ? { out: m.outputTokenLimit } : {}), ...(m.thinking ? { levels: ['low', 'medium', 'high'] } : {}) } }));
  },
  async xai(key, signal) {
    const list = (await (await send('xai', '/models', { key, signal })).json() as any)?.data;
    return items(list).filter(m => !NOT_FOR_WORDS.test(m.id)).sort((a, b) => (b.created ?? 0) - (a.created ?? 0)).map(m => {
      const levels = m.capabilities?.reasoning_effort, inn = m.prompt_text_token_price, out = m.completion_text_token_price;     // US cents for a hundred million tokens
      return { id: m.id, name: nice(m.id).replace(/^g/, 'G'), ...(m.context_length > 0 ? { ctx: m.context_length } : {}), ...(inn > 0 && out > 0 ? { price: { in: round(inn / 10_000), out: round(out / 10_000) } } : {}),
        knows: { sees: true, ...(Array.isArray(levels) && levels.length ? { levels: levels.filter((l: unknown) => typeof l === 'string') } : {}) } };
    });
  },
  async openrouter(key, signal) {
    // The list is open to everybody, so it proves nothing about the key. This does.
    await (await send('openrouter', '/key', { key, signal })).body?.cancel();
    const list = (await (await send('openrouter', '/models', { key, signal })).json() as any)?.data;
    return items(list).filter(m => (m.architecture?.output_modalities ?? ['text']).includes('text')).map(m => {
      const can: string[] = Array.isArray(m.supported_parameters) ? m.supported_parameters : [], inn = Number(m.pricing?.prompt), out = Number(m.pricing?.completion), most = m.top_provider?.max_completion_tokens;      // US dollars for one token. Below 0: it differs
      return { id: m.id, name: typeof m.name === 'string' ? m.name : m.id, ...(m.context_length > 0 ? { ctx: m.context_length } : {}), ...(inn >= 0 && out >= 0 ? { price: { in: round(inn * 1e6), out: round(out * 1e6) } } : {}), ...(can.includes('tools') ? {} : { tools: false as const }),
        knows: { sees: (m.architecture?.input_modalities ?? []).includes('image'), ...(most > 0 ? { out: most } : {}), takes: can.filter(c => ['temperature', 'seed'].includes(c)), ...(can.includes('reasoning') ? { levels: ['low', 'medium', 'high'] } : {}) } };
    });
  },
};
const items = (list: unknown, by = 'id'): any[] => (Array.isArray(list) ? list.filter(m => typeof m?.[by] === 'string') : []);

/** The models a key may use. Throws a plain sentence when it may not. key: one that is not kept yet. */
export async function onlineModels(p: ProviderId, key?: string): Promise<OnlineModel[]> {
  try { return (await LISTS[p](key, AbortSignal.timeout(30_000))).filter(m => MODEL_ID.test(m.id)); }
  catch (e) { if ((e as Error).name === 'TimeoutError') throw new Error(`${PROVIDERS[p].company} took too long to answer. Try again`); throw e; }
}
/** Names such as claude-opus-5-6, or with the company in front (OpenRouter). */
export const MODEL_ID = /^[~\w][\w.:/+-]{0,149}$/;

// ---------- OpenAI and xAI

const THINK_ROOM = 25_000;

async function responses(p: 'openai' | 'xai', model: string, knows: Knows, req: ChatRequest, ctx: RunCtx): Promise<void> {
  const { system, turns } = turnsOf(req), of = `${p} ${model}`, thinks = !!knows.levels?.length;
  const ask = (bare: boolean) => {
    const level = bare ? undefined : levelFor(req, knows.levels);
    const input = turns.flatMap((t): unknown[] => t.who === 'person' ? [{ role: 'user', content: t.images.length ? [...(t.text ? [{ type: 'input_text', text: t.text }] : []), ...t.images.map(image_url => ({ type: 'input_image', image_url }))] : t.text }]
      : [...(bare ? undefined : keptRound<unknown[]>(of, t)) ?? [...(t.text ? [{ role: 'assistant', content: t.text }] : []), ...t.calls.map(c => ({ type: 'function_call', call_id: safeId(c.id), name: c.name, arguments: JSON.stringify(c.args ?? {}) }))],
        ...t.calls.map((c, i) => ({ type: 'function_call_output', call_id: safeId(c.id), output: t.answers[i] }))]);
    return send(p, '/responses', { signal: ctx.signal, body: { model, input, store: false, stream: true, ...(system ? { instructions: system } : {}),
      ...(thinks && !bare ? { include: ['reasoning.encrypted_content'] } : {}), ...(level ? { reasoning: { effort: level } } : {}),
      // OpenAI counts hidden thinking toward the limit, xAI does not. A model that thinks takes no temperature at OpenAI.
      ...(req.maxTokens ? { max_output_tokens: req.maxTokens + (p === 'openai' && thinks ? THINK_ROOM : 0) } : {}), ...(req.temperature !== undefined && !bare && (p === 'xai' || !/^(?:gpt-[5-9]|gpt-\d\d|o\d)/.test(model)) ? { temperature: req.temperature } : {}),
      ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })) } : {}) } });
  };
  const res = await ask(false).catch((e: OnlineError) => { if (!e.bare) throw e; return ask(true); });
  const calls: ToolCall[] = [], done: unknown[] = [], unreadable: { tool: string; chars: number }[] = [];
  let arrived = 0, ended = '', words = '', refused = false;
  const pace = (t: unknown) => { if (typeof t === 'string' && t) { arrived += pieces(t); ctx.onPace?.(arrived, true); } };
  for await (const line of streamLines(res)) {
    if (!line.startsWith('data:')) continue;
    let e: any; try { e = JSON.parse(line.slice(5)); } catch { continue; }
    const type = String(e?.type ?? '');
    if (type === 'response.output_text.delta' || type === 'response.refusal.delta') { if (type === 'response.refusal.delta') refused = true; if (e.delta) { words += e.delta; ctx.onDelta?.(e.delta); pace(e.delta); } }
    else if (type.startsWith('response.reasoning')) { ctx.onThinking?.(); ctx.onWriting?.(); }
    else if (type === 'response.output_item.added') { if (e.item?.type === 'reasoning') ctx.onThinking?.(); else if (e.item?.type === 'message' && words && !/\n\s*$/.test(words)) { words += '\n\n'; ctx.onDelta?.('\n\n'); } ctx.onWriting?.(); }
    else if (type === 'response.function_call_arguments.delta') { ctx.onWriting?.(); pace(e.delta); }
    else if (type === 'response.output_item.done' && e.item) {
      done.push(e.item);
      if (e.item.type === 'function_call' && typeof e.item.name === 'string') calls.push(readCall(String(e.item.call_id || newId()), e.item.name, String(e.item.arguments || ''), unreadable));
    } else if (type === 'error' || type === 'response.failed') throw brokeOff(p, e.response?.error ?? e.error ?? e);
    else if (type === 'response.completed' || type === 'response.incomplete') {
      const u = e.response?.usage, reason = e.response?.incomplete_details?.reason; ended = type === 'response.completed' ? 'stop' : reason === 'content_filter' ? 'filter' : 'length';
      if (u) { ctx.onUsage?.(u.input_tokens ?? 0, u.output_tokens ?? 0); if (u.output_tokens) ctx.onPaceTotal?.(u.output_tokens); }
    }
  }
  // Only the company's own word that it is complete counts: a line that broke is not an answer.
  if (!ended) throw broke(p);
  if (ended === 'filter') throw declined(p);
  if (ended === 'length') ctx.onNote?.('reached the length limit');
  if (calls.length && req.tools?.length && !refused) { if (ended === 'stop') keepRound(of, calls, words, done); ctx.onToolCalls?.(handOver(calls)); }
  ctx.onEnd?.({ finish: ended === 'length' ? ended : calls.length ? 'tool_calls' : ended, unreadable });
}

// ---------- Google and OpenRouter

/** What a model sent along with a round that asked for tools. extra: with each request, in their order. details: OpenRouter, the sealed thoughts. */
type Sealed = { extra: unknown[]; details: any[] };
/** Google's own word for a round without a signature, for example one that another model wrote: ai.google.dev, thought signatures. */
const UNSIGNED = { google: { thought_signature: 'skip_thought_signature_validator' } };

/** The sealed thoughts arrive in pieces. Pieces of one text are put together again; the seal comes with the last. */
function addDetails(all: any[], more: any[]) {
  for (const d of more) {
    if (!d || typeof d !== 'object') continue;
    const last = all.at(-1), same = last && last.type === d.type && (last.index ?? null) === (d.index ?? null) && ['reasoning.text', 'reasoning.summary'].includes(d.type);
    if (!same) { all.push({ ...d }); continue; }
    for (const [k, v] of Object.entries(d)) if ((k === 'text' || k === 'summary') && typeof v === 'string') last[k] = (last[k] ?? '') + v; else if (v !== null && v !== undefined) last[k] = v;
  }
}

async function chat(p: 'google' | 'openrouter', model: string, knows: Knows, req: ChatRequest, ctx: RunCtx): Promise<void> {
  const { system, turns } = turnsOf(req), of = `${p} ${model}`, thinks = !!knows.levels?.length, signs = p === 'google' && !/^gemini-[12]\b/.test(model);
  const ask = (bare: boolean) => {
    const level = bare ? undefined : levelFor(req, knows.levels), takes = (what: string) => !bare && !!knows.takes?.includes(what);
    const messages = turns.flatMap((t): unknown[] => {
      if (t.who === 'person') return [{ role: 'user', content: t.images.length ? [...(t.text ? [{ type: 'text', text: t.text }] : []), ...t.images.map(url => ({ type: 'image_url', image_url: { url } }))] : t.text }];
      if (!t.calls.length) return [{ role: 'assistant', content: t.text }];
      const kept = bare ? undefined : keptRound<Sealed>(of, t), extra = (i: number) => kept?.extra[i] ?? (signs && !kept && i === 0 ? UNSIGNED : undefined);
      return [{ role: 'assistant', content: t.text || null, ...(kept?.details.length ? { reasoning_details: kept.details } : {}),
        tool_calls: t.calls.map((c, i) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) }, ...(extra(i) ? { extra_content: extra(i) } : {}) })) },
      ...t.calls.map((c, i) => ({ role: 'tool', tool_call_id: c.id, content: t.answers[i] }))];
    });
    const most = req.maxTokens ? req.maxTokens + (thinks ? THINK_ROOM : 0) : undefined;
    return send(p, p === 'google' ? '/openai/chat/completions' : '/chat/completions', { signal: ctx.signal, body: { model, messages: system ? [{ role: 'system', content: system }, ...messages] : messages, stream: true, stream_options: { include_usage: true },
      ...(most ? { max_tokens: Math.min(most, knows.out ?? most) } : {}), ...(level ? p === 'google' ? { reasoning_effort: level } : { reasoning: { effort: level } } : {}),
      ...(req.temperature !== undefined && takes('temperature') ? { temperature: req.temperature } : {}), ...(req.seed !== undefined && takes('seed') ? { seed: req.seed } : {}),
      ...(req.tools?.length ? { tools: req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}) } });
  };
  const res = await ask(false).catch((e: OnlineError) => { if (!e.bare) throw e; return ask(true); });
  const asked: { at: number; id: string; name: string; raw: string; extra?: unknown }[] = [], details: any[] = [], unreadable: { tool: string; chars: number }[] = [];
  let arrived = 0, finish = '', words = '';
  const pace = (t: string) => { arrived += pieces(t); ctx.onPace?.(arrived, true); };
  for await (const line of streamLines(res)) {
    if (!line.startsWith('data:')) continue;                       // OpenRouter sends lines that only say it is still there
    const data = line.slice(5).trim(); if (data === '[DONE]') break;
    let j: any; try { j = JSON.parse(data); } catch { continue; }
    const c = j.choices?.[0], d = c?.delta, error = j.error ?? c?.error;
    if (error) throw brokeOff(p, error);
    if (typeof c?.finish_reason === 'string' && c.finish_reason) finish = c.finish_reason;
    if (Array.isArray(d?.reasoning_details)) addDetails(details, d.reasoning_details);
    if (d?.reasoning || d?.reasoning_content || d?.reasoning_details?.length) { ctx.onThinking?.(); ctx.onWriting?.(); }
    if (typeof d?.content === 'string' && d.content) { words += d.content; ctx.onDelta?.(d.content); pace(d.content); }
    for (const t of Array.isArray(d?.tool_calls) ? d.tool_calls : []) {
      ctx.onWriting?.();
      const at = Number.isInteger(t?.index) ? t.index : 0, name = t?.function?.name, id = typeof t?.id === 'string' ? t.id : '';
      let cur = asked.findLast(x => x.at === at);
      // Several requests at once can all carry the number 0: another name with another id is another request.
      if (!cur || (name && cur.name && id !== cur.id)) asked.push(cur = { at, id, name: '', raw: '' });
      if (id) cur.id = id; if (name && !cur.name) cur.name = String(name);
      if (typeof t?.function?.arguments === 'string') { cur.raw += t.function.arguments; pace(t.function.arguments); }
      if (t?.extra_content) cur.extra = t.extra_content;
    }
    if (j.usage) { const u = j.usage, tin = u.prompt_tokens ?? 0, tout = Math.max(u.completion_tokens ?? 0, p === 'google' ? (u.total_tokens ?? 0) - tin : 0); ctx.onUsage?.(tin, tout); if (tout) ctx.onPaceTotal?.(tout); }
  }
  if (!finish) throw broke(p);
  if (finish === 'content_filter') throw declined(p);
  if (finish === 'error') throw brokeOff(p, { code: 502 });
  if (finish === 'length') ctx.onNote?.('reached the length limit');
  const calls = asked.filter(a => a.name).map(a => readCall(a.id || newId(), a.name, a.raw, unreadable));
  if (calls.length && req.tools?.length) { if (finish !== 'length') keepRound(of, calls, words, { extra: asked.filter(a => a.name).map(a => a.extra), details } satisfies Sealed); ctx.onToolCalls?.(handOver(calls)); }
  ctx.onEnd?.({ finish: finish === 'length' ? finish : calls.length ? 'tool_calls' : finish, unreadable });
}

// ---------- the brain

export class OnlineBrain implements Brain {
  row: BrainRow; managed = false; place: Place = 'cloud'; usesLocalGpu = false;
  caps = { text: true, image: false, canContinue: false };       // half an answer is not gone on with: the newest models refuse that
  constructor(row: BrainRow) { this.row = row; }
  needMb() { return 0; }
  async chat(req: ChatRequest, ctx: RunCtx): Promise<void> {
    const { provider: p, model } = this.row.config, knows: Knows = this.row.config.knows ?? {};
    if (!isProvider(p)) throw new Error('This version of Atlas does not know that company');
    if (p === 'anthropic') return claudeChat(model, knows, req, ctx);
    return p === 'openai' || p === 'xai' ? responses(p, model, knows, req, ctx) : chat(p, model, knows, req, ctx);
  }
}
