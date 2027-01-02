import { PARTS } from './parts/index.ts';
import { BusyMeter } from './busy.ts';
import { aboutAtlas, steps } from './home/about.ts';
import { LOAN } from './split.ts';
import { keptScript } from './parts/screens.ts';
import { UNDO_LATER, type Job } from './jobs.ts';
import { reportOf } from './report.ts';
// The local web address the window and the browser talk to. This machine only (127.0.0.1),
// and every request needs the sign-in token.
import http from 'node:http';
import fs, { forMoment } from './rooms/fs.ts';
import path from 'node:path';
import os from 'node:os';
import { spawn } from './programs.ts';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Core } from './core.ts';
import { APP_NAME, APP_VERSION, buildId } from './app.ts';
import { computerWords } from './catalog.ts';
import { ollamaStoreModels } from './brains/registry.ts';
import { ollamaModelsDir } from './paths.ts';
import { readGguf } from './engines/gguf.ts';
import { ollamaList } from './brains/adapters.ts';
import { openAiListModels } from './brains/openaiStyle.ts';
import { log } from './log.ts';
import { DOOR_HELP } from './door.ts';
import { takePictures } from './shown.ts';
import { pageCommand, showCommand, startOutside } from './outside.ts';
import { workWords } from './told.ts';

export type Api = { port: number; url: string; close(): Promise<void> };

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };

// Settings of a brain that can be set from the screens. Anything that would start a different
// program, pass extra options to an engine, or send a secret somewhere is not on this list, and
// every value is checked for kind and range.
const MODEL_FILE = /\.(gguf|safetensors|sft|ckpt|bin|pth?)$/i;
function modelFile(v: unknown): string {
  if (typeof v !== 'string' || !v || v.length > 1024 || /[\0\r\n]/.test(v)) throw new HttpError(400, 'That is not a file path');
  // A network share or a device is not a model file: Windows would contact the share just to look.
  if (/^[\\/]{2}/.test(v) || !path.isAbsolute(v)) throw new HttpError(400, 'Choose a model file on this PC, with its full path');
  const store = ollamaModelsDir();
  const inOllama = !!store && path.resolve(v).toLowerCase().startsWith(path.join(store, 'blobs').toLowerCase() + path.sep);
  if (!MODEL_FILE.test(v) && !inOllama) throw new HttpError(400, 'That does not look like a model file (.gguf or .safetensors)');
  return v;
}
const int = (lo: number, hi: number) => (v: unknown) => { if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw new HttpError(400, `A whole number from ${lo} to ${hi} is needed`); return v; };
const num = (lo: number, hi: number) => (v: unknown) => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new HttpError(400, `A number from ${lo} to ${hi} is needed`); return v; };
const bool = (v: unknown) => { if (typeof v !== 'boolean') throw new HttpError(400, 'Yes or no is needed'); return v; };
const text = (max: number, pattern?: RegExp) => (v: unknown) => { if (typeof v !== 'string' || !v || v.length > max || (pattern && !pattern.test(v))) throw new HttpError(400, 'That value is not allowed'); return v; };
const CONFIG: Record<string, (v: unknown, kind: string) => unknown> = {
  modelPath: modelFile, mmprojPath: modelFile, diffusionModel: modelFile, highNoiseModel: modelFile, llm: modelFile, t5xxl: modelFile, vae: modelFile,
  // "model" is a file for a built-in picture brain and a model's name for a server.
  model: (v, kind) => (kind === 'builtin-image' ? modelFile(v) : text(200, /^[\w.:/@ +-]+$/)(v)),
  url: text(2000), source: text(300), sampler: text(40, /^[\w .+-]+$/), scheduler: text(40, /^[\w .+-]+$/),
  ctx: int(256, 1_048_576), numCtx: int(256, 1_048_576), answerRoom: int(256, 131_072), gpuLayers: int(0, 999), steps: int(1, 150), width: int(64, 4096), height: int(64, 4096), frames: int(5, 241), fps: int(1, 60),
  sizeBytes: int(0, Number.MAX_SAFE_INTEGER), vramEstimateMb: int(0, 1_048_576),
  cfg: num(0, 30), flowShift: num(0, 100), moeBoundary: num(0, 1), negative: text(2000),
  sigmas: v => { if (!Array.isArray(v) || v.length < 2 || v.length > 151) throw new HttpError(400, 'A list of numbers is needed'); return v.map(num(0, 1000)); },
  thinking: bool, think: bool, shareWithOthers: bool, tools: bool, offloadToCpu: bool, politeUnload: bool, canContinue: bool,
  keepAlive: v => { if (typeof v === 'number' ? !(v >= -1 && v <= 86_400) : typeof v !== 'string' || !/^-?\d+[smh]?$/.test(v)) throw new HttpError(400, 'That value is not allowed'); return v; },
};
function safeConfig(c: unknown, kind: string): Record<string, any> {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new HttpError(400, 'A brain needs its settings');
  const refused = Object.keys(c as object).filter(k => !CONFIG[k]);
  if (refused.length) throw new HttpError(400, `These settings cannot be set from here: ${refused.join(', ')}`);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(c as object)) { if (v === undefined || v === null) continue; out[k] = CONFIG[k](v, kind); }
  return out;
}

// Sent with every answer: nothing may be embedded elsewhere, guessed at, cached by a shared cache, or told to other sites.
const BASE_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), payment=()' };
// The owner's own page may ask the browser for the microphone, to talk to Atlas (parts/voice.ts). Nothing else may: no answer, no other page, and nothing shown in a frame.
const PAGE_HEADERS = { ...BASE_HEADERS, 'Permissions-Policy': BASE_HEADERS['Permissions-Policy'].replace('microphone=()', 'microphone=(self)') };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

class HttpError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

function same(a: string, b: string) {
  if (!a || !b) return false;          // nothing never matches nothing
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** How big a request may be that can carry pictures (see shown.ts). */
const WITH_PICTURES = 14_000_000;
async function readJson(req: http.IncomingMessage, most = 2_000_000): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > most) throw new HttpError(413, most > 2_000_000 ? 'That is too much at once. Take a picture off and send again.' : 'Too large'); chunks.push(c as Buffer); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'Not valid JSON'); }
}

const SIGN_IN_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const SIGN_IN = `<!doctype html><meta charset="utf-8"><title>${APP_NAME}</title>
<style>body{font:16px system-ui;background:#14161a;color:#e8e8ea;display:grid;place-items:center;height:100vh;margin:0}form{max-width:420px}input{width:100%;padding:10px;font:inherit;margin:12px 0;border-radius:6px;border:1px solid #444;background:#1e2127;color:inherit}button{padding:10px 18px;font:inherit;border-radius:6px;border:0;background:#4c8dff;color:#fff}</style>
<form method="get" action="/"><h2>${APP_NAME}</h2><p>This screen needs the sign-in token. The desktop app signs in by itself. To open it in a browser, choose "Open in browser" from the tray icon, or paste the token here.</p><input name="token" type="password" placeholder="Sign-in token" autofocus><button>Sign in</button></form>`;

