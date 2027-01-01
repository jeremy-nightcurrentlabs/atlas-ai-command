// One adapter per kind of brain.
import { pieces } from '../pace.ts';
import { engineAuth } from '../engines/key.ts';
import path from 'node:path';
import type { Brain, BrainRow, ChatRequest, EngineEnv, ImageRequest, Place, RunCtx, VideoRequest } from './types.ts';
import { ctxMb, fileMb, KEPT_STATES, MANY } from '../context.ts';
import { readGguf } from '../engines/gguf.ts';
import { httpError, streamLines } from './types.ts';
import { CAREFUL, madeFor, openAiChat } from './openaiStyle.ts';
import { ChatGptBrain } from './chatgpt.ts';
import { GrokBrain } from './grok.ts';
import { OnlineBrain } from './online.ts';
import type { EngineSpec } from '../engines/supervisor.ts';
import { bareMb, expertsOf, fullMb, kvOf, leastMb, ramMb, SPARE_MB, splitArgs, type Experts, type Room } from '../experts.ts';
import { wideArgs, type Wide } from '../split.ts';
import { earsOf, type Ears } from '../hears.ts';

const isLocalUrl = (u: string) => { try { return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(u).hostname); } catch { return false; } };

/**
 * The one place where an engine is tied to the card Atlas measures. See cardEnv in
 * engines/devices.ts: it says nothing for a CUDA engine or a computer with one card. A Vulkan engine takes all the cards it finds unless told.
 */
const cardEnv = async (env: EngineEnv, engine: 'llama' | 'sd'): Promise<Record<string, string> | undefined> => { try { return await env.cardEnv?.(engine) ?? undefined; } catch { return undefined; } };
/** A CUDA engine loads its own code when it is first needed: here that is after the model has filled the card, and then there was no room for it. With 1,024 MB
 *  left free it crashed in 7 of 8 starts, and with 2,048 still in some. Asked to load it at the very start, in none of 24, 8 of them with 1,024. */
const EAGER = { CUDA_MODULE_LOADING: 'EAGER' };
/** The engine's own settings, as a part of its description. Left out altogether when there are none. */
const withEnv = (...sets: (Record<string, string> | undefined)[]): { env?: Record<string, string> } => { const all = Object.assign({}, ...sets.filter(Boolean)); return Object.keys(all).length ? { env: all } : {}; };

