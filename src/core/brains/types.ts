// A "brain" is anything that can answer, or make a picture or a video. Every kind has the same description.
import type { Effort } from '../effort.ts';
import type { EngineSpec } from '../engines/supervisor.ts';
import type { Experts, Room } from '../experts.ts';
import type { Wide } from '../split.ts';

// 'pool' is a brain lent by another PC in the owner's pool. It is never kept in the list of brains: the pool offers it while that PC is reachable.
export type BrainKind = 'builtin-text' | 'builtin-image' | 'builtin-video' | 'ollama' | 'openai' | 'chatgpt' | 'grok' | 'online' | 'pool';
export type Place = 'this-pc' | 'network' | 'cloud' | 'pool';

export type BrainRow = { id: string; name: string; kind: BrainKind; config: Record<string, any> };

import type { ToolCall } from '../tools/types.ts';
import type { Paper } from '../home/papers.ts';

/** One turn. An assistant turn may ask for tools (toolCalls); a 'tool' turn carries one tool's answer back. */
export type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; toolCalls?: ToolCall[]; toolCallId?: string; name?: string;
  images?: string[];            // pictures that go with a user turn, as data: addresses. Only for the round they are made for: never kept
  pics?: string;                // a key to pictures the person attached to this turn. The pictures are in memory only (shown.ts), never in the saved turn
  papers?: Paper[];             // files with words that the person gave with this turn, on their way in. Never kept: the turn gets a key
  paper?: string;               // that key. The words are in memory only (home/papers.ts)
  theirs?: boolean;             // a file or a picture came with this conversation: what it says was written by others, so the answer counts as one that has read words of strangers
  read?: string;                // an earlier answer that read pages or files: its number. What it read is in memory only (readings.ts)
  thought?: string;             // what the model thought before this turn, for the built-in engine only: a model that is made to think goes on from it (see thoughts in toolbox.ts)
  short?: string;               // the same instructions in few words, which a small model gets instead of the content (see small.ts)
  own?: boolean };              // Atlas wrote it itself, about the tools of this PC: it says nothing to a brain elsewhere that has none of them
export type ToolSpec = { name: string; description: string; parameters: unknown };

export type ChatRequest = {
  messages: ChatMessage[];
  partial: string;              // words already written before a pause; '' for a fresh answer
  tools?: ToolSpec[];           // tools the brain may ask for in this answer
  maxTokens?: number;
  temperature?: number;
  seed?: number;                // the same one gives the same choices of words where the server can do that; without it they differ each time
  effort?: Effort;              // how much there is to think about, for a model that knows levels (see effort.ts)
  careful?: boolean;            // a small model writes code or asks for tools: it picks its words with care (see CAREFUL in openaiStyle.ts)
  think?: boolean;              // false: answer at once, without a hidden thinking phase, where the model can
};

export type ImageRequest = {
  prompt: string; negative?: string; width: number; height: number; steps: number; cfg: number; seed: number;
};

/** frames: how many pictures the video is made of, always four times something plus one. fps: how many are shown in a second. */
export type VideoRequest = {
  prompt: string; negative?: string; width: number; height: number; frames: number; fps: number; steps: number; cfg: number; seed: number;
};

export type RunCtx = {
  signal: AbortSignal;
  engineUrl?: string;                               // set for built-in brains: the engine the Governor leased
  onDelta?(text: string): void;                     // new words of the answer
  onThinking?(tokens?: number): void;               // the model is in its hidden thinking phase; tokens: roughly how many arrived just now, where that is known
  onThought?(text: string): void;                   // a piece of what it thinks, as it arrives. Only from the built-in engine
  onUsage?(tokensIn: number, tokensOut: number): void;   // running totals for this run
  /** For the speed on the screens: tokens written so far in this run. about: counted from what arrives, because the server does not say. */
  onPace?(tokens: number, about: boolean): void;
  onPaceTotal?(tokens: number, ms?: number): void;  // the server's own count at the end, and how long the writing took
  onProgress?(done: number, total: number, stage: string): void;
  onNote?(note: string): void;                      // something worth putting in the usage record
  onWriting?(): void;                               // still busy with something that is not shown: thinking, or writing out a tool request
  /** Work in rounds with a model on another PC: the thread that keeps the rounds together there. */
  chain?: string; onChain?(id: string): void;
  onToolCalls?(calls: ToolCall[]): void;            // the brain ended its turn by asking for tools
  /** The pool: what the other PC is asked first, when Atlas chose the place by itself. */
  ask?: { task: string; tokensIn: number; tokensOut: number; maxWaitMs: number };
  onAway?(state: 'queued' | 'running'): void;       // the pool: how the request stands on the other PC
  /** For the log: how the model's turn ended, in the server's own word ("stop", "length", ...), and tool requests whose details could not be read. */
  onEnd?(end: { finish?: string; unreadable?: { tool: string; chars: number }[] }): void;
  onReset?(): void;                                 // the words so far no longer count: the answer starts again
};

export type EngineEnv = {
  resolveExe(engine: 'llama' | 'sd'): Promise<string>;
  logDir: string;
  keyFile?: string;                                 // file holding the key the engine must ask for
  /**
   * Settings that tie the engine to the one card Atlas measures, where a computer has more than one. Not given: the
   * engine chooses for itself, as it always did. For a Vulkan engine (both engines) that is
   * { GGML_VK_VISIBLE_DEVICES: 'n' }, n being the card's place in Vulkan's own list. For CUDA see adapters.ts.
   */
  cardEnv?(engine: 'llama' | 'sd'): Promise<Record<string, string> | undefined> | Record<string, string> | undefined;
};

