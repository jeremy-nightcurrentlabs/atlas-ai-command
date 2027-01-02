// The life of each job: waiting, running, paused, finished. Writes the usage record.
// A checkpoint (the request and the words so far) is kept only while a job is unfinished.
import { endWell } from './home/live.ts';
import { ACCESS, ACCESS_TOOL, mayAsk } from './access.ts';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import type { Store } from './store.ts';
import type { Governor, Grant } from './governor.ts';
import type { Brain, ChatMessage, RunCtx, ToolSpec, VideoRequest } from './brains/types.ts';
import { ownSignIn, placeLabel, refusalsRemoved } from './brains/types.ts';
import { aiLog, log } from './log.ts';
import { asked } from './parts/first-look.ts';
import type { Tools } from './tools/registry.ts';
import type { ToolCall, ToolCtx, ToolDef } from './tools/types.ts';
import { Compactor, weight, type Teller } from './compact.ts';
import { MORE, answerRoom, choose, open, slim, steadyRoom, tokens, weightAll, type Kept } from './toolbox.ts';
import { Pace, type PaceView } from './pace.ts';
import type { Guards } from './guards.ts';
import { lighten } from './hands.ts';
import { isTest } from './codemap.ts';
import { counts } from './report.ts';
import { Papers } from './home/papers.ts';
import { Readings } from './readings.ts';
import { cutWords } from './told.ts';
import { Shown, canSee, roomFor, takePictures, SHOWN_TOKENS } from './shown.ts';
export { fitTools } from './toolbox.ts';
import { openIn, planText, wishes } from './gate.ts';
import type { Ask, Mesh, RouteView } from './mesh/mesh.ts';
import { pictureSize, type Sized } from './mesh/tasks.ts';
import { levelOf, thinkShare, SMALL_THINKS, type Effort } from './effort.ts';
import { strengthOf } from './strength.ts';
import { OPENS, inShort } from './small.ts';
import type { Conduct, Part } from './conduct.ts';
import { RefusedError, refusalRecord, refusalWords, type Content, type Look, type Refusal } from './content.ts';

/** held: work in a workspace that was cut off when Atlas closed. It waits for the person to say how it goes on (see parts/tasks.ts). */
export type JobState = 'queued' | 'running' | 'paused' | 'held' | 'done' | 'failed' | 'stopped';
/** A use of a tool that had begun and has no answer yet. what: the command or the file. asking: it still waits for a yes, so nothing of it was done. by: the helper that used it. */
export type Under = { id: string; tool: string; title: string; what: string; asking?: true; by?: string };
export type HelperRole = 'builder' | 'looker' | 'checker' | 'tester';
/** One line of the list an answer works through (see parts/plan.ts). seen: what the model says it saw. */
export type PlanLine = { what: string; done: boolean; seen?: string;
  /** by: Atlas ran the check itself (proof.ts), and seen is what it measured. failed: what it measured when the check did not hold. rev: which state of the code was checked. */
  by?: 'atlas'; failed?: string; rev?: number; check?: { page: string; steps: string[]; expect: string[]; program?: string[]; start?: string; before?: string[] };      // program: what Atlas runs for a program or server (trials.ts); page is empty then. start, before: for a page that comes from a server (proof.ts)
  /** own: Atlas made this line from the request (wishes.ts). part: the part of a large job it belongs to. skip: why it asks for nothing, so that it is neither done nor open. */
  own?: true; part?: number; skip?: string };
/** One check that was run in an answer, for the report at its end (report.ts). Plain values only, so that it can be kept as it is. */
export type Ran = { what: 'tests' | 'types' | 'lint' | 'build' | 'page'; command: string; scope: 'all' | 'some' | 'failed before'; state: 'passed' | 'failed' | 'never ended';
  passed?: number; failed?: number; skipped?: number; names?: string[];      // names: some of those that failed, shortened
  at: number; stale?: boolean;                                              // stale: files changed after it
  stuck?: { name: string; times: number; files: { file: string; times: number }[] } };      // the test that failed most often in a row, and what was changed in between
export type HelperView = { id: string; role: HelperRole; state: JobState; where?: string; doing?: string; found?: 'good' | 'problems'; model?: string; online?: boolean };
export type JobKind = 'text' | 'image' | 'video';

export type Job = {
  id: string; kind: JobKind; userId: string; space: string; brainId: string; brainName: string; priority: number;
  state: JobState;
  createdAt: number; finishedAt?: number;
  // request (content: held in memory and in the checkpoint only while unfinished)
  messages?: ChatMessage[]; maxTokens?: number; temperature?: number; seed?: number;
  useTools?: boolean | string[];   // may the brain use tools for this request: all it is allowed, or only the named ones
  workspaceId?: string;            // the workspace the request is about, if any
  tool?: { name: string; title: string; state: 'asking' | 'working'; own?: boolean };   // the tool in use right now, for the screens. own: something Atlas does itself, in its own words
  toolSteps: number;               // how many times the brain has asked for tools in this job
  touchedBy?: string;              // a model on this PC in the pool decided some of the steps: stricter rules hold to the end of the job (see guards.ts)
  later?: boolean;                 // planned for later by the owner: nothing that is lifted counts for it
  mayAsk?: boolean; refusedAccess?: boolean; granted?: boolean;      // may the owner be asked to turn on what is off, did they say no, and did they turn on tools (access.ts)
  opens?: boolean;                 // Atlas itself opens a website the request names, before the model answers
  aloud?: boolean;                 // the request or a part of it was spoken: a word may be misheard, so what the words name is not deleted without a question
  heard?: boolean;                 // words of strangers came with the request itself, or a tool brought some: what goes out, runs or lasts is asked about, also after a restart
  think?: false;                   // it answers at once, without hidden thinking, because somebody waits to hear it (see home/live.ts)
  chain?: string;                  // work in rounds with a model on another PC: the thread that keeps the rounds together there
  // this PC lends its model for work whose tools are on the PC that asked (see hands.ts): what the model may ask for, and what it asked for
  theirTools?: ToolSpec[]; handBack?: ToolCall[]; handWhy?: 'tooLong' | 'noTools';
  wrote?: number;                  // grows while the model is busy with something that is not shown, so nobody takes it for stuck
  toolShare?: number;              // how much of the model's memory tools may take in this job; halved when a request was too long
  waitLogged?: string;             // the reason for waiting that the log has already
  cuts?: number;                   // how many times in a row the model ran out of room while it asked for a tool
  opened?: string[];               // tools the brain fetched with more_tools during this job (see toolbox.ts)
  squeeze?: number;                // less than 1 when the estimate of what fits turned out too high in this job
  image?: { prompt: string; negative?: string; width: number; height: number; steps: number; cfg: number; seed: number };
  video?: VideoRequest;
  // progress
  partial: string;                 // words written so far (text)
  thinking: boolean;
  progress?: { done: number; total: number; stage: string };
  pictureFile?: string;            // the finished picture or video
  // the pool: a job that would have had to wait here may be sent, once, to the same model on another PC
  awayId?: string;                 // the brain on another PC it was sent to
  awayTried?: boolean; awayAt?: number;   // awayAt: how long the conversation was then
  ranOn?: string;                  // the name of the PC that is running it or ran it
  awayState?: 'queued' | 'running'; // how it stands there, once that PC has said so
  // the mesh: the choice of model and PC was left to Atlas
  auto?: boolean;
  task?: string;                   // the kind of request, for the screens
  sized?: Sized;                   // the kind, how hard it is, and how long it is likely to be
  route?: RouteView;               // what was chosen and why
  ask?: Ask; convo?: string; tried?: string[];   // tried: PCs that could not take it
  hops?: number;                   // how often it was sent somewhere
  refused?: Refusal;               // not permitted by the PC that would have done it (see content.ts)
  unclear?: boolean;               // a model on this PC must judge the request before anything else happens with it
  vote?: boolean | null;
  // helpers (see parts/helpers.ts)
  helperOf?: string;               // this job is a helper: the job it works for
  role?: HelperRole; mayChange?: string[];
  helpers?: HelperView[];          // the helpers this job has had, for the screens
  whole?: true;                    // one piece, however long its request is: never built in parts
  parts?: Part[]; conduct?: Conduct; // a large request that is built in parts, and what is remembered of that (see parts/conduct.ts)
  most?: number;                   // a part of such work: how many rounds with tools it has
  aside?: boolean;                 // it gave its turn away and waits for its helpers
  changed?: string[];              // files it changed that nobody has looked at since
  changedAt?: number;              // the round in which it last changed a file
  touchedAny?: string[];           // every file it or a helper changed, looked at or not
  plan?: PlanLine[];               // what was asked for, line by line
  ran?: Ran[];                     // the checks that were run in this answer and by its helpers, the newest last
  commandAt?: number;              // when a command last ran that may have changed files: which ones is not known
  after?: string[];                // the earlier answers of the same conversation, the newest last (see answers.ts); not kept on disk
  goal?: string;                   // what the person asked for, in their own words: for work that waits after a restart
  flowId?: string;                 // the work in steps (parts/flows.ts) it is a step of, so that this is known also when that work's own record is lost
  under?: Under[];                 // the tools at work right now, kept with the job so that a cut-off one is known after a restart
  back?: boolean;                  // put back after a restart: what a tool was asked for before that is not done again by itself
  heldSince?: number;              // when Atlas was closed
  putBack?: Record<string, number>; // files the person had restored while it was held, and their dates right after that
  noEyes?: boolean;                // the model could not take the person's pictures: it goes on with the words alone
  remarks?: string[]; added?: number; // what the person added while it works and the model has not read yet, and how many it has read
  check?: boolean; checks?: number; // have changed code looked at before the answer counts as finished, and how often that was done
  verdict?: 'good' | 'problems';   // what the last checker said
  faults?: string[];               // what the last checker named, in its own words
  unmade?: { files: string[]; added: number };      // pictures the person stopped (parts/project-pictures.ts). added: how much the person had added by then
  pagesSeen?: { page: string; at: number; errors: number; stale?: true }[];      // pages that were opened and used during the work, without the list
  byTrying?: boolean;              // the last checker used the page, and did not only read it
  nudged?: boolean;                // a checker that was sent back once to really try what it judged
  effort?: Effort;                 // how much it may think about this work (see effort.ts)
  wordless?: boolean;              // it ended without a word once and was asked again: no more tools in this answer
  firstAnswer?: string;            // the answer that waits for the check
  room?: number;                   // up to which step it may use tools, because a check found faults when few or none were left
  // accounting
  meter?: Pace;                    // how fast it is being written (see pace.ts)
  tokensIn: number; tokensOut: number; pictures: number;
  waitMs: number; runMs: number; pauses: number; restarts: number; retries: number;
  result?: 'ok' | 'failed' | 'stopped'; detail: string; notes?: string[];
  // internals
  segIn?: number; segOut?: number; stopAsked?: boolean;
  ac?: AbortController; waitingSince?: number; runningSince?: number; resume?: () => void; ticketLive?: boolean;
};

export type JobView = Omit<Job, 'conduct' | 'whole' | 'most' | 'after' | 'goal' | 'flowId' | 'under' | 'back' | 'heldSince' | 'putBack' | 'ran' | 'commandAt' | 'touchedAny' | 'changedAt' | 'remarks' | 'added' | 'byTrying' | 'faults' | 'unmade' | 'pagesSeen' | 'nudged' | 'mayChange' | 'changed' | 'verdict' | 'firstAnswer' | 'room' | 'check' | 'checks' | 'messages' | 'ac' | 'resume' | 'image' | 'video' | 'sized' | 'ask' | 'convo' | 'tried' | 'theirTools' | 'handBack' | 'chain' | 'opened' | 'squeeze' | 'unclear' | 'meter' | 'waitLogged' | 'cuts' | 'wordless' | 'effort' | 'think'> & { text?: string; seed?: number; seconds?: number; pace?: PaceView };

type TextAsk = { aloud?: boolean; opens?: boolean; mayAsk?: boolean; needsTools?: boolean; userId?: string; space?: string; brainId: string; messages: ChatMessage[]; maxTokens?: number; temperature?: number; priority?: number; seed?: number; tools?: boolean | string[]; workspaceId?: string; theirTools?: ToolSpec[]; step?: boolean; here?: boolean; later?: boolean; heard?: boolean | 'earlier'; think?: false; loaded?: boolean; check?: boolean; after?: unknown; flowId?: string;
  helper?: { of: Job; role: HelperRole; mayChange?: string[]; stay?: boolean; rounds?: number } };

type ImageAsk = { userId?: string; space?: string; brainId: string; prompt: string; negative?: string; width?: number; height?: number; steps?: number; cfg?: number; seed?: number; priority?: number;
  of?: { id: string } };      // the answer that waits for this picture (parts/project-pictures.ts): it ends with it, and stays on this PC

type VideoAsk = { userId?: string; space?: string; brainId: string; prompt: string; negative?: string; width?: number; height?: number; seconds?: number; steps?: number; cfg?: number; seed?: number; priority?: number };

type Deps = {
  store: Store; governor: Governor;
  brain: (id: string) => Brain | undefined;
  /** Every brain there is, for finding one that can see when a request has pictures and Atlas chooses. */
  brains?: () => Brain[];
  picturesDir: string;
  rig?: string;
  allow?: (brain: Brain, userId: string) => Promise<void>;   // safety: may this brain be used right now
  person?: (userId: string, brain: Brain, step?: boolean) => void;           // people and groups: may this person use this brain (throws a plain sentence if not)
  tools?: Tools;
  /** The use of a tool that has changed code looked at, when that is still to be done before an answer counts as finished. */
  check?: (job: Job, ctx: ToolCtx) => ToolCall | null;
  /** What Atlas does itself before a spoken request is answered, such as opening the website it names. words: what the model is told when that is not possible. */
  first?: (job: Job, ctx: ToolCtx, tools: boolean) => { call?: ToolCall; words?: string } | null;
  /** Something the use of a tool needs is off: the owner is asked. null: go on as usual. */
  access?: (job: Job, ctx: ToolCtx, call: ToolCall) => Promise<{ ok: boolean; text: string } | null>;
  /** What a helper is told when it stops before its part is really done. */
  /** Few rounds are left: what no longer works, or ''. */
  late?: (job: Job, ctx: ToolCtx) => string | Promise<string>;
  /** A large request is built in parts before the first round. say: what the model is told of it. done: it only has to write the answer. hear: takes in what the person added. */
  conduct?: (job: Job, ctx: ToolCtx, brain: Brain, hear: () => boolean) => Promise<{ say: string; done: boolean } | null>;
  nudge?: (job: Job, ctx: ToolCtx) => string | null | Promise<string | null>;
  /** Was code changed after it was last tried, although lines of the list are ticked? */
  stale?: (job: Job) => boolean;
  /** For the room to think: the request in the person's words, how many files of code the project has, and whether the work keeps failing. */
  effort?: (job: Job) => { words: string; files: number; trouble: boolean };
  /** How the project's own tests stood when they last ran, for the person. */
  stand?: (job: Job) => string[];
  /** What a model is told about the workspace, in at most about so many letters. It may take a while (parts/first-look.ts): doing tells the person what goes on, and nothing ends it. */
  /** The few tools a small model is told about, in short words (parts/small.ts). about: what it is told of the workspace. */
  pick?: (job: Job, ctx: ToolCtx, all: ToolDef[], memory: number, about: string) => { tools: ToolDef[]; left: string[] };
  /** Said when a file of the workspace is too long to be written anew in the room that is left. */
  long?: (job: Job, room: number) => string;
  brief?: (job: Job, ctx: ToolCtx, share: number, doing: (title?: string) => void) => string | Promise<string>;
  guards?: Guards;
  /** What this PC refuses to make, and the text brain here that judges what the quick rules cannot. */
  content?: Content; judge?: () => Brain | undefined;
  /** The pool: the brain on another PC this job should run on instead of waiting here, or null to stay. */
  away?: (job: Job) => string | null;
  /** The pool: a job it was asked about stayed here after all, so it is not counted as sent. */
  stayed?: (awayId: string) => void;
  /** The mesh, once it is there. */
  mesh?: () => Mesh | null;
};

