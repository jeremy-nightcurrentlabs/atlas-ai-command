// The model catalogue: which models exist, which of them suit this computer, and getting one.
//
//   - a profile of this computer (graphics memory, memory, processor, free disk)
//   - a list of models, shipped with Atlas and refreshed from Hugging Face when the owner asks
//   - plain advice for each model: runs well, runs slower, or too big for this computer
//   - downloads that are checked against the fingerprint Hugging Face publishes, then added as a brain
//
// Only well-known publishers are listed, and nothing is fetched unless the owner presses a button.
import fs from './rooms/fs.ts';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { Store } from './store.ts';
import { writeFileAtomic, type Paths } from './paths.ts';
import { idleUseMb, type Gpu } from './gpu.ts';
import type { BrainRegistry } from './brains/registry.ts';
import type { Brain } from './brains/types.ts';
import { readGguf } from './engines/gguf.ts';
import { log } from './log.ts';
import { fullMb, guessExperts, leastMb, ramMb, type Experts } from './experts.ts';

export type RunMode = 'gpu' | 'mixed';
export type Hardware = {
  gpu: { found: boolean; name: string; totalMb: number; otherProgramsMb: number; exact: boolean;
    builtIn?: boolean };     // graphics inside the processor: totalMb is ordinary memory it may borrow, which the system needs too
  ramMb: number; ramFreeMb: number; cpu: { name: string; cores: number }; diskFreeMb: number; system: string;
};
export type Variant = { file: string; quant: string; sizeBytes: number; sha256: string; repo?: string; experts?: Experts;
  /** Some video models are two files that take turns: this one draws the rough start, the main one the details. */
  first?: { file: string; sizeBytes: number; sha256: string } };
export type Entry = {
  id: string; kind: 'text' | 'picture' | 'video'; name: string; publisher: string; base?: string; licence?: string;
  paramsB?: number; tasks: string[]; downloads: number; likes: number; createdAt: string;
  variants: Variant[]; mmproj?: Variant;
  // picture and video models: the other files the set needs, the settings that suit it, and what it took when measured
  extras?: (Variant & { role: 'llm' | 'vae' | 't5xxl' })[]; recipe?: Record<string, number | string | boolean | number[]>; workingMb?: number; note?: string;
  terms?: string;          // what the licence does not allow, in plain words
  untried?: boolean;       // set up from its makers' instructions, not yet run on a real card by this project
  hears?: boolean;         // it writes down speech and does nothing else: kept apart from the models that answer
  abliterated?: boolean;   // its built-in refusals were taken out: shown only when the owner asks for these
};
export type Fit = 'great' | 'ok' | 'split' | 'mixed' | 'slow' | 'no';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MB = 1024 * 1024;
const SMALL_BYTES = 3.5e9;               // about 4 billion numbers: still a few words a second on an ordinary processor
const UA = { 'User-Agent': 'atlas-ai-command' };

// Publishers whose files are listed. Order = preference when the same model is offered by several.
export const PUBLISHERS = ['ggml-org', 'unsloth', 'bartowski', 'lmstudio-community', 'Qwen', 'google', 'mistralai', 'microsoft'];
// Never in the ordinary list: models made to remove safeguards or for adult role-play. This is a home application.
// The owner can ask to see one kind of these, abliterated models: see fetchAbliterated.
const NOT_LISTED = /uncensor|abliterat|nsfw|erotic|lewd|heretic|role-?play|TheDrummer|derestrict|jailbr/i;
// Abliterated models: a known model whose built-in refusals were taken out. The bar for being offered:
//   - made or packed by one of these long-standing publishers, in order of preference
//   - the model underneath comes from a known maker, not from a chain of unknown remixes
//   - in real use: enough downloads in the last month, and enough people who marked it as good (downloads alone are easily inflated)
export const ABLITERATORS = ['huihui-ai', 'mlabonne', 'bartowski', 'mradermacher'];
export const ABLITERATED_BAR = { downloads: 5000, likes: 50 };
const MAKERS = new Set(['Qwen', 'google', 'mistralai', 'microsoft', 'meta-llama', 'openai', 'deepseek-ai', 'zai-org', 'thinkingmachines', 'nvidia', 'ibm-granite', 'LiquidAI', 'openbmb', 'unsloth']);
const NOT_DECENT = /uncensor|nsfw|erotic|lewd|heretic|role-?play|derestrict|jailbr|merge|distill/i;
const NOT_CHAT = /embed|rerank|whisper|\basr\b|\btts\b|guard|bitnet|translat|ocr\b|imatrix/i;
// Small companions that only help a bigger model along: they cannot answer by themselves.
export const HELPER = /(?:^|\/)(?:mtp|dspark|dflash|eagle\d?)[-_/]/i;
/** Models that understand speech, by the names under which the engine's own list has them (docs/multimodal.md of llama.cpp b13528). Once a model is
 *  downloaded, its own file says it for certain (see hears.ts). */
const HEARS = /gemma-4-E[24]B|ultravox|qwen[23](?:\.5)?-(?:omni|asr)|voxtral/i;
export const hearsSpeech = (e: Pick<Entry, 'id' | 'kind' | 'mmproj' | 'hears'>): boolean => e.kind === 'text' && !!e.mmproj && (e.hears === true || HEARS.test(e.id));
/** Small ones that only write down speech, from the same list. They are looked up by name, because they stand in no list of models to talk to. */
export const SCRIBES = [{ id: 'ggml-org/Qwen3-ASR-0.6B-GGUF', base: 'Qwen/Qwen3-ASR-0.6B' }, { id: 'ggml-org/Qwen3-ASR-1.7B-GGUF', base: 'Qwen/Qwen3-ASR-1.7B' }];
const PIPELINES = new Set(['text-generation', 'image-text-to-text', 'any-to-any']);
// Compression levels, best quality first. Q4_K_M is the usual balance of quality and size.
const QUANTS = ['Q8_0', 'Q6_K', 'Q5_K_M', 'Q4_K_M', 'Q4_0', 'Q4_K_S', 'Q3_K_M'];

// ---------- this computer

export async function profile(gpu: Gpu, atlasLoadedMb: number, modelsDir: string): Promise<Hardware> {
  const g = await gpu.measure().catch(() => null);
  let diskFreeMb = 0;
  try { const s = fs.statfsSync(modelsDir); diskFreeMb = Math.floor(Number(s.bavail) * Number(s.bsize) / MB); } catch { /* unknown */ }
  const cpus = os.cpus();
  return {
    // "system" is the measurement of ordinary memory on a computer without a card: that is no card.
    gpu: g && g.kind !== 'system' && g.totalMb > 0
      ? { found: true, name: g.name, totalMb: g.totalMb, otherProgramsMb: Math.max(0, g.usedMb - atlasLoadedMb), exact: g.exact, ...(g.builtIn ? { builtIn: true } : {}) }
      : { found: false, name: 'none', totalMb: 0, otherProgramsMb: 0, exact: false },
    ramMb: Math.floor(os.totalmem() / MB), ramFreeMb: Math.floor(os.freemem() / MB),
    cpu: { name: cpus[0]?.model?.trim() ?? 'unknown', cores: cpus.length }, diskFreeMb,
    system: `${process.platform} ${process.arch}`,
  };
}

/** Graphics memory a text model needs when all of it is on the card (the same sum the Governor uses). */
export function needMb(sizeBytes: number, mmprojBytes = 0, ctx = 8192): number {
  return Math.ceil(sizeBytes / MB * 1.08 + mmprojBytes / MB + ctx / 1024 * 45 + 350);
}

/** Graphics memory a picture model needs: the model itself plus room to work in. The files of a set take turns on the card, so the largest one counts. */
export const pictureNeedMb = (sizeBytes: number, workingMb = 2300, extras: { sizeBytes: number }[] = []) => Math.ceil(Math.max(sizeBytes, ...extras.map(x => x.sizeBytes)) / MB + workingMb);

/** What the files of a video model take in ordinary memory: they all wait there for their turn on the card. */
const waitingMb = (v: Variant, extras: { sizeBytes: number }[] = []) => (v.sizeBytes + (v.first?.sizeBytes ?? 0) + extras.reduce((n, x) => n + x.sizeBytes, 0)) / MB;
const inGb = (mb: number) => Math.max(1, Math.round(mb / 1024));
/**
 * What models may take together on graphics built into the processor. That is ordinary memory, and the system and other
 * programs need their part of it. A part set aside for graphics when the computer starts is not in ramMb, so it is added.
 */
