// What a model server that Atlas does not run (Ollama, LM Studio, llama.cpp, vLLM and others) says about one of its models: how
// much it keeps in mind and whether it can use tools. Only the address the owner gave is asked, and nothing about anybody's work is sent.
import { BASIC, ctxMb, type Plan } from './context.ts';
import type { Brain } from './brains/types.ts';
import type { GpuReading } from './gpu.ts';

export type Told = {
  most?: number;        // what the model was made for
  now?: number;         // what it is loaded with, where the server decides that
  tools?: boolean;      // whether it was made to use tools
  kvMb?: number;        // memory for every 1,024 tokens
};
const count = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 256 && (v as number) <= 100_000_000 ? (v as number) : undefined);
const drop = (o: Told): Told => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** The answer as JSON, or null: many servers do not know every one of these questions. */
async function ask(url: string, key?: string, body?: unknown): Promise<any> {
  try {
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4000), method: body ? 'POST' : 'GET', headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(key ? { Authorization: `Bearer ${key}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (r.ok) return await r.json();
    await r.body?.cancel(); return null;
  } catch { return null; }
}

/** What Ollama tells about a model: the same numbers that stand in its file (see engines/gguf.ts). */
export function readOllama(j: any): Told {
  const info = j?.model_info ?? {}, arch = info['general.architecture'], num = (k: string) => (typeof info[`${arch}.${k}`] === 'number' ? info[`${arch}.${k}`] as number : undefined);
  const layers = num('block_count'), heads = num('attention.head_count'), kv = num('attention.head_count_kv') ?? heads, width = num('embedding_length'), each = heads && width ? width / heads : 0;
  const kvMb = layers && kv ? kv * layers * ((num('attention.key_length') ?? each) + (num('attention.value_length') ?? each)) * 2 / 1024 : 0;
  return drop({ most: count(num('context_length')), tools: Array.isArray(j?.capabilities) ? j.capabilities.includes('tools') : undefined, kvMb: kvMb > 0 ? Math.ceil(kvMb) : undefined });
}

export async function askServer(b: Brain): Promise<Told | null> {
  const c = b.row.config; if (typeof c.url !== 'string') return null;
  if (b.row.kind === 'ollama') { const j = await ask(`${c.url.replace(/\/$/, '')}/api/show`, undefined, { model: c.model }); return j ? readOllama(j) : null; }
  if (b.row.kind !== 'openai') return null;
  const base = c.url.replace(/\/$/, ''), root = base.replace(/\/v1$/, ''), key = c.apiKeyEnv ? process.env[c.apiKeyEnv] : undefined;
  // LM Studio. Its older versions have the second address only.
  const lm = (await ask(`${root}/api/v1/models`, key))?.models, one = Array.isArray(lm) ? lm.find((m: any) => m?.key === c.model || m?.loaded_instances?.some((i: any) => i?.id === c.model)) : null;
  if (one) { const on = one.loaded_instances?.find((i: any) => i?.id === c.model) ?? one.loaded_instances?.[0]; return drop({ most: count(one.max_context_length), now: count(on?.config?.context_length), tools: one.capabilities?.trained_for_tool_use }); }
  const old = (await ask(`${root}/api/v0/models`, key))?.data, was = Array.isArray(old) ? old.find((m: any) => m?.id === c.model) : null;
  if (was?.max_context_length) return drop({ most: count(was.max_context_length), now: count(was.loaded_context_length), tools: Array.isArray(was.capabilities) ? was.capabilities.includes('tool_use') : undefined });
  // llama.cpp says what it was started with, vLLM and online services what they accept.
  const props = await ask(`${root}/props`, key), n = count(props?.default_generation_settings?.n_ctx); if (n) return { now: n };
  const list = (await ask(`${base}/models`, key))?.data, m = Array.isArray(list) ? list.find((x: any) => x?.id === c.model) ?? (list.length === 1 ? list[0] : null) : null;
  const says = count(m?.max_model_len) ?? count(m?.context_length) ?? count(m?.context_window);
  return says ? drop({ now: says, tools: Array.isArray(m.supported_parameters) ? m.supported_parameters.includes('tools') : undefined }) : m?.meta?.n_ctx_train ? drop({ most: count(m.meta.n_ctx_train) }) : null;
}

const STEPS = [262_144, 131_072, 98_304, 65_536, 32_768, 24_576, 16_384, 12_288];
/** Enough for work on files. Ollama's own size on most cards is 4,096, and what is longer it cuts off without a word. */
const WORK = 16_384;
/** The size Atlas asks Ollama for. tested: see planCtx. */
export function planOllama(b: Brain, told: Told, card: GpuReading | null | undefined, ramMb: number, tested?: number): Pick<Plan, 'ctx' | 'kvMb'> {
  const most = told.most ?? BASIC, kvMb = told.kvMb ?? 160, size = (b.row.config.sizeBytes ?? 0) / 1048576 * 1.1 + 500;
  // On another computer nothing is known about the card.
  if (!b.usesLocalGpu) return { ctx: Math.min(most, tested ?? WORK), kvMb };
  const onCard = card?.totalMb && card.kind !== 'system' && card.kind !== 'apple' && !card.builtIn, room = onCard ? card.totalMb - Math.min(2000, Math.max(1000, card.usedMb)) - 950 : ramMb * 0.6;
  const fits = STEPS.find(n => n <= (tested ?? (onCard || card?.kind === 'apple' ? 32_768 : WORK)) && size + ctxMb(n, kvMb) <= room);
  // Too big for the card: Ollama puts a part of it in ordinary memory by itself.
  return { ctx: Math.min(most, fits ?? (Math.min(WORK, tested ?? WORK) === WORK && size + ctxMb(WORK, kvMb) <= room + (onCard ? ramMb * 0.5 : 0) ? WORK : BASIC)), kvMb };
}