export interface Brain {
  readonly row: BrainRow;
  readonly managed: boolean;        // true: the Governor starts and stops its engine
  readonly place: Place;
  readonly usesLocalGpu: boolean;   // true: running it takes graphics memory on this machine
  /** hears: it can write down speech. sees: false when its second file is for sound alone. */
  readonly caps: { text: boolean; image: boolean; video?: boolean; canContinue: boolean; hears?: boolean; sees?: boolean };
  /** Estimated graphics memory in MB before anything has been measured. */
  needMb(): number;
  engineSpec?(env: EngineEnv, room?: Room, wide?: Wide): Promise<EngineSpec>;
  /** Graphics memory for the whole of a model that may be shared out over several PCs. Null when it may not. */
  wideMb?(): number | null;
  /** Set for a model made of experts: it can share the graphics card with ordinary memory. goodMb: from here on the card holds a useful choice of experts. leastMb: it runs. */
  split?(): { leastMb: number; goodMb: number; ramMb: number } | null;
  /** How such a model is made up. */
  experts?(): Experts | null;
  chat?(req: ChatRequest, ctx: RunCtx): Promise<void>;
  image?(req: ImageRequest, ctx: RunCtx): Promise<Buffer>;
  /** A whole WebM file, without sound. */
  video?(req: VideoRequest, ctx: RunCtx): Promise<Buffer>;
  /** External servers only: ask the server to give its graphics memory back. Never stops the server. */
  politeUnload?(): Promise<void>;
  /** Set for a brain that runs on another PC in the pool: whose PC, and which brain there. */
  readonly pool?: { peerId: string; peerName: string; brainId: string; name?: string };
}

/** A model that a server on this PC only passes on to the internet (a local model server's "cloud" models). */
export function runsOnInternet(b: Brain): boolean { return b.place === 'cloud' || (!b.managed && cloudName(modelLabel(b.row))); }
/** A brain that works on the owner's own account at a service (a ChatGPT or Grok plan, or a key of their own at a company). That is for one person: nobody else may use it, it cannot be shared, and Atlas never chooses it by itself. */
export const ownSignIn = (b: Brain): boolean => b.row.kind === 'chatgpt' || b.row.kind === 'grok' || b.row.kind === 'online';
/** Whether what is sent to a brain leaves the house. Atlas itself calls every server that is not on this PC "on your network". Where it matters that nothing goes out unasked, only an address that can be nowhere else counts as home. */
export const leaves = (b: Brain): boolean => {
  if (runsOnInternet(b)) return true;
  try { const h = new URL(b.row.config.url).hostname; return !(/^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d+)+$/.test(h) || /^[a-z\d-]+(?:\.local|\.lan|\.home\.arpa)?$/i.test(h) || h === '[::1]'); } catch { return !b.managed; }
};
/** May Atlas take this brain by itself, when nobody chose one? Never the owner's own account at a service, and never one on the internet. */
export const mayPick = (b: Brain): boolean => !ownSignIn(b) && !leaves(b);
export const cloudName = (model: string): boolean => /(?:^|[-:])cloud$/.test(model.trim().toLowerCase());

/** A model whose built-in refusals were taken out ("abliterated" and the like), told from its name, file or source. */
export const refusalsRemoved = (b: Brain): boolean => { const c = b.row.config ?? {}; return /abliterat|uncensor|heretic|derestrict/i.test([b.row.name, c.source, c.modelPath, c.model].filter(v => typeof v === 'string').join(' ')); };

export function placeLabel(p: Place): string {
  return p === 'this-pc' ? 'on this PC' : p === 'network' ? 'on your network' : p === 'pool' ? 'on a linked PC' : 'cloud';
}

/**
 * A short label for the model a brain runs, from its model file or model name: lower case, no folder,
 * no file ending, never a path. Two brains on different PCs run "the same model" when their labels are equal.
 * Empty when the model is not known.
 */
export function modelLabel(row: BrainRow): string {
  const c = row.config ?? {};
  const from = [c.modelPath, c.diffusionModel, c.model].find(v => typeof v === 'string' && v.trim());
  if (typeof from !== 'string') return '';
  return from.trim().replace(/^.*[\\/]/, '').replace(/\.(gguf|safetensors|sft|ckpt|bin|pth?)$/i, '').replace(/[\0-\x1f]/g, '').toLowerCase().slice(0, 80);
}

/** Reads a server-sent-events or line-delimited stream and yields each data line as text. */
export async function* streamLines(res: Response): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        if (line) yield line;
      }
    }
    if (buf.trim()) yield buf.trim();
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function httpError(res: Response, what: string): Promise<Error> {
  // Only the status is kept. The server's own words could quote the request, and errors are recorded.
  // One thing is read from them and nothing kept: whether the request was too long for the model's memory.
  const body = await res.text().catch(() => '');
  const e = new Error(`${what} had a problem (code ${res.status})`);
  if (/exceeds? the (available )?context|context (size|length|window)|too many tokens|maximum context/i.test(body.slice(0, 4000))) (e as any).tooLong = true;
  // How long it was and how much fits: two numbers, for the log.
  const n = /\((\d+) tokens\)[^()]*\((\d+) tokens\)/.exec(body.slice(0, 4000));
  if (n) { (e as any).asked = Number(n[1]); (e as any).fits = Number(n[2]); }
  return e;
}