/** Is an add-on laid over this model? One that was chosen on the Brains screen names the model file it was turned on for, and stays off any other (see ../adapters.ts). */
const addOn = (c: Record<string, any>) => typeof c.loraPath === 'string' && !!c.loraPath && (!c.lora || c.lora.model === c.modelPath);
/** The engine takes a list here, so a path with a comma or a quotation mark in it goes between quotation marks. */
const listed = (p: string) => (/[",]/.test(p) ? `"${p.replaceAll('"', '""')}"` : p);

/** Built-in text model: llama-server started by the Governor. */
export class BuiltinTextBrain implements Brain {
  row: BrainRow; managed = true; place: Place = 'this-pc';
  constructor(row: BrainRow) { this.row = row; }
  private ears(): Ears | null { const c = this.row.config; return Array.isArray(c.engineCmd) ? { hears: c.hears === true, sees: !!c.mmprojPath, only: c.scribe === true } : earsOf(c.modelPath, c.mmprojPath); }
  get caps() { const e = this.ears(); return { text: !e?.only, image: false, canContinue: true, ...(e?.hears ? { hears: true, sees: e.sees } : {}) }; }
  /** A model that only writes down speech is small, and works on the processor: the graphics card stays with the model that answers. */
  get usesLocalGpu() { return !this.ears()?.only; }
  /** Null for an ordinary model, and where the owner set by hand how much goes on the card. What an older Atlas worked out when it downloaded the model is not kept to. */
  experts(): Experts | null {
    const c = this.row.config;
    if (Array.isArray(c.engineCmd)) return c.experts ?? null;
    if (typeof c.gpuLayers === 'number' && !String(c.source ?? '').startsWith('hf:')) return null;
    return expertsOf(c.modelPath);
  }
  /** Memory for the add-on that is laid over it. */
  private addOnMb() { const c = this.row.config; return addOn(c) ? fileMb(c.loraPath) : 0; }
  private spareMb() { const c = this.row.config; return c.mmprojPath || c.fastest === true ? SPARE_MB : 0; }
  /** A model added with a size of its own has no kvMb in its settings. Its file is asked then, or a big memory would be counted several times too high, and the
   *  model would start in the slowest way on a card with plenty of room. Whether it runs at all (leastMb) keeps to the careful sum. */
  split() {
    const e = this.experts(), c = this.row.config, more = fileMb(c.mmprojPath) + this.addOnMb(), ctx = c.ctx ?? 8192;
    return e && { leastMb: bareMb(e, more, ctx, c.kvMb), goodMb: leastMb(e, more, ctx, c.kvMb ?? kvOf(c.modelPath)) + this.spareMb(), ramMb: ramMb(e) };
  }
  needMb() {
    const c = this.row.config, e = this.experts();
    if (!this.usesLocalGpu) return c.vramEstimateMb ?? Math.ceil(fileMb(c.modelPath) * 1.08 + fileMb(c.mmprojPath) + ctxMb(c.ctx ?? 8192, c.kvMb) + 350);      // ordinary memory
    if (e && !(c.vramEstimateMb && !String(c.source ?? '').startsWith('hf:'))) return fullMb(e, fileMb(c.mmprojPath) + this.addOnMb(), c.ctx ?? 8192, c.kvMb);
    if (c.vramEstimateMb) return c.vramEstimateMb + this.addOnMb();
    const ctx = c.ctx ?? 8192;
    return Math.ceil(fileMb(c.modelPath) * 1.08 + (c.eyesInRam === true ? 0 : fileMb(c.mmprojPath)) + ctxMb(ctx, c.kvMb) + 350 + this.addOnMb());
  }
  /** All of it on graphics cards, wherever those are. The part that reads pictures stays with the processor then. Not where the owner chose by hand how much goes on the card. */
  wideMb(): number | null {
    const c = this.row.config;
    if (Array.isArray(c.engineCmd)) return c.vramEstimateMb ?? null;
    const own = !String(c.source ?? '').startsWith('hf:'); if (own && (typeof c.gpuLayers === 'number' || c.vramEstimateMb)) return null;
    const size = fileMb(c.modelPath); if (!size) return null;
    const e = this.experts(), ctx = c.ctx ?? 8192;
    return (e ? fullMb(e, 0, ctx, c.kvMb) : Math.ceil(size * 1.08 + ctxMb(ctx, c.kvMb) + 350)) + this.addOnMb();
  }
  /** room: given when the model does not fit on the card, and is shared with ordinary memory. wide: when it is shared out over several PCs. */
  async engineSpec(env: EngineEnv, room?: Room, wide?: Wide): Promise<EngineSpec> {
    const c = this.row.config, e = this.experts();
    const log = path.join(env.logDir, `engine-${this.row.id}.log`);
    const place = !this.usesLocalGpu ? ['--device', 'none'] : wide ? wideArgs(wide) : e && room ? splitArgs(e, { ...room, fastest: c.fastest === true, keepFreeMb: room.keepFreeMb + this.addOnMb() + this.spareMb() }) : ['-ngl', String((e ? undefined : c.gpuLayers) ?? 999)];
    if (c.flashAttention === 'off') place.push('--flash-attn', 'off');       // this model stopped the engine on this card: see core.ts
    if (Array.isArray(c.engineCmd)) {   // a stand-in engine, used by tests
      return { label: this.row.name, cmd: c.engineCmd[0], args: [...c.engineCmd.slice(1), ...(e || wide ? place : [])], healthPath: '/health', logFile: log, readyTimeoutMs: c.readyTimeoutMs };
    }
    const args = ['-m', c.modelPath, '--host', '127.0.0.1', '--port', '{port}', '-c', String(c.ctx ?? 8192),
      ...place, '-np', '1', '--no-webui', '--jinja'];
    if (env.keyFile) args.push('--api-key-file', env.keyFile);
    if (c.mmprojPath) args.push('--mmproj', c.mmprojPath, ...((c.eyesInRam === true && !e) || wide || !this.usesLocalGpu ? ['--no-mmproj-offload'] : []));
    // A small add-on (LoRA) trained for this very model: laid over it while it runs, the model's own file stays as it is.
    if (addOn(c)) args.push('--lora', listed(c.loraPath));
    if (e && room && (c.ctx ?? 0) > MANY) args.push(...KEPT_STATES);
    if (Array.isArray(c.extraArgs)) args.push(...c.extraArgs);
    return { label: this.row.name, cmd: await env.resolveExe('llama'), args, healthPath: '/health', healthHeaders: engineAuth(), logFile: log, readyTimeoutMs: wide ? 1_800_000 : room ? 600_000 : 240_000,
      // Only the first card is measured, so only that one is filled. These two settings mean something to a CUDA engine only.
      ...withEnv(room || wide ? EAGER : undefined, (room || wide) && !process.env.CUDA_VISIBLE_DEVICES ? { CUDA_DEVICE_ORDER: 'PCI_BUS_ID', CUDA_VISIBLE_DEVICES: '0' } : undefined, await cardEnv(env, 'llama')) };
  }
  /** What its makers recommend. The owner's own settings for the engine go first. */
  private made() { return Array.isArray(this.row.config.extraArgs) ? undefined : this.about()?.made; }
  /** What its file says about it, read once. */
  private about() {
    const c = this.row.config; if (typeof c.modelPath !== 'string') return undefined;
    if (this.known?.file !== c.modelPath) { let made, levels: string[] = [], canSkip = false; try { const g = readGguf(c.modelPath); made = madeFor(`${g.architecture} ${g.name}`); levels = g.thinkLevels ?? []; canSkip = g.thinkSwitch === true; } catch { /* not a file Atlas can read: the engine's own values */ } this.known = { file: c.modelPath, made, levels, canSkip }; }
    return this.known!;
  }
  private known?: { file: string; made: ReturnType<typeof madeFor>; levels: string[]; canSkip: boolean };
  chat(req: ChatRequest, ctx: RunCtx) {
    return openAiChat({ baseUrl: ctx.engineUrl + '/v1', apiKey: engineAuth().Authorization?.slice(7), llamaExtras: !this.row.config.engineCmd || this.row.config.llamaExtras !== false, thinking: this.row.config.thinking, made: this.made(), ownValues: Array.isArray(this.row.config.extraArgs), levels: this.about()?.levels, canSkip: this.about()?.canSkip, ...(addOn(this.row.config) && this.row.config.lora?.strength ? { lora: this.row.config.lora.strength } : {}) }, req, ctx);
  }
}

/** Built-in picture model: sd-server started by the Governor. */
export class BuiltinImageBrain implements Brain {
  row: BrainRow; managed = true; place: Place = 'this-pc'; usesLocalGpu = true;
  caps = { text: false, image: true, canContinue: false };
  constructor(row: BrainRow) { this.row = row; }
  needMb() {
    const c = this.row.config;
    if (c.vramEstimateMb) return c.vramEstimateMb;
    const parts = [fileMb(c.diffusionModel ?? c.model), fileMb(c.llm), fileMb(c.vae)];
    // With "keep weights in system memory", only the largest part is on the card at one time.
    return Math.ceil((c.offloadToCpu !== false ? Math.max(...parts) : parts.reduce((a, b) => a + b, 0)) + 1400);
  }
  async engineSpec(env: EngineEnv): Promise<EngineSpec> {
    const c = this.row.config;
    const log = path.join(env.logDir, `engine-${this.row.id}.log`);
    if (Array.isArray(c.engineCmd)) {
      return { label: this.row.name, cmd: c.engineCmd[0], args: c.engineCmd.slice(1), healthPath: '/sdcpp/v1/capabilities', logFile: log, readyTimeoutMs: c.readyTimeoutMs };
    }
    const args = ['--listen-ip', '127.0.0.1', '--listen-port', '{port}', '--no-media-view'];
    if (env.keyFile) args.push('--api-key-file', env.keyFile);
    if (c.model) args.push('-m', c.model);
    if (c.diffusionModel) args.push('--diffusion-model', c.diffusionModel);
    if (c.llm) args.push('--llm', c.llm);
    if (c.vae) args.push('--vae', c.vae);
    args.push('--cfg-scale', String(c.cfg ?? 1), '--steps', String(c.steps ?? 8));
    if (c.offloadToCpu !== false) args.push('--offload-to-cpu');
    if (Array.isArray(c.extraArgs)) args.push(...c.extraArgs);
    return { label: this.row.name, cmd: await env.resolveExe('sd'), args, healthPath: '/sdcpp/v1/capabilities', healthHeaders: engineAuth(), logFile: log, readyTimeoutMs: 300_000, ...withEnv(undefined, await cardEnv(env, 'sd')) };
  }
  async image(req: ImageRequest, ctx: RunCtx): Promise<Buffer> {
    const c = this.row.config;
    const sample: Record<string, unknown> = { sample_steps: req.steps, guidance: { txt_cfg: req.cfg } };
    if (c.sampler) sample.sample_method = c.sampler;
    if (c.scheduler) sample.scheduler = c.scheduler;
    if (typeof c.flowShift === 'number') sample.flow_shift = c.flowShift;
    // Some quick models were taught fixed steps. They only count when the asked number of steps is theirs.
    if (Array.isArray(c.sigmas) && c.sigmas.length === req.steps + 1) sample.custom_sigmas = c.sigmas;
    const r = await engineJob('img_gen', { prompt: req.prompt, negative_prompt: req.negative ?? '', width: req.width, height: req.height,
      seed: req.seed, batch_count: 1, sample_params: sample, output_format: 'png', embed_image_metadata: false }, ctx, 'The picture engine');
    const b64 = r?.images?.[0]?.b64_json;
    if (!b64) throw new Error('The picture engine finished without a picture');
    return Buffer.from(b64, 'base64');
  }
}

/** Built-in video model: the same engine as for pictures, started by the Governor with the files of a video model. */
export class BuiltinVideoBrain implements Brain {
  row: BrainRow; managed = true; place: Place = 'this-pc'; usesLocalGpu = true;
  caps = { text: false, image: false, video: true, canContinue: false };
  constructor(row: BrainRow) { this.row = row; }
  needMb() {
    const c = this.row.config;
    if (c.vramEstimateMb) return c.vramEstimateMb;
    // The files wait in ordinary memory and take turns on the card, so the largest one counts.
    return Math.ceil(Math.max(...[c.diffusionModel, c.highNoiseModel, c.t5xxl, c.vae].map(fileMb)) + 4000);
  }
  async engineSpec(env: EngineEnv): Promise<EngineSpec> {
    const c = this.row.config;
    const log = path.join(env.logDir, `engine-${this.row.id}.log`);
    if (Array.isArray(c.engineCmd)) {
      return { label: this.row.name, cmd: c.engineCmd[0], args: c.engineCmd.slice(1), healthPath: '/sdcpp/v1/capabilities', logFile: log, readyTimeoutMs: c.readyTimeoutMs };
    }
    const args = ['--listen-ip', '127.0.0.1', '--listen-port', '{port}', '--no-media-view'];
    if (env.keyFile) args.push('--api-key-file', env.keyFile);
    args.push('--diffusion-model', c.diffusionModel);
    if (c.highNoiseModel) args.push('--high-noise-diffusion-model', c.highNoiseModel);
    args.push('--t5xxl', c.t5xxl, '--vae', c.vae, '--offload-to-cpu');
    return { label: this.row.name, cmd: await env.resolveExe('sd'), args, healthPath: '/sdcpp/v1/capabilities', healthHeaders: engineAuth(), logFile: log, readyTimeoutMs: 600_000, ...withEnv(undefined, await cardEnv(env, 'sd')) };
  }
  async video(req: VideoRequest, ctx: RunCtx): Promise<Buffer> {
    const c = this.row.config;
    const sample: Record<string, unknown> = { sample_steps: req.steps, guidance: { txt_cfg: req.cfg } };
    if (c.sampler) sample.sample_method = c.sampler;
    if (c.scheduler) sample.scheduler = c.scheduler;
    if (typeof c.flowShift === 'number') sample.flow_shift = c.flowShift;
    if (Array.isArray(c.sigmas) && c.sigmas.length === req.steps + 1) sample.custom_sigmas = c.sigmas;
    const r = await engineJob('vid_gen', { prompt: req.prompt, negative_prompt: req.negative ?? '', width: req.width, height: req.height, video_frames: req.frames, fps: req.fps,
      seed: req.seed, sample_params: sample, ...(c.highNoiseModel ? { high_noise_sample_params: { ...sample, sample_steps: -1 }, moe_boundary: c.moeBoundary ?? 0.875 } : {}),
      // The last step turns the result into frames piece by piece: all at once it needs more memory than the model itself.
      vae_tiling_params: { enabled: true }, output_format: 'webm' }, ctx, 'The video engine');
    const video = Buffer.from(String(r?.b64_json ?? ''), 'base64');
    if (!isWebm(video)) throw new Error('The video engine finished without a video');
    return video;
  }
}
/** Every WebM file starts with these four bytes. */
export const isWebm = (b: Buffer) => b.length > 64 && b.readUInt32BE(0) === 0x1a45dfa3;

/** Hands one job to the picture and video engine and follows it to the end. Stop and Pause cancel it there. */
async function engineJob(route: 'img_gen' | 'vid_gen', body: Record<string, unknown>, ctx: RunCtx, who: string): Promise<any> {
  const base = ctx.engineUrl!;
  const res = await fetch(`${base}/sdcpp/v1/${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...engineAuth() }, signal: ctx.signal, body: JSON.stringify(body) });
  if (!res.ok) throw await httpError(res, who);
  const { id } = await res.json() as { id: string };
  const cancel = () => { fetch(`${base}/sdcpp/v1/jobs/${id}/cancel`, { method: 'POST', headers: engineAuth() }).catch(() => {}); };
  ctx.signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      if (ctx.signal.aborted) throw ctx.signal.reason ?? new Error('aborted');
      await new Promise(r => setTimeout(r, 300));
      const jr = await fetch(`${base}/sdcpp/v1/jobs/${id}`, { headers: engineAuth(), signal: AbortSignal.timeout(route === 'vid_gen' ? 60_000 : 10_000) });
      if (!jr.ok) throw await httpError(jr, who);
      const j: any = await jr.json();
      const p = j.progress;
      if (p) ctx.onProgress?.(p.completed ?? 0, p.total ?? 0, String(p.stage ?? j.status));
      if (j.status === 'completed') return j.result;
      if (j.status === 'failed') throw new Error(who + ' failed' + (j.error?.code ? ` (${String(j.error.code).slice(0, 40)})` : ''));
      if (j.status === 'cancelled') throw ctx.signal.reason ?? new Error('cancelled');
    }
  } finally {
    ctx.signal.removeEventListener('abort', cancel);
  }
}

/** An Ollama server you already run. Atlas never starts or stops it. */
export class OllamaBrain implements Brain {
  row: BrainRow; managed = false; place: Place; usesLocalGpu: boolean;
  caps = { text: true, image: false, canContinue: true };
  constructor(row: BrainRow) {
    this.row = row;
    const local = isLocalUrl(row.config.url);
    this.place = local ? 'this-pc' : 'network';
    this.usesLocalGpu = local;
  }
  needMb() { return this.row.config.vramEstimateMb ?? Math.ceil((this.row.config.sizeBytes ?? 0) / 1048576 * 1.1 + 500); }
  async chat(req: ChatRequest, ctx: RunCtx) {
    const c = this.row.config;
    const messages: Record<string, unknown>[] = req.messages.map(m => m.role === 'tool' ? { role: 'tool', content: m.content, tool_name: m.name }
      : m.toolCalls?.length ? { role: 'assistant', content: m.content ?? '', tool_calls: m.toolCalls.map(t => ({ function: { name: t.name, arguments: t.args ?? {} } })) }
      : { role: m.role, content: m.content });
    const continuing = req.partial.length > 0;
    if (continuing) messages.push({ role: 'assistant', content: req.partial });
    const body: Record<string, unknown> = { model: c.model, messages, stream: true };
    if (req.tools?.length) body.tools = req.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const asked: { id: string; name: string; args: Record<string, any> }[] = [];
    if (continuing || c.think === false || req.think === false) body.think = false;
    const options: Record<string, unknown> = {};
    if (req.maxTokens) options.num_predict = req.maxTokens;
    if (req.temperature !== undefined) options.temperature = req.temperature; else if (req.careful) Object.assign(options, body.think === false ? CAREFUL.plain : CAREFUL.thinking);
    if (c.numCtx) options.num_ctx = c.numCtx;
    if (Object.keys(options).length) body.options = options;
    if (c.keepAlive !== undefined) body.keep_alive = c.keepAlive;
    const res = await fetch(c.url.replace(/\/$/, '') + '/api/chat', { redirect: 'error',
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctx.signal,
    });
    if (!res.ok) throw await httpError(res, 'Ollama');
    let chunks = 0, tin = 0, arrived = 0, finish: string | undefined;
    for await (const line of streamLines(res)) {
      let j: any;
      try { j = JSON.parse(line); } catch { continue; }
      if (j.error) throw new Error('Ollama reported an error');
      if (j.message?.thinking) { ctx.onThinking?.(typeof j.message.thinking === 'string' ? pieces(j.message.thinking) : 0); ctx.onWriting?.(); }
      if (Array.isArray(j.message?.tool_calls)) for (const t of j.message.tool_calls) {
        const a = t?.function?.arguments;
        if (typeof t?.function?.name === 'string' && asked.length < 8) asked.push({ id: 'call_' + asked.length + '_' + Date.now().toString(36), name: t.function.name.slice(0, 64), args: a && typeof a === 'object' && !Array.isArray(a) ? a : {} });
      }
      for (const t of [j.message?.thinking, j.message?.content]) if (typeof t === 'string' && t) { arrived += pieces(t); ctx.onPace?.(arrived, true); }
      if (j.message?.content) { chunks++; ctx.onDelta?.(j.message.content); ctx.onUsage?.(tin, chunks); }
      if (j.done && j.done_reason === 'length') ctx.onNote?.('reached the length limit');
      if (j.done && typeof j.done_reason === 'string') finish = j.done_reason;
      if (j.done) { tin = j.prompt_eval_count ?? tin; ctx.onUsage?.(tin, j.eval_count ?? chunks); if (j.eval_count > 0) ctx.onPaceTotal?.(j.eval_count, j.eval_duration > 0 ? j.eval_duration / 1e6 : undefined); }
    }
    if (asked.length && req.tools?.length) ctx.onToolCalls?.(asked);
    ctx.onEnd?.({ finish });
  }
  async politeUnload() {
    const c = this.row.config;
    await fetch(c.url.replace(/\/$/, '') + '/api/generate', { redirect: 'error',
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: c.model, keep_alive: 0 }), signal: AbortSignal.timeout(15_000),
    }).then(r => r.arrayBuffer()).catch(() => {});
  }
}

/** Any other server that speaks the OpenAI-style API (LM Studio and others). */
export class OpenAiStyleBrain implements Brain {
  row: BrainRow; managed = false; place: Place; usesLocalGpu: boolean; caps;
  constructor(row: BrainRow) {
    this.row = row;
    const local = isLocalUrl(row.config.url);
    this.place = local ? 'this-pc' : 'network';   // from the address, never from what the brain was labelled
    this.usesLocalGpu = local;
    this.caps = { text: true, image: false, canContinue: row.config.canContinue === true };
  }
  needMb() { return this.row.config.vramEstimateMb ?? 0; }
  chat(req: ChatRequest, ctx: RunCtx) {
    const c = this.row.config;
    return openAiChat({ baseUrl: c.url, model: c.model, apiKey: c.apiKeyEnv ? process.env[c.apiKeyEnv] : undefined }, req, ctx);
  }
}

export function makeBrain(row: BrainRow): Brain {
  switch (row.kind) {
    case 'builtin-text': return new BuiltinTextBrain(row);
    case 'builtin-image': return new BuiltinImageBrain(row);
    case 'builtin-video': return new BuiltinVideoBrain(row);
    case 'ollama': return new OllamaBrain(row);
    case 'openai': return new OpenAiStyleBrain(row);
    case 'chatgpt': return new ChatGptBrain(row);
    case 'grok': return new GrokBrain(row);
    case 'online': return new OnlineBrain(row);
    default: throw new Error(`Unknown kind of brain: ${(row as any).kind}`);
  }
}

export async function ollamaList(url: string): Promise<{ name: string; sizeBytes: number }[]> {
  const res = await fetch(url.replace(/\/$/, '') + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw await httpError(res, 'Ollama');
  const j: any = await res.json();
  return (j.models ?? []).map((m: any) => ({ name: String(m.name), sizeBytes: Number(m.size ?? 0) }));
}

export async function ollamaLoaded(url: string): Promise<string[]> {
  const res = await fetch(url.replace(/\/$/, '') + '/api/ps', { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!res.ok) return [];
  const j: any = await res.json();
  return (j.models ?? []).map((m: any) => String(m.name));
}