/** How many checks of one answer are remembered, and how many names of what failed. */
const MOST_RAN = 12, MOST_NAMES = 5;
/** Commands that change nothing. */
const LOOKS = /^(?:ls|dir|cat|type|pwd|head|tail|wc|grep|rg|findstr|which|where|get-content|get-childitem|select-string|git (?:status|log|diff|show|blame))(?:\s|$)/i;
const PACE_MS = 500;             // how often the screens hear how fast an answer is being written
/** The longest video that can be asked for. */
export const MOST_SECONDS = 10;
const PAUSE = 'pause', STOP = 'stop';
const MOVED = 'moved to a linked PC';
const HOME = 'home';             // a job the pool sent away is called back to this PC
const MAX_HOPS = 4;              // how often a request that was left to Atlas may be sent somewhere
const MOST_AFTER = 4;            // of how many earlier answers a model is told what they did
const AUTO = 'auto';             // the brain id that means: Atlas chooses
// After this many rounds of tool use the brain must answer in words: in general, in a workspace, and while the owner lifted the limit.
const ROUNDS = 12, ROUNDS_WORK = 40, ROUNDS_LIFTED = 1000, ROUNDS_LOOK = 20;
// Work may go on in steps of 20, up to this many, as long as files were changed in the last few rounds: a repair stopped at 40 with its tree half drawn.
const THOUGHT_LONG = '[Atlas] You thought about this for a long time and were stopped. Do not start over: decide now, and take the next step with a tool. The last part of what you thought:\n';
/** A file a model made only to find something out. */
const MERE_TRY = /(?:^|[\\/])(?:_|\.)?(?:debug|tmp|temp|scratch|try|trial|probe|repro|verify|check)[\w-]*(?:\.test|\.spec)?\.\w+$/i;
const ROUNDS_MOST = 100, ROUNDS_MORE = 20, STILL_MOVING = 10;
// What a check found must still be repaired, also when it came with the last steps: a checker named all four faults of a repair, and not one step was left for them.
// Once in an answer, so that it always ends. Of 17 finished answers whose check found faults, 15 wrote their next answer within 11 steps.
const ROUNDS_REPAIR = 12;
/** The space of a later round of work another PC does with this PC's model: part of a request that was counted already. */
export const STEP_SPACE = 'door step';
/** Where the questions of a game are written. The answers are in them, so the door never shows this work to the person who asked. */
export const GAME_SPACE = 'home game';
/** Tasks that earlier versions did to measure a model (up to 0.1.0-beta.8). One that was cut off is not taken up again. */
const BENCH_SPACE = 'benchmark';

const NO_TOOLS = /\(code (400|404|422|500|501)\)/;   // how a brain that does not understand tools refuses
const TOOL_SHARE = 0.4;            // at most this much of a model's memory goes to describing tools (see toolbox.ts)
const LEFT_OUT = 'left out some tools to fit this model\'s memory: ';
export const UNDO_LATER = 'Atlas is working in this project right now. Undo this when it has finished, or stop it first.';
const CHECKED = 'a checker read the work and found nothing wrong', TRIED = 'a checker tried the work and found nothing wrong', UNCHECKED = 'the check of the work did not finish', STILL = 'the last check found problems, and nobody has checked since';
/** Said by parts/conduct.ts. */
export const LONG_ENOUGH = 'stopped building because one answer had taken too long';
const LENGTH = 'reached the length limit', usedUp = (most: number) => 'stopped using tools after ' + most + ' rounds';
/** What the model is told when its turns with tools are nearly or wholly used up, or when it ended without a word. */
const FEW_LEFT = 5;
const fewLeft = (n: number) => `You can use tools ${n === 1 ? 'one more time' : `${n} more times`} in this answer. Use them for what is broken or unfinished, the worst first. Take out only what you made to look for a fault, such as trial files. Tests that belong to the work stay. Then finish with a short answer in words.`;
const REPAIR = (n: number) => `[Atlas] You can use tools ${n} more times to repair what the checker found. Begin with the fault that matters most, make small changes, and try each one.`;
const CLOSE = 'You cannot use tools any more in this answer, so do not write a request for one. Tell the person in a few plain sentences what was wrong or asked, what you changed, what you tried and saw, and anything that is unfinished, such as trial files that are still there.';
const LOOK_AT = (of: string[]) => `${of.length > 1 ? 'These are pictures' : 'This is a picture'} of the page: ${of.map((o, i) => (of.length > 1 ? `${i + 1}. ` : '') + o).join('; ')}. Look closely, as the person would who asked for it. Is everything there that was asked for, and in its place? Look for parts that float, overlap, are cut off, upside down, too small or hard to read, and for places where nothing happens. If you may change the file, repair what is wrong and look again; otherwise name it in your report. You see a picture only once.`;
/** A request for a tool that arrived as plain words: some models write it like this once no tools are offered. */
const RAW_CALL = /^\s*(?:<tool_call>|<function=|<\|tool_call)/;
/** Pictures a model gets in one round, and about how many tokens one takes. */
const MOST_SIGHTS = 3, SIGHT_TOKENS = 900;
const MOST_CUTS = 3;               // after this many requests for a tool in a row that did not arrive whole, the model is not asked again
const OUT_OF_ROOM = 'The model ran out of memory while writing, several times in a row. Its last change was not made. Start a new conversation, or ask for something smaller';
/** What the model is told instead of having half a request carried out. */
const badCall = (c: ToolCall) => c.bad === 'cut'
  ? `Your request to use ${c.name.slice(0, 60)} was cut off, because you ran out of room while writing it. Nothing was done. Do not send the same again. Make it much shorter: change one small part at a time with edit_file, or write a short first version of the file and add to it afterwards.`
  : `The details of your request to use ${c.name.slice(0, 60)} could not be read, because they were not valid JSON. Nothing was done. Send it again with valid details.`;

/** Tools whose calls were cut off by a restart. What only looks may be done again. Of helpers only lookers: all others can change files or run commands. */
const repeats = (call: ToolCall, risk?: string) => risk === 'look' && (call.name !== HELPERS || (Array.isArray(call.args?.helpers) && call.args.helpers.every((h: any) => h?.role === 'looker')));
const HELPERS = 'use_helpers';
/** theirs: what its helpers were in the middle of. */
/** Is this entry on the root that very use of a tool? Two answers may count their uses with the same numbers. */
const isUse = (u: Under, root: Job, job: Job, call: ToolCall) => u.id === call.id && (u.by ?? root.id) === job.id;
/** What a tool was used on, in one line: the command, the file, or the first thing that was said. */
const usedOn = (call: ToolCall) => { const a = call.args ?? {}, v = a.command ?? a.path ?? a.from ?? Object.values(a).find(x => typeof x === 'string') ?? ''; return String(v).slice(0, 4000); };

export class Jobs extends EventEmitter {
  private d: Deps;
  live = new Map<string, Job>();
  /** Work in a workspace that was cut off when Atlas closed. It keeps its place on disk, also over further restarts, until it is resumed or dropped. */
  held = new Map<string, Job>();
  /** Work in a workspace: this many tokens of hidden thinking in one round, and it is stopped and asked again without. Rounds that thought longer wrote 10,000 tokens and more for nothing. Shorter in the tests. */
  thinkMost = 4000;
  /** With a large memory there is room to think a hard thing through. */
  private thinkRoom(memory: number, small?: boolean) { return this.thinkMost * (small ? SMALL_THINKS : memory >= 60_000 ? 2 : 1); }
  closing = false;                     // the core is shutting down: leave unfinished jobs saved for next start
  private compactor = new Compactor();
  private finished: Job[] = [];        // recent, in memory only, for the dashboard
  constructor(deps: Deps) { super(); this.setMaxListeners(60); this.d = deps; fs.mkdirSync(deps.picturesDir, { recursive: true });
    // Whether a tool only waits for a yes: then nothing of it was done when Atlas is closed at that moment.
    const asks = () => {
      if (![...this.live.values()].some(j => j.under)) return;
      const open = new Set(deps.tools!.approvals().map(a => `${a.jobId} ${a.tool}`));
      for (const j of this.live.values()) {
        let other = false;
        for (const u of j.under ?? []) { const now = open.has(`${u.by ?? j.id} ${u.tool}`); if (now !== !!u.asking) { u.asking = now || undefined; other = true; } }
        if (other) this.save(j);
      }
    };
    deps.tools?.on('ask', asks); deps.tools?.on('change', asks);
    // Why a request is not running yet, each time the reason changes.
    deps.governor.on('change', () => {
      for (const q of deps.governor.snapshot().queue) {
        const j = this.live.get(q.id);
        // The same reason with other numbers is not news: free memory changes all the time.
        const why = String(q.reason ?? '').replace(/\d+(?:\.\d+)?/g, '#');
        if (j && j.waitLogged !== why) { j.waitLogged = why; aiLog(j.id, 'waits', { why: q.reason, atlasIs: deps.governor.snapshot().open ? 'open' : 'not open' }); }
      }
    });
  }

  // ---------- submitting