export async function startApi(core: Core, port: number): Promise<Api> {
  const { jobs, governor, ownerSwitch, brains, store, safety, catalog, workspaces, connectors, people, tools } = core;
  const clients = new Set<http.ServerResponse>();
  let actualPort = 0;
  // A browser that has signed in holds a session of its own, not the sign-in key itself. Sessions
  // last 30 days, live in memory only, and all end when Atlas is closed or a new key is made.
  const sessions = new Map<string, number>();
  const sessionCookie = () => {
    const now = Date.now();
    for (const [k, until] of sessions) if (until < now) sessions.delete(k);
    const id = crypto.randomBytes(24).toString('base64url');
    sessions.set(id, now + 30 * 86_400_000);
    return `atlas=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`;
  };
  const sessionGood = (id: string) => { const until = sessions.get(id); return !!until && until > Date.now(); };
  /** The session or key a request comes with, as a question that can be asked again later: does it still work? */
  const session = (req: http.IncomingMessage) => {
    const cookie = /(?:^|;\s*)atlas=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
    return () => sessionGood(cookie) || same(bearer, core.token);
  };
  let closed = false;

  const send = (event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(msg);
  };

  /** A job as the screens see it, with the files its brain made for the owner. Files made for somebody else are theirs. */
  const seen = (j: Job, withText = false) => ({ ...jobs.view(j, withText), files: core.handed.list(j.id, 'owner'), ...(withText && j.workspaceId ? { changes: core.answers.changes(j.id, j.workspaceId), ...(j.result && !j.helperOf ? { report: reportOf(j, core.answers.review(j.id, j.workspaceId)) ?? undefined } : {}) } : {}) });
  const remembered = (id: string) => store.get<{ vram_mb: number }>('SELECT vram_mb FROM measured WHERE brain_id = ?', id)?.vram_mb;
  const state = () => {
    const g = governor.snapshot();
    const names = new Map(brains.list().map(b => [b.row.id, b.row.name]));
    const people = new Map(store.all<{ id: string; name: string }>('SELECT id, name FROM users').map(u => [u.id, u.name]));
    const person = (id: string) => people.get(id) ?? id;
    return {
      app: { name: APP_NAME, version: APP_VERSION, build, rig: core.rigName, listening: core.url },
      switch: { state: ownerSwitch.state, report: ownerSwitch.lastReport },
      gpu: g.gpu, loaded: g.loaded, events: g.events, heat: core.heat.view(), busy: busy.look(),
      queue: g.queue.map(q => ({ ...q, userName: person(q.userId), brainName: names.get(q.brainId) ?? (q.brainId === LOAN ? core.split.brain.row.name : '?'), kind: jobs.live.get(q.id)?.kind, waits: jobs.onlyWaits(q.id) })),
      jobs: [...jobs.live.values()].map(j => ({ ...seen(j), userName: person(j.userId) })),
      brains: brains.list().map(b => ({ ...brains.view(b, remembered(b.row.id)), ...(b.pool ? { hands: core.pool.handsOf(b) } : {}) })),
      settings: { idleUnloadMs: governor.opts.idleUnloadMs, marginMb: governor.opts.marginMb },
      safety: { pinSet: safety.pinSet(), reach: safety.reach(), ...safetyBrief() },
      auto: { text: core.mesh.can('owner'), image: core.mesh.can('owner', 'image') },
      approvals: tools.approvals(), toolsOn: tools.enabled(), guards: { lifted: core.guards.now() },
      parts: Object.fromEntries(core.installed.filter(p => p.state).map(p => { try { return [p.name, p.state!()]; } catch { return [p.name, null]; } })),
      downloads: catalog.downloads(), runMode: catalog.runMode(), setupDone: store.getSetting('setup.done', false) === true, othersAllowed: store.getSetting('others.allowed', true) === true, connectors: connectors.count(), door: (({ mode, open, link, problem, pcs, asking, encrypted }) => ({ mode, open, link, problem, pcs, asking, encrypted }))(core.door.status()), pool: core.pool.brief(), link: core.linking.brief(), asks: core.asks.brief(),
    };
  };

  const busy = new BusyMeter();
  const build = buildId();        // the code that is running: read once, because an update changes the folder and not this program
  // Push a fresh picture of the state at most a few times a second.
  let pending = false;
  const pushState = () => {
    if (pending || !clients.size) return;
    pending = true;
    setTimeout(() => { pending = false; if (!closed) send('state', state()); }, 150);
  };
  governor.on('change', pushState);
  ownerSwitch.on('change', pushState);
  jobs.on('job', pushState);
  catalog.on('change', pushState);
  connectors.on('change', pushState);
  // The verdict for the top bar. The full check is worked out at most twice a minute, and again after any change.
  let brief = { overall: 'good', attention: 0 }, briefAt = 0, briefing = false;
  const safetyBrief = () => {
    if (!briefing && Date.now() - briefAt > 30_000) {
      briefing = true;
      safety.view().then(v => { const n = v.checks.filter(c => c.state === 'attention').length; const was = brief.attention; brief = { overall: v.overall, attention: n }; briefAt = Date.now(); briefing = false; if (was !== n) pushState(); }, () => { briefing = false; briefAt = Date.now(); });
    }
    return brief;
  };
  people.on('change', pushState);
  core.door.on('change', pushState);
  core.pool.addListener('change', pushState);      // on() of the pool says whether it is turned on
  tools.on('change', pushState);
  core.guards.on('change', pushState);
  tools.on('used', (u: unknown) => send('tool', u));
  jobs.on('delta', (job, text) => send('delta', { jobId: job.id, text }));
  jobs.on('pace', job => send('pace', { jobId: job.id, thinking: job.thinking, ...job.meter!.view() }));
  jobs.on('heard', job => send('heard', { jobId: job.id }));
  jobs.on('reset', job => send('reset', { jobId: job.id }));
  jobs.on('finished', job => send('finished', seen(job, true)));

  /** Where a picture or a video is held. The id is letters, digits, _ and - only, so it cannot point anywhere else. */
  const pictureFile = (id: string) => {
    const at = (end: string) => path.join(core.paths.spaces, 'dashboard', 'pictures', id + end);
    const file = [jobs.get(id)?.pictureFile, at('.png'), at('.webm')].find(f => f && fs.existsSync(f));
    if (!file) throw new HttpError(404, 'That picture or video is no longer there. Pictures and videos are deleted after the time set in Settings.');
    return file;
  };
  const keptCopy = (id: string) => { const dir = keptDir(); const n = fs.existsSync(dir) ? fs.readdirSync(dir).find(f => KEPT.some(end => f.endsWith(` ${id.slice(0, 8)}${end}`))) : undefined; return n ? path.join(dir, n) : null; };
  const KEPT = ['.png', '.webm'];
  /** Where kept pictures and videos go: the owner's own Pictures folder. Atlas never deletes anything there. */
  const keptDir = () => process.env.ATLAS_PICTURES_DIR ?? path.join(os.homedir(), 'Pictures', 'Atlas');
  const routes: Record<string, (req: http.IncomingMessage, res: http.ServerResponse, url: URL, m: RegExpMatchArray) => Promise<unknown> | unknown> = {
    'GET /api/state': () => state(),
    'GET /api/engines': () => core.engineInfo(),
    'POST /api/switch': async req => {
      const { action } = await readJson(req);
      if (action === 'pause') return ownerSwitch.pause();
      if (action === 'drain') return { state: await ownerSwitch.drain() };
      if (action === 'stop') return ownerSwitch.stop();
      if (action === 'resume') return { state: await ownerSwitch.resume() };
      throw new HttpError(400, 'Unknown switch action');
    },
    'POST /api/brains': async req => {
      safety.needUnlocked(ticket(req));
      const b = await readJson(req);
      const config = safeConfig(b.config, String(b.kind));
      if (config.url !== undefined) await safety.allowUrl(config.url);
      // A text model is opened and read before it is accepted: a file that is not a model is refused here, not by an engine later.
      const model = config.modelPath; if (b.kind === 'builtin-text' && typeof model === 'string') forMoment(model, () => { if (fs.existsSync(model)) readGguf(model); }, false);
      return brains.view(brains.add({ name: b.name, kind: b.kind, config }));
    },
    'PATCH /api/brains/([\\w-]+)': async (req, _res, _u, m) => {
      safety.needUnlocked(ticket(req));
      const b = await readJson(req);
      const old = brains.get(m[1]);
      if (!old) throw new HttpError(404, 'That brain does not exist');
      const config = b.config ? safeConfig(b.config, old.row.kind) : undefined;
      if (config?.url !== undefined) await safety.allowUrl(config.url);
      if (config?.ctx !== undefined || config?.numCtx !== undefined) config.ctxAuto = false;       // the owner's own choice, kept from now on
      const now = brains.update(m[1], { name: b.name, config });
      if (config?.ctx !== undefined && config.ctx !== old.row.config.ctx) void governor.renew(m[1]).catch(() => { /* it is started anew later */ });
      return brains.view(now);
    },
    // Removed from the list first, so a job in flight cannot bring it back; then its engine is stopped.
    // Its files stay, unless the owner ticked that they go too. Only files Atlas downloaded itself and nothing else uses are ever deleted.
    'DELETE /api/brains/([\\w-]+)': async (req, _res, u, m) => {
      safety.needUnlocked(ticket(req));
      const files = u.searchParams.get('files') === 'delete' ? catalog.ownFiles(m[1]) : [], removed = brains.remove(m[1]);
      core.parts.together?.drop(m[1]); await governor.unload(m[1], 'this brain was removed');
      return { removed, ...await catalog.brainGone(files) };
    },
    'GET /api/brains/([\\w-]+)/files': (_req, _res, _u, m) => ({ bytes: catalog.ownFiles(m[1]).reduce((n, f) => n + fs.statSync(f).size, 0) }),
    'POST /api/brains/([\\w-]+)/unload': async (req, _res, _u, m) => { if (core.parts.together?.has(m[1])) { safety.needUnlocked(ticket(req)); core.parts.together.drop(m[1]); } return { unloaded: await governor.unload(m[1], 'asked by the owner') }; },
    'GET /api/discover/ollama-store': () => ollamaStoreModels(),
    // What a model file is, read from the file itself by Atlas's own reader.
    'GET /api/model-info': (_req, _res, url) => { const p = modelFile(url.searchParams.get('path')); return forMoment(p, () => { if (!fs.existsSync(p)) throw new HttpError(404, 'That file was not found'); return readGguf(p); }, false); },
    'GET /api/discover/ollama': (_req, _res, url) => reach(async () => { const u = url.searchParams.get('url') ?? 'http://127.0.0.1:11434'; await safety.allowUrl(u); return ollamaList(u); }),
    'GET /api/discover/openai': (_req, _res, url) => reach(async () => { const u = url.searchParams.get('url') ?? ''; await safety.allowUrl(u); return openAiListModels(u); }),
    'POST /api/chat': async req => {
      const b = await readJson(req, WITH_PICTURES);
      if (!Array.isArray(b.messages) || !b.messages.length) throw new HttpError(400, 'Nothing to answer');
      { const br = brains.get(String(b.brainId)); if (br) await safety.allowPerson(b.userId, br); }
      // Spoken in a live conversation in the Workspace or on Try it: by the owner at this PC, and answered aloud.
      const mine = (b.userId ?? 'owner') === 'owner', trying = (b.space ?? 'dashboard') === 'dashboard', aloud = b.live === true ? trying ? core.parts.home?.tryAloud : core.parts.home?.workAloud : null; if (aloud) { if (!mine || !(trying || b.space === 'workspace')) throw new HttpError(400, 'That is only for the Workspace and for Try it.'); aloud.may(); }
      const messages = b.messages.map((m: any) => ({ role: ['system', 'user', 'assistant'].includes(m.role) ? m.role : 'user', content: String(m.content ?? ''), ...(m.role === 'user' && m.images !== undefined ? { images: takePictures(m.images) } : {}), ...(m.role === 'user' && m.theirs === true ? { theirs: true } : {}), ...(m.role === 'assistant' && typeof m.job === 'string' && /^[\w-]{1,64}$/.test(m.job) ? { read: m.job } : {}) }));
      // A brain that may use tools is told where it is and what is expected of it, unless the caller wrote its own instructions.
      if (b.tools && !messages.some((m: any) => m.role === 'system')) messages.unshift(workWords(core, { workspaceId: b.workspaceId, userId: b.userId, space: b.space, messages }));
      // Asked about Atlas itself, the model is told how things are done here. Of the Workspace it knows that already.
      const asks = messages.findLast((m: any) => m.role === 'user')?.content ?? '', add = (aloud?.words ?? '') + (mine && trying ? (aloud ? aboutAtlas(asks, true) : steps(asks) && aboutAtlas(asks, true)) : '');
      if (add) { const first = messages.find((m: any) => m.role === 'system'); if (first) first.content += add; else messages.unshift({ role: 'system', own: true, content: add.trim() }); }
      const submit = () => jobs.submitText({ brainId: String(b.brainId), messages, maxTokens: b.maxTokens, temperature: b.temperature, userId: b.userId, space: b.space, priority: b.priority, tools: b.tools, workspaceId: b.workspaceId, check: b.check === true, after: b.after, ...(b.heard === true ? { heard: 'earlier' as const } : {}), ...(mine && (aloud || b.mayAsk === true) && (trying || b.space === 'workspace') ? { mayAsk: true, needsTools: b.needsTools === true } : {}), ...(aloud ? { aloud: true, ...(aloud.maxTokens ? { maxTokens: aloud.maxTokens, think: false, loaded: true } : {}) } : {}) });
      if (aloud) { const { job, turn } = await aloud.lives.run(submit); return { ...jobs.view(job), turn }; }
      return jobs.view(submit());
    },
    'POST /api/picture': async req => {
      const b = await readJson(req);
      if (!b.prompt) throw new HttpError(400, 'Describe the picture');
      { const br = brains.get(String(b.brainId)); if (br) await safety.allowPerson(b.userId, br); }
      return jobs.view(jobs.submitImage({ brainId: String(b.brainId), prompt: String(b.prompt), negative: b.negative, width: b.width, height: b.height, steps: b.steps, cfg: b.cfg, seed: b.seed, userId: b.userId, space: b.space, priority: b.priority }));
    },
    // Making a video. It is made on this PC only, and for the owner only (see people.ts).
    'POST /api/video': async req => {
      const b = await readJson(req);
      if (typeof b.prompt !== 'string' || !b.prompt.trim()) throw new HttpError(400, 'Describe the video');
      { const br = brains.get(String(b.brainId)); if (br) await safety.allowPerson(b.userId, br); }
      return jobs.view(jobs.submitVideo({ brainId: String(b.brainId), prompt: b.prompt, negative: b.negative, width: b.width, height: b.height, seconds: b.seconds, steps: b.steps, cfg: b.cfg, seed: b.seed, userId: b.userId, space: b.space, priority: b.priority }));
    },
    // Keeping a picture or a video: a copy goes into the owner's own Pictures folder, where Atlas never deletes anything.
    'POST /api/pictures/([\\w-]+)/keep': (_req, _res, _u, m) => {
      const file = pictureFile(m[1]); const dir = keptDir();
      fs.mkdirSync(dir, { recursive: true });
      const have = keptCopy(m[1]);
      if (have) return { path: have, folder: dir, already: true };
      const d = new Date(fs.statSync(file).mtimeMs); const two = (n: number) => String(n).padStart(2, '0');
      const to = path.join(dir, `Atlas ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())} ${m[1].slice(0, 8)}${path.extname(file)}`);
      fs.copyFileSync(file, to, fs.constants.COPYFILE_EXCL);
      return { path: to, folder: dir, already: false };
    },
    // Shows the picture in the computer's own file window: the kept copy if there is one, otherwise where Atlas holds it.
    'POST /api/pictures/([\\w-]+)/show': (_req, _res, _u, m) => {
      const kept = keptCopy(m[1]);
      const target = kept ?? pictureFile(m[1]);       // a kept copy can still be shown after Atlas deleted its own
      if (!process.env.ATLAS_NO_OPEN) {
        // A fixed program of the system with one path Atlas worked out itself; nothing typed by anyone is passed on.
        const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', ['/select,', target]] : process.platform === 'darwin' ? ['open', ['-R', target]] : ['xdg-open', [path.dirname(target)]];
        try { const c = spawn(cmd as string, args as string[], { detached: true, stdio: 'ignore', windowsHide: false }); c.on('error', () => {}); c.unref(); } catch { /* the path is still told below */ }
      }
      return { path: target, kept: !!kept };
    },
    // Whether a picture is still there and whether the owner kept a copy: for the screens, which never guess.
    'GET /api/pictures/([\\w-]+)/where': (_req, _res, _u, m) => {
      const kept = keptCopy(m[1]); let here = true; try { pictureFile(m[1]); } catch { here = false; }
      return { here, kept: !!kept, path: kept ?? null };
    },
    'GET /api/jobs/([\\w-]+)': (_req, _res, _u, m) => { const j = jobs.get(m[1]); if (!j) throw new HttpError(404, 'No such job'); return seen(j, true); },
    'POST /api/jobs/([\\w-]+)/remark': async (req, _res, _u, m) => { const b = await readJson(req, WITH_PICTURES); if (b.live === true) core.parts.home?.workAloud.may(); return jobs.remark(m[1], b.text, b.images, b.live === true); },
    // Only what the owner saw in the line when they were asked: what came in since then stays.
    'POST /api/queue/clear': async req => {
      const b = await readJson(req);
      if (!Array.isArray(b?.ids) || b.ids.length > 10_000 || !b.ids.every((x: unknown) => typeof x === 'string')) throw new HttpError(400, 'Say what to change');
      return { removed: await jobs.clearWaiting(b.ids) };
    },
    'POST /api/jobs/([\\w-]+)/stop': async (_req, _res, _u, m) => ({ stopped: await jobs.stopJob(m[1]) }),
    // A player asks for a video in pieces, so that it can jump to any moment.
    'GET /api/videos/([\\w-]+)\\.webm': (req, res, u, m) => {
      const file = pictureFile(m[1]); if (path.extname(file) !== '.webm') throw new HttpError(404, 'That is not a video');
      const size = fs.statSync(file).size, r = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
      let from = 0, to = size - 1;
      if (r && (r[1] || r[2])) { if (r[1]) { from = Number(r[1]); if (r[2]) to = Math.min(to, Number(r[2])); } else from = Math.max(0, size - Number(r[2])); }
      const head = { ...BASE_HEADERS, 'Content-Type': 'video/webm', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
      if (from > to) { res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` }); res.end(); return undefined; }
      res.writeHead(r ? 206 : 200, { ...head, 'Content-Length': to - from + 1, ...(r ? { 'Content-Range': `bytes ${from}-${to}/${size}` } : {}),
        ...(u.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="Atlas video ${m[1].slice(0, 8)}.webm"` } : {}) });
      fs.createReadStream(file, { start: from, end: to }).on('error', () => res.destroy()).pipe(res);
      return undefined;
    },
    'GET /api/pictures/([\\w-]+)\\.png': (_req, res, u, m) => {
      const file = pictureFile(m[1]); if (path.extname(file) !== '.png') throw new HttpError(404, 'That is not a picture');
      // download=1: the browser or the window offers to save it, under a readable name.
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'image/png', 'Cache-Control': 'no-store', ...(u.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="Atlas picture ${m[1].slice(0, 8)}.png"` } : {}) });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
      return undefined;
    },
    'GET /api/activity': (_req, _res, url) => {
      const ask = url.searchParams, limit = Math.min(500, Math.max(1, Math.floor(Number(ask.get('limit') ?? 100)) || 100));
      const from = 'FROM usage u LEFT JOIN users p ON p.id = u.user_id', where: string[] = [], given: (string | number)[] = [];
      if (['ok', 'failed', 'stopped'].includes(ask.get('result') ?? '')) { where.push('u.result = ?'); given.push(ask.get('result')!); }
      if (ask.get('user')) { where.push('u.user_id = ?'); given.push(ask.get('user')!.slice(0, 200)); }
      // Every word has to stand somewhere in the row, as the screen shows it.
      for (const w of (ask.get('find') ?? '').split(/\s+/).filter(Boolean).slice(0, 8)) {
        where.push(`(u.brain_name || ' ' || COALESCE(p.name, u.user_id) || ' ' || u.detail || ' ' || u.rig || ' ' || u.space || ' ' || CASE u.kind WHEN 'image' THEN 'picture' WHEN 'video' THEN 'video' ELSE 'answer' END
          || ' ' || CASE u.result WHEN 'ok' THEN 'done' ELSE u.result END) LIKE ? ESCAPE '\\'`); given.push(`%${w.slice(0, 100).replace(/[\\%_]/g, String.raw`\$&`)}%`);
      }
      const all = where.length ? `WHERE ${where.join(' AND ')}` : '';
      // before: the last row the screen has, as its time and its name, so that rows that came in meanwhile move nothing.
      const last = /^(\d{1,16}):(.{1,200})$/.exec(ask.get('before') ?? '');
      const older = last ? `${all ? `${all} AND` : 'WHERE'} (u.at < ? OR (u.at = ? AND u.job_id < ?))` : all;
      const rows = store.all(`SELECT u.job_id AS jobId, u.at, COALESCE(p.name, u.user_id) AS who, u.space, u.kind, u.brain_name AS brain, u.rig, u.place,
        u.tokens_in AS tokensIn, u.tokens_out AS tokensOut, u.pictures, u.wait_ms AS waitMs, u.run_ms AS runMs, u.result, u.detail, u.pauses, u.cost
        ${from} ${older} ORDER BY u.at DESC, u.job_id DESC LIMIT ?`, ...given, ...(last ? [Number(last[1]), Number(last[1]), last[2]] : []), limit);
      if (ask.get('counts') !== '1') return rows;
      // How many there are of each day, also of those that are not in this answer, and whose work there is at all.
      const days = store.all<{ day: string; jobs: number }>(`SELECT strftime('%Y-%m-%d', u.at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS jobs ${from} ${all} GROUP BY day`, ...given);
      return { rows, total: days.reduce((n, d) => n + d.jobs, 0), days: Object.fromEntries(days.map(d => [d.day, d.jobs])),
        people: store.all(`SELECT DISTINCT u.user_id AS id, COALESCE(p.name, u.user_id) AS name ${from} ORDER BY name`) };
    },
    'GET /api/usage': (_req, _res, url) => {
      const by = ({ user: 'COALESCE(p.name, u.user_id)', brain: 'u.brain_name', rig: 'u.rig' } as Record<string, string>)[url.searchParams.get('by') ?? 'user'];
      if (!by) throw new HttpError(400, 'Group by user, brain or rig');
      const days = Math.min(366, Math.max(1, Math.floor(Number(url.searchParams.get('days') ?? 7)) || 7));
      const fmt = days <= 2 ? '%Y-%m-%d %H:00' : '%Y-%m-%d';
      // By day: whole calendar days, today included, so "7 days" is seven bars. By hour: the last 24 or 48 hours.
      const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
      const since = days <= 2 ? Date.now() - days * 86_400_000 : midnight.getTime() - (days - 1) * 86_400_000;
      const rows = store.all(`SELECT strftime('${fmt}', u.at / 1000, 'unixepoch', 'localtime') AS bucket, ${by} AS key, COUNT(*) AS jobs,
        SUM(u.tokens_in) AS tokensIn, SUM(u.tokens_out) AS tokensOut, SUM(u.pictures) AS pictures, SUM(u.run_ms) AS runMs, SUM(u.wait_ms) AS waitMs,
        SUM(u.result = 'failed') AS failed, SUM(u.result = 'stopped') AS stopped, SUM(u.result = 'failed') AS notOk FROM usage u LEFT JOIN users p ON p.id = u.user_id WHERE u.at >= ? GROUP BY bucket, key ORDER BY bucket`, since);
      const totals = store.all(`SELECT ${by} AS key, COUNT(*) AS jobs, SUM(u.tokens_in) AS tokensIn, SUM(u.tokens_out) AS tokensOut, SUM(u.pictures) AS pictures,
        SUM(u.run_ms) AS runMs, SUM(u.wait_ms) AS waitMs, SUM(u.result = 'failed') AS failed, SUM(u.result = 'stopped') AS stopped, SUM(u.result = 'failed') AS notOk FROM usage u LEFT JOIN users p ON p.id = u.user_id WHERE u.at >= ? GROUP BY key ORDER BY jobs DESC`, since);
      return { by: url.searchParams.get('by') ?? 'user', days, unit: days <= 2 ? 'hour' : 'day', rows, totals };
    },
    'GET /api/changes': () => store.all('SELECT id, at, who, what, before, after FROM change_log ORDER BY id DESC LIMIT 200'),
    'POST /api/settings': async req => {
      safety.needUnlocked(ticket(req));
      const b = await readJson(req);
      if (typeof b.idleUnloadMs === 'number' && b.idleUnloadMs >= 0 && b.idleUnloadMs <= 7 * 86_400_000) { store.setSetting('governor.idleUnloadMs', b.idleUnloadMs); governor.opts.idleUnloadMs = b.idleUnloadMs; }
      if (b.runMode !== undefined) catalog.setRunMode(b.runMode);
      if (b.othersAllowed !== undefined) store.setSetting('others.allowed', bool(b.othersAllowed));
      if (typeof b.marginMb === 'number' && b.marginMb >= 0 && b.marginMb <= 65536) { store.setSetting('governor.marginMb', b.marginMb); governor.opts.marginMb = b.marginMb; }
      pushState();
      return { idleUnloadMs: governor.opts.idleUnloadMs, marginMb: governor.opts.marginMb, runMode: catalog.runMode(), othersAllowed: store.getSetting('others.allowed', true) === true };
    },
  };
  // ---------- the model catalogue
  Object.assign(routes, {
    'GET /api/hardware': () => catalog.hardware(),
    'GET /api/catalog': () => catalog.list(),
    'POST /api/catalog/refresh': () => catalog.refresh(),
    'POST /api/catalog/download': async (req: http.IncomingMessage) => { safety.needUnlocked(req.headers['x-atlas-unlock'] as string | undefined); const b = await readJson(req); return catalog.start(b.id, b.file); },
    'POST /api/catalog/clear': async (req: http.IncomingMessage) => ({ cleared: catalog.clear((await readJson(req)).key) }),
    'POST /api/catalog/discard': async (req: http.IncomingMessage) => { safety.needUnlocked(req.headers['x-atlas-unlock'] as string | undefined); return catalog.discard((await readJson(req)).key); },
    'POST /api/catalog/cancel': async (req: http.IncomingMessage) => ({ cancelled: catalog.cancel((await readJson(req)).key) }),
  });
  // ---------- workspaces: folders the owner chose, their files, and their version history
  const W = '/api/workspaces/([0-9a-f]{12})';
  type Rq = http.IncomingMessage;
  const pin = (req: Rq) => safety.needUnlocked(req.headers['x-atlas-unlock'] as string | undefined);
  Object.assign(routes, {
    'GET /api/workspaces': async () => ({ workspaces: workspaces.list(), git: await workspaces.gitInfo() }),
    'POST /api/workspaces': async (req: Rq) => { pin(req); const b = await readJson(req); return workspaces.add(b.path, b.write === true, b.name); },
    'GET /api/folders': (req: Rq, _r: unknown, u: URL) => { pin(req); return workspaces.browse(u.searchParams.get('path'), u.searchParams.get('models') === '1'); },
    'POST /api/folders': async (req: Rq) => { pin(req); const b = await readJson(req); return workspaces.newFolder(b.path, b.name); },
    'POST /api/workspaces/clone': async (req: Rq) => { pin(req); const b = await readJson(req); return workspaces.clone(b.url, b.into, b.name); },
    [`PATCH ${W}`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); { const b = await readJson(req), w = workspaces.update(m[1], b); if (b.free === true) core.parts.terminal?.allow(w.id); return w; } },
    [`DELETE ${W}`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); workspaces.remove(m[1]); return { ok: true }; },
    [`GET ${W}/tree`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => workspaces.tree(m[1], u.searchParams.get('path') ?? ''),
    [`GET ${W}/file`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => workspaces.read(m[1], u.searchParams.get('path')),
    [`GET ${W}/raw`]: (_q: Rq, res: http.ServerResponse, u: URL, m: RegExpMatchArray) => {
      const f = workspaces.raw(m[1], u.searchParams.get('path'));
      // Sent as a picture only, and fenced in: a picture file that carries a script cannot run it against Atlas.
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': f.type, 'Content-Length': f.size, 'Cache-Control': 'no-store', 'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", 'Content-Disposition': 'inline' });
      fs.createReadStream(f.file).on('error', () => res.destroy()).pipe(res);
    },
    [`GET ${W}/search`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => workspaces.search(m[1], u.searchParams.get('q'), { matchCase: u.searchParams.get('case') === '1' }),
    [`GET ${W}/kept`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.kept(m[1]),
    // One kept copy, to look at before it is put back. null: a folder, not text, or very large.
    [`GET ${W}/kept/text`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => { workspaces.get(m[1]); return { text: workspaces.keptText(m[1], u.searchParams.get('kept') ?? '', 2_000_000) }; },
    [`POST ${W}/file`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.write(m[1], b.path, b.text, { expectChangedAt: b.expectChangedAt, create: b.create === true }); },
    [`POST ${W}/folder`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.makeFolder(m[1], b.path, b.other === true); },
    [`POST ${W}/move`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.move(m[1], b.from, b.into); },
    [`POST ${W}/copy`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.copy(m[1], b.from, b.into); },
    // A file from outside comes in two steps: the question, with the PIN, gives an address that takes this one file.
    [`POST ${W}/add`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.addBegin(m[1], b.path, b.bytes); },
    [`POST ${W}/add/([\\w-]+)`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.addFile(m[1], m[2], req),
    // What was typed and not saved yet. Taking it away needs no PIN: it is only Atlas's own copy, and the person was asked before.
    [`GET ${W}/draft`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => ({ draft: workspaces.draft(m[1], u.searchParams.get('path')) }),
    [`POST ${W}/draft`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req, 5_000_000); return workspaces.keepDraft(m[1], b.path, b.text, b.changedAt); },
    [`POST ${W}/draft/drop`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.dropDraft(m[1], (await readJson(req)).path),
    [`POST ${W}/rename`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.rename(m[1], b.from, b.to); },
    [`POST ${W}/delete`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return workspaces.delete(m[1], (await readJson(req)).path); },
    [`POST ${W}/undo-answer`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const id = String((await readJson(req)).answer); if (jobs.worksIn(m[1])) throw new HttpError(409, UNDO_LATER); const r = core.answers.undo(id, m[1]); core.parts.solutions?.forget(id); return r; },
    [`POST ${W}/restore`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return workspaces.restore(m[1], (await readJson(req)).kept); },
    // The computer's own windows: the file manager at a file or at the workspace folder itself, and the browser for a web page. opened: false when none could be opened.
    [`POST ${W}/show`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const t = workspaces.toShow(m[1], (await readJson(req)).path); return { path: t.path, opened: await startOutside(showCommand(t.path, t.folder)) }; },
    [`POST ${W}/open`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const page = workspaces.toOpen(m[1], (await readJson(req)).path); return { path: page, opened: await startOutside(pageCommand(page)) }; },
    [`GET ${W}/git`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.gitStatus(m[1]),
    [`GET ${W}/git/diff`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => workspaces.gitDiff(m[1], u.searchParams.get('path'), u.searchParams.get('staged') === '1'),
    [`GET ${W}/git/log`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.gitLog(m[1]),
    [`GET ${W}/git/version`]: (_q: Rq, _r: unknown, u: URL, m: RegExpMatchArray) => workspaces.gitVersion(m[1], u.searchParams.get('version')),
    [`GET ${W}/git/branches`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => workspaces.gitBranches(m[1]),
    [`POST ${W}/git`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.gitDo(m[1], b); },
    // Where Send goes: { url } as https, ssh, git or user@host:path. Atlas remembers it (see workspace.ts).
    [`POST ${W}/remote`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return workspaces.gitSetAddress(m[1], b?.url); },
  });
  // ---------- connectors: links to other services and tools
  const C = '/api/connectors/([\\w-]{1,60})';
  Object.assign(routes, {
    'GET /api/connectors': () => connectors.list(),
    'POST /api/connectors': async (req: Rq) => { pin(req); return connectors.add(await readJson(req), url => safety.allowUrl(url)); },
    [`PATCH ${C}`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return connectors.update(m[1], await readJson(req)); },
    [`DELETE ${C}`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); await connectors.remove(m[1]); return { ok: true }; },
    [`POST ${C}/sign-in`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return connectors.signIn(m[1], await readJson(req), url => safety.allowUrl(url)); },
    [`POST ${C}/sign-in/cancel`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => connectors.cancelSignIn(m[1]),
    [`POST ${C}/sign-out`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return connectors.signOut(m[1]); },
    [`POST ${C}/check`]: (_q: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => connectors.check(m[1]),
    [`POST ${C}/call`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); return connectors.call(m[1], b.tool, b.args); },
  });
  // ---------- first-time setup: where the owner stands, step by step
  Object.assign(routes, {
    'GET /api/setup': async () => {
      const c = await catalog.list();
      const seen = store.getSetting<string[]>('setup.seen', []);
      const good = [...(c.recommended.chat ?? []), ...(c.recommended.fast ?? [])].map(id => c.models.find(m => m.id === id)!).filter(Boolean);
      const first = good.find(m => m.fit === 'great') ?? (c.hardware.gpu.found ? undefined : good[0]) ?? c.models.find(m => m.kind === 'text' && m.usable && !m.abliterated);
      const v = first?.variants.find(x => x.file === first.best);
      const hw = c.hardware;
      const have = brains.list();
      return {
        done: store.getSetting('setup.done', false) === true,
        steps: [
          { id: 'welcome', title: 'Welcome', done: seen.includes('welcome'), optional: false },
          { id: 'computer', title: 'Your computer', done: seen.includes('computer'), optional: false, hardware: hw,
            words: computerWords(hw) },
          { id: 'brain', title: 'Your first brain', done: have.length > 0, optional: false, brains: have.length, canFetch: c.canFetch, runMode: c.runMode, have: have.filter(b => b.caps.text && !b.pool).map(b => b.row.name),
            suggestion: first && v ? { id: first.id, file: v.file, name: first.name, downloadBytes: v.downloadBytes, words: v.words, installed: v.installed } : null },
          { id: 'safety', title: 'Safety', done: seen.includes('safety'), optional: false, reach: safety.reach(), pinSet: safety.pinSet() },
          { id: 'pictures', title: 'Making pictures', done: have.some(b => b.row.kind === 'builtin-image') || seen.includes('pictures'), optional: true, have: have.filter(b => b.caps.image && !b.pool).map(b => b.row.name),
            suggestion: (() => { const m = c.models.find(x => x.kind === 'picture' && x.usable); const pv = m?.variants.find(x => x.file === m.best); return m && pv ? { id: m.id, file: pv.file, name: m.name, downloadBytes: pv.downloadBytes, words: pv.words, installed: pv.installed } : null; })() },
          { id: 'workspace', title: 'A folder to work in', done: workspaces.list().length > 0 || seen.includes('workspace'), optional: true },
          { id: 'connectors', title: 'Connect other services', done: connectors.count() > 0 || seen.includes('connectors'), optional: true },
          { id: 'finish', title: 'Ready', done: store.getSetting('setup.done', false) === true, optional: false },
        ],
      };
    },
    'POST /api/setup': async (req: Rq) => {
      const b = await readJson(req);
      if (b.seen !== undefined) {
        if (typeof b.seen !== 'string' || !/^[a-z]{2,20}$/.test(b.seen)) throw new HttpError(400, 'Unknown step');
        const seen = store.getSetting<string[]>('setup.seen', []);
        if (!seen.includes(b.seen) && seen.length < 30) store.setSetting('setup.seen', [...seen, b.seen]);
      }
      if (b.done !== undefined) { if (typeof b.done !== 'boolean') throw new HttpError(400, 'Yes or no is needed'); store.setSetting('setup.done', b.done); if (!b.done) store.setSetting('setup.seen', []); }
      pushState();
      return { done: store.getSetting('setup.done', false) === true };
    },
  });
  // ---------- safeguards the owner may lift. Putting one back never needs the PIN.
  Object.assign(routes, {
    'GET /api/guards': () => core.guards.view(),
    'POST /api/guards': async (req: Rq) => { const b = await readJson(req); if (b?.lift !== false) pin(req); return core.guards.set(b); },
  });
  // ---------- what this PC refuses to make. A stricter choice never needs the PIN.
  Object.assign(routes, {
    'GET /api/content': () => core.content.view(),
    'POST /api/content': async (req: Rq) => { const b = await readJson(req); if (!core.content.stricter(b)) pin(req); return core.content.set(b); },
  });
  // ---------- safety
  const ticket = (req: http.IncomingMessage) => { const t = req.headers['x-atlas-unlock']; return typeof t === 'string' ? t : undefined; };
  /** Every signed-in browser is signed out, and every open stream of updates is ended. */
  const signEveryoneOut = () => { sessions.clear(); for (const c of clients) c.end(); clients.clear(); };
  Object.assign(routes, {
    'GET /api/safety': (req: http.IncomingMessage) => safety.view(ticket(req)),
    'POST /api/safety': async (req: http.IncomingMessage) => {
      safety.needUnlocked(ticket(req));
      safety.set(await readJson(req));
      // A tighter choice also ends work that is being sent somewhere no longer allowed.
      for (const j of jobs.live.values()) {
        const b = brains.get(j.awayId ?? j.brainId);      // a job the pool sent to another PC counts as being there
        if (j.state === 'running' && b && !b.managed) await safety.allowBrain(b).catch(() => jobs.stopJob(j.id));
      }
      pushState();
      return safety.view(ticket(req));
    },
    'POST /api/safety/unlock': async (req: http.IncomingMessage) => safety.unlock((await readJson(req)).pin),
    'POST /api/safety/lock': () => { safety.lock(); pushState(); return { locked: true }; },
    'POST /api/safety/pin': async (req: http.IncomingMessage) => {
      const b = await readJson(req);
      if (b.remove === true) { safety.removePin(b.current); pushState(); return { pinSet: false }; }
      const t = safety.setPin(b.pin, b.current);
      pushState();
      return { pinSet: true, ...t };
    },
    'POST /api/safety/check-engines': () => safety.engineCheck(),
    'POST /api/safety/delete-pictures': (req: http.IncomingMessage) => { safety.needUnlocked(ticket(req)); return { deleted: safety.deletePictures() }; },
    'POST /api/safety/delete-records': async (req: http.IncomingMessage) => { safety.needUnlocked(ticket(req)); return { deleted: safety.deleteRecords((await readJson(req))?.which ?? 'all') }; },
    // A new key: every browser is signed out and every open stream ended; this screen is signed in again at once.
    'POST /api/safety/new-key': (req: http.IncomingMessage, res: http.ServerResponse) => {
      safety.needUnlocked(ticket(req));
      safety.newKey();
      signEveryoneOut();
      res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Set-Cookie': sessionCookie() });
      res.end(JSON.stringify({ done: true }));
      return undefined;
    },
    'POST /api/safety/browser-code': () => ({ code: safety.browserCode() }),
  });
  // Looking for a server that is not there should read as plain words, not a programmer's error.
  const reach = async <T>(fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) {
      const m = (e as Error).message;
      if (typeof (e as any).status === 'number') throw e;
      throw new HttpError(400, /had a problem/.test(m) ? m : 'Nothing answered at that address. Check the address, and that the server is running.');
    }
  };
  // ---------- people and groups
  const P = '/api/people/(owner|p-[0-9a-f]{12})';
  Object.assign(routes, {
    'GET /api/people': () => ({ people: people.list(), groups: people.groups(), invites: people.invites(), othersAllowed: store.getSetting('others.allowed', true) === true }),
    'GET /api/door': () => ({ ...core.door.status(), help: DOOR_HELP }),
    'POST /api/door': async (req: Rq) => { pin(req); const b = await readJson(req); const r = await core.door.set(b); store.logChange('owner', b.encrypt !== undefined && b.mode === undefined ? `Encryption for people in a browser was turned ${r.encrypt ? 'on' : 'off'}` : r.mode === 'off' ? 'Connecting for other people was turned off' : `Connecting for other people was turned on (${r.mode === 'tailscale' ? 'Tailscale' : 'at home, or through a VPN'})`, null, null); return r; },
    // The pool: other PCs this one shares work with. Their keys never leave the core.
    'GET /api/pool': () => core.pool.view(),
    'POST /api/pool': async (req: Rq) => { pin(req); return core.pool.set(await readJson(req)); },
    'POST /api/pool/peers': async (req: Rq) => { pin(req); return core.pool.add(await readJson(req)); },
    'DELETE /api/pool/peers/([0-9a-f]{8})': async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); await core.pool.remove(m[1]); return { ok: true }; },
    'PATCH /api/pool/peers/([0-9a-f]{8})': async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return core.pool.update(m[1], await readJson(req)); },
    // Checking contacts the other PC, so it is guarded like the changes are.
    'POST /api/pool/peers/([0-9a-f]{8})/check': (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return core.pool.check(m[1]); },
    'POST /api/people/invite': async (req: Rq) => { pin(req); return people.invite(await readJson(req)); },
    'DELETE /api/people/invites/([0-9a-f]{12})': (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); people.cancelInvite(m[1]); return { ok: true }; },
    [`PATCH ${P}`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return people.update(m[1], await readJson(req)); },
    [`DELETE ${P}`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); people.remove(m[1]); return { ok: true }; },
    [`POST ${P}/key`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return { key: people.newKey(m[1], (await readJson(req)).label) }; },
    [`POST ${P}/sign-out`]: (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); people.revokeKeys(m[1]); return { ok: true }; },
    [`POST ${P}/link`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); people.link(m[1], b.kind, b.handle); return { ok: true }; },
    [`POST ${P}/unlink`]: async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); const b = await readJson(req); people.unlink(String(b.kind), String(b.handle)); return { ok: true }; },
    'POST /api/groups': async (req: Rq) => { pin(req); return people.addGroup(await readJson(req)); },
    'PATCH /api/groups/([\\w-]{1,20})': async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); return people.updateGroup(m[1], await readJson(req)); },
    'DELETE /api/groups/([\\w-]{1,20})': (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); people.removeGroup(m[1]); return { ok: true }; },
  });
  // ---------- tools a brain may use, and the owner's say over them
  Object.assign(routes, {
    'GET /api/tools': () => ({ ...tools.list(), recent: tools.recent(30) }),
    'POST /api/tools/settings': async (req: Rq) => { pin(req); tools.setEnabled((await readJson(req)).enabled); return { enabled: tools.enabled() }; },
    'POST /api/tools/([a-z][a-z0-9_]{1,47})/policy': async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); tools.setPolicy(m[1], (await readJson(req)).policy); return { ok: true }; },
    'DELETE /api/tools/trusted/([0-9a-f]{12})': (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { pin(req); tools.untrust(m[1]); return tools.list(); },
    'POST /api/approvals/([0-9a-f]{16})': async (req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { 
      const b = await readJson(req), waiting = tools.approvals().find(a => a.id === m[1]);
      if (b.always === true || b.trust === true || (b.allow === true && ((waiting && waiting.risk !== 'look') || b.scope !== undefined))) pin(req);
      if (!tools.answer(m[1], b.allow === true, b.always === true, b.trust === true, b.job === true, { scope: b.scope })) throw new HttpError(404, 'That question is no longer waiting');
      return { ok: true };
    },
    // Taking back what was allowed for this session. That never needs the PIN.
    'DELETE /api/tools/session/([0-9a-f]{12})': (_req: Rq, _r: unknown, _u: URL, m: RegExpMatchArray) => { tools.takeBack(m[1]); return tools.list(); },
  });
  // ---------- the parts (each in its own file under parts/)
  for (const part of PARTS) {
    try {
      await part.install({ core, routes, readJson, pin, fail: (status, message) => new HttpError(status, message), changed: pushState, send, session });
      core.installed.push(part);
    } catch (e) { log('core', `part ${part.name} could not start: ${(e as Error).message}`); }
  }
  const compiled = Object.entries(routes).map(([k, fn]) => { const [method, p] = k.split(' '); return { method, re: new RegExp('^' + p + '$'), fn }; });
  // The same answers for the owner's phone, without a line. What it may ask for is in phone-desk/.
  core.local = async (method, url, req, res) => {
    for (const r of compiled) { const m = r.method === method ? url.pathname.match(r.re) : null; if (m) return { found: true, out: await r.fn(req, res, url, m) }; }
    return { found: false };
  };

  const server = http.createServer(async (req, res) => {
    try {
      let url: URL;
      try { url = new URL(req.url ?? '/', 'http://127.0.0.1'); } catch { res.writeHead(400, { ...BASE_HEADERS, 'Content-Type': 'application/json' }); res.end('{"error":"Not a valid address"}'); return; }
      // Only this machine, under its own name: refuses a web page elsewhere that points a name at 127.0.0.1.
      const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
      if (!['127.0.0.1', 'localhost'].includes(host)) throw new HttpError(403, 'This address is for this machine only');
      // A page running in the preview is a stranger without a session. Its random address is all it has, and all it gets (see parts/preview.ts).
      if (url.pathname.startsWith('/preview/') && core.parts.preview) { core.parts.preview.serve(req, res, url); return; }
      const origin = req.headers.origin;
      // Writes must come from these screens themselves: the same address and the same port. A page
      // served from another port on this machine is another site.
      const own = [`http://127.0.0.1:${actualPort}`, `http://localhost:${actualPort}`];
      // A request that says it comes from another site (another port on this PC counts) is refused, reading or writing.
      if (origin && !own.includes(origin)) throw new HttpError(403, 'Not allowed from another site');
      const site = req.headers['sec-fetch-site'];
      if (url.pathname.startsWith('/api/') && typeof site === 'string' && !['same-origin', 'none'].includes(site)) throw new HttpError(403, 'Not allowed from another site');
      if (req.method !== 'GET') {
        const hasBody = Number(req.headers['content-length'] ?? 0) > 0 || !!req.headers['transfer-encoding'];
        // Two addresses take a file. Its type is no more open to other sites than JSON is.
        const file = /^\/api\/(?:adapters\/import|project-pictures\/own|workspaces\/[0-9a-f]{12}\/add)\/[\w-]+$/.test(url.pathname) && req.headers['content-type'] === 'application/octet-stream';
        if (hasBody && !file && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send JSON');
      }

      // Sign-in: the token arrives once in the address, becomes a cookie, and leaves the address bar.
      // The desktop app asks the core to prove it knows the sign-in key before sending the key anywhere.
      if (url.pathname === '/api/hello' && req.method === 'GET') {
        const nonce = url.searchParams.get('nonce') ?? '';
        if (!/^[\w-]{16,64}$/.test(nonce)) throw new HttpError(400, 'A nonce is needed');
        res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ proof: crypto.createHmac('sha256', core.token).update(nonce).digest('hex') }));
        return;
      }
      // Sign-in: the key (or a one-time code) arrives once in the address, becomes a session cookie, and leaves the address bar.
      const given = url.searchParams.get('token');
      const code = url.searchParams.get('code');
      if ((given || code) && url.pathname === '/') {
        const good = given ? same(given, core.token) : safety.useCode(code!);
        if (!good) {
          await new Promise(r => setTimeout(r, 300));     // guessing is slow; a right key is never refused
          res.writeHead(401, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': SIGN_IN_CSP }); res.end(SIGN_IN); return;
        }
        res.writeHead(302, { ...BASE_HEADERS, 'Set-Cookie': sessionCookie(), 'Cache-Control': 'no-store', Location: '/' });
        res.end();
        return;
      }
      if (!session(req)()) {
        if (url.pathname.startsWith('/api/')) throw new HttpError(401, 'Sign in first');
        res.writeHead(401, { ...BASE_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': SIGN_IN_CSP }); res.end(SIGN_IN); return;
      }

      if (url.pathname === '/api/events') {
        res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`event: state\ndata: ${JSON.stringify(state())}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        for (const r of compiled) {
          if (r.method !== req.method) continue;
          const m = url.pathname.match(r.re);
          if (!m) continue;
          const out = await r.fn(req, res, url, m);
          if (out !== undefined && !res.headersSent) { res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(out)); }
          return;
        }
        throw new HttpError(404, 'No such address');
      }
      // The screens. The owner's own look comes first, as a script, so a page never starts in the wrong one.
      if (url.pathname === '/kept.js') { res.writeHead(200, { ...BASE_HEADERS, 'Content-Type': TYPES['.js'], 'Cache-Control': 'no-store' }); res.end(keptScript(store)); return; }
      if (url.pathname.includes(':')) throw new HttpError(404, 'Not found');
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const file = path.normalize(path.join(UI_DIR, rel));
      if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new HttpError(404, 'Not found');
      res.writeHead(200, { ...(rel === 'index.html' ? PAGE_HEADERS : BASE_HEADERS), 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP });
      fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
    } catch (e) {
      const known = Number.isInteger((e as any).status);
      const status = known ? (e as any).status as number : 400;
      if (!known) log('api', 'request failed: ' + (e as Error).message.slice(0, 200));
      if (!res.headersSent) res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: (e as Error).message, ...((e as any).refused ? { refused: (e as any).refused } : {}) }));
    }
  });

  const ticker = setInterval(() => { for (const c of clients) c.write(': keep-alive\n\n'); pushState(); }, 5000);
  ticker.unref();

  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const actual = actualPort = (server.address() as any).port as number;
  return {
    port: actual, url: `http://127.0.0.1:${actual}`,
    close: () => new Promise<void>(resolve => {
      closed = true;
      clearInterval(ticker);
      for (const c of clients) c.end();
      server.close(() => resolve());
      server.closeAllConnections();
    }),
  };
}