const sharedMb = (hw: Hardware) => Math.max(0, hw.gpu.totalMb - hw.ramMb) + hw.ramMb * 0.6;
/** Graphics memory a model can count on. */
export const budgetMb = (hw: Hardware) => (hw.gpu.builtIn ? Math.min(hw.gpu.totalMb - hw.gpu.otherProgramsMb, sharedMb(hw)) : hw.gpu.totalMb - hw.gpu.otherProgramsMb) - 350;
/**
 * This computer on an ordinary day: what the desktop and small programs take of the card counts, and a game or another AI program does not.
 * What suits a computer goes by this. What a model finds free when it starts is the Governor's business.
 */
export const calm = (hw: Hardware): Hardware => ({ ...hw, gpu: { ...hw.gpu, otherProgramsMb: Math.min(hw.gpu.otherProgramsMb, idleUseMb(hw.gpu.totalMb)) } });
const tooBig = (needsMb: number, hw: Hardware) => `Too big for this computer: it needs about ${inGb(needsMb)} GB of memory, and this computer has ${inGb(hw.ramMb)} GB for everything.`;

/** Does this picture model suit this computer? Without a card, and on graphics that share ordinary memory, all of its files count. */
export function pictureFitOf(v: Variant, e: Pick<Entry, 'extras' | 'workingMb'>, hw: Hardware, mode: RunMode): ReturnType<typeof fitOf> {
  const need = pictureNeedMb(v.sizeBytes, e.workingMb, e.extras), all = Math.ceil(waitingMb(v, e.extras));
  if (!hw.gpu.found) {
    const ram = all + (e.workingMb ?? 2300);
    return ram <= hw.ramMb * 0.7 ? { fit: 'slow', needMb: need, onCardPct: 0, words: 'No graphics card was found, so the processor would draw. It works, but one picture can take many minutes.' }
      : { fit: 'no', needMb: need, onCardPct: 0, words: tooBig(ram, hw) };
  }
  const f = fitOf(v.sizeBytes, 0, hw, mode, need);
  // The files wait in ordinary memory, and the one at work is there a second time.
  if (f.fit !== 'no' && hw.gpu.builtIn && need + all > sharedMb(hw)) return { fit: 'no', needMb: need, onCardPct: f.onCardPct, words: tooBig(need + all, hw) };
  return f;
}

/** Does this video model suit this computer? It has to fit the card and ordinary memory, and is no use without a card. */
export function videoFitOf(v: Variant, e: Pick<Entry, 'extras' | 'workingMb'>, hw: Hardware): ReturnType<typeof fitOf> {
  const need = pictureNeedMb(v.sizeBytes, e.workingMb, e.extras), ram = waitingMb(v, e.extras), gb = (n: number) => Math.round(n / 1024);
  if (!hw.gpu.found) return { fit: 'no', needMb: need, onCardPct: 0, words: 'Making videos needs a graphics card, and none was found.' };
  const f = fitOf(v.sizeBytes, 0, hw, 'gpu', need);
  if (f.fit !== 'no' && hw.gpu.builtIn && need + ram > sharedMb(hw)) return { fit: 'no', needMb: need, onCardPct: f.onCardPct, words: tooBig(need + ram, hw) };
  if (f.fit !== 'no' && ram > hw.ramMb * 0.6) return { fit: 'no', needMb: need, onCardPct: f.onCardPct, words: `Too big for this computer: its files need about ${gb(ram)} GB of ordinary memory, and this computer has ${gb(hw.ramMb)} GB for everything.` };
  return f;
}

/** Does this file suit this computer? */
export function fitOf(sizeBytes: number, mmprojBytes: number, hw: Hardware, mode: RunMode, fixedNeedMb?: number, experts?: Experts | null): { fit: Fit; needMb: number; onCardPct: number; words: string } {
  const need = experts ? fullMb(experts, mmprojBytes / MB) : fixedNeedMb ?? needMb(sizeBytes, mmprojBytes);
  const inMemory = Math.ceil((sizeBytes / MB - (experts?.tableMb ?? 0)) * 1.1 + mmprojBytes / MB + 1024);
  if (!hw.gpu.found) {
    return inMemory <= hw.ramMb * 0.7
      ? { fit: 'slow', needMb: need, onCardPct: 0, words: 'No graphics card was found, so this would run on the processor: it works, but slowly.' }
      : { fit: 'no', needMb: need, onCardPct: 0, words: tooBig(inMemory, hw) };
  }
  const budget = budgetMb(hw);
  if (hw.gpu.builtIn) {
    // Card and ordinary memory are the same memory here, so nothing is won by sharing between the two.
    if (need <= budget * 0.88) return { fit: 'great', needMb: need, onCardPct: 100, words: 'Runs on the graphics built into your processor. A graphics card with its own memory would be faster.' };
    if (need <= budget) return { fit: 'ok', needMb: need, onCardPct: 100, words: 'Runs on the graphics built into your processor, but only just. It uses ordinary memory, so close other big programs first.' };
    const pct = Math.max(0, Math.min(99, Math.floor(budget / need * 100)));
    // They may borrow only a part of the memory. The rest of a model can stay with the processor, while all of it leaves the system enough.
    if (fixedNeedMb === undefined && !experts && pct >= 20 && inMemory + 350 <= sharedMb(hw) - hw.gpu.otherProgramsMb) return { fit: 'mixed', needMb: need, onCardPct: pct, words: `Too big for the graphics built into your processor alone. ${mode === 'mixed' ? `About ${pct}% would run there and the rest on the processor` : 'It would only run if you allow "graphics card and the PC\'s memory"'}, and it is slower.` };
    // A model of experts keeps a whole copy of them in ordinary memory, next to what the graphics hold.
    const least = experts ? leastMb(experts, mmprojBytes / MB) : Infinity;
    if (experts && least <= budget && least + ramMb(experts) <= sharedMb(hw) - hw.gpu.otherProgramsMb) return { fit: 'mixed', needMb: need, onCardPct: pct, words: `Too big for the graphics built into your processor alone. ${mode === 'mixed' ? 'Atlas shares it between them and the processor' : 'It would only run if you allow "graphics card and the PC\'s memory"'}. Both use the same memory, so close other big programs first.${experts.guess ? ' This is an estimate from the name of the model.' : ''}` };
    return { fit: 'no', needMb: need, onCardPct: pct, words: need > sharedMb(hw) - 350 ? tooBig(need, hw) : 'Too big for the graphics built into your processor as things are now. Closing other programs may help.' };
  }
  if (need <= budget * 0.88) return { fit: 'great', needMb: need, onCardPct: 100, words: 'Runs fully on your graphics card, with room to spare.' };
  if (need <= budget) return { fit: 'ok', needMb: need, onCardPct: 100, words: 'Fits on your graphics card, but only just. Close other graphics-heavy programs first.' };
  if (!experts && fixedNeedMb === undefined && mmprojBytes && needMb(sizeBytes) <= budget) return { fit: 'ok', needMb: needMb(sizeBytes), onCardPct: 100, words: 'Fits on your graphics card, but only just: the part that reads pictures stays in ordinary memory, so pictures take longer. Close other graphics-heavy programs first.' };
  const pct = Math.max(0, Math.min(99, Math.floor(budget / need * 100)));
  if (experts) {
    const ram = ramMb(experts), gb = (n: number) => Math.round(n / 1024), table = experts.tableMb ? ` Another ${gb(experts.tableMb)} GB of it is a table that stays on the disk.` : '';
    const est = experts.guess ? ' This is an estimate from the name of the model.' : '';
    if (ram > hw.ramMb * 0.75) return { fit: 'no', needMb: need, onCardPct: pct, words: `Too big for this computer: it needs about ${gb(ram)} GB of ordinary memory for itself, and this computer has ${gb(hw.ramMb)} GB for everything.${est}` };
    const least = leastMb(experts, mmprojBytes / MB);
    if (least > budget) return { fit: 'no', needMb: need, onCardPct: pct, words: least <= hw.gpu.totalMb - 350 ? 'Other programs are using too much of the graphics card just now. Close them, and this model can share the card with ordinary memory.' : `Too big for this computer: it needs a graphics card with at least ${gb(least + 350)} GB.${est}` };
    return { fit: 'mixed', needMb: need, onCardPct: pct, words: `Bigger than your graphics card, but made for sharing: it uses only a small part of itself for each word. ${mode === 'mixed' ? 'Atlas keeps' : 'If you allow "graphics card and the PC\'s memory", Atlas keeps'} the busiest parts on the card, and about ${gb(ram)} GB in ordinary memory.${table}${ram > hw.ramMb * 0.5 ? ' Close other big programs first.' : ''}${est}` };
  }
  if (fixedNeedMb === undefined && inMemory - budget * 0.9 <= hw.ramMb * 0.6 && pct >= 20) {
    return { fit: 'mixed', needMb: need, onCardPct: pct, words: mode === 'mixed'
      ? `Too big for the graphics card alone. About ${pct}% would run on the card and the rest in ordinary memory: it works, but noticeably slower.`
      : `Too big for the graphics card alone. It would only run if you allow "graphics card and the PC's memory", and then noticeably slower.` };
  }
  return { fit: 'no', needMb: need, onCardPct: pct, words: need <= hw.gpu.totalMb - 350 ? 'Other programs are using too much of the graphics card just now. Close them, and this model fits.' : `Too big for this computer: it needs about ${(need / 1024).toFixed(1)} GB of graphics memory, and your graphics card has ${inGb(hw.gpu.totalMb)} GB${need <= hw.gpu.totalMb ? ', of which a little must stay free' : ''}.` };
}