  /** A request that is turned away before it starts leaves a line in the AI log too. */
  private taken(kind: JobKind, a: { space?: string }, take: () => Job): Job {
    try { return take(); } catch (e) {
      aiLog('--------', 'NOT ACCEPTED', { kind, space: String(a.space ?? 'dashboard').slice(0, 80), why: (e as Error).message.replace(/"[^"]*"/g, '"…"').slice(0, 200) });
      throw e;
    }
  }

  submitText(a: TextAsk): Job { return this.taken('text', a, () => this.takeText(a)); }
  private takeText(a: TextAsk): Job {
    const maxTokens = Number.isInteger(a.maxTokens) && a.maxTokens! > 0 ? Math.min(a.maxTokens!, 32768) : undefined;
    const mesh = this.d.mesh?.(), who = typeof a.userId === 'string' ? a.userId : 'owner';
    const sized = mesh?.size(a.messages, maxTokens), convo = mesh?.key(who, a.messages);
    // Pictures the person put in the request: only the owner's own, and a helper never gets them.
    const pics = who === 'owner' && !a.helper && !a.theirTools && a.messages.some(m => m.role === 'user' && !!m.images?.length);
    if (!pics) for (const m of a.messages) delete m.images;
    // Files too, and they stay on this PC like the pictures do, unless the brain that was chosen is one elsewhere.
    const papers = who === 'owner' && !a.helper && !a.theirTools && a.messages.some(m => m.role === 'user' && !!m.papers?.length);
    if (!papers) for (const m of a.messages) delete m.papers;
    // Atlas chooses: with pictures it takes a model on this PC that can see, a loaded one first. Without one, the usual choice.
    const eye = pics && a.brainId === AUTO ? this.eye() : undefined;
    // loaded: for a conversation that is spoken, one that is on the graphics card already is taken, so that nobody waits for another to load.
    const near = !eye && a.loaded && a.brainId === AUTO && mesh ? mesh.placeLoaded({ kind: 'text', userId: who, sized: sized!, convo }) : null;
    const placed = near ?? (!eye && a.brainId === AUTO && mesh ? mesh.place({ kind: 'text', userId: who, sized: sized!, convo,
      hands: !!a.workspaceId || !!a.tools, stay: a.messages.some(m => m.role === 'tool' || !!m.toolCalls?.length) }) : null);
    const brain = eye ?? placed?.brain ?? this.need(a.brainId, 'text');
    if (papers && brain.pool) throw Object.assign(new Error('Your file stays on this PC, and there is no brain here that can read it. Add one on the Models screen.'), { status: 409 });
    const job = this.blank('text', { ...a, brainId: brain.row.id }, brain);
    if (placed) { job.auto = !near || undefined; job.route = placed.route; job.ask = placed.ask; }
    // A helper reads files and works in several rounds: its first words say little about how long it takes or how much it must keep in mind.
    job.sized = sized && a.helper ? { ...sized, task: 'coding', hard: Math.max(0.5, sized.hard), tokensIn: Math.max(12_000, sized.tokensIn), tokensOut: Math.max(3000, sized.tokensOut) } : sized;
    job.task = job.sized?.task; job.convo = convo;
    job.messages = a.messages;
    // A picture may show words of strangers, so it counts like a file they gave: on every screen and on the phone, whatever the screen says about it.
    if (pics) { for (const m of a.messages) if (m.role === 'user' && m.images?.length) m.theirs = true; job.heard = true; this.d.tools?.heard(job.id); }
    if (pics) this.shown.takeIn(job.id, job.messages);       // the pictures stay in memory; the turns keep a key
    if (papers) this.papers.takeIn(job.id, job.messages);
    job.maxTokens = maxTokens;
    job.temperature = typeof a.temperature === 'number' && a.temperature >= 0 && a.temperature <= 2 ? a.temperature : undefined;
    if (Number.isInteger(a.seed)) job.seed = a.seed;
    if (a.later) job.later = true;
    if (a.think === false) job.think = false;
    if (a.heard) { job.heard = true; this.d.tools?.heard(job.id, a.heard !== 'earlier'); }
    if (a.aloud) job.aloud = true;
    if (a.check === true) job.check = true;
    if (a.flowId) job.flowId = a.flowId;
    if (job.userId === 'owner' && a.workspaceId && !a.helper) job.goal = asked(a.messages.findLast(m => m.role === 'user' && !m.own)?.content ?? '').words.slice(0, 4000);
    if (Array.isArray(a.after)) job.after = a.after.filter((x): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)).slice(-MOST_AFTER);
    if (a.helper) {
      const { of, role, mayChange, stay } = a.helper;
      // It works under the rules of the job it helps, never under looser ones.
      job.helperOf = of.id; job.role = role; job.mayChange = mayChange; job.most = a.helper.rounds; job.later = of.later; job.touchedBy = of.touchedBy;
      // Another PC may take it, by the mesh's own rules. Here it uses the model that is loaded already.
      if (!stay && mesh && !brain.pool && (brain.managed || brain.usesLocalGpu)) job.auto = true;
    }
    if (a.theirTools) job.theirTools = a.theirTools;
    if (a.here) job.awayTried = true;                        // asked for on this PC only: the pool is never asked
    job.useTools = a.theirTools ? false : a.tools === true ? true : Array.isArray(a.tools) && a.tools.length <= 64 && a.tools.every(t => typeof t === 'string' && t.length <= 48) ? a.tools : false;
    job.workspaceId = typeof a.workspaceId === 'string' && /^[0-9a-f]{12}$/.test(a.workspaceId) ? a.workspaceId : undefined;
    // What earlier answers of this conversation read goes along. With it comes what it was: this answer counts as one that has read the same.
    const read = this.readings.takeIn(job, !a.helper && !a.theirTools && !a.later);
    if (read.wary || read.outside) { job.heard = true; this.d.tools?.carry(job.id, read); }
    const hands = !a.theirTools && !a.helper && !brain.pool && brain.row.config.tools !== false;
    if (a.mayAsk && hands && job.userId === 'owner' && !a.later) job.mayAsk = true;
    if (a.aloud || a.opens || (job.mayAsk && (job.space !== 'workspace' || !job.useTools))) job.opens = true;
    if (job.opens && !a.theirTools && !a.helper) {
      const does = a.needsTools && job.mayAsk && !this.d.tools?.enabled() ? { call: { id: 'access_' + crypto.randomBytes(6).toString('hex'), name: ACCESS, args: {} } } as { call: ToolCall; words?: string } : this.d.first?.(job, this.ctx(job, new AbortController().signal, brain), hands), top = job.messages.find(m => m.role === 'system');
      if (does?.words) job.messages = top ? job.messages.map(m => (m === top ? { ...m, content: `${m.content} ${does.words}` } : m)) : [{ role: 'system', own: true, content: does.words }, ...job.messages];
      if (does?.call) { job.messages.push({ role: 'assistant', content: '', toolCalls: [does.call] }); job.toolSteps++; }
    }
    try { return this.begin(job); } catch (e) { this.shown.end(job.id); this.papers.end(job.id); throw e; }
  }
  /** Pictures people put in their requests. In memory only (see shown.ts). */
  shown = new Shown();
  /** Files people gave with their questions. In memory only as well (see home/papers.ts). */
  papers = new Papers();
  /** What earlier answers read from pages and files, for the next questions of the same conversation. In memory only (see readings.ts). */
  readings = new Readings();
  /** A brain on this PC that can see and that this request may use: one that is loaded first. */
  private eye(): Brain | undefined {
    const loaded = new Set(this.d.governor.snapshot().loaded.map((l: any) => l.brainId));
    return (this.d.brains?.() ?? []).filter(b => canSee(b) && b.caps.text && !ownSignIn(b)).sort((a, b) => Number(loaded.has(b.row.id)) - Number(loaded.has(a.row.id)))[0];
  }

  submitImage(a: ImageAsk): Job { return this.taken('image', a, () => this.takeImage(a)); }
  private takeImage(a: ImageAsk): Job {
    const mesh = this.d.mesh?.(), who = typeof a.userId === 'string' ? a.userId : 'owner';
    const placed = a.brainId === AUTO && mesh ? mesh.place({ kind: 'image', userId: who, sized: pictureSize(), negative: !!a.negative }) : null;
    const brain = placed?.brain ?? this.need(a.brainId, 'image');
    const c = brain.row.config;
    const job = this.blank('image', { ...a, brainId: brain.row.id }, brain);
    if (placed) { job.auto = true; job.route = placed.route; job.ask = placed.ask; }
    job.sized = pictureSize(); job.task = 'picture';
    if (a.of) { job.helperOf = a.of.id; job.awayTried = true; }
    // Every number is checked: a whole number in a sensible range, or the brain's own setting.
    const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : d);
    const size = (v: unknown, d: number) => Math.round(int(v, 64, 4096, d) / 8) * 8;
    job.image = { prompt: String(a.prompt).slice(0, 20_000), negative: typeof a.negative === 'string' ? a.negative.slice(0, 20_000) : undefined,
      width: Math.min(size(a.width, size(c.width, 1024)), job.userId === 'owner' ? 4096 : size(c.width, 1024)), height: Math.min(size(a.height, size(c.height, 1024)), job.userId === 'owner' ? 4096 : size(c.height, 1024)),
      steps: int(a.steps, 1, 150, int(c.steps, 1, 150, 8)),
      cfg: typeof a.cfg === 'number' && a.cfg >= 0 && a.cfg <= 30 ? a.cfg : typeof c.cfg === 'number' ? c.cfg : 1,
      // The seed is fixed when the job is made, so a restart after a pause gives the same picture.
      seed: int(a.seed, 0, 2 ** 31 - 1, crypto.randomInt(1, 2 ** 31 - 1)) };
    return this.begin(job);
  }

