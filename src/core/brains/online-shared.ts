// What the models of every online company have in common: which companies there are, where the owner's keys lie, how a request goes out,
// what is said when it does not work, and what has to go back to the company in the next round. The ways of talking are in online.ts and claude.ts.
//
// The address of a company is written here and nowhere else: no setting and no answer can change where a key goes. A redirect is refused.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import { writeFileAtomic } from '../paths.ts';
import type { ToolCall } from '../tools/types.ts';
import type { ChatRequest } from './types.ts';

export type ProviderId = 'anthropic' | 'openai' | 'google' | 'openrouter' | 'xai';
type Provider = { name: string; company: string; api: string; keyPage: string; credit: string };
export const PROVIDERS: Record<ProviderId, Provider> = {
  anthropic: { name: 'Claude', company: 'Anthropic', api: 'https://api.anthropic.com/v1', keyPage: 'https://platform.claude.com/settings/keys', credit: 'https://platform.claude.com/settings/billing' },
  openai: { name: 'GPT', company: 'OpenAI', api: 'https://api.openai.com/v1', keyPage: 'https://platform.openai.com/api-keys', credit: 'https://platform.openai.com/settings/organization/billing/overview' },
  google: { name: 'Gemini', company: 'Google', api: 'https://generativelanguage.googleapis.com/v1beta', keyPage: 'https://aistudio.google.com/apikey', credit: 'https://aistudio.google.com/apikey' },
  xai: { name: 'Grok', company: 'xAI', api: 'https://api.grok.com/v1', keyPage: 'https://console.x.ai', credit: 'https://console.x.ai' },
  openrouter: { name: 'Many companies', company: 'OpenRouter', api: 'https://openrouter.ai/api/v1', keyPage: 'https://openrouter.ai/settings/keys', credit: 'https://openrouter.ai/settings/credits' },
};
export const isProvider = (p: unknown): p is ProviderId => typeof p === 'string' && Object.hasOwn(PROVIDERS, p);

/** What Atlas noted about a model when the owner added it. */
export type Knows = {
  levels?: string[];               // how much it may think, in the company's own words
  thinks?: boolean;                // Claude: it decides by itself how much to think
  stepIn?: boolean;                // Claude: another Claude model may answer when the safety check of this one declines
  sees?: boolean;                  // it can look at pictures
  out?: number;                    // the longest answer it can give, in tokens
  takes?: string[];                // OpenRouter: the settings this model understands
};
export type Price = { in: number; out: number };
export type OnlineModel = { id: string; name: string; ctx?: number; price?: Price; knows?: Knows; tools?: false };

type Where = Partial<Record<ProviderId, string>> & { waitMs?: number };
let where: Where = {};
/** For tests: stand-ins on this PC, and how long to wait before asking again. */
export function useOnlineAt(w: Where | null) { where = w ?? {}; }

// ---------- the keys

export class OnlineKeys {
  private file: string; readonly allowed: () => boolean;
  constructor(d: { file: string; allowed: () => boolean }) { this.file = d.file; this.allowed = d.allowed; }
  private read(): Partial<Record<ProviderId, string>> { try { const k = JSON.parse(fs.readFileSync(this.file, 'utf8')); return k && typeof k === 'object' ? k : {}; } catch { return {}; } }
  get(p: ProviderId): string | undefined { const k = this.read()[p]; return typeof k === 'string' && k ? k : undefined; }
  set(p: ProviderId, key: string | null) { const all = this.read(); if (key === null) delete all[p]; else all[p] = key; writeFileAtomic(this.file, JSON.stringify(all)); }
}
let keys: OnlineKeys | null = null;
/** Set by the part that owns the keys (parts/online.ts). */
export function setOnlineKeys(k: OnlineKeys | null) { keys = k; }
export const hasOnlineKey = (p: unknown): boolean => isProvider(p) && !!keys?.get(p);

// ---------- what went wrong, in Atlas's words