/** One sentence about this computer, for the first-time setup. */
export function computerWords(hw: Hardware): string {
  const g = hw.gpu, ram = `${inGb(hw.ramMb)} GB of memory`;
  if (!g.found) return `No graphics card was found. Atlas can still run small models on the processor, slowly. This computer has ${ram}.`;
  if (g.builtIn) return `This computer has ${ram}. Its graphics are built into the processor and share that memory, so small models suit it best.`;
  return `This computer has ${/^[aeio]|^AMD\b|^NVIDIA\b/i.test(g.name) ? 'an' : 'a'} ${g.name} with ${inGb(g.totalMb)} GB of graphics memory and ${ram}.`;
}

// ---------- reading Hugging Face

// The same model under its different published names: "-GGUF", "-qat-q4_0-unquantized", "-BF16" all mean the same original.
const plain = (base: string) => base.replace(/[-_]GGUF$/i, '').replace(/[-_]qat([-_].*)?$/i, '').replace(/[-_]unquantized$/i, '').replace(/[-_]B?F16$/i, '');
const prettyName = (base: string) => plain(base.split('/').pop()!).replace(/[-_]/g, ' ').replace(/\s+/g, ' ').trim();
// "huihui-ai/Huihui-Qwen3.5-9B-abliterated" -> "Qwen3.5-9B"
const originalName = (base: string) => plain(base.split('/').pop()!).replace(/^Huihui-/i, '').replace(/[-_]?abliterated([-_]v\d+)?/i, '').replace(/[-_]B?F16$/i, '');
// "27B" = 27 billion numbers. "E4B" (effective 4 billion) is read the same way.
const paramsOf = (s: string) => { const m = /(?:^|[-_ ])E?(\d+(?:\.\d+)?)B(?:[-_ ]|$)/i.exec(s); return m ? Number(m[1]) : undefined; };
// Roughly how many bits each number takes at each compression level: used to tell a model file from a helper file.
const BITS: Record<string, number> = { Q8_0: 8.5, Q6_K: 6.6, Q5_K_M: 5.7, Q4_K_M: 4.9, Q4_0: 4.6, Q4_K_S: 4.6, Q3_K_M: 3.9 };
const quantOf = (file: string) => { const m = /(?:^|[-._])((?:UD-)?(?:Q\d_K_[SML]|Q\d_K|Q\d_[01]|BF16|F16))(?:[-._]|$)/i.exec(path.basename(file).replace(/\.gguf$/i, '')); return m ? m[1].toUpperCase().replace(/^UD-/, '') : null; };

function tasksOf(id: string, tags: string[], paramsB: number | undefined, vision: boolean, smallestBytes: number): string[] {
  const t = new Set<string>(['chat']);
  const hay = id + ' ' + tags.join(' ');
  const coder = /coder|codestral|devstral|[-_ ]code[-_ ]|\bswe\b/i.test(hay) || tags.includes('code') || tags.includes('coding');
  if (coder) t.add('coding');
  else if ((paramsB ?? 0) >= 7) t.add('coding-general');          // a larger general model can also write code
  if (vision) t.add('vision');
  if (vision && (coder || (paramsB ?? 0) >= 7)) t.add('ui');     // can look at a screen or a design and write the code for it
  // Models that work a problem through step by step before answering.
  if (/reason|think|magistral|deepseek|gpt[-_]oss|qwen3(?![^/]*coder)/i.test(hay) || tags.includes('reasoning')) t.add('reasoning');
  if ((paramsB ?? 99) <= 4.5 || smallestBytes <= 3.2e9) t.add('fast');
  return [...t];
}

type HfModel = { id: string; downloads?: number; likes?: number; tags?: string[]; pipeline_tag?: string; createdAt?: string; gated?: unknown; private?: boolean };
type HfFile = { type: string; path: string; size: number; lfs?: { oid: string; size: number } };

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`Hugging Face answered ${r.status}`);
  return await r.json() as T;
}

/** Turns one repository's file list into a catalogue entry, or null if it has nothing Atlas can use. */
function entryFrom(m: HfModel, files: HfFile[], base: string): Entry | null {
  const tags = m.tags ?? [];
  const ggufs = files.filter(f => f.type === 'file' && /\.gguf$/i.test(f.path) && !HELPER.test(f.path) && f.lfs?.oid && !/-\d{5}-of-\d{5}/.test(f.path));   // one-file models only
  const proj = ggufs.filter(f => /mmproj/i.test(f.path)).sort((a, b) => a.size - b.size)[0];
  const variants: Variant[] = [];
  for (const q of QUANTS) {
    const f = ggufs.find(x => !/mmproj/i.test(x.path) && quantOf(x.path) === q);
    if (f) variants.push({ file: f.path, quant: q, sizeBytes: f.size, sha256: f.lfs!.oid });
  }
  // Repositories also hold helper files with the same endings. A real model file has a size that fits the model:
  // each file's size says how many numbers it holds, and the files must agree with each other and with the model's name.
  const named = paramsOf(base) ?? paramsOf(m.id);
  const guess = (v: Variant) => v.sizeBytes * 8 / BITS[v.quant] / 1e9;
  const sorted = variants.map(guess).sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)] ?? 0;
  const about = named !== undefined && !/E\d/i.test(base) ? named : Math.max(middle, sorted[sorted.length - 1] ?? 0);
  for (let i = variants.length - 1; i >= 0; i--) { const g = guess(variants[i]); if (g < about * 0.55 || g > about * 1.9) variants.splice(i, 1); }
  if (!variants.length) return null;
  // Some repositories hold the real model in a form Atlas does not offer, and only a helper under a usual name. The far bigger file gives it away.
  const biggest = Math.max(...variants.map(v => v.sizeBytes));
  if (ggufs.some(f => !/mmproj|(BF16|F16|F32)\.gguf$/i.test(path.basename(f.path)) && f.size > biggest * 2.5)) return null;
  const vision = !!proj;
  const paramsB = named ?? Math.round(about * 10) / 10;
  const licence = tags.find(t => t.startsWith('license:'))?.slice(8);
  const smallest = Math.min(...variants.map(v => v.sizeBytes));
  return {
    id: m.id, kind: 'text', name: prettyName(base), publisher: m.id.split('/')[0], base, licence, paramsB,
    tasks: tasksOf(m.id, tags, paramsB, vision, smallest), downloads: m.downloads ?? 0, likes: m.likes ?? 0, createdAt: m.createdAt ?? '',
    variants, mmproj: proj ? { file: proj.path, quant: 'mmproj', sizeBytes: proj.size, sha256: proj.lfs!.oid } : undefined,
  };
}