  /** A video is made on this PC only, and always by the brain that was asked for. */
  submitVideo(a: VideoAsk): Job { return this.taken('video', a, () => this.takeVideo(a)); }
  private takeVideo(a: VideoAsk): Job {
    const brain = this.need(a.brainId, 'video'), c = brain.row.config;
    const job = this.blank('video', a, brain);
    const int = (v: unknown, lo: number, hi: number, d: number) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? v as number : d);
    const size = (v: unknown, d: number) => Math.round(int(v, 128, 1920, d) / 32) * 32;
    const fps = int(c.fps, 1, 60, 16), usual = int(c.frames, 5, 241, 81);
    const asked = typeof a.seconds === 'number' && a.seconds >= 0.5 && a.seconds <= MOST_SECONDS ? a.seconds * fps : usual;
    job.video = { prompt: String(a.prompt).slice(0, 20_000), negative: typeof a.negative === 'string' ? a.negative.slice(0, 20_000) : typeof c.negative === 'string' ? c.negative : undefined,
      width: size(a.width, size(c.width, 832)), height: size(a.height, size(c.height, 480)),
      frames: Math.max(1, Math.round(asked / 4)) * 4 + 1, fps,       // the models make four pictures at a time, after the first
      steps: int(a.steps, 1, 100, int(c.steps, 1, 100, 20)),
      cfg: typeof a.cfg === 'number' && a.cfg >= 0 && a.cfg <= 30 ? a.cfg : typeof c.cfg === 'number' ? c.cfg : 5,
      seed: int(a.seed, 0, 2 ** 31 - 1, crypto.randomInt(1, 2 ** 31 - 1)) };
    return this.begin(job);
  }

  private need(brainId: string, cap: 'text' | 'image' | 'video'): Brain {
    const b = this.d.brain(brainId);
    if (!b) throw new Error('That brain does not exist');
    if (!b.caps[cap]) throw new Error(cap === 'text' ? 'That brain cannot write answers' : cap === 'image' ? 'That brain cannot make pictures' : 'That brain cannot make videos');
    return b;
  }

  private blank(kind: JobKind, a: { userId?: string; space?: string; brainId: string; priority?: number; step?: boolean }, brain: Brain): Job {
    const userId = typeof a.userId === 'string' ? a.userId : 'owner';
    const user = this.d.store.get<{ priority: number }>('SELECT priority FROM users WHERE id = ?', userId);
    if (!user) throw new Error('That person is not known to Atlas');
    if (userId !== 'owner') {
      // Other people's requests: the owner can stop taking them, and the owner's cloud brains are the owner's alone unless shared on purpose.
      if (this.d.store.getSetting('others.allowed', true) !== true) throw Object.assign(new Error('Atlas is not taking requests from other people right now. The owner has turned that off.'), { status: 403 });
    }
    this.d.person?.(userId, brain, a.step === true);
    // A job may ask for a lower priority than its person has, never a higher one.
    const pri = typeof a.priority === 'number' && Number.isFinite(a.priority) ? Math.max(0, Math.min(user.priority, Math.round(a.priority))) : user.priority;
    return { id: crypto.randomUUID(), kind, userId, space: typeof a.space === 'string' ? a.space.slice(0, 80) : 'dashboard', brainId: a.brainId, brainName: brain.row.name, priority: pri,
      state: 'queued', createdAt: Date.now(), partial: '', thinking: false, tokensIn: 0, tokensOut: 0, pictures: 0,
      waitMs: 0, runMs: 0, pauses: 0, restarts: 0, retries: 0, detail: '', toolSteps: 0 };
  }

  private begin(job: Job): Job {
    // Plainly not permitted: the asker hears it at once. It is one line in the record, and counts for the day.
    const no = this.gate(job).refused;
    if (no) { const words = refusalWords(no); this.refuse(job, no, words); throw new RefusedError(no, words); }
    this.d.store.run('INSERT INTO jobs (id, kind, user_id, space, brain_id, priority, state, created_at, updated_at, checkpoint) VALUES (?,?,?,?,?,?,?,?,?,?)',
      job.id, job.kind, job.userId, job.space, job.brainId, job.priority, job.state, job.createdAt, Date.now(), this.checkpoint(job));
    this.live.set(job.id, job);
    aiLog(job.id, 'request', { kind: job.kind, model: job.brainName, space: job.space, from: job.userId === 'owner' ? 'owner' : 'someone else', ...(job.messages ? { messages: job.messages.length, aboutTokens: weightAll(job.messages), tools: !!job.useTools, workspace: !!job.workspaceId, maxTokens: job.maxTokens } : {}) });
    this.emit('job', job);
    this.run(job).catch(e => log('jobs', 'run error: ' + (e as Error).message));
    return job;
  }

  /** Looks at what is asked. judge: another brain on this PC has to look first, because the one that was asked for cannot judge. */
  private gate(job: Job): { refused?: Refusal; look?: Look; judge?: Brain } {
    const c = this.d.content; job.unclear = undefined;
    // Its own answer is under way: what was asked has been looked at already.
    if (!c || (!job.theirTools && job.toolSteps)) return {};
    const look = c.look(job);
    if (look.refuse) return { refused: look.refuse };
    if (!look.unclear || c.passed(look)) return {};
    job.unclear = true;
    const b = this.d.brain(job.brainId);
    const judge = this.d.judge?.();
    // A text brain here judges what it is asked itself, unless its refusals were taken out and there is a better judge.
    if (job.kind === 'text' && !b?.pool && !(b && refusalsRemoved(b) && judge && !refusalsRemoved(judge))) return { look };
    return judge ? { look, judge } : { refused: 'unchecked' };
  }
  /** Has a text brain say which kind of request this is. Throws when it is not permitted. */
  private async judged(job: Job, look: Look, brain: Brain, engineUrl: string | undefined, signal: AbortSignal) {
    const c = this.d.content!; let said = '';
    try { said = await this.teller(job, brain, engineUrl, signal, 0)(c.order(look), c.question(look), 300); }
    catch (e) { if (signal.aborted || !(e as any).tooLong) throw e; }       // too long to judge: no verdict
    if (signal.aborted) throw signal.reason ?? new Error('aborted');
    const no = c.verdict(look, said);
    if (no) throw new RefusedError(no, refusalWords(no));
    c.pass(look); job.unclear = undefined; job.thinking = false;
  }
  private refuse(job: Job, id: Refusal, words: string, elsewhere = false) { job.refused = id; job.partial = ''; this.finish(job, 'failed', words, elsewhere ? 'not permitted on ' + (job.ranOn ?? 'the other PC') : refusalRecord(id)); }

  /** Jobs left unfinished by a crash or a restart are put back, with their saved words. */
  recover(): number {
    const rows = this.d.store.all<any>('SELECT * FROM jobs');
    let n = 0;
    for (const r of rows) {
      const brain = this.d.brain(r.brain_id);
      let cp: any = null;
      try { cp = JSON.parse(r.checkpoint ?? 'null'); } catch { /* unreadable checkpoint */ }
      // Work on the owner's files does not go on by itself: the project may be another by now. It also waits when its brain is gone.
      const holds = !!cp && r.kind === 'text' && r.user_id === 'owner' && r.space === 'workspace' && !!cp.workspaceId && !!cp.useTools && !cp.later && !cp.theirTools && !cp.helperOf && Array.isArray(cp.messages);
      if ((!brain && !holds) || !cp || cp.helperOf || r.space === BENCH_SPACE) {
        // It cannot be continued. Record that, so no job ever disappears without a trace.
        const lost: Job = { id: r.id, kind: r.kind, userId: r.user_id, space: r.space, brainId: r.brain_id, brainName: brain?.row.name ?? 'a brain that was removed', priority: r.priority,
          state: 'queued', createdAt: r.created_at, partial: '', thinking: false, tokensIn: cp?.tokensIn ?? 0, tokensOut: cp?.tokensOut ?? 0, pictures: 0,
          waitMs: cp?.waitMs ?? 0, runMs: cp?.runMs ?? 0, pauses: cp?.pauses ?? 0, restarts: 0, retries: 0, detail: '', toolSteps: 0 };
        if (cp?.helperOf) this.finish(lost, 'stopped', 'a helper: the request it worked for starts it again');
        else if (r.space === BENCH_SPACE) this.finish(lost, 'stopped', 'a test of an earlier version of Atlas, which this version no longer does');
        else this.finish(lost, 'failed', brain ? 'its saved place could not be read after a restart' : 'its brain was removed before it could continue');
        continue;
      }
      const job: Job = { id: r.id, kind: r.kind, userId: r.user_id, space: r.space, brainId: r.brain_id, brainName: brain?.row.name ?? (typeof cp.brainName === 'string' ? cp.brainName : 'a brain that was removed'), priority: r.priority,
        state: 'queued', createdAt: r.created_at, partial: cp.partial ?? '', thinking: false,
        tokensIn: cp.tokensIn ?? 0, tokensOut: cp.tokensOut ?? 0, pictures: 0, waitMs: cp.waitMs ?? 0, runMs: cp.runMs ?? 0,
        pauses: cp.pauses ?? 0, restarts: cp.restarts ?? 0, retries: 0, detail: '',
        messages: cp.messages, maxTokens: cp.maxTokens, temperature: cp.temperature, image: cp.image, video: cp.video,
        useTools: cp.useTools ?? false, theirTools: Array.isArray(cp.theirTools) ? cp.theirTools : undefined, whole: cp.whole === true || undefined, later: cp.later === true || undefined, think: cp.think === false ? false : undefined, heard: cp.heard === true || undefined, aloud: cp.aloud === true || undefined, mayAsk: cp.mayAsk === true || undefined, refusedAccess: cp.refusedAccess === true || undefined, opens: cp.opens === true || undefined, check: cp.check === true || undefined, checks: cp.checks, plan: Array.isArray(cp.plan) ? cp.plan : undefined, parts: Array.isArray(cp.parts) ? cp.parts : undefined, conduct: cp.conduct ?? undefined, remarks: Array.isArray(cp.remarks) ? cp.remarks : undefined, added: cp.added, touchedAny: Array.isArray(cp.touchedAny) ? cp.touchedAny : undefined, changed: Array.isArray(cp.changed) ? cp.changed : undefined, verdict: cp.verdict, faults: Array.isArray(cp.faults) ? cp.faults : undefined, unmade: Array.isArray(cp.unmade?.files) ? cp.unmade : undefined, pagesSeen: Array.isArray(cp.pagesSeen) ? cp.pagesSeen : undefined, byTrying: cp.byTrying === true, firstAnswer: typeof cp.firstAnswer === 'string' ? cp.firstAnswer : undefined, room: cp.room, touchedBy: typeof cp.touchedBy === 'string' ? cp.touchedBy : undefined, opened: Array.isArray(cp.opened) ? cp.opened : undefined, workspaceId: cp.workspaceId, toolSteps: cp.toolSteps ?? 0, awayTried: cp.awayTried === true, auto: cp.auto === true || undefined, hops: cp.hops, sized: cp.sized ?? (r.kind === 'image' ? pictureSize() : undefined), task: cp.sized?.task, ranOn: cp.away ? undefined : cp.ranOn };
      // It was on another PC when Atlas closed: it starts again here, and nothing that PC wrote is kept.
      if (cp.away) { job.partial = ''; job.restarts++; job.notes = ['started again on this PC']; }
      // Words of a model on another PC are carried over: the stricter rules hold from here.
      else if (cp.ranOn && (cp.partial || cp.firstAnswer !== undefined)) job.touchedBy ??= cp.ranOn;
      job.flowId = typeof cp.flowId === 'string' ? cp.flowId : undefined; job.goal = typeof cp.goal === 'string' ? cp.goal : undefined; job.ran = Array.isArray(cp.ran) ? cp.ran : undefined; job.commandAt = typeof cp.commandAt === 'number' ? cp.commandAt : undefined; job.under = Array.isArray(cp.under) ? cp.under : undefined; job.back = true;
      if (holds) { job.state = 'held'; job.heldSince = cp.heldSince ?? r.updated_at; job.putBack = cp.putBack ?? undefined; this.held.set(job.id, job); aiLog(job.id, 'was cut off when Atlas closed, and waits for the person'); continue; }
      if (job.heard) this.d.tools?.heard(job.id);
      this.live.set(job.id, job);
      this.emit('job', job);
      this.run(job, true).catch(e => log('jobs', 'run error: ' + (e as Error).message));
      n++;
    }
    return n;
  }

  /**
   * The person wants held work to go on. note: what the model is told about the time between. brainId: another brain does it from here.
   * What a tool was asked for and did not do is never done by itself: the model hears it, and asks anew when it is still needed.
   */
  resumeHeld(id: string, o: { note?: string; brainId?: string } = {}): Job {
    const job = this.held.get(id), no = (status: number, m: string) => Object.assign(new Error(m), { status });
    if (!job) throw no(404, 'That work is not waiting any more');
    let brain = this.d.brain(job.brainId);
    if (o.brainId === AUTO && (!job.auto || !brain)) {
      const placed = this.d.mesh?.()?.place({ kind: 'text', userId: job.userId, sized: job.sized!, hands: true, stay: true });
      if (placed) { brain = placed.brain; job.auto = true; job.route = placed.route; job.ask = placed.ask; }
    } else if (o.brainId && o.brainId !== AUTO && o.brainId !== job.brainId) { brain = this.need(o.brainId, 'text'); job.auto = undefined; }
    if (!brain) throw no(409, 'The model that worked on this is not there any more. Choose another one.');
    this.d.person?.(job.userId, brain);
    job.brainId = brain.row.id; job.brainName = brain.row.name;
    const msgs = job.messages!;
    // An answer that waited for its check: the check is asked for anew when the work is done.
    if (job.firstAnswer !== undefined) {
      const at = msgs.findLastIndex(m => m.role === 'assistant');
      if (at >= 0) msgs.splice(at); msgs.push({ role: 'assistant', content: job.firstAnswer });
      job.firstAnswer = undefined; job.checks = Math.max(0, (job.checks ?? 1) - 1);
    }
    this.settle(job, () => false);
    if (job.partial) { msgs.push({ role: 'assistant', content: job.partial }); job.partial = ''; }
    if (o.note) msgs.push({ role: 'user', own: true, content: o.note });
    if (job.heard) this.d.tools?.heard(job.id);
    job.under = undefined; job.back = undefined; job.heldSince = undefined; job.putBack = undefined; job.verdict = undefined; job.restarts++; job.state = 'queued';
    (job.notes ??= []).push('went on after Atlas was closed');
    this.held.delete(id); this.live.set(id, job); this.save(job);
    aiLog(id, 'the person resumed it', { model: job.brainName });
    this.emit('job', job);
    this.run(job, true).catch(e => log('jobs', 'run error: ' + (e as Error).message));
    return job;
  }
  /** The person had files restored while it is held. What is not touched after that is as Atlas left it, also after another restart. */
  notePutBack(id: string, files: Record<string, number>) { const job = this.held.get(id); if (job) { job.putBack = { ...job.putBack, ...files }; this.save(job); } }
  /** Held work ends here. Its words go; what it changed stays. */
  dropHeld(id: string, detail = 'cut off when Atlas was closed, and not resumed'): boolean {
    const job = this.held.get(id); if (!job) return false;
    this.held.delete(id); job.under = undefined; job.messages = undefined;
    this.finish(job, 'stopped', detail);
    return true;
  }
  /** Gives an answer to every use of a tool that has none, except those `again` lets through to be done now. */
  private settle(job: Job, again: (call: ToolCall) => boolean) {
    const msgs = job.messages!, at = msgs.findLastIndex(m => m.role !== 'tool'), asked = msgs[at]?.role === 'assistant' ? msgs[at].toolCalls : undefined;
    const answered = new Set(msgs.slice(at + 1).map(m => m.toolCallId));
    for (const call of asked ?? []) {
      if (answered.has(call.id) || again(call)) continue;
      msgs.push({ role: 'tool', toolCallId: call.id, name: call.name, content: call.bad ? badCall(call) : cutWords(job.under?.find(u => u.id === call.id && !u.by), call.name === HELPERS ? job.under?.filter(u => u.by && !u.asking) : undefined) });
      aiLog(job.id, 'a use of a tool was cut off by a restart, and is not done again', { tool: this.d.tools?.get(call.name) ? call.name : 'unknown' });
    }
  }

  private checkpoint(job: Job): string {
    return JSON.stringify({ goal: job.goal, whole: job.whole, flowId: job.flowId, brainName: job.brainName, heldSince: job.heldSince, putBack: job.putBack, under: job.under, ran: job.ran, commandAt: job.commandAt, messages: job.messages, maxTokens: job.maxTokens, temperature: job.temperature, image: job.image, video: job.video, useTools: job.useTools, theirTools: job.theirTools, helperOf: job.helperOf, check: job.check, checks: job.checks, plan: job.plan, parts: job.parts, conduct: job.conduct, remarks: job.remarks, added: job.added, touchedAny: job.touchedAny, changed: job.changed, verdict: job.verdict, faults: job.faults, unmade: job.unmade, pagesSeen: job.pagesSeen, byTrying: job.byTrying, firstAnswer: job.firstAnswer, room: job.room, touchedBy: job.touchedBy, later: job.later, think: job.think, heard: job.heard, mayAsk: job.mayAsk, refusedAccess: job.refusedAccess, opens: job.opens, aloud: job.aloud, opened: job.opened, workspaceId: job.workspaceId, toolSteps: job.toolSteps,
      awayTried: job.awayTried, auto: job.auto, hops: job.hops, sized: job.sized, away: !!job.awayId, ranOn: job.ranOn, partial: job.partial, tokensIn: job.tokensIn + (job.segIn ?? 0), tokensOut: job.tokensOut + (job.segOut ?? 0), waitMs: job.waitMs, runMs: job.runMs, pauses: job.pauses, restarts: job.restarts });
  }
  private save(job: Job) {
    this.d.store.run('UPDATE jobs SET state = ?, brain_id = ?, updated_at = ?, checkpoint = ? WHERE id = ?', job.state, job.brainId, Date.now(), this.checkpoint(job), job.id);
  }

  // ---------- the pool

  /** Would this request be offered tools here, or has it used any? Such a request goes only to a PC whose models may work here. */
  usesTools(job: Job): boolean {
    if (job.toolSteps || job.messages?.some(m => m.role === 'tool' || m.toolCalls?.length)) return true;
    if (!job.useTools || !this.d.tools || this.d.brain(job.brainId)?.row.config.tools === false) return false;
    const ctx = this.ctx(job, new AbortController().signal);
    return this.d.tools.offer(ctx, Array.isArray(job.useTools) ? job.useTools : undefined).length > 0;
  }
  /** Pictures a tool made for the model to look at in its next round. Only in memory, and gone after that round. */
  private turned = new Map<string, number>();      // when a file that counts was last changed for each running job
  private vain = new Map<string, { n: number; told: number }>();      // tries of each running job since it last changed something that counts
  private repeats = new Map<string, Map<string, { says: string; n: number; at?: number }>>();      // what each running job asked its tools, and how often in vain
  private sights = new Map<string, { of: string; data: string }[]>();
  private ctx(job: Job, signal: AbortSignal, brain?: Brain): ToolCtx {
    const sees = !job.touchedBy && canSee(brain), small = !!brain && !!job.workspaceId && !!job.useTools && !job.theirTools && !job.touchedBy && strengthOf(brain) === 'small';
    return { ...(small ? { small } : {}), ...(sees ? { show: p => { this.sights.set(job.id, [...(this.sights.get(job.id) ?? []), ...p].slice(-MOST_SIGHTS)); } } : {}), userId: job.userId, isOwner: job.userId === 'owner', jobId: job.id, space: job.space, signal, workspaceId: job.workspaceId, later: job.later, root: job.helperOf, mayChange: job.mayChange, remote: brain?.pool?.peerName ?? job.touchedBy };
  }
  private rounds(job: Job, ctx: ToolCtx): number { return job.most ?? (this.d.guards?.lifted('rounds', ctx) ? ROUNDS_LIFTED : job.role && job.role !== 'builder' ? ROUNDS_LOOK : job.workspaceId && ctx.isOwner ? ROUNDS_WORK : ROUNDS); }
  /** Writes down where the work stands and tells the screens, for a part that works on it for long. */
  keep(job: Job) { if (!job.result && this.live.has(job.id)) { this.save(job); this.emit('job', job); } }
  /** Asks the pool, once per job and only before any of it has run, whether it should go to another PC. */
  private consider(job: Job, inLine = false): boolean {
    if (job.kind === 'video') return false;
    if (this.shown.has(job.id) || this.papers.has(job.id)) return false;      // a picture or a file the person sent never goes to another PC
    if (job.unclear) return false;         // first this PC's own rules, then perhaps another PC
    const mesh = this.d.mesh?.();
    if (job.auto && mesh) {
      if (job.partial || job.pauses || job.toolSteps || (job.hops ?? 0) >= MAX_HOPS) return false;
      const id = mesh.away(job, inLine);
      if (!id) return false;
      job.awayId = id; job.awayAt = job.messages?.length; job.awayState = undefined; job.hops = (job.hops ?? 0) + 1;
      return true;
    }
    if (job.awayTried || job.toolSteps || job.partial || job.retries || job.pauses || !this.d.away) return false;
    const id = this.d.away(job);
    if (!id) return false;
    job.awayId = id; job.awayAt = job.messages?.length; job.awayTried = true;
    return true;
  }
  /**
   * A job that was sent to another PC carries on here. Nothing the other PC wrote is kept: this PC's model must
   * never continue from another PC's words. ran: the PC it was running on, when it had got that far.
   */
  private home(job: Job, ran?: string) {
    job.awayId = undefined; job.ranOn = undefined; job.chain = undefined; job.progress = undefined; job.thinking = false; job.awayState = undefined; job.ask = undefined;
    if (job.auto) job.brainName = this.d.brain(job.brainId)?.row.name ?? job.brainName;
    if (job.partial) { job.partial = ''; this.emit('reset', job); }
    // What the person added meanwhile stays; the answer of the other PC it was added to does not.
    if (job.awayAt !== undefined && job.messages && !job.toolSteps) job.messages = job.messages.filter((m, i) => i < job.awayAt! || (m.role === 'user' && !m.own));
    job.awayAt = undefined;
    if (!ran) return;
    job.restarts++;
    const n = job.auto ? `stopped on ${ran} and started again` : `stopped on ${ran} and started again on this PC`;
    if (!(job.notes ??= []).includes(n)) job.notes.push(n);
  }
  /** The owner's switch left Open: every job the pool sent away is stopped there and waits here, like any other job. */
  async comeHome() {
    for (const j of [...this.live.values()]) if (j.awayId && j.state === 'queued' && j.ticketLive) this.d.governor.cancel(j.id, HOME);
    await this.interrupt(HOME, j => !!j.awayId);
  }
  /** One job that waits on another PC comes back, because it can be done sooner somewhere else by now. */
  async callHome(id: string) {
    const j = this.live.get(id);
    if (!j?.awayId || j.result) return;
    if (j.state === 'queued' && j.ticketLive) this.d.governor.cancel(id, HOME); else await this.interrupt(HOME, x => x.id === id);
  }
  /** Called by the pool when it has fresh news of the other PCs: waiting jobs that could run there now are moved. */
  reconsider() {
    for (const j of [...this.live.values()]) {
      if (j.state !== 'queued' || !j.ticketLive || j.awayId || !this.consider(j, true)) continue;
      // Its turn here came at that very moment: it stays, is not counted as sent, and may still be sent another time.
      if (!this.d.governor.cancel(j.id, MOVED)) { if (j.auto) j.hops = Math.max(0, (j.hops ?? 1) - 1); else this.d.stayed?.(j.awayId!); j.awayId = undefined; j.awayTried = false; j.ask = undefined; }
    }
  }

  // ---------- running

  private async run(job: Job, front = false) {
    while (true) {
      // 1. wait for a turn
      job.state = 'queued';
      job.waitingSince = Date.now();
      // Looked at again for every turn, so a stricter choice of the owner also counts for work that was already waiting.
      const { refused, look, judge } = job.awayId ? {} as ReturnType<Jobs['gate']> : this.gate(job);
      if (refused) return this.refuse(job, refused, refusalWords(refused));
      if (!job.awayId) this.consider(job);
      this.emit('job', job);
      let grant: Grant;
      try {
        job.ticketLive = true;
        // A job sent to another PC waits for that brain, which takes no room on this PC's card.
        grant = await this.d.governor.acquire({ id: job.id, brainId: judge?.row.id ?? job.awayId ?? job.brainId, userId: job.userId, priority: job.priority, front, partOf: !!job.helperOf, since: job.createdAt });
      } catch (e) {
        job.ticketLive = false;
        // A helper is ended also now: the answer it works for waits for it, and Atlas would never close.
        if (this.closing && !job.helperOf) return;
        job.waitMs += Date.now() - job.waitingSince;
        const msg = (e as Error).message;
        if (job.awayId && !job.result && !job.stopAsked) {
          // MOVED: out of this line, into the one for the other PC. Anything else (called home, the pool turned off,
          // that PC removed or no longer lending the brain): it waits here, in its own place, never ahead of others.
          if (msg !== MOVED) { this.home(job); front = false; }
          continue;
        }
        // A brain on another PC that the owner picked, and that is not on offer any more: say whose it was.
        if (job.brainId.startsWith('pool-') && !(e as any).cancelled && /no longer exists/.test(msg))
          return this.finish(job, 'failed', `"${job.brainName}" is not on offer any more: sharing work was turned off, or that PC was removed or stopped lending it`);
        return this.finish(job, (e as any).cancelled ? 'stopped' : 'failed', (e as any).cancelled ? 'stopped with the Stop button before it started' : (e as Error).message);
      }
      job.ticketLive = false;
      job.waitMs += Date.now() - job.waitingSince;

      // 2. run
      const brain = grant.brain;
      // The owner's safety setting is checked every time, so a tighter setting stops work that was already waiting.
      try { await this.d.allow?.(brain, job.userId); } catch (e) {
        grant.release();
        if (job.awayId) { this.d.stayed?.(job.awayId); this.home(job); front = false; continue; }     // it may not leave this PC after all: it waits here, in its own place
        return this.finish(job, 'failed', (e as Error).message);
      }
      job.state = 'running';
      job.ranOn = brain.pool?.peerName;
      if (job.auto) job.brainName = brain.row.name;
      job.runningSince = Date.now();
      job.thinking = false;
      const ac = job.ac = new AbortController();
      job.segIn = 0; job.segOut = 0;
      let lastSave = Date.now();
      let error: Error | null = null, onlyJudged = false;
      if (job.kind === 'text' && job.partial && !brain.caps.canContinue) {
        // This brain cannot carry on a half-written answer: say so and start the answer again.
        job.partial = ''; job.restarts++;
        this.emit('reset', job);
      }
      this.save(job);
      this.emit('job', job);
      try {
        if (look) await this.judged(job, look, brain, grant.engineUrl, ac.signal);
        if (judge) onlyJudged = true;
        else if (job.kind === 'text') {
          const toolCtx = this.ctx(job, ac.signal, brain); let most = Math.max(this.rounds(job, toolCtx), job.room ?? 0);
          // How much this model can keep in mind, in tokens. 0: not known.
          const conf = brain.row.config, known = typeof conf.ctx === 'number' ? conf.ctx : typeof conf.numCtx === 'number' ? conf.numCtx : brain.managed ? 8192 : 0, memory = known || 32_000;
          let beat = 0, ran = 0, plain = false, spare = 1, cutShort = '';     // plain: asked again without hidden thinking. spare: less than 1 for that one round, so that there is more room for the answer
          const note = (n: string) => { (job.notes ??= []).includes(n) || job.notes!.push(n); };
          const stands = () => { for (const n of this.d.stand?.(job) ?? []) note(n); };
          // A conversation that would fill the model's memory: its older part is summed up first. Tools need room of their own.
          const compact = async (limit: number) => {
            if (job.theirTools || brain.pool || job.partial) return false;
            const done = await this.compactor.run(job.userId, job.messages!, limit, known || Math.max(2048, limit), this.teller(job, brain, grant.engineUrl, ac.signal), ac.signal);
            if (ac.signal.aborted) throw ac.signal.reason ?? new Error('aborted');
            if (!done) return false;
            job.messages = done.messages;
            note(done.lost ? 'left out the earlier part of this conversation to make room' : 'summed up the earlier part of this conversation to make room');
            this.save(job);
            return true;
          };
          if (known && !job.toolSteps) await compact(Math.floor((known - answerRoom(known, job.maxTokens, conf.answerRoom)) * (job.useTools ? 0.45 : 1) * (this.papers.has(job.id) ? 0.55 : 1)));
          if (job.messages!.some(m => m.theirs)) this.d.tools?.heard(job.id);
          let halved = 0, lost: Error | null = null;
          // Said with the instructions and not kept: it is looked up again whenever the work starts. A PC in the pool never gets it.
          // A brain the owner connected themselves does, as it gets what read_file gives it.
          let about = '';
          const brief = async () => { if (job.workspaceId && job.useTools && !job.theirTools && !brain.pool && toolCtx.isOwner && !job.helperOf) {
            const doing = (title?: string) => { job.tool = title ? { name: 'atlas', title, state: 'working', own: true } : undefined; this.emit('job', job); };
            try { about = await this.d.brief?.(job, toolCtx, Math.floor(memory * 0.25), doing) ?? ''; } catch { /* it works without */ } finally { if (job.tool) doing(); }
          } };
          await brief();
          // A small model reads the short words where there are some. spared: the room that gives.
          const { small } = toolCtx, spared = () => { const first = job.messages![0]; return small && first?.short ? Math.max(0, tokens(first.content) - tokens(first.short)) : 0; };
          const inFew = (l: ChatMessage[]) => { if (!l[0]?.short) return l; const { short, ...rest } = l[0]; return [small ? { ...rest, content: short } : rest, ...l.slice(1)]; };
          const withAbout = (all: ChatMessage[], l = inFew(all)) => (!about ? l : l[0]?.role === 'system' ? [{ ...l[0], content: l[0].content + '\n\n' + about }, ...l.slice(1)] : [{ role: 'system' as const, own: true, content: about }, ...l]);
          /** What the person added meanwhile. True when there was something. */
          const hear = () => {
            if (!job.remarks?.length || job.partial) return false;
            for (const content of job.remarks) { const pics = this.shown.waited(job.id, content); job.messages!.push({ role: 'user', content, ...(pics ? { pics } : {}) }); }
            job.added = (job.added ?? 0) + job.remarks.length; job.remarks = undefined; job.wordless = false; job.verdict = undefined;
            this.save(job); this.emit('job', job); this.emit('heard', job);
            return true;
          };
          toolCtx.aside = async fn => {
            const began = Date.now();
            job.aside = true; grant.release();
            try { return await fn(); } finally {
              // Its turn comes back before anything else, unless the job was paused or stopped meanwhile.
              const drop = () => { this.d.governor.cancel(job.id); };
              ac.signal.addEventListener('abort', drop);
              try { if (!ac.signal.aborted) grant = await this.d.governor.acquire({ id: job.id, brainId: brain.row.id, userId: job.userId, priority: job.priority, front: true, partOf: true }); }
              catch (e) { if (!ac.signal.aborted) lost = e as Error; }
              finally { ac.signal.removeEventListener('abort', drop); job.aside = false; job.runningSince! += Date.now() - began; }
            }
          };
          // Answer, and if the brain asks for tools: use them, hand the results back, and let it answer again.
          let kept: Kept | undefined;
          const steady = (l: ChatMessage[], limit: number) => { const r = steadyRoom(l, limit, kept, spare < 1 ? 1 : undefined); kept = r.kept; return r.out; };
          while (true) {
            if (!job.theirTools) await this.finishToolCalls(job, toolCtx, memory, brain);    // also picks up tool requests left unfinished by a pause
            if (ac.signal.aborted) throw ac.signal.reason ?? new Error('aborted');
            if (lost) throw lost;
            let faults = false;
            if (job.firstAnswer !== undefined) {
              // The check that Atlas asked for itself. Nothing wrong: the answer stands as it was written.
              const said = job.firstAnswer; job.firstAnswer = undefined;
              if (job.verdict !== 'problems') { job.messages!.splice(-2); job.partial = said;
                // Something was added while the checker was at work: the answer goes on with that.
                if (job.remarks?.length) { job.messages!.push({ role: 'assistant', content: said }); job.partial = ''; this.emit('reset', job); continue; }
                note(job.verdict === 'good' ? (job.byTrying ? TRIED : CHECKED) : UNCHECKED); stands();
                const open = this.openLines(job); if (open) note(open);
                break;
              }
              faults = true;
              this.emit('reset', job);
            }
            // A large request is built in parts first. What this model was told of the project before that is no longer true.
            const built = job.helperOf || job.partial || job.theirTools ? null : await this.d.conduct?.(job, toolCtx, brain, hear);
            if (ac.signal.aborted) throw ac.signal.reason ?? new Error('aborted');
            if (lost) throw lost;
            if (built) {
              job.messages!.push({ role: 'user', own: true, content: built.say }); job.toolSteps ||= 1; about = '';
              if (built.done) job.wordless = true; else await brief();
              this.save(job);
            }
            hear();
            while (most >= ROUNDS_WORK && most < ROUNDS_MOST && most - job.toolSteps <= FEW_LEFT && !job.role && job.changedAt !== undefined && job.toolSteps - job.changedAt <= STILL_MOVING) { most = Math.min(ROUNDS_MOST, most + ROUNDS_MORE); aiLog(job.id, 'the work moves on, so it gets more rounds', { most }); }
            if (faults && !job.room && most - job.toolSteps <= FEW_LEFT) {
              job.notes = job.notes?.filter(n => n !== usedUp(most));
              most = job.room = job.toolSteps + ROUNDS_REPAIR; job.wordless = false;
              job.messages!.push({ role: 'user', own: true, content: REPAIR(ROUNDS_REPAIR) });
              aiLog(job.id, 'a check found faults, so there are rounds to repair them', { most }); this.save(job);
            }
            if (job.plan && !job.role && !job.partial && !job.theirTools && !job.wordless && !brain.pool && job.toolSteps && most > FEW_LEFT * 2 && most - job.toolSteps <= FEW_LEFT) { const broke = await this.d.late?.(job, toolCtx); if (broke) job.messages!.push({ role: 'user', own: true, content: broke }); }
            const all = job.useTools && !job.wordless && this.d.tools && brain.row.config.tools !== false && job.toolSteps < most
              ? this.d.tools.offer(toolCtx, Array.isArray(job.useTools) ? job.useTools : undefined) : [];
            // Describing tools takes room in a model's memory. The ones this request seems to need are described; the brain can fetch the others.
            const of = this.readings.has(job) ? { ...job, opened: [...(job.opened ?? []), ...this.readings.tools(job)] } : job;
            const { tools: offered, left } = small && this.d.pick && job.useTools === true ? this.d.pick(of, toolCtx, all, memory, about) : choose(all, of, memory);
            // One line about it, the newest: not one for every round.
            job.notes = job.notes?.filter(n => !n.startsWith(LEFT_OUT));
            if (left.length) note(LEFT_OUT + left.join(', '));
            if (job.useTools && job.toolSteps >= most) note(usedUp(most));
            // Tools are off: the one thing it is offered is to ask for them.
            const asksFor = !job.theirTools && !all.length && !job.wordless && job.toolSteps < most && brain.row.config.tools !== false && !!this.d.tools && (!job.useTools || !this.d.tools.enabled()) && mayAsk(job, toolCtx);
            const specs = job.theirTools ?? (asksFor ? [ACCESS_TOOL] : offered.map(t => (small ? inShort : slim)(this.d.tools!.describe(t, toolCtx))));
            let calls: ToolCall[] = [], full = false;
            // Long answers of tools are shortened for the model, so that there is always room for its own answer.
            const last = !!job.useTools && !job.theirTools && !brain.pool && job.toolSteps >= most, few = specs.length && !job.theirTools && !job.partial && most > FEW_LEFT * 2 && most - job.toolSteps <= FEW_LEFT;
            const sight = job.partial ? undefined : this.sights.get(job.id);
            // Pictures the person sent: the newest ones this model has room for go along in every round, with the turn they belong to.
            const eyes = canSee(brain) && !job.theirTools && !job.noEyes, mostMine = roomFor(memory), mine = eyes ? this.shown.count(job.messages!, mostMine) : 0;
            const limit = known && !job.theirTools ? Math.floor((known - answerRoom(known, job.maxTokens, conf.answerRoom)) * (job.squeeze ?? 1) * spare) - (sight?.length ?? 0) * SIGHT_TOKENS - mine * SHOWN_TOKENS - (specs.length ? tokens(JSON.stringify(specs)) : 0) - tokens(about) + spared() - this.papers.into(job.messages!, memory).size : null;
            // What an earlier answer read goes along only in the room that is left, and only where this answer could read it itself as well.
            const before = this.readings.has(job) ? this.readings.pick(job, brain, memory, limit, this.readable(job, toolCtx, brain)) : null;
            const fit = limit === null ? job.messages! : steady(job.messages!, limit - (before?.size ?? 0));
            // Said for this round only, and not kept in the conversation.
            // Long work: the steps in which the list was written are shortened, so it is said again.
            const list = job.plan?.length && fit !== job.messages && !job.partial ? [{ role: 'user' as const, own: true, content: `[Atlas] Your list, as it stands:\n${planText(job.plan, undefined, true)}\nGo on with the work.` }] : [];
            const base = [...withAbout(fit), ...list];
            const seeing = sight ? [...base, { role: 'user' as const, own: true, content: LOOK_AT(sight.map(p => p.of)), images: sight.map(p => 'data:image/jpeg;base64,' + p.data) }] : base;
            const told = this.shown.into(this.papers.into(this.readings.into(seeing, before), memory).messages, eyes, mostMine);
            if (told.blind) note(job.noEyes ? 'the model could not take your picture, so it went by your words' : 'this model cannot see pictures, so it went by your words');
            if (told.gone) note('a picture you sent was no longer there, so the model went by your words');
            let sent = !job.partial && (few || last || job.wordless) ? [...told.messages, { role: 'user' as const, own: true, content: few && !job.wordless ? fewLeft(most - job.toolSteps) : CLOSE }] : told.messages;
            let end: { finish?: string; unreadable?: { tool: string; chars: number }[] } = {};
            // Only this one request is ended when its thinking runs away.
            if (known && job.workspaceId && !job.partial && specs.some(s => s.name === 'write_file')) { const long = this.d.long?.(job, known - weightAll(sent) - (sight?.length ?? 0) * SIGHT_TOKENS - told.shown * SHOWN_TOKENS - tokens(JSON.stringify(specs))); if (long) sent = [...sent, { role: 'user' as const, own: true, content: long }]; }
            // It thought too long and was stopped: what it had come to is not lost.
            if (cutShort) { sent = [...sent, { role: 'user' as const, own: true, content: THOUGHT_LONG + cutShort }]; cutShort = ''; }
            // A small wish needs little thinking, a hard one more, and one whose tests keep failing more than it had.
            const work = job.workspaceId && job.useTools && !job.theirTools ? this.d.effort?.(job) : undefined;
            if (work && !job.effort) {
              // What a helper is told is long and full of hard words, whatever the work is. So it goes by the work it is for, and one that checks never thinks more than usual.
              const whole = job.helperOf ? this.live.get(job.helperOf)?.effort?.level ?? 'usual' : levelOf(work.words, work.files);
              job.effort = { level: job.role === 'checker' && whole === 'hard' ? 'usual' : whole }; aiLog(job.id, 'how much it may think', job.effort);
            }
            if (work?.trouble && job.effort && !job.effort.up && !job.helperOf) { job.effort = { ...job.effort, up: true }; aiLog(job.id, 'the work keeps failing, so it may think more', job.effort); }
            const enough = new AbortController(), mayCut = !!job.workspaceId && !job.theirTools && !brain.pool && (specs.length > 0 || job.role === 'tester' || !!job.most) && !plain; let thought = 0, mind = '';
            const began = Date.now(), size = weightAll(sent) + (sight?.length ?? 0) * SIGHT_TOKENS + told.shown * SHOWN_TOKENS + (specs.length ? tokens(JSON.stringify(specs)) : 0);
            aiLog(job.id, 'asked the model', { model: brain.row.name, round: job.toolSteps + 1, memory: known || 'not known', aboutTokens: size, ...(known ? { leftForAnswer: Math.max(0, known - size) } : {}), tools: specs.length, ...(sight ? { pictures: sight.length } : {}), ...(told.shown ? { picturesFromThePerson: told.shown } : {}), ...(fit !== job.messages ? { toolAnswersShortened: true } : {}), ...(job.partial ? { continuing: true } : {}), ...(plain ? { thinking: false } : {}) });
            const pace = job.meter ??= new Pace();
            pace.begin();
            const news = setInterval(() => this.emit('pace', job), PACE_MS);
            try {
              await brain.chat!({ messages: sent, partial: job.partial, think: plain ? false : job.think, effort: job.effort, careful: small,
                // An answer that is kept short gets more room when a model thinks all the same, or wrote a tool request that did not fit.
                maxTokens: job.maxTokens && job.think === false && (ran || job.cuts) ? Math.max(job.maxTokens, Math.min(job.maxTokens * 6, 6000)) : job.maxTokens, temperature: job.temperature, seed: job.seed,
                tools: specs.length ? specs : undefined }, {
                signal: AbortSignal.any([ac.signal, enough.signal]), engineUrl: grant.engineUrl, ...this.toOther(job, brain),
                onWriting: () => { if (Date.now() - beat > 1000) { beat = Date.now(); job.wrote = (job.wrote ?? 0) + 1; this.emit('job', job); } },
                onThinking: n => { thought += n ?? 0; if (mayCut && thought > this.thinkRoom(memory, small) * (job.effort ? thinkShare(job.effort) : 1) * (ran ? 0.6 : 1) && !job.partial && !calls.length) enough.abort(); if (!job.thinking) { job.thinking = true; this.emit('job', job); } },
                onThought: t => { mind += t; },
                onUsage: (i, o) => { job.segIn = i; job.segOut = o; },
                onPace: (n, roughly) => pace.tick(n, roughly),
                onPaceTotal: (n, ms) => pace.total(n, ms),
                onNote: n => { if (n === LENGTH) full = true; note(n); },
                onToolCalls: c => { calls = c; },
                onEnd: e => { end = e; },
                onReset: () => { if (job.partial) { job.partial = ''; this.emit('reset', job); } },
                onDelta: text => {
                  if (ac.signal.aborted) return;
                  job.thinking = false;
                  job.partial += text;
                  this.emit('delta', job, text);
                  if (Date.now() - lastSave > 1500) { lastSave = Date.now(); this.save(job); }
                },
              });
            } catch (e) {
              if (enough.signal.aborted && !ac.signal.aborted) {
                aiLog(job.id, 'its thinking was stopped, and it is asked again without', { tokens: thought, ms: Date.now() - began });
                job.tokensOut += Math.max(job.segOut ?? 0, thought); job.segIn = 0; job.segOut = 0; job.partial = ''; job.thinking = false; ran++; plain = true; cutShort = mind.slice(small ? -1800 : -6000);
                note('stopped a round of hidden thinking that went on and on, and asked again without it');
                continue;
              }
              if (!ac.signal.aborted) aiLog(job.id, 'THE MODEL DID NOT ANSWER', { why: (e as Error).message.slice(0, 160), afterMs: Date.now() - began, ...((e as any).tooLong ? { tooLong: true, asked: (e as any).asked, fits: (e as any).fits } : {}) });
              // The engine may not have room for a picture, or not understand it: go on without.
              if (sight && !ac.signal.aborted && !job.partial) { this.sights.delete(job.id); continue; }
              if (told.shown && !ac.signal.aborted && !job.partial && !(e as any).tooLong) { job.noEyes = true; continue; }
              // A brain that does not understand tools refuses the request outright: carry on without them.
              // Too long for the model's memory: try again with fewer tools, and only in the end with none.
              // Work for another PC: that PC decides what to leave out.
              if (job.theirTools && !ac.signal.aborted && !job.partial) {
                if ((e as any).tooLong) job.handWhy = 'tooLong'; else if (specs.length && NO_TOOLS.test((e as Error).message)) job.handWhy = 'noTools';
                throw job.handWhy ? Object.assign(e as Error, { final: true }) : e;
              }
              if (!ac.signal.aborted && !job.partial && (e as any).tooLong && this.papers.less(job.id)) { note('read less of your file at once to fit this model\'s memory'); continue; }
              if (!ac.signal.aborted && !job.partial && (e as any).tooLong && this.readings.less(job.id, before)) continue;
              if (!ac.signal.aborted && !job.partial && (e as any).tooLong && fit !== job.messages && (job.squeeze ?? 1) > 0.4) { job.squeeze = (job.squeeze ?? 1) * 0.75; continue; }
              if (!ac.signal.aborted && !job.partial && (e as any).tooLong && job.toolSteps && lighten(job.messages!)) { note('shortened earlier steps to fit this model\'s memory'); this.save(job); continue; }
              if (!ac.signal.aborted && !job.partial && (e as any).tooLong && halved++ < 3 && await compact(Math.floor(weight(job.messages!) / 2))) continue;
              if (offered.length && !ac.signal.aborted && !job.partial && (e as any).tooLong) {
                job.toolShare = (job.toolShare ?? TOOL_SHARE) / 2;
                if (job.toolShare < 0.04) { job.useTools = false; note('the conversation is too long for this model to use tools as well'); }
                continue;
              }
              if (asksFor && !ac.signal.aborted && !job.partial && !job.toolSteps && ((e as any).tooLong || NO_TOOLS.test((e as Error).message))) { job.mayAsk = undefined; continue; }
              if (!offered.length && (e as any).tooLong) throw new Error('The conversation is too long for this model. Start a new conversation, or use a brain with more memory');
              if (offered.length && !ac.signal.aborted && !job.partial && !job.toolSteps && NO_TOOLS.test((e as Error).message)) { job.useTools = false; note('this brain cannot use tools'); continue; }
              throw e;
            } finally { clearInterval(news); pace.end(); }
            if (ac.signal.aborted) throw ac.signal.reason ?? new Error('aborted');
            this.sights.delete(job.id);
            // A model that thinks goes on from its own thoughts in the next round. Without them it had to find out anew each time why it was doing what it did.
            const keep = () => (mind.trim() && !job.theirTools ? { thought: mind.trim() } : {});
            aiLog(job.id, end.finish === 'length' || full ? 'THE ANSWER WAS CUT OFF: no room left' : 'the model answered', { tokensIn: job.segIn, tokensOut: job.segOut, ms: Date.now() - began, ended: end.finish ?? 'not said', letters: job.partial.length,
              ...(calls.length ? { wantsTools: calls.map(c => `${c.name.slice(0, 64)} (${JSON.stringify(c.args).length} letters)`) } : {}) });
            for (const u of end.unreadable ?? []) aiLog(job.id, 'A TOOL REQUEST COULD NOT BE READ', u);
            job.tokensIn += job.segIn ?? 0; job.tokensOut += job.segOut ?? 0; job.segIn = 0; job.segOut = 0;
            // All of its room went to hidden thinking and not one word was written: ask once more, without the thinking.
            if (!calls.length && full && !job.partial && !brain.pool) {
              if (!plain) {
                plain = true; ran++; spare = 0.75; job.thinking = false;
                job.notes = job.notes?.filter(n => n !== LENGTH); note('asked again without hidden thinking, because the first try used all its room before the answer');
                continue;
              }
              if (!job.maxTokens) throw Object.assign(new Error('The model ran out of room before it wrote an answer. Start a new conversation, or use a brain with more memory'), { final: true });
            }
            // One round without thinking, and then it may think again. A model that runs away twice stays without.
            spare = 1; if (ran < 2) plain = false;
            // It ended without a word for the person: asked once more, and then Atlas says so itself.
            if (!calls.length && job.toolSteps && job.useTools && !job.theirTools && !brain.pool && (!job.partial.trim() || RAW_CALL.test(job.partial))) {
              aiLog(job.id, 'NO ANSWER IN WORDS', { letters: job.partial.length, askedAgain: !job.wordless });
              job.partial = ''; this.emit('reset', job);
              if (!job.wordless) { job.wordless = true; this.save(job); continue; }
              job.partial = 'The model used its tools but ended without saying what it did. Please look at the files it changed before you rely on them.';
              this.emit('delta', job, job.partial);
            }
            if (!calls.length) {
              // The person added something while this was being written: it is read before the answer counts as finished.
              if (job.remarks?.length) { job.messages!.push({ role: 'assistant', content: job.partial || '...' }); job.partial = ''; this.emit('reset', job); hear(); continue; }
              // A checker that only read a page it could have opened is sent back once.
              // Other work is sent back while its list has open lines; how often is up to the one who sends it back.
              const back = job.partial && !job.wordless && !(job.nudged && job.helperOf) && job.toolSteps < most - 1 ? await this.d.nudge?.(job, toolCtx) : null;
              if (back) {
                job.nudged = true;
                job.messages!.push({ role: 'assistant', content: job.partial, ...keep() }, { role: 'user', own: true, content: back });
                job.partial = ''; this.emit('reset', job); this.save(job);
                continue;
              }
              // Work that used up its steps is looked at too: it needs that most. Not once more after the steps for the repair.
              const look = job.partial && !full && (job.toolSteps < most || !job.room) ? this.d.check?.(job, toolCtx) : null;
              if (!look) {
                // Spoken, and out of room in the middle of a sentence. The steps of a plan are read by Atlas, so nothing is added there.
                if (full && job.partial && (job.aloud || (job.opens && job.think === false)) && !job.flowId) job.partial = endWell(job.partial);
                if (job.verdict === 'problems') note(STILL);
                stands();
                const open = this.openLines(job); if (open) note(open);
                break;
              }
              job.checks = (job.checks ?? 0) + 1; job.toolSteps++; job.verdict = undefined;
              job.messages!.push({ role: 'assistant', content: job.partial, toolCalls: [look], ...keep() });
              job.firstAnswer = job.partial; job.partial = '';
              this.save(job);
              continue;
            }
            if (job.theirTools) { job.handBack = calls; break; }      // the PC that asked uses its own tools and comes back with what they said
            if (brain.pool) job.touchedBy = brain.pool.peerName;
            // The model ran out of room in the middle of its last request for a tool: what arrived is only the start of it.
            if (full) calls[calls.length - 1].bad = 'cut';
            if (calls.some(c => c.bad)) {
              job.cuts = (job.cuts ?? 0) + 1;
              if (job.cuts >= MOST_CUTS) throw Object.assign(new Error(full ? OUT_OF_ROOM : 'The model asked for a tool in a way that could not be read, several times in a row. Its last change was not made. Ask again, or use another model'), { final: true });
              // What was already sent shortened gives no more room when it is left out, so it goes on until there really is some.
              if (full) for (let n = 0; n < 6 && lighten(job.messages!) && known && weightAll(job.messages!) > known * 0.45; n++);
            } else job.cuts = 0;
            job.toolSteps++;
            job.messages!.push({ role: 'assistant', content: job.partial, toolCalls: calls, ...keep() });
            if (job.partial) { job.partial = ''; this.emit('reset', job); }
            this.save(job);
          }
        } else {
          const ctx: RunCtx = { signal: ac.signal, engineUrl: grant.engineUrl, ...this.toOther(job, brain),
            onProgress: (done, total, stage) => { job.progress = { done, total, stage }; this.emit('job', job); } };
          const made = job.kind === 'video' ? await brain.video!(job.video!, ctx) : await brain.image!(job.image!, ctx);
          if (ac.signal.aborted) throw ac.signal.reason ?? new Error('aborted');
          job.pictureFile = path.join(this.d.picturesDir, job.id + (job.kind === 'video' ? '.webm' : '.png'));
          fs.writeFileSync(job.pictureFile, made);
          if (job.kind === 'image') job.pictures = 1;
        }
      } catch (e) {
        error = e as Error;
      }
      job.runMs += Date.now() - job.runningSince;
      job.tokensIn += job.segIn ?? 0; job.tokensOut += job.segOut ?? 0;
      job.segIn = 0; job.segOut = 0;
      job.ac = undefined;
      const why = ac.signal.aborted ? ac.signal.reason : null;

      // 3. what happened
      if (!error && onlyJudged) {
        // Nothing wrong with it. Now it waits for the brain it was meant for, in its own place in line.
        grant.release();
        job.state = 'queued'; job.ranOn = undefined;
        this.save(job); this.emit('job', job); this.emit('settled', job);
        if (job.result || this.closing) return;
        continue;
      }
      if (!error) { grant.release(); return this.finish(job, 'ok', this.story(job)); }
      if (why === STOP || (why === PAUSE && job.stopAsked)) { grant.release(); return this.finish(job, 'stopped', 'stopped by the owner'); }
      if (why === HOME && job.awayId) {
        // Called home because the owner's switch left Open. It waits here, in its own place in line.
        grant.release();
        this.home(job, brain.pool?.peerName ?? 'the other PC');
        job.state = 'queued';
        this.save(job);
        this.emit('job', job);
        this.emit('settled', job);
        if (job.result || this.closing) return;
        front = false;
        continue;
      }
      if (why === PAUSE) {
        job.pauses++;
        // Work on another PC was stopped there. A job the pool sent away starts again here; one for a brain there is asked again from the start.
        if (job.awayId) this.home(job, brain.pool?.peerName ?? 'the other PC');
        else if (job.kind !== 'text') { job.restarts++; job.progress = undefined; }
        else if (!job.partial) job.restarts++;          // paused before the first word: nothing to continue from
        if (brain.pool && !job.awayId && job.ranOn) {
          const n = `stopped on ${brain.pool.peerName} at the pause, to be asked again from the start`;
          if (!(job.notes ??= []).includes(n)) job.notes.push(n);
        }
        job.state = 'paused';
        job.thinking = false;
        this.save(job);
        const resumed = new Promise<void>(res => { job.resume = res; });
        grant.release();
        this.emit('job', job);
        this.emit('settled', job);
        await resumed;
        job.resume = undefined;
        if (job.result) return;                         // stopped while paused
        front = true;
        continue;
      }
      grant.release();
      const no = (error as any).refused as Refusal | undefined;
      if (no && !job.awayId) return this.refuse(job, no, error.message, !!brain.pool);
      // The pool: the other PC refused or failed. With nothing of an answer yet the job goes back in line here, once.
      // It goes back with its own priority and the place its first asking gave it, never ahead of anyone.
      // When the owner ended it there (the pool turned off, that PC removed), it starts again here whatever had arrived.
      if (job.awayId) {
        const where = job.ranOn ?? 'the other PC';
        const called = (error as any).home === true, words = !!job.partial;
        // Not permitted there: that PC did nothing wrong, and no third PC is asked. It is done here, or not at all.
        if (no) job.hops = MAX_HOPS;
        else if (!called) { this.emit('away-failed', job, error, brain); if (job.auto && brain.pool) (job.tried ??= []).push(brain.pool.peerId); }
        // Left to Atlas: the answer starts again somewhere else. Picked by the shared queue: what arrived is not thrown away in silence.
        if (job.partial && !called && !job.auto) { job.awayId = undefined; job.ranOn = undefined; return this.finish(job, 'failed', error.message.slice(0, 160)); }
        this.home(job, called || words ? where : undefined);
        if (!called && !words) (job.notes ??= []).push(no ? `${where} does not permit this type of request` : (error as any).busy ? `${where} was busier than it looked` : job.auto ? `${where} could not take it` : `${where} could not take it, so it ran here`);
        job.state = 'queued';
        this.save(job);
        this.emit('job', job);
        this.emit('settled', job);
        if (job.result || this.closing) return;
        front = false;
        continue;
      }
      // Left to Atlas by an owner without a brain of their own here: another PC in the pool may be able to.
      const mesh = this.d.mesh?.();
      if (job.auto && brain.pool && mesh && (job.hops ?? 0) < MAX_HOPS) {
        this.emit('away-failed', job, error, brain);
        (job.tried ??= []).push(brain.pool.peerId); job.hops = (job.hops ?? 0) + 1;
        let next: ReturnType<Mesh['place']> | null = null;
        try { next = mesh.place({ kind: job.kind as 'text' | 'image', userId: job.userId, sized: job.sized!, convo: job.convo, tried: job.tried, negative: !!job.image?.negative, hands: !!job.workspaceId || !!job.useTools, stay: !!job.toolSteps }); } catch { /* nowhere else */ }
        if (next) {
          (job.notes ??= []).push(`${brain.pool.peerName} could not finish it`);
          this.home(job); job.brainId = next.brain.row.id; job.brainName = next.brain.row.name; job.route = next.route; job.ask = next.ask;
          job.state = 'queued';
          this.save(job); this.emit('job', job); this.emit('settled', job);
          if (job.result || this.closing) return;
          front = false;
          continue;
        }
      }
      // A failure that was not asked for (the engine crashed, the server dropped the line): try once more.
      // Not when the answer was a plain refusal (marked final): asking again would get the same answer.
      if (job.retries < 1 && !(error as any).final && !/\(code 4\d\d\)/.test(error.message)) {
        job.retries++;
        if (job.kind !== 'text') job.progress = undefined;
        log('jobs', `job ${job.id.slice(0, 8)} failed once, trying again`);
        aiLog(job.id, 'FAILED ONCE, trying again', { why: error.message.slice(0, 160) });
        // While it waits to try again the job is back in line, not running: the owner switch must
        // not wait for it, and Finish-then-hold must see that nothing is running.
        job.state = 'queued';
        this.emit('job', job);
        this.emit('settled', job);
        await new Promise(r => setTimeout(r, 300));     // give a crashed engine a moment to be noticed
        if (job.result) return;                         // stopped meanwhile
        if (this.closing) return;
        front = true;
        continue;
      }
      return this.finish(job, 'failed', error.message.slice(0, 160));
    }
  }

  /** Lets the brain that is about to answer sum up the older part of the conversation. None of it is shown; its tokens are counted. */
  private teller(job: Job, brain: Brain, engineUrl: string | undefined, signal: AbortSignal, temperature = 0.2): Teller {
    return async (order, text, maxTokens) => {
      let words = ''; let i = 0, o = 0;
      if (!job.thinking) { job.thinking = true; this.emit('job', job); }
      const beat = () => { job.wrote = (job.wrote ?? 0) + 1; this.emit('job', job); };
      beat();
      try {
        await brain.chat!({ messages: [{ role: 'system', content: order }, { role: 'user', content: text }], partial: '', maxTokens, temperature, think: false },
          { signal, engineUrl, onDelta: t => { words += t; }, onReset: () => { words = ''; }, onUsage: (a, b) => { i = a; o = b; } });
      } finally { job.tokensIn += i; job.tokensOut += o; beat(); }
      return words;
    };
  }

  /** What a brain on another PC needs to know beyond the request, and how it tells where the request stands. */
  private toOther(job: Job, brain: Brain) {
    if (!brain.pool) return {};
    return { ask: job.auto && !job.chain ? job.ask : undefined, chain: job.chain, onChain: (id: string) => { job.chain = id; }, onAway: (s: 'queued' | 'running') => { if (job.awayState !== s) { job.awayState = s; this.emit('job', job); } } };
  }

  /** May this answer have back what an earlier one read? Only when it could read it itself now, and would find the same: the tool is on, the file is not private and did not change. */
  private readable(job: Job, ctx: ToolCtx, brain: Brain): (c: ToolCall, mark: string) => boolean {
    const may = job.useTools && this.d.tools && brain.row.config.tools !== false ? this.d.tools.offer(ctx, Array.isArray(job.useTools) ? job.useTools : undefined) : [];
    return (c, mark) => {
      const t = this.d.tools?.get(c.name);
      // One of the tools for the web is there only for what is spoken: a page it read is carried on with any other tool.
      try { return !!t?.reads && (may.includes(t) || (t.group === 'Web' && may.length > 0)) && t.reads(c.args, ctx) === mark; } catch { return false; }
    };
  }

  /** Runs the tools the brain asked for in its last turn, one at a time, and adds each answer to the conversation. */
  private async finishToolCalls(job: Job, ctx: ToolCtx, memory: number, brain: Brain) {
    const msgs = job.messages!;
    let at = msgs.length - 1;
    while (at >= 0 && msgs[at].role === 'tool') at--;
    const asked = at >= 0 && msgs[at].role === 'assistant' ? msgs[at].toolCalls : undefined;
    if (!asked?.length) { job.back = undefined; return; }
    // Put back after a restart: only what looks is done now, whatever was allowed before.
    if (job.back) { job.back = undefined; this.settle(job, c => !!c.bad || (c.name === MORE && !this.d.tools?.get(MORE)) || repeats(c, this.d.tools?.get(c.name)?.risk)); job.under = undefined; this.save(job); }
    const answered = new Set(msgs.slice(at + 1).map(m => m.toolCallId));
    try {
      for (const call of asked) {
        if (answered.has(call.id)) continue;
        if (ctx.signal.aborted) return;
        if (call.bad) {
          aiLog(job.id, 'A TOOL REQUEST WAS NOT CARRIED OUT', { tool: this.d.tools?.get(call.name) ? call.name : 'unknown', why: call.bad === 'cut' ? 'cut off' : 'not readable', inARow: job.cuts });
          msgs.push({ role: 'tool', toolCallId: call.id, name: call.name, content: badCall(call) });
          this.save(job);
          continue;
        }
        // The brain fetches tools it was not told about. Only tools it may use anyway can be fetched, and nothing is run.
        if (call.name === MORE && !this.d.tools?.get(MORE)) {
          const may = this.d.tools && job.useTools === true ? this.d.tools.offer(ctx) : [];
          const got = open(may, call.args?.need, job.opened ?? [], ctx.small ? Math.min(memory, OPENS) : memory);
          job.opened = got.opened;
          msgs.push({ role: 'tool', toolCallId: call.id, name: call.name, content: got.text });
          this.save(job);
          continue;
        }
        const def = this.d.tools?.get(call.name);
        job.tool = { name: call.name, title: def?.title ?? call.name, state: 'working' };
        this.emit('job', job);
        this.emit('tool', job, job.tool);
        const may = await this.d.access?.(job, ctx, call);
        if (may) {
          if (ctx.signal.aborted && !may.ok) return;       // asked again after Resume
          msgs.push({ role: 'tool', toolCallId: call.id, name: call.name, content: may.text }); this.save(job);
          continue;
        }
        // A brain may only use what this request offered it, whatever name it asks for.
        const mayUse = !!this.d.tools && job.useTools !== false && this.d.tools.offer(ctx, Array.isArray(job.useTools) ? job.useTools : undefined).some(t => t.name === call.name);
        if (mayUse && !repeats(call, def?.risk)) this.begins(job, call, def!.title);
        const out = mayUse ? await this.d.tools!.call(call, ctx) : { ok: false, text: `There is no tool called "${String(call.name).slice(0, 60)}" available here.` };
        // It was stopped in the middle, unless it says that it had not begun. Helpers say the same word when they had.
        this.ends(job, call, ctx.signal.aborted && (call.name === HELPERS || !(out.text === 'Stopped.' && !out.ok)) && (!out.ok || (this.closing && def?.risk === 'run')));
        // Interrupted before the tool did anything: leave it unanswered, so it is asked again after Resume.
        if (ctx.signal.aborted && !out.ok) return;
        msgs.push({ role: 'tool', toolCallId: call.id, name: call.name, content: out.text + this.again(job, call, out.text) });
        if (out.ok && def?.reads) { const l = def.later, args = l ? {} : { ...call.args, ...(out.path === undefined ? {} : { path: out.path }) }; try { this.readings.note(job, brain.row.id, { ...call, name: l?.as ?? call.name, args }, l ? l.words(out.text) : out.text, def.reads(args, ctx), this.d.tools!.marks(ctx), !!l); } catch { /* it is read again */ } }
        if (this.d.tools?.hasHeard(ctx)) job.heard = true;       // kept with the job, so that a restart in the middle does not make it forget
        if (out.ok && (call.name === 'write_file' || call.name === 'edit_file')) this.touched(job, [out.path ?? String(call.args.path)]);
        this.save(job);
      }
    } finally { job.tool = undefined; this.emit('job', job); }
  }

  /** A tool begins to do something. It is on disk before that, so that it is known also after a crash. A helper's is kept with the answer it works for. */
  private begins(job: Job, call: ToolCall, title: string) {
    const root = (job.helperOf && this.live.get(job.helperOf)) || job;
    // What a model on another PC does here stays, also when its report never comes: the stricter rules hold for whoever goes on.
    const far = root === job ? undefined : job.touchedBy ?? job.ranOn; if (far) root.touchedBy ??= far;
    root.under = [...(root.under ?? []).filter(u => !isUse(u, root, job, call)), { id: call.id, tool: call.name, title, what: usedOn(call), ...(root === job ? {} : { by: job.id }) }]; this.save(root);
  }
  /** cut: it was stopped in the middle, because Atlas closes or pauses. That is kept until it is done again. */
  private ends(job: Job, call: ToolCall, cut: boolean) {
    const root = (job.helperOf && this.live.get(job.helperOf)) || job;
    if (!root.under || cut) return;
    // Its helpers have ended when its own use of a tool has.
    const left = root.under.filter(u => !isUse(u, root, job, call) && (root !== job || !u.by || this.closing));
    root.under = left.length ? left : undefined; if (root !== job) this.save(root);
  }

  /** The same request with the same answer, again. A model wrote one file and ran it eight times in a row, word for word, until its rounds were used up. What it had thought led it back each time, so that goes too. */
  private again(job: Job, call: ToolCall, text: string): string {
    if (call.name === 'read_file' || job.theirTools) return '';          // reading has its own words (file-tools.ts)
    const circling = this.circling(job, call); if (circling) return circling;
    // The same trial from a file with another number in its name is the same trial.
    const args = JSON.stringify(call.args ?? {}), key = crypto.createHash('sha1').update(call.name + (call.name === 'run_command' ? args.replace(/\d+/g, '#') : args)).digest('hex'), says = crypto.createHash('sha1').update(text.replace(/\d+(?:\.\d+)?\s?m?s\b/g, '')).digest('hex');
    const all = this.repeats.get(job.id) ?? new Map<string, { says: string; n: number; at?: number }>(); this.repeats.set(job.id, all);
    const was = all.get(key), n = was?.says === says ? was.n + 1 : 1, moved = was?.at !== job.changedAt; all.set(key, { says, n, at: job.changedAt });
    if (n < (moved ? 2 : 3)) return '';
    if (n >= 3) for (const m of job.messages ?? []) delete m.thought;
    aiLog(job.id, 'the same request with the same answer', { tool: call.name, times: n });
    return `\n\n[Atlas] This is the ${n === 2 ? 'second' : n === 3 ? 'third' : n + 'th'} time you did exactly this, and the answer is exactly the same${moved ? ': what you changed in between made no difference to it, so the cause is somewhere else' : ''}. Do not do it again as it is. Say in one sentence what is known for certain and what you only assumed, then check the assumption: read the code the wrong value really comes through, from its beginning, or print the values on the way. If your own last changes brought this fault, take them back and begin that part anew in a simpler way.`;
  }

  /** Trial after trial, each a little different, and nothing that counts was changed: its own tests do not count, they are what it tries with. A model wrote 27 trial scripts in a row for a program that was right: what it expected was wrong. */
  private circling(job: Job, call: ToolCall): string {
    if (job.role || job.helperOf) return '';
    const v = this.vain.get(job.id) ?? { n: 0, told: 0 }; this.vain.set(job.id, v);
    if (/^(?:write_file|edit_file)$/.test(call.name) && !MERE_TRY.test(String(call.args?.path ?? '')) && !isTest(String(call.args?.path ?? '').replace(/\\/g, '/'))) { v.n = 0; v.told = 0; return ''; }
    if (!/^(?:run_command|check_project|try_page|try_site|try_program)$/.test(call.name) || ++v.n < 8 * (v.told + 1)) return '';
    v.told++; for (const m of job.messages ?? []) delete m.thought;
    aiLog(job.id, 'many trials and nothing changed', { trials: v.n });
    return `\n\n[Atlas] Those were ${v.n} trials since you last changed the work itself. Stop here and step back, without another trial script. 1. Say what the request, word for word, wants to happen. 2. Go through the last trial by hand, line by line, and say what must come out. 3. Compare. It may be that the program is right and what you expected, or your own test, is wrong: then correct that. A test you rewrote again and again asks for the wrong thing or leans on the clock: write down in what order things happen, step by step, and expect just that, or take that one test of yours away. Else change the one line that is wrong. If all of it works, take away your trial files and go on with the next open thing.`;
  }

  private openLines(job: Job): string | null {
    const list = wishes(job.plan ?? []), open = openIn(list).length;
    const late = this.d.stale?.(job) ? 'it changed code after it last tried it' : '';
    return [open ? `${open} of the ${list.length} things on its list ${open === 1 ? 'was' : 'were'} not confirmed` : '', late].filter(Boolean).join('; ') || null;
  }
  /** Files this job changed, itself or through a helper: what an earlier check said does not count for them. */
  touched(job: Job, files: string[]) {
    job.changed = [...new Set([...(job.changed ?? []), ...files])].slice(-60);
    job.touchedAny = [...new Set([...(job.touchedAny ?? []), ...files])].slice(-60);
    if (files.some(f => !MERE_TRY.test(f))) job.changedAt = job.toolSteps;
    this.emit('touched', job, files);
    if (job.verdict === 'good') job.verdict = undefined;
    job.notes = job.notes?.filter(n => n !== CHECKED && n !== TRIED);
  }

  /** A check was run for an answer, by itself or by a helper. The same command again takes the place of the earlier run. */
  saw(id: string | undefined, { began, ...r }: Omit<Ran, 'at'> & { at?: number; began?: number }) {
    const job = id ? this.live.get(id) : undefined; if (!job) return;
    const short = (s: string, n: number) => { const t = s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim(); return t.length > n ? `${t.slice(0, n)}...` : t; };
    const names = r.names?.slice(0, MOST_NAMES).map(n => short(n, 100)), command = short(r.command, 160);
    const all = [...(job.ran ?? []).filter(x => x.what !== r.what || (r.what !== 'page' && x.command !== command)), { ...r, command, names: names?.length ? names : undefined, at: r.at ?? Date.now(), ...(began && (this.turned.get(job.id) ?? 0) >= began ? { stale: true } : {}) }];      // changed while it ran: it may have seen the old files
    // Too many: what is out of date goes first.
    while (all.length > MOST_RAN) all.splice(Math.max(0, all.findIndex(x => x.stale)), 1);
    job.ran = all;
  }
  /** Is an answer changing things in this workspace right now? Undoing an earlier one meanwhile would take files away under its hands. */
  worksIn(ws: string): boolean { return [...this.live.values()].some(j => j.workspaceId === ws && !j.result && !j.helperOf); }
  /** A page was opened and used for an answer, by itself or by a helper. errors: how many the page itself reported. began: a change after that may not have been seen. */
  opens(id: string | undefined, page: string, errors: number, began: number) {
    const job = id ? this.live.get(id) : undefined; if (!job) return;
    job.pagesSeen = [...(job.pagesSeen ?? []).filter(p => p.page !== page), { page, errors, at: Date.now(), ...((this.turned.get(job.id) ?? 0) >= began ? { stale: true as const } : {}) }].slice(-MOST_RAN);
  }
  /** A command ran for an answer. What it changed is not known, unless it is one that only looks, or a check that is remembered already. */
  commanded(id: string | undefined, command: string) {
    const job = id ? this.live.get(id) : undefined, bare = command.trim().replace(/\s+2>&1$/, '');
    if (!job || (!/[;&|<>`$(\n]/.test(bare) && (LOOKS.test(bare) || job.ran?.some(r => !r.stale && r.command === command.trim())))) return;
    job.commandAt = Date.now();
  }
  /** A file tool changed files for an answer: what was checked before says nothing about them any more. */
  outdate(id: string | undefined, file: string) {
    const job = id ? this.live.get(id) : undefined;
    if (!job || !counts(file, job)) return;
    this.turned.set(job.id, Date.now());
    if (job.ran?.length) job.ran = job.ran.map(r => ({ ...r, stale: true }));
    if (job.pagesSeen?.length) job.pagesSeen = job.pagesSeen.map(p => ({ ...p, stale: true }));
  }

  private story(job: Job): string {
    const bits: string[] = [];
    if (job.ranOn) bits.push('ran on ' + job.ranOn);
    if (job.handBack) bits.push(job.space === 'app' ? 'a step of work of the program that asked' : 'a step of work on the PC that asked');
    if (job.toolSteps) bits.push(`used tools in ${job.toolSteps} step${job.toolSteps > 1 ? 's' : ''}`);
    if (job.pauses) bits.push(`paused ${job.pauses} time${job.pauses > 1 ? 's' : ''}`);
    if (job.pauses && job.kind === 'text' && job.restarts < job.pauses) bits.push('continued where it stopped');
    if (job.restarts) bits.push(job.pauses ? 'restarted after pause' : 'restarted');
    if (job.retries) bits.push('retried after an engine failure');
    if (job.notes?.length) bits.push(...job.notes);
    if (job.kind === 'text' && !job.partial && job.tokensOut > 0) bits.push('the model used its whole allowance on hidden thinking and wrote no answer');
    return bits.join(', ');
  }

  /** record: what the record of activity says, when that is not the same. */
  private finish(job: Job, result: 'ok' | 'failed' | 'stopped', detail: string, record = detail) {
    if (job.result) return;                           // already ended: one record per job
    job.result = result; job.detail = detail;
    job.state = result === 'ok' ? 'done' : result;
    job.finishedAt = Date.now();
    aiLog(job.id, result === 'ok' ? 'finished' : result === 'failed' ? 'FAILED' : 'stopped', { why: record || undefined, rounds: job.toolSteps + 1, tokensIn: job.tokensIn, tokensOut: job.tokensOut, waitMs: Math.round(job.waitMs), runMs: Math.round(job.runMs), ...(job.ranOn ? { on: 'another PC' } : {}) });
    const brain = this.d.brain(job.ranOn && job.awayId ? job.awayId : job.brainId);
    this.d.store.run(`INSERT OR REPLACE INTO usage (job_id, at, user_id, space, kind, brain_id, brain_name, rig, place, tokens_in, tokens_out, pictures, wait_ms, run_ms, result, detail, pauses, cost)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      job.id, job.finishedAt, job.userId, job.space, job.kind, job.auto ? job.awayId ?? job.brainId : job.brainId, job.brainName, job.ranOn ?? this.d.rig ?? 'this PC',
      brain ? placeLabel(brain.place) : 'unknown', job.tokensIn, job.tokensOut, job.pictures, Math.round(job.waitMs), Math.round(job.runMs),
      result, record, job.pauses, 0);
    // The checkpoint held the request while the job was unfinished. It is deleted now.
    this.d.store.run('DELETE FROM jobs WHERE id = ?', job.id);
    this.live.delete(job.id);
    this.d.tools?.jobEnded(job.id); this.sights.delete(job.id); this.repeats.delete(job.id); this.vain.delete(job.id); this.turned.delete(job.id); this.shown.end(job.id); this.papers.end(job.id); this.readings.end(job.id);
    this.d.store.scrub();   // the finished job's request is gone from the database and from its write-ahead file
    this.finished.push(job);
    while (this.finished.length > 50) {
      const old = this.finished.shift()!;
      old.messages = undefined; old.partial = ''; old.theirTools = old.handBack = undefined;
    }
    // Work for another PC can be long, and nobody looks at it here: only what it needs back is kept.
    if (job.theirTools) { job.messages = undefined; job.theirTools = []; }
    // The finished answer stays in memory for a few minutes so the screen that asked can show it.
    if (job.image) job.image = { ...job.image, prompt: '', negative: undefined };
    if (job.video) job.video = { ...job.video, prompt: '', negative: undefined };
    setTimeout(() => { job.messages = undefined; job.partial = ''; job.theirTools = job.handBack = undefined; }, 5 * 60_000).unref();
    this.emit('job', job);
    this.emit('settled', job);
    this.emit('finished', job);
  }

  // ---------- owner switch support

  runningJobs(): Job[] { return [...this.live.values()].filter(j => j.state === 'running'); }
  pausedJobs(): Job[] { return [...this.live.values()].filter(j => j.state === 'paused'); }

  private async interrupt(reason: string, only?: (j: Job) => boolean) {
    const targets = this.runningJobs().filter(j => j.ac && (!only || only(j)));
    if (!targets.length) return;
    await Promise.all(targets.map(j => new Promise<void>(res => {
      const done = (x: Job) => { if (x.id === j.id) { this.off('settled', done); res(); } };
      this.on('settled', done);
      j.ac?.abort(reason);
    })));
  }
  /** Pause: stop running work now and keep its place. */
  pauseRunning(only?: (j: Job) => boolean) { return this.interrupt(PAUSE, only); }
  /** Stop: end running work now, nothing saved. */
  stopRunning(only?: (j: Job) => boolean) { return this.interrupt(STOP, only); }
  /** Stop also ends work that was paused earlier: nothing of it is kept. */
  stopPaused(only?: (j: Job) => boolean) {
    for (const j of this.pausedJobs()) if (!only || only(j)) { const wake = j.resume; this.finish(j, 'stopped', 'stopped by the owner'); wake?.(); }
  }
  /** Paused work goes back in line, ahead of everything else. */
  resumePaused() { for (const j of this.pausedJobs()) j.resume?.(); }

  /** The person adds something to an answer that is still being worked on. The model reads it at its next step; nothing is stopped. */
  remark(id: string, words: unknown, pictures?: unknown, aloud = false) {
    const j = this.live.get(id), no = (status: number, m: string) => Object.assign(new Error(m), { status });
    if (typeof words !== 'string' || !words.trim() || words.length > 20_000) throw no(400, 'Type what you want to add, up to 20,000 letters');
    if (!j || j.result || j.stopAsked) throw no(409, 'That answer is finished, so this was not added. Send it as a new question.');
    if (j.kind !== 'text' || j.helperOf || j.theirTools || j.userId !== 'owner') throw no(400, 'Nothing can be added to that');
    if ((j.remarks?.length ?? 0) >= 10) throw no(409, 'That is a lot at once. Wait until the model has read what you added.');
    // It is held to the same rules as any request.
    const look = this.d.content?.look({ ...j, messages: [{ role: 'user', content: words }] });
    if (look?.refuse) throw new RefusedError(look.refuse, refusalWords(look.refuse));
    if (look?.unclear && !this.d.content!.passed(look)) throw no(409, 'Atlas has to look at this one first. Send it as a new question when this answer is finished.');
    // Pictures that come with it: checked like any others, and only when the model at work can see them.
    const pics = takePictures(pictures);
    if (pics.length && !canSee(this.d.brain(j.brainId))) throw no(409, 'The model that is working on this cannot see pictures. Take the picture off, or send it with a new question to a model that can see.');
    if (pics.length && j.remarks?.includes(words.trim())) throw no(409, 'You added the same words a moment ago. Change them a little and send again.');
    (j.remarks ??= []).push(words.trim()); if (aloud) j.aloud = true;
    if (pics.length) { this.shown.wait(j.id, words.trim(), pics); j.heard = true; this.d.tools?.heard(j.id); }      // as with a picture that came with the question
    aiLog(j.id, 'the person added something', { letters: words.trim().length, ...(pics.length ? { pictures: pics.length } : {}) });
    this.save(j); this.emit('job', j);
    return { waiting: j.remarks.length };
  }

  /** Is this a request of its own that has not begun? Not a part of work that is running: a helper, or an answer that waits to go on. */
  onlyWaits(id: string): boolean { const j = this.live.get(id); return !!j && j.state === 'queued' && !j.helperOf; }
  /** Takes these requests out of the line. One that has begun meanwhile goes on. Returns how many went. */
  async clearWaiting(ids: string[]): Promise<number> {
    let n = 0;
    for (const id of new Set(ids)) if (this.onlyWaits(id) && await this.stopJob(id)) n++;
    return n;
  }
  /** Stop one job, running or waiting. Work that is held ends with dropHeld: its words are lost with it, so that needs the person's PIN (parts/tasks.ts). */
  async stopJob(id: string): Promise<boolean> {
    const j = this.live.get(id);
    if (!j) return false;
    j.stopAsked = true;
    aiLog(j.id, 'STOP WAS ASKED FOR', { whileIt: j.state === 'queued' ? 'waited' : j.state, afterMs: Date.now() - j.createdAt });
    if (j.state === 'running' && j.ac) { await this.interrupt(STOP, x => x.id === id); return true; }
    if (j.state === 'paused') {
      const wake = j.resume;
      this.finish(j, 'stopped', 'stopped by the owner');
      wake?.();
      return true;
    }
    if (this.d.governor.cancel(id, 'stopped')) return true;
    if (!j.result) this.finish(j, 'stopped', 'stopped by the owner');   // between tries: not in the queue, not running
    return true;
  }

  // ---------- views

  view(job: Job, withText = false): JobView {
    const { conduct, whole, most, goal, flowId, under, back, heldSince, putBack, ran, commandAt, messages, ac, resume, image, video, partial, sized, ask, convo, tried, after, touchedAny, changedAt, remarks, added, plan, byTrying, faults, unmade, pagesSeen, nudged, mayChange, changed, verdict, firstAnswer, room, check, checks, theirTools, handBack, chain, opened, squeeze, unclear, meter, waitLogged, cuts, wordless, effort, think, mayAsk: _asks, refusedAccess, opens, ...rest } = job;
    return { ...rest, partial: '', ...(withText ? { text: partial, ...(plan ? { plan } : {}) } : {}), seed: (image ?? video)?.seed, ...(video ? { seconds: Math.round(video.frames / video.fps * 10) / 10 } : {}), pace: meter?.view() } as JobView;
  }
  get(id: string): Job | undefined { return this.live.get(id) ?? this.held.get(id) ?? this.finished.find(j => j.id === id); }
  recent(): Job[] { return this.finished.slice(-30).reverse(); }
}