/** final: asking the same again gives the same answer, so the job does not try. bare: it may work without the extras of the company. */
export type OnlineError = Error & { final?: boolean; tooLong?: boolean; bare?: boolean };
const no = (text: string, more: object = {}): OnlineError => Object.assign(new Error(text), more);
const LONG = /prompt is too long|context[ _-](?:length|window|limit|size)|maximum (?:context|prompt) length|input token count|exceeds the maximum number of tokens|too many tokens/i;
const EMPTY = /insufficient_quota|billing_error|spend_limit|credit balance|(?:insufficient|out of|used all|more|no) (?:\w+ )?credits?\b/i;
const BAD_KEY = /API_KEY_INVALID|api key not valid|(?:invalid|incorrect) api key|invalid_api_key|authentication_error/i;

/**
 * Why a company did not answer. Its own words are looked at for a few signs and never repeated: they could quote the request or the key, and errors are recorded.
 * The word "code" with a number is left out on purpose: jobs.ts takes that for a server that knows no tools.
 */
export function whyNot(p: ProviderId, status: number, body: string): OnlineError {
  const { company, keyPage, credit } = PROVIDERS[p], text = body.slice(0, 8000);
  if (status === 413 || ([0, 400, 422, 500].includes(status) && LONG.test(text))) return no('The conversation is too long for this model', { tooLong: true });
  if (status === 401 || BAD_KEY.test(text)) return no(`${company} did not accept your key. It may have been deleted or have run out. Make a new one at ${keyPage} and save it on the Brains screen`, { final: true });
  if (status === 402 || (EMPTY.test(text) && status !== 404)) return no(`Your credit at ${company} is used up, or a limit you set there is reached. See ${credit}, or choose another brain`, { final: true });
  if (status === 403) return no(`${company} does not allow this with your key. It can be a limit of the key, your country, or their check of what was asked. See ${keyPage}, or choose another brain`, { final: true });
  if (status === 404) return no(`${company} does not offer this model to your key any more. Add another model on the Brains screen`, { final: true });
  if (status === 429) return no(`${company} lets your account ask only so much in a short time, and that limit is reached. Wait a minute and ask again, or choose another brain`, { final: true });
  if (status === 408 || status >= 500) return no(`${company} is not available just now. Try again in a few minutes`);
  return no(`${company} did not take this request (it answered ${status || 'with an error'}). Try again, or choose another brain`, { final: true, bare: status === 400 || status === 422 });
}
export const declined = (p: ProviderId): OnlineError => no(`The safety check of ${PROVIDERS[p].company} stopped this answer. Ask it in another way, or choose another brain`, { final: true });
export const broke = (p: ProviderId): OnlineError => no(`The connection to ${PROVIDERS[p].company} broke before the answer was complete`);
/** An error that arrives in the middle of an answer, by its kind. */
export function brokeOff(p: ProviderId, e: any): OnlineError {
  const kind = `${e?.type ?? ''} ${e?.code ?? ''} ${e?.metadata?.error_type ?? ''}`, n = Number(e?.code);
  const status = n >= 400 && n < 600 ? n : /rate_limit/.test(kind) ? 429 : /overloaded|server_error|api_error|timeout/.test(kind) ? 503 : 0;
  const why = whyNot(p, status, `${kind} ${typeof e?.message === 'string' ? e.message : ''}`);
  // Too much in a short time: asked again, and send() waits for its turn.
  return status === 429 && !/credit/.test(why.message) ? Object.assign(why, { final: false }) : why;
}

// ---------- sending

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((ok, bad) => {
  if (signal.aborted) return bad(signal.reason);
  const stop = () => { clearTimeout(t); bad(signal.reason); }, t = setTimeout(() => { signal.removeEventListener('abort', stop); ok(); }, ms);
  signal.addEventListener('abort', stop, { once: true });
});
const AGAIN = new Set([429, 500, 502, 503, 504, 529]);
type Ask = { body?: unknown; headers?: Record<string, string>; signal: AbortSignal; key?: string };