/** Asks Hugging Face for the well-used and the new models of the listed publishers. */
export async function fetchCatalog(hf: string, onProgress: (msg: string) => void = () => {}): Promise<Entry[]> {
  const found = new Map<string, HfModel>();
  for (const author of PUBLISHERS) {
    onProgress(`looking at ${author}`);
    for (const sort of ['downloads', 'createdAt']) {
      const list = await getJson<HfModel[]>(`${hf}/api/models?author=${encodeURIComponent(author)}&filter=gguf&sort=${sort}&direction=-1&limit=${sort === 'downloads' ? 30 : 12}`).catch(() => [] as HfModel[]);
      for (const m of list) {
        if (m.private || m.gated || !/^[\w.-]+\/[\w.-]+$/.test(m.id)) continue;
        if (NOT_LISTED.test(m.id) || NOT_LISTED.test((m.tags ?? []).join(' ')) || NOT_CHAT.test(m.id)) continue;
        if (m.pipeline_tag && !PIPELINES.has(m.pipeline_tag)) continue;
        found.set(m.id, m);
      }
    }
  }
  // The same model is often offered by several publishers: keep one group per original model.
  const groups = new Map<string, HfModel[]>();
  for (const m of found.values()) {
    const tag = (m.tags ?? []).find(t => /^base_model:(quantized:)?[\w.-]+\/[\w.-]+$/.test(t));
    // With no stated original, only a model's own maker is believed about what the repository is.
    if (!tag && !['Qwen', 'google', 'mistralai', 'microsoft'].includes(m.id.split('/')[0])) continue;
    const base = tag ? tag.replace(/^base_model:(quantized:)?/, '') : m.id.replace(/[-_]GGUF$/i, '');
    const key = plain(base).toLowerCase();
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(Object.assign(m, { base }));
  }
  const now = Date.now();
  const score = (ms: HfModel[]) => Math.max(...ms.map(m => (m.downloads ?? 0) * (now - Date.parse(m.createdAt ?? '2000-01-01') < 150 * 86_400_000 ? 3 : 1)));
  const ranked = [...groups.values()].sort((a, b) => score(b) - score(a)).slice(0, 48);
  const out: Entry[] = [];
  let i = 0;
  const work = async () => {
    while (i < ranked.length) {
      const group = ranked[i++];
      const first = (m: HfModel) => { const own = (m as any).base.split('/')[0] === m.id.split('/')[0] ? -1 : PUBLISHERS.indexOf(m.id.split('/')[0]); return own; };
      for (const m of group.sort((a, b) => first(a) - first(b)).slice(0, 3)) {
        const files = await getJson<HfFile[]>(`${hf}/api/models/${m.id}/tree/main?recursive=true`).catch(() => null);
        const e = files && entryFrom(m, files, (m as any).base);
        if (e) { e.downloads = Math.max(...group.map(g => g.downloads ?? 0)); out.push(e); onProgress(`found ${e.name}`); break; }
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  for (const s of SCRIBES) {
    const m = await getJson<HfModel>(`${hf}/api/models/${s.id}`).catch(() => null); if (m?.id !== s.id || m.private || m.gated) continue;
    const files = await getJson<HfFile[]>(`${hf}/api/models/${s.id}/tree/main?recursive=true`).catch(() => null), e = files && entryFrom(m, files, s.base);
    if (e?.mmproj) { out.push({ ...e, tasks: ['listening'], hears: true, note: 'It only writes down what you say, for talking to Atlas. It does not answer questions. It works on the processor.' }); onProgress(`found ${e.name}`); }
  }
  return out.sort((a, b) => b.downloads - a.downloads);
}

/** Abliterated models that pass the bar above. Kept apart from the ordinary list, and marked. */
export async function fetchAbliterated(hf: string, onProgress: (msg: string) => void = () => {}): Promise<Entry[]> {
  const groups = new Map<string, (HfModel & { base: string })[]>();
  for (const author of ABLITERATORS) {
    onProgress(`looking at ${author}`);
    const list = await getJson<HfModel[]>(`${hf}/api/models?author=${encodeURIComponent(author)}&search=abliterated&filter=gguf&sort=likes&direction=-1&limit=60`).catch(() => [] as HfModel[]);
    for (const m of list) {
      if (m.private || m.gated || !/^[\w.-]+\/[\w.-]+$/.test(m.id) || !/abliterat/i.test(m.id)) continue;
      if (NOT_DECENT.test(m.id) || NOT_CHAT.test(m.id) || (m.pipeline_tag && !PIPELINES.has(m.pipeline_tag))) continue;
      if ((m.downloads ?? 0) < ABLITERATED_BAR.downloads || (m.likes ?? 0) < ABLITERATED_BAR.likes) continue;
      const base = (m.tags ?? []).find(t => /^base_model:(quantized:)?[\w.-]+\/[\w.-]+$/.test(t))?.replace(/^base_model:(quantized:)?/, '');
      if (!base || !(MAKERS.has(base.split('/')[0]) || ABLITERATORS.includes(base.split('/')[0]))) continue;
      const key = originalName(base).toLowerCase();
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(Object.assign(m, { base }));
    }
  }
  const out: Entry[] = [];
  for (const group of [...groups.values()].sort((a, b) => Math.max(...b.map(m => m.likes ?? 0)) - Math.max(...a.map(m => m.likes ?? 0))).slice(0, 24)) {
    for (const m of group.slice(0, 3)) {                              // the groups are filled in order of preference
      const files = await getJson<HfFile[]>(`${hf}/api/models/${m.id}/tree/main?recursive=true`).catch(() => null);
      const e = files && entryFrom(m, files, originalName(m.base));
      if (e) { out.push({ ...e, name: e.name + ' abliterated', base: m.base, abliterated: true }); onProgress(`found ${e.name} abliterated`); break; }
    }
  }
  return out;
}

// ---------- the catalogue itself

type Deps = {
  store: Store; paths: Paths; gpu: Gpu; brains: BrainRegistry;
  atlasLoadedMb: () => number;
  cardMb?: () => number | undefined;       // graphics memory of the card, when it has been measured
  extraMb?: (now?: boolean) => number;     // graphics memory that other PCs lend this one: with their cards idle, or as it is now (split.ts)
  far?: (b: Brain) => boolean;             // a model that runs on the cards of several PCs
  allowed: () => boolean;                  // the owner's safety choice: may Atlas fetch from the internet
  hf?: string;                             // tests point this at a stand-in
};
type Part = { repo: string; file: string; sizeBytes: number; sha256: string; dest: string; role: 'model' | 'mmproj' | 'llm' | 'vae' | 't5xxl' | 'first' };
export type Download = {
  key: string; id: string; name: string; state: 'waiting' | 'downloading' | 'checking' | 'done' | 'failed' | 'cancelled';
  totalBytes: number; doneBytes: number; error?: string; brainId?: string; startedAt: number;
  keptBytes: number;       // what an unfinished download takes on the disk now
  perSecond?: number;      // how many bytes arrive each second just now, once that is known
  loose?: boolean;         // files in the download folder that belong to no model in the list: they can only be deleted
};
type Job = Download & { seen?: { at: number; bytes: number }[]; parts: Part[]; variant?: Variant; entry?: Entry; ac: AbortController; mode: RunMode; files?: string[]; offline?: boolean };   // offline: it failed only because the internet was away, so it goes on at the next start
const BUSY = ['waiting', 'downloading', 'checking'];
/** The speed over the last ten seconds. Nothing is said before there is enough to go by, or when nothing arrives any more. */
export function speedOf(seen: { at: number; bytes: number }[] = [], now = Date.now()): number | undefined {
  const first = seen[0], last = seen.at(-1);
  if (!first || !last || last.at - first.at < 1000 || now - last.at > 6000 || last.bytes <= first.bytes) return undefined;
  return Math.round((last.bytes - first.bytes) * 1000 / (last.at - first.at));
}
const sizeOf = (f: string) => { try { return fs.statSync(f).size; } catch { return 0; } };

export class Catalog extends EventEmitter {
  private d: Deps; private hf: string;
  private seed: { updatedAt: string; entries: Entry[] };
  private jobs = new Map<string, Job>();
  private running = false; refreshing = false; private closing = false; private saved = '';
  constructor(d: Deps) {
    super(); this.d = d; this.hf = d.hf ?? 'https://huggingface.co';
    try { this.seed = JSON.parse(fs.readFileSync(path.join(HERE, 'catalog', 'seed.json'), 'utf8')); } catch { this.seed = { updatedAt: '', entries: [] }; }
    try { this.restore(); } catch (e) { log('catalog', 'unfinished downloads could not be read: ' + (e as Error).message); }
    this.on('change', () => this.save());
  }
  private file() { return path.join(this.d.paths.root, 'catalog.json'); }
  private current(): { updatedAt: string; entries: Entry[]; refreshed: boolean } {
    try { const c = JSON.parse(fs.readFileSync(this.file(), 'utf8')); if (Array.isArray(c.entries) && c.entries.length) return { ...c, entries: this.whole(c.entries), refreshed: true }; } catch { /* use the list that came with Atlas */ }
    return { ...this.seed, refreshed: false };
  }
  /** Every model on the list, without judging them for this computer. */
  known(): Entry[] { return this.current().entries; }
  /** A fetched list, with what a search does not bring: picture and video models (they come with Atlas, so a newer Atlas brings newer ones), and abliterated models when none were found. */
  private whole(fetched: Entry[]): Entry[] {
    const text = fetched.filter(e => e.kind === 'text').map(e => ({ ...e, variants: e.variants.filter(v => !HELPER.test(v.file)) })).filter(e => e.variants.length);
    return [...text, ...this.seed.entries.filter(e => e.kind !== 'text' || (e.abliterated && !text.some(t => t.abliterated)))];
  }
  runMode(): RunMode { return this.d.store.getSetting<RunMode>('models.runMode', 'gpu') === 'mixed' ? 'mixed' : 'gpu'; }
  setRunMode(m: unknown) { if (m !== 'gpu' && m !== 'mixed') throw Object.assign(new Error('Choose graphics card only, or graphics card and the PC\'s memory'), { status: 400 }); this.d.store.setSetting('models.runMode', m); }
  hardware() { return profile(this.d.gpu, this.d.atlasLoadedMb(), this.d.paths.models); }

  /** A model that needs ordinary memory as well is not run while the owner's choice is "graphics card only". */
  allowBrain(b: Brain) {
    const c = b.row.config;
    if (b.row.kind !== 'builtin-text' || this.runMode() !== 'gpu' || this.d.far?.(b)) return;
    const card = this.d.cardMb?.();
    if (b.experts?.() && card !== undefined ? b.needMb() + 350 > card : typeof c.gpuLayers === 'number' && c.gpuLayers < 999) {
      throw Object.assign(new Error(`"${b.row.name}" needs ordinary memory as well as the graphics card, and your setting is "graphics card only". Change the setting on the Models screen, or use a smaller model.`), { status: 409 });
    }
  }

  /** How a listed model is made up: from the shipped list, or worked out from its name. After the download the file itself is read. */
  private expertsFor(e: Entry, v: Variant): Experts | null {
    if (v.experts) return v.experts;
    const named = (x: Entry, y: Variant) => `${plain(x.base ?? x.id).split('/').pop()!.toLowerCase()} ${y.quant}${x.abliterated ? ' abliterated' : ''}`;
    this.shipped ??= new Map(this.seed.entries.flatMap(x => x.variants.filter(y => y.experts).flatMap(y => [[y.sha256, y.experts!], [named(x, y), y.experts!]] as [string, Experts][])));
    // The same model packed again: only when the size says so too.
    const like = this.shipped.get(named(e, v)), size = v.sizeBytes / MB, sum = like ? like.expertsMb + like.tableMb + like.inputMb + like.restMb : 0;
    return this.shipped.get(v.sha256) ?? (like && Math.abs(sum - size) < size * 0.03 ? like : null) ?? guessExperts(e.base ?? e.id, v.sizeBytes);
  }
  private shipped: Map<string, Experts> | null = null;

  private installed(): Map<string, Brain> { const m = new Map<string, Brain>(); for (const b of this.d.brains.list()) if (typeof b.row.config.source === 'string' && b.row.config.source.startsWith('hf:')) m.set(b.row.config.source, b); return m; }
  private speed(brainId: string): number | undefined {
    const r = this.d.store.get<{ o: number; ms: number }>("SELECT SUM(tokens_out) AS o, SUM(run_ms) AS ms FROM usage WHERE brain_id = ? AND kind = 'text' AND result = 'ok' AND tokens_out >= 20", brainId);
    return r?.ms ? Math.round(r.o * 10_000 / r.ms) / 10 : undefined;
  }

  /** Too big for this PC alone, but not for the cards of several PCs together. The same sums as in split.ts. */
  private together(v: Variant, e: Experts | null, hw: Hardware, f: ReturnType<typeof fitOf>, now: boolean): ReturnType<typeof fitOf> {
    const extra = this.d.extraMb?.(now) ?? 0;
    if (!extra || !hw.gpu.found || hw.gpu.builtIn || !(f.fit === 'no' || (f.fit === 'mixed' && !e))) return f;
    const need = e ? fullMb(e) : needMb(v.sizeBytes);
    if (need + 350 <= hw.gpu.totalMb || need * 1.03 > budgetMb(hw) * 0.92 + extra) return f;
    return { ...f, fit: 'split', words: 'Too big for this PC alone. It runs on your graphics card and those of your other PCs together. It is slower than a model that fits on one card, and those PCs must be on.' };
  }

  /** The list, with advice for this computer. */
  async list() {
    const now = await this.hardware(), hw = calm(now), mode = this.runMode(), cur = this.current(), have = this.installed();
    const models = cur.entries.map(e => {
      const extra = (e.extras ?? []).reduce((n, x) => n + x.sizeBytes, 0);
      const variants = e.variants.map(v => {
        const judge = (h: Hardware, asItIs = false) => (e.kind === 'video' ? videoFitOf(v, e, h) : e.kind === 'picture' ? pictureFitOf(v, e, h, mode) : this.together(v, this.expertsFor(e, v), h, fitOf(v.sizeBytes, e.mmproj?.sizeBytes ?? 0, h, mode, undefined, this.expertsFor(e, v)), asItIs));
        const f = judge(hw), full = (x: string) => x === 'great' || x === 'ok', at = judge(now, true).fit;
        const brain = have.get(`hf:${e.id}/${v.file}`);
        return { file: v.file, quant: v.quant, sizeBytes: v.sizeBytes, downloadBytes: v.sizeBytes + (v.first?.sizeBytes ?? 0) + (e.mmproj?.sizeBytes ?? 0) + extra, ...f,
          usable: f.fit === 'great' || f.fit === 'ok' || f.fit === 'split' || f.fit === 'slow' || (f.fit === 'mixed' && mode === 'mixed'),
          /** It suits this computer, but not while other programs hold as much of the card as they do now. */
          busy: f.fit !== 'no' && (at === 'no' || (full(f.fit) && !full(at))),
          experts: e.kind === 'text' && !!this.expertsFor(e, v), installed: !!brain, brainId: brain?.row.id, tokensPerSecond: brain ? this.speed(brain.row.id) : undefined };
      });
      // The best choice: the highest quality that runs with room to spare; else the usual balance; else anything that runs.
      const pick = variants.find(v => v.fit === 'great') ?? variants.find(v => v.quant === 'Q4_K_M' && v.usable) ?? [...variants].reverse().find(v => v.fit === 'ok')
        ?? variants.find(v => v.quant === 'Q4_K_M' && v.fit !== 'no') ?? [...variants].reverse().find(v => v.usable) ?? variants[variants.length - 1];
      // The file for the cards of several PCs: the usual balance, else the finest one that they can hold.
      const wide = variants.find(v => v.fit === 'split' && v.quant === 'Q4_K_M') ?? [...variants].reverse().find(v => v.fit === 'split');
      return { id: e.id, wide: wide?.file, kind: e.kind, name: e.name, publisher: e.publisher, licence: e.licence ?? 'not stated', paramsB: e.paramsB, tasks: e.tasks, downloads: e.downloads, createdAt: e.createdAt,
        note: e.note, terms: e.terms, untried: e.untried, abliterated: e.abliterated, readsPictures: !!e.mmproj && !e.hears, hears: hearsSpeech(e), best: pick.file, fit: pick.fit, words: pick.words, usable: pick.usable, busy: pick.busy, installed: variants.some(v => v.installed), variants,
        page: `https://huggingface.co/${e.id}` };
    });
    // Recommended: for each kind of work, the largest models that run fully on the graphics card (larger usually means more capable).
    // Without a card everything runs on the processor. There the small ones are the good ones: a big one fits, but takes minutes for an answer.
    const smallOne = (m: typeof models[number]) => (m.variants.find(v => v.file === m.best)?.sizeBytes ?? Infinity) <= SMALL_BYTES;
    const good = (m: typeof models[number]) => m.fit === 'great' || m.fit === 'ok' || (!hw.gpu.found && m.fit === 'slow' && m.kind === 'text' && smallOne(m));
    const recommended: Record<string, string[]> = {};
    for (const task of ['chat', 'coding', 'ui', 'vision', 'reasoning', 'fast', 'pictures', 'videos']) {
      const pool = models.filter(m => good(m) && !m.abliterated && (task === 'pictures' ? m.kind === 'picture' : task === 'videos' ? m.kind === 'video' : m.kind === 'text' && (m.tasks.includes(task) || (task === 'coding' && m.tasks.includes('coding-general')))));
      const rank = (m: typeof models[number]) => (task === 'coding' && m.tasks.includes('coding') ? 1000 : 0) + (task === 'chat' && m.tasks.includes('coding') ? -4 : 0)
        + (m.paramsB ?? 0) + (m.fit === 'great' ? 1.5 : 0) + Math.log10(m.downloads + 10) / 10;
      // Picture and video models are listed by hand, best choice first. The rest are ranked.
      recommended[task] = (task === 'pictures' || task === 'videos' ? pool : pool.sort((a, b) => rank(b) - rank(a))).slice(0, 3).map(m => m.id);
    }
    return { hardware: now, runMode: mode, updatedAt: cur.updatedAt, refreshed: cur.refreshed, canFetch: this.d.allowed(), refreshing: this.refreshing,
      tasks: [['chat', 'Everyday chat'], ['coding', 'Writing code'], ['ui', 'Building screens and websites'], ['vision', 'Reading pictures'], ['reasoning', 'Careful step-by-step thinking'], ['fast', 'Small and quick'], ['pictures', 'Making pictures'], ['videos', 'Making videos']],
      recommended, models, downloads: this.downloads() };
  }

  /** Fetches a fresh list from Hugging Face. Picture and video models are kept from the shipped list. */
  async refresh(): Promise<{ models: number; added: string[]; abliterated: string[] }> {
    if (!this.d.allowed()) throw Object.assign(new Error('Fetching from the internet is turned off in Settings.'), { status: 403 });
    if (this.refreshing) throw Object.assign(new Error('Already looking for models. Give it a moment.'), { status: 409 });
    this.refreshing = true; this.emit('change');
    try {
      const fresh = await fetchCatalog(this.hf);
      if (!fresh.length) throw new Error('Hugging Face could not be reached, or sent nothing. The list was left as it was.');
      const before = new Set(this.current().entries.map(e => e.id));
      const marked = await fetchAbliterated(this.hf), entries = this.whole([...fresh, ...marked]);
      const added = (es: Entry[]) => es.filter(e => !before.has(e.id)).map(e => e.name);
      fs.writeFileSync(this.file(), JSON.stringify({ updatedAt: new Date().toISOString(), entries }));
      return { models: entries.length, added: added(fresh), abliterated: added(marked) };
    } finally { this.refreshing = false; this.emit('change'); }
  }

  // ---------- getting a model

  downloads(): Download[] { return [...this.jobs.values()].map(({ parts, variant, entry, ac, mode, files, offline, seen, ...d }) => ({ ...d, ...(d.state === 'downloading' && speedOf(seen) ? { perSecond: speedOf(seen) } : {}) })); }

  /** The files a model is made of, and where each one goes. A list entry that is not valid stops here. */
  private partsOf(entry: Entry, variant: Variant): Part[] {
    const part = (v: Variant, role: Part['role']): Part => { const repo = v.repo ?? entry.id; return { repo, file: v.file, sizeBytes: v.sizeBytes, sha256: v.sha256, dest: path.join(this.d.paths.models, 'hf', repo.replace('/', '__'), path.basename(v.file)), role }; };
    const parts = [part(variant, 'model'), ...(variant.first ? [part({ ...variant.first, quant: variant.quant, repo: variant.repo }, 'first')] : []), ...(entry.mmproj ? [part(entry.mmproj, 'mmproj')] : []), ...(entry.extras ?? []).map(x => part(x, x.role))];
    for (const p of parts) if (!/^[\w.-]+\/[\w.-]+$/.test(p.repo) || !/^[\w./-]+\.(gguf|safetensors)$/.test(p.file) || p.file.includes('..') || !/^[0-9a-f]{64}$/.test(p.sha256)) throw new Error('The list entry for that model is not valid.');
    return parts;
  }
  private jobFor(entry: Entry, variant: Variant, state: Download['state'], startedAt = Date.now()): Job {
    const parts = this.partsOf(entry, variant);
    const j: Job = { key: `${entry.id}/${variant.file}`, id: entry.id, name: `${entry.name}${entry.kind === 'text' ? ` (${variant.quant})` : ''}`, state, totalBytes: parts.reduce((n, p) => n + p.sizeBytes, 0), doneBytes: 0, keptBytes: 0,
      startedAt, parts, variant, entry, ac: new AbortController(), mode: this.runMode() };
    this.weigh(j);
    return j;
  }

  // ---------- downloads that did not finish

  /** Files some brain uses. They are never offered for deleting. */
  private inUse(except = ''): Set<string> {
    const s = new Set<string>();
    const look = (v: unknown, deep = 0) => {
      if (typeof v === 'string') { for (const x of [v, v.slice(v.indexOf('=') + 1)]) if (/\.(gguf|safetensors)$/i.test(x)) s.add(this.same(x)); }
      else if (v && typeof v === 'object' && deep < 4) for (const x of Object.values(v)) look(x, deep + 1);
    };
    for (const b of this.d.brains.list()) if (b.row.id !== except) look(b.row.config);
    return s;
  }
  /** One name for one file, however it is reached: through a link, another drive letter, or in other letters. */
  private same(f: string) {
    let p = path.resolve(f);
    try { p = fs.realpathSync.native(p); } catch { try { p = path.join(fs.realpathSync.native(path.dirname(p)), path.basename(p)); } catch { /* not there */ } }
    return process.platform === 'win32' ? p.toLowerCase() : p;
  }
  /** The files on the disk that only this download put there. */
  private filesOf(j: Job): string[] {
    const used = this.inUse();
    for (const o of this.jobs.values()) if (o.key !== j.key) for (const p of o.parts) for (const f of [p.dest, p.dest + '.part']) used.add(this.same(f));
    // A brain that cannot be read may use a whole file. A part of a file is of no use to any.
    return (j.files ?? j.parts.flatMap(p => [p.dest, p.dest + '.part'])).filter(f => (!this.d.brains.unread || f.endsWith('.part')) && !used.has(this.same(f)) && fs.existsSync(f));
  }
  private weigh(j: Job) {
    j.keptBytes = this.filesOf(j).reduce((n, f) => n + sizeOf(f), 0);
    if (!j.loose) j.doneBytes = j.parts.reduce((n, p) => n + (sizeOf(p.dest) === p.sizeBytes ? p.sizeBytes : Math.min(p.sizeBytes, sizeOf(p.dest + '.part'))), 0);
  }
  private keepFile() { return path.join(this.d.paths.root, 'downloads.json'); }
  /** Which downloads are not finished, so they are still in the list after Atlas was closed. Written only when that changes, not for every piece that arrives. */
  private save() {
    if (this.closing) return;
    const now = JSON.stringify([...this.jobs.values()].filter(j => j.entry && j.state !== 'done').map(j => ({ state: j.state === 'checking' ? 'downloading' : j.state === 'failed' && j.offline ? 'waiting' : j.state, error: j.error, startedAt: j.startedAt, entry: j.entry, variant: j.variant })));
    if (now === this.saved) return;
    try { writeFileAtomic(this.keepFile(), now); this.saved = now; } catch (e) { log('catalog', 'the list of downloads could not be kept: ' + (e as Error).message); }
  }

  /** At start: the downloads that were not finished, and files in the download folder that nothing uses. */
  private restore() {
    let kept: any[] = [];
    try { const k = JSON.parse(fs.readFileSync(this.keepFile(), 'utf8')); if (Array.isArray(k)) kept = k; } catch { /* none, or an older Atlas */ }
    const have = this.installed();
    for (const k of kept) {
      try {
        const j = this.jobFor(k.entry, k.variant, BUSY.includes(k.state) ? 'waiting' : k.state === 'failed' ? 'failed' : 'cancelled', Number(k.startedAt) || Date.now());
        if (have.has('hf:' + j.key) || (j.state !== 'waiting' && !j.keptBytes)) continue;
        if (j.state === 'failed' && typeof k.error === 'string') j.error = k.error;
        this.jobs.set(j.key, j);
      } catch { /* a line that cannot be read: its files are found below */ }
    }
    this.findLeft();
  }
  /** What an older Atlas left behind, and files of brains that were removed, join the list. */
  private findLeft() {
    const have = this.installed();
    const root = path.join(this.d.paths.models, 'hf'), used = this.inUse();
    for (const j of this.jobs.values()) for (const f of [...j.parts.flatMap(p => [p.dest, p.dest + '.part']), ...(j.files ?? [])]) used.add(this.same(f));
    const found: string[] = [];
    let dirs: fs.Dirent[] = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }); } catch { /* nothing was ever downloaded */ }
    for (const d of dirs) if (d.isDirectory()) for (const f of ((): fs.Dirent[] => { try { return fs.readdirSync(path.join(root, d.name), { withFileTypes: true }); } catch { return []; } })()) {
      const full = path.join(root, d.name, f.name);
      if (this.d.brains.unread && !f.name.endsWith('.part')) continue;
      if (f.isFile() && /\.(gguf|safetensors)(\.part)?$/i.test(f.name) && !used.has(this.same(full))) found.push(full);
    }
    if (!found.length) return;
    const left = new Set(found.map(f => this.same(f)));
    const known = [...this.current().entries, ...this.seed.entries];
    for (const e of known) for (const v of Array.isArray(e?.variants) ? e.variants : []) {
      try {
        const main = path.join(root, (v.repo ?? e.id).replace('/', '__'), path.basename(v.file));
        if (!left.has(this.same(main)) && !left.has(this.same(main + '.part'))) continue;
        const j = this.jobFor(e, v, 'cancelled');
        if (have.has('hf:' + j.key) || this.jobs.has(j.key)) continue;
        this.jobs.set(j.key, j);
        for (const p of j.parts) { left.delete(this.same(p.dest)); left.delete(this.same(p.dest + '.part')); }
      } catch { /* not a valid entry: its files are listed on their own */ }
    }
    for (const f of found) if (left.has(this.same(f))) {
      const key = 'file:' + path.relative(root, f).split(path.sep).join('/'), size = sizeOf(f);
      this.jobs.set(key, { key, id: '', name: path.basename(f).replace(/\.part$/, ''), state: 'cancelled', totalBytes: 0, doneBytes: 0, keptBytes: size, loose: true, startedAt: 0, parts: [], files: [f], ac: new AbortController(), mode: this.runMode() });
    }
    for (const j of this.jobs.values()) if (!BUSY.includes(j.state) && j.state !== 'done') this.weigh(j);
  }

  /** The files of a brain that Atlas downloaded itself and that nothing else uses: what may be deleted when it is removed. */
  ownFiles(brainId: string): string[] {
    const b = this.d.brains.get(brainId), source = b?.row.config.source, c = b?.row.config ?? {};
    if (!b || b.pool || this.d.brains.unread || typeof source !== 'string' || !source.startsWith('hf:')) return [];
    const used = this.inUse(brainId), root = this.same(path.join(this.d.paths.models, 'hf')) + path.sep;
    for (const o of this.jobs.values()) if ('hf:' + o.key !== source) for (const p of o.parts) used.add(this.same(p.dest));
    return [...new Set(Object.values(c).filter((f): f is string => typeof f === 'string' && /\.(gguf|safetensors)$/i.test(f)))]
      .filter(f => this.same(f).startsWith(root) && !used.has(this.same(f)) && fs.existsSync(f));
  }
  /** A brain was taken off the list: its download is not "ready" any more, and its files are deleted, or listed as not in use. */
  async brainGone(files: string[] = []): Promise<{ freedBytes: number; left: boolean }> {
    let freedBytes = 0, left = false;
    for (const f of files) {
      const n = sizeOf(f);
      for (let tries = 0; fs.existsSync(f); tries++) {
        // Somebody may have added it again meanwhile, as a brain or as a download.
        if (this.inUse().has(this.same(f)) || [...this.jobs.values()].some(j => BUSY.includes(j.state) && j.parts.some(p => p.dest === f))) break;
        try { fs.rmSync(f); freedBytes += n; } catch { if (tries >= 8) { left = true; break; } await new Promise(r => setTimeout(r, 250)); }      // the engine is still letting go of it
      }
      try { fs.rmdirSync(path.dirname(f)); } catch { /* other files are in there */ }
    }
    const have = this.installed();
    for (const j of this.jobs.values()) if (j.state === 'done' && !have.has('hf:' + j.key)) { j.state = 'cancelled'; delete j.brainId; this.weigh(j); if (!j.keptBytes) this.jobs.delete(j.key); }
    this.findLeft();
    this.emit('change');
    return { freedBytes, left };
  }
  /** Carries on with the downloads that were cut off when Atlas closed. One the owner stopped stays stopped. */
  resume() {
    if (![...this.jobs.values()].some(j => j.state === 'waiting')) return;
    if (!this.d.allowed()) { for (const j of this.jobs.values()) if (j.state === 'waiting') j.state = 'cancelled'; this.emit('change'); return; }
    this.pump();
  }

  start(id: unknown, file: unknown): Download {
    if (!this.d.allowed()) throw Object.assign(new Error('Downloading from the internet is turned off in Settings.'), { status: 403 });
    const key = `${id}/${file}`, live = this.jobs.get(key);
    // An unfinished download can be carried on with, also when its model has left the list since.
    const entry = this.current().entries.find(e => e.id === id && e.variants.some(v => v.file === file)) ?? live?.entry;
    const variant = entry?.variants.find(v => v.file === file);
    if (!entry || !variant) throw Object.assign(new Error('That model is not in the list. Press Refresh and try again.'), { status: 404 });
    if (live && BUSY.includes(live.state)) return this.downloads().find(d => d.key === key)!;
    if (this.installed().has('hf:' + key)) throw Object.assign(new Error('That model is already here. It is in your list of brains.'), { status: 409 });
    const job = this.jobFor(entry, variant, 'waiting');
    // The makers put another file in its place: what is here does not go with the rest of it.
    if (live?.parts.some(p => sizeOf(p.dest + '.part') > 0 && job.parts.some(n => n.dest === p.dest && n.sha256 !== p.sha256))) throw Object.assign(new Error('The makers have replaced this model since your download began, so it cannot be carried on. Delete the part you have, then download it again.'), { status: 409 });
    this.needRoom(job, [...this.jobs.values()].filter(o => o.key !== key && BUSY.includes(o.state)));
    this.jobs.set(key, job);
    this.emit('change');
    this.pump();
    return this.downloads().find(d => d.key === key)!;
  }

  /** Is there room on the disk for the rest of this download, and for those ahead of it? What is here already needs no more. */
  private needRoom(j: Job, others: Job[] = []) {
    const rest = (x: Job) => Math.max(0, x.totalBytes - x.doneBytes);
    let freeMb = Infinity;
    try { fs.mkdirSync(this.d.paths.models, { recursive: true }); const s = fs.statfsSync(this.d.paths.models); freeMb = Number(s.bavail) * Number(s.bsize) / MB; } catch { /* unknown: try anyway */ }
    if (freeMb < (rest(j) + others.reduce((n, x) => n + rest(x), 0)) / MB + 2048) throw Object.assign(new Error(`There is not enough free disk space. This model needs ${(rest(j) / 1e9).toFixed(1)} GB${j.doneBytes ? ' more' : ''} and about 2 GB to spare${others.length ? ', next to the downloads that are waiting' : ''}.`), { status: 409 });
  }

  cancel(key: unknown): boolean {
    const j = this.jobs.get(String(key));
    if (!j || !BUSY.includes(j.state)) return false;
    j.state = 'cancelled'; j.ac.abort(); this.weigh(j); this.emit('change');
    return true;
  }
  /** Takes a finished download, or one that left nothing on the disk, off the list. */
  clear(key: unknown): boolean {
    const j = this.jobs.get(String(key));
    if (!j || BUSY.includes(j.state)) return false;
    if (j.state !== 'done') { this.weigh(j); if (j.keptBytes) throw Object.assign(new Error('Part of this model is still on your disk. Delete it, or carry on with the download.'), { status: 409 }); }
    this.jobs.delete(String(key)); this.emit('change');
    return true;
  }
  /** Deletes what an unfinished download left on the disk, and takes it off the list. Files a brain or another download uses stay. */
  async discard(key: unknown): Promise<{ freedBytes: number }> {
    const j = this.jobs.get(String(key));
    if (!j || j.state === 'done') throw Object.assign(new Error('That download is not in the list any more.'), { status: 404 });
    if (BUSY.includes(j.state)) throw Object.assign(new Error('Stop the download first.'), { status: 409 });
    for (let i = 0; i < 100 && this.now === j; i++) await new Promise(r => setTimeout(r, 50));      // just stopped: its file is still being closed
    if (this.now === j) throw Object.assign(new Error('The download is still stopping. Try again in a moment.'), { status: 409 });
    if (this.jobs.get(j.key) !== j || BUSY.includes(j.state)) throw Object.assign(new Error('That download was started again.'), { status: 409 });
    let freedBytes = 0;
    try {
      for (const f of this.filesOf(j)) {
        const n = sizeOf(f);
        try { fs.rmSync(f); } catch { throw Object.assign(new Error(`${path.basename(f)} could not be deleted. Another program may be using it.`), { status: 409 }); }
        freedBytes += n;
        try { fs.rmdirSync(path.dirname(f)); } catch { /* other files are in there */ }
      }
    } catch (e) { this.weigh(j); this.emit('change'); throw e; }
    this.jobs.delete(j.key);
    for (const o of this.jobs.values()) if (!BUSY.includes(o.state) && o.state !== 'done') this.weigh(o);      // a file they shared is now theirs alone
    this.emit('change');
    return { freedBytes };
  }
  /** Stops every download: used when Atlas closes. What was fetched so far is kept, and carried on with at the next start. */
  async stopAll() {
    this.save(); this.closing = true;
    for (const j of this.jobs.values()) if (BUSY.includes(j.state)) { j.state = 'cancelled'; j.ac.abort(); }
    for (let i = 0; i < 40 && this.now; i++) await new Promise(r => setTimeout(r, 50));             // let the file be closed properly
  }

  private now: Job | null = null;          // the one being fetched
  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        const j = this.closing ? undefined : [...this.jobs.values()].find(x => x.state === 'waiting');
        if (!j) break;
        if (!this.d.allowed()) { j.state = 'cancelled'; this.emit('change'); continue; }      // turned off in Settings meanwhile
        this.now = j;
        try { this.weigh(j); this.needRoom(j); await this.run(j); } catch (e) {
          if (j.state !== 'cancelled') { j.state = 'failed'; j.error = (e as Error).message; }
        } finally { this.now = null; }
        if (this.closing) break;
        if (j.state !== 'done') this.weigh(j); else j.keptBytes = 0;
        this.emit('change');
      }
    } finally { this.running = false; }
  }

  private async run(j: Job) {
    j.state = 'downloading';
    let before = 0, lastTick = 0;
    for (const p of j.parts) {
      fs.mkdirSync(path.dirname(p.dest), { recursive: true });
      const done = () => fs.existsSync(p.dest) && fs.statSync(p.dest).size === p.sizeBytes;
      if (!done()) {
        const tmp = p.dest + '.part';
        // A connection that drops is tried again, for about a quarter of an hour. Each piece that arrives starts the count anew.
        for (let tries = 0, had = sizeOf(tmp); sizeOf(tmp) !== p.sizeBytes;) {
          try {
            await this.fetchRest(j, p, tmp, have => { j.doneBytes = before + have; const at = Date.now(); if (at - lastTick > 500) { lastTick = at; j.seen = [...(j.seen ?? []).filter(x => at - x.at < 10_000), { at, bytes: j.doneBytes }]; this.emit('change'); } });
          } catch (e) {
            if (j.ac.signal.aborted || !(e as any).offline) throw e;
            j.seen = [];
            if (sizeOf(tmp) > had) { had = sizeOf(tmp); tries = 0; }
            if (tries >= this.pauses.length) { j.offline = true; throw new Error('The connection was lost. It goes on when Atlas is opened again, or when you press Carry on.'); }
            await new Promise<void>(r => { const t = setTimeout(done, this.pauses[tries++]); function done() { clearTimeout(t); j.ac.signal.removeEventListener('abort', done); r(); } j.ac.signal.addEventListener('abort', done); });
            if (j.ac.signal.aborted) throw new Error('cancelled');
          }
        }
        // The whole file must match the fingerprint Hugging Face publishes for it.
        j.state = 'checking'; this.emit('change');
        const sum = await new Promise<string>((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(tmp).on('data', c => h.update(c)).on('end', () => res(h.digest('hex'))).on('error', rej); });
        if (j.ac.signal.aborted) throw new Error('cancelled');
        if (sum !== p.sha256) { fs.rmSync(tmp, { force: true }); throw new Error('The download did not match its fingerprint, so it was deleted. Try again.'); }
        fs.renameSync(tmp, p.dest);
        j.state = 'downloading';
      }
      before += p.sizeBytes; j.doneBytes = before; this.emit('change');
    }
    if (j.ac.signal.aborted) throw new Error('cancelled');
    j.brainId = this.installed().get('hf:' + j.key)?.row.id ?? await this.addBrain(j);
    j.state = 'done';
  }

  pauses = [2000, 5000, 15_000, 30_000, 60_000, 120_000, 300_000, 300_000];
  /** Fetches what is still missing of one file. What arrived is always kept: it is only thrown away when a whole new copy is on its way. */
  private async fetchRest(j: Job, p: Part, tmp: string, onHave: (have: number) => void) {
    let have = sizeOf(tmp);
    if (have > p.sizeBytes) throw new Error('The part that is here is larger than the list says. Delete it, then download the model again.');
    const away = (m: string) => Object.assign(new Error(m), { offline: true });
    const res = await fetch(`${this.hf}/${p.repo}/resolve/main/${p.file.split('/').map(encodeURIComponent).join('/')}`, { headers: { ...UA, ...(have ? { Range: `bytes=${have}-` } : {}) }, redirect: 'follow', signal: j.ac.signal }).catch(e => { throw away((e as Error).message); });
    const refuse = async (e: Error) => { await res.body?.cancel().catch(() => {}); throw e; };
    if (res.status === 429 || res.status >= 500) await refuse(away(`The server answered ${res.status}`));
    if (!(res.status === 200 || res.status === 206) || !res.body) await refuse(new Error(`The download was refused (${res.status}).`));
    const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(res.headers.get('content-range') ?? ''), length = res.headers.get('content-length');
    const right = res.status === 206 ? have > 0 && (!range || (Number(range[1]) === have && (range[2] === '*' || Number(range[2]) === p.sizeBytes))) : length === null ? !have : Number(length) === p.sizeBytes;
    if (!right) await refuse(new Error('What the server sent is not the file in the list. The makers may have replaced it, or something on your network answered instead. Nothing that is here was lost.'));
    if (res.status === 200) have = 0;                                             // the server starts again from the beginning
    let out: fs.promises.FileHandle | null = null;
    const disk = (e: unknown) => new Error((e as NodeJS.ErrnoException).code === 'ENOSPC' ? 'The disk is full.' : `The file could not be written (${(e as NodeJS.ErrnoException).code ?? 'unknown'}).`);
    try {
      out = await fs.promises.open(tmp, have ? 'a' : 'w').catch(e => { throw disk(e); });
      const body = (res.body as any)[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
      for (let looked = Date.now();;) {
        const next = await body.next().catch(e => { throw away((e as Error).message); });
        if (next.done) break;
        if (have + next.value.length > p.sizeBytes) throw new Error('The download was larger than the list says. It was stopped.');
        await out.appendFile(next.value).catch(e => { throw disk(e); });
        have += next.value.length; onHave(have);
        if (Date.now() - looked > 500) { looked = Date.now(); if (!this.d.allowed()) { j.state = 'cancelled'; throw new Error('cancelled'); } }
      }
    } finally { await out?.close().catch(() => {}); if (have < p.sizeBytes) await res.body!.cancel().catch(() => {}); }
    if (have < p.sizeBytes) throw away('The connection ended early');
  }

  /** The downloaded model becomes a brain, set up for this computer and the owner's choice of how to run it. */
  private async addBrain(j: Job): Promise<string> {
    const entry = j.entry!, variant = j.variant!;
    const get = (role: Part['role']) => j.parts.find(p => p.role === role)?.dest;
    const source = `hf:${j.key}`;
    const names = new Set(this.d.brains.list().map(b => b.row.name));
    let name = j.name; for (let n = 2; names.has(name); n++) name = `${j.name} ${n}`;
    if (entry.kind === 'picture') {
      return this.d.brains.add({ name, kind: 'builtin-image', config: { diffusionModel: get('model'), llm: get('llm'), vae: get('vae'), source, offloadToCpu: true, ...(entry.recipe ?? {}),
        vramEstimateMb: pictureNeedMb(variant.sizeBytes, entry.workingMb, entry.extras) } }).row.id;
    }
    if (entry.kind === 'video') {
      return this.d.brains.add({ name, kind: 'builtin-video', config: { diffusionModel: get('model'), ...(get('first') ? { highNoiseModel: get('first') } : {}), t5xxl: get('t5xxl'), vae: get('vae'), source, ...(entry.recipe ?? {}),
        vramEstimateMb: pictureNeedMb(variant.sizeBytes, entry.workingMb, entry.extras) } }).row.id;
    }
    const model = get('model')!, proj = get('mmproj');
    const info = readGguf(model);                                   // opened and read by Atlas itself: a file that is not a model stops here
    const hw = calm(await this.hardware());      // what is set here stays: a card that is busy today must not make the model slow for good
    if (j.ac.signal.aborted) throw new Error('cancelled');
    const projBytes = proj ? fs.statSync(proj).size : 0;
    const need = needMb(variant.sizeBytes, projBytes);
    const budget = budgetMb(hw), blind = needMb(variant.sizeBytes);
    const config: Record<string, any> = { modelPath: model, source, ctx: 8192, sizeBytes: variant.sizeBytes };
    if (proj) config.mmprojPath = proj;
    // A model of experts is planned anew at every load, from what is free then: see the Governor.
    if (proj && hw.gpu.found && !hw.gpu.builtIn && need > budget && blind <= budget && !info.experts) config.eyesInRam = true;     // see context.ts
    else if (hw.gpu.found && need > budget && !info.experts) {
      // Too big for the card alone: as many of the model's layers as fit go on the card, the rest stay in ordinary memory.
      const layers = (info.layers ?? 32) + 1;
      const fixed = projBytes / MB + 8192 / 1024 * 45 + 350;
      const onCard = Math.max(0, Math.min(layers, Math.floor(layers * (budget - fixed) / (variant.sizeBytes / MB * 1.08))));
      config.gpuLayers = onCard;
      config.vramEstimateMb = Math.ceil(variant.sizeBytes / MB * 1.08 * onCard / layers + fixed);
    }
    return this.d.brains.add({ name, kind: 'builtin-text', config }).row.id;
  }
}