/** One request to a company. The safety setting is looked at right before anything leaves this PC, each time. A busy company is asked again twice, before a word has arrived. One that lets the account ask only so much a minute is waited for, up to a minute and a half: Stop ends that. */
export async function send(p: ProviderId, path: string, a: Ask): Promise<Response> {
  const { company } = PROVIDERS[p];
  let left = 90_000;
  for (let turn = 0; ; turn++) {
    if (!keys?.allowed()) throw no(`${company} works on the internet, and your safety setting does not allow that. Nothing was sent. You can change this in Settings`, { final: true });
    const key = a.key ?? keys.get(p);
    if (!key) throw no(`The key for ${company} is gone. Add one on the Brains screen, and ask again`, { final: true });
    let res: Response;
    try {
      res = await fetch((where[p] ?? PROVIDERS[p].api) + path, { redirect: 'error', signal: a.signal, method: a.body === undefined ? 'GET' : 'POST', ...(a.body === undefined ? {} : { body: JSON.stringify(a.body) }),
        headers: { ...(a.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(p === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2026-10-21' } : p === 'google' && a.body === undefined ? { 'x-goog-api-key': key } : { Authorization: `Bearer ${key}` }), ...a.headers } });
    } catch (e) {
      // Never the error itself: it can hold the address or a header.
      if (a.signal.aborted) throw e;
      throw no(`${company} could not be reached. Check the internet connection of this PC`);
    }
    if (res.ok) return res;
    const e = whyNot(p, res.status, await res.text().catch(() => ''));
    const slow = res.status === 429 && a.body !== undefined;
    if (turn >= (slow ? 5 : 2) || !AGAIN.has(res.status) || e.tooLong || (e.final && res.status !== 429) || /credit/.test(e.message)) throw e;
    const told = Number(res.headers.get('retry-after')), wait = told > 0 ? told * 1000 : Math.min(2000 * 4 ** turn, 30_000);
    if (wait > (slow ? left : 30_000)) throw e;             // longer than anybody waits without knowing why
    left -= wait;
    await sleep(where.waitMs ?? wait, a.signal);
  }
}

// ---------- the conversation, in one shape for all

export type Turn = { who: 'person'; text: string; images: string[]; own: boolean } | { who: 'model'; text: string; calls: ToolCall[]; answers: string[] };
const GO_ON = 'Your answer was cut off there. Go on from exactly that point, and repeat nothing.';

/** Every request for a tool with its answer right beside it, as all companies want it. What does not fit together any more (an old part was summed up) is told as words. */
export function turnsOf(req: ChatRequest): { system: string; turns: Turn[] } {
  const system: string[] = [], turns: Turn[] = [], open = new Map<string, { turn: Turn & { who: 'model' }; at: number }>();
  const say = (text: string, images: string[] = [], own = false) => { turns.push({ who: 'person', text: text.trim() || images.length ? text : '(no words)', images, own }); };
  for (const m of req.messages) {
    if (m.role === 'system') { if (m.content.trim()) system.push(m.content); }
    else if (m.role === 'user') say(m.content, m.images, m.own === true);
    else if (m.role === 'tool') {
      const to = open.get(m.toolCallId ?? '');
      if (to) { to.turn.answers[to.at] = m.content || '(nothing)'; open.delete(m.toolCallId!); } else say(`[Atlas] What the tool ${m.name ?? ''} said earlier:\n${m.content}`);
    } else if (m.content.trim() || m.toolCalls?.length) {
      const turn: Turn = { who: 'model', text: m.content.trim() ? m.content : '', calls: m.toolCalls ?? [], answers: (m.toolCalls ?? []).map(() => '(no answer was kept)') };
      turns.push(turn); for (const [at, c] of turn.calls.entries()) open.set(c.id, { turn, at });
    }
  }
  if (req.partial.trim()) turns.push({ who: 'model', text: req.partial.trimEnd(), calls: [], answers: [] });
  if (turns[0]?.who !== 'person') turns.unshift({ who: 'person', text: '(the earlier part of this conversation is left out)', images: [], own: false });
  const last = turns.at(-1)!;
  if (last.who === 'model' && !last.calls.length) turns.push({ who: 'person', text: GO_ON, images: [], own: true });
  return { system: system.join('\n\n'), turns };
}
/** A number another company gave to a request for a tool can hold signs this one refuses. */
export const safeId = (id: string): string => (/^[\w-]{1,64}$/.test(id) ? id : 'call_' + crypto.createHash('sha256').update(id).digest('hex').slice(0, 24));
export const newId = (): string => 'call_' + crypto.randomBytes(8).toString('hex');

/** Which of its levels a model is told. Nothing is said outside work in a workspace: then its own usual one counts. */
export function levelFor(req: ChatRequest, levels: string[] = []): string | undefined {
  const first = (...names: string[]) => names.find(n => levels.includes(n));
  if (req.think === false) return first('none', 'low');
  if (!req.effort) return undefined;
  const step = (req.effort.level === 'easy' ? 0 : req.effort.level === 'usual' ? 1 : 2) + (req.effort.up ? 1 : 0);
  return step === 0 ? first('low') : step === 1 ? first('medium', 'low') : step === 2 ? first('high', 'medium') : first('xhigh', 'high', 'medium');
}

/** The details of a request for a tool, read strictly: half of one is never carried out. */
export function readCall(id: string, name: string, raw: string, unreadable: { tool: string; chars: number }[]): ToolCall {
  let args: any; try { args = JSON.parse(raw || '{}'); } catch { /* not whole */ }
  const fine = !!args && typeof args === 'object' && !Array.isArray(args);
  if (!fine) unreadable.push({ tool: name.slice(0, 64), chars: raw.length });
  return { id, name: name.slice(0, 64), args: fine ? args : {}, ...(fine ? {} : { bad: 'unreadable' as const }) };
}

// ---------- what has to go back in the next round

// Models that think sign their thoughts, sealed, and want them back unchanged with the answers of the tools: without them they start to think anew,
// and Gemini refuses. That belongs to one company and one model, so it is kept here, in memory only, and never in the conversation.
const MOST = 400, MOST_BYTES = 24_000_000, MOST_CALLS = 8;
const back = new Map<string, { sign: string; is: unknown; size: number }>();
let size = 0;
const sign = (calls: ToolCall[], text: string) => crypto.createHash('sha256').update(JSON.stringify([calls.map(c => [c.id, c.name, c.args]), text.trim()])).digest('hex');
const forget = (k: string) => { size -= back.get(k)?.size ?? 0; back.delete(k); };
export function keepRound(of: string, calls: ToolCall[], text: string, is: unknown) {
  if (!calls.length || calls.length > MOST_CALLS || calls.some(c => c.bad)) return;
  const k = `${of} ${calls[0].id}`, bytes = JSON.stringify(is).length;
  forget(k); if (bytes > MOST_BYTES / 4) return;
  back.set(k, { sign: sign(calls, text), is, size: bytes }); size += bytes;
  while (back.size > MOST || size > MOST_BYTES) forget(back.keys().next().value!);
}
/** What the model sent in that round, when the round still stands as it was. Atlas shortens old ones, and then the whole of it would bring the long text back. */
export function keptRound<T>(of: string, turn: Turn & { who: 'model' }): T | undefined {
  const k = turn.calls.length ? back.get(`${of} ${turn.calls[0].id}`) : undefined;
  return k && k.sign === sign(turn.calls, turn.text) ? k.is as T : undefined;
}
export function forgetRounds() { back.clear(); size = 0; }
export const handOver = (calls: ToolCall[]) => calls.slice(0, MOST_CALLS);
