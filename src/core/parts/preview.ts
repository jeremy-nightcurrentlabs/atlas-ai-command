// The live preview: a web page from a workspace, running inside the Workspace screen while a model works on it.
//
// A model wrote the page, and the screen around it holds the owner's session. So the page is treated as a stranger:
//   - it runs under an origin of its own (a sandbox without "allow-same-origin", in the frame and again in the headers sent with
//     every file), so it reaches neither the screen, nor its cookie, nor anything it keeps;
//   - its files come from a random address made for one page of one workspace. The address only reads, works for nothing else,
//     and ends when the screen stops asking for it, when the owner's session ends, or when Atlas is closed;
//   - a private file, git's own files, hidden files, and anything that is not a kind of file web pages use are never sent;
//   - it may load from that address only: not from the internet, not from another program on this PC, not from Atlas itself.
// The files it was given are looked at now and then. When one has changed and is whole again, the screen is told to refresh.
import type http from 'node:http';
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import { Workspaces, type Workspace } from '../workspace.ts';
import { KINDS as PAGE_KINDS } from '../try-page.ts';
import type { Part, PartDeps } from '../parts.ts';
import type { Core } from '../core.ts';
import { report } from './preview-report.ts';
import { finder } from './preview-find.ts';

const KINDS: Record<string, string> = { ...PAGE_KINDS, avif: 'image/avif', bmp: 'image/bmp', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogv: 'video/ogg', otf: 'font/otf',
  xml: 'text/xml; charset=utf-8', map: 'application/json', webmanifest: 'application/manifest+json', gltf: 'model/gltf+json', glb: 'model/gltf-binary',
  ...Object.fromEntries(['md', 'glsl', 'vert', 'frag', 'wgsl', 'obj', 'mtl', 'fnt', 'atlas', 'tmx', 'tsx', 'srt', 'vtt'].map(k => [k, 'text/plain; charset=utf-8'])), bin: 'application/octet-stream' };
const kindOf = (p: string): string | undefined => KINDS[path.extname(p).slice(1).toLowerCase()];
const isPage = (p: string) => /\.html?$/i.test(p);

/** How often the files are looked at, how long they must stay the same before a refresh, and how long when one looks half written. */
export const PACE = { look: 300, settle: 700, half: 4000, keep: 10 * 60_000 };
const MOST = 12, MOST_FILES = 500, MOST_PAGE = 30 * 1024 * 1024, MOST_FILE = 200 * 1024 * 1024;

/**
 * Runs in the page before its own scripts. Under an origin of its own a page may not keep anything, and just asking for
 * localStorage stops its script; so there is a stand-in that forgets. Message boxes would hold up the whole window of
 * Atlas: they are shown in the page instead, and a question is answered with "yes".
 */
function standIn() {
  const put = (on: any, name: string, value: unknown) => { try { Object.defineProperty(on, name, { value, configurable: true, writable: true }); } catch { /* then without */ } };
  const shelf = () => {
    const kept = new Map<string, string>();
    const own: Record<string, unknown> = { getItem: (k: unknown) => kept.get(String(k)) ?? null, setItem: (k: unknown, v: unknown) => { kept.set(String(k), String(v)); }, removeItem: (k: unknown) => { kept.delete(String(k)); }, clear: () => kept.clear(), key: (n: number) => [...kept.keys()][n] ?? null };
    return new Proxy(Object.create(null), {
      get: (_t, k) => k === 'length' ? kept.size : typeof k !== 'string' ? undefined : k in own ? own[k] : kept.get(k),
      set: (_t, k, v) => { kept.set(String(k), String(v)); return true; },
      has: (_t, k) => k === 'length' || String(k) in own || kept.has(String(k)),
      deleteProperty: (_t, k) => { kept.delete(String(k)); return true; },
      ownKeys: () => [...kept.keys()],
      getOwnPropertyDescriptor: (_t, k) => kept.has(String(k)) ? { value: kept.get(String(k)), enumerable: true, configurable: true, writable: true } : undefined,
    });
  };
  for (const n of ['localStorage', 'sessionStorage']) put(window, n, shelf());
  const crumbs = new Map<string, string>();
  try { Object.defineProperty(document, 'cookie', { configurable: true, get: () => [...crumbs].map(([k, v]) => `${k}=${v}`).join('; '), set: v => { const m = /^\s*([^=;]+)=([^;]*)/.exec(String(v)); if (m) crumbs.set(m[1].trim(), m[2]); } }); } catch { /* then without */ }
  put(navigator, 'serviceWorker', { register: () => new Promise(() => {}), ready: new Promise(() => {}), controller: null, getRegistrations: async () => [], addEventListener() {}, removeEventListener() {} });
  let boxes: HTMLElement | null = null;
  const say = (text: unknown, end = '') => {
    if (!boxes) { boxes = document.createElement('div'); boxes.style.cssText = 'all:initial;position:fixed;left:0;right:0;bottom:12px;z-index:2147483647;pointer-events:none;display:grid;justify-items:center;gap:6px'; }
    if (!boxes.isConnected) (document.body || document.documentElement).append(boxes);
    const b = document.createElement('div');
    b.style.cssText = 'font:15px/1.4 system-ui;max-width:80%;padding:9px 14px;border-radius:8px;background:#20242c;color:#fff;box-shadow:0 2px 12px #0006;white-space:pre-wrap;max-height:40vh;overflow:hidden';
    b.textContent = String(text ?? '').slice(0, 600) + end;
    while (boxes.childElementCount > 2) boxes.firstChild!.remove();
    boxes.append(b); setTimeout(() => b.remove(), 5000);
  };
  put(window, 'alert', (t: unknown) => say(t));
  put(window, 'confirm', (t: unknown) => (say(t, '\n(The preview answered: OK)'), true));
  put(window, 'prompt', (t: unknown, d: unknown) => (say(t, '\n(The preview gave the ready-made answer)'), d === undefined ? '' : String(d)));
  put(window, 'print', () => {});
  // Direct links to another computer are not covered by the rules sent with the page in every browser: they are taken away here, and
  // so are frames made by the page, which would have them again. In the Atlas window nothing gets out in any case (src/desktop/main.cjs).
  for (const n of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) try { delete (window as any)[n]; } catch { /* not there */ }
  const FRAMES = 'iframe,frame,object,embed,fencedframe';
  const noFrames = (on: Node) => new MutationObserver(all => { for (const m of all) for (const e of m.addedNodes as any) { if (e.matches?.(FRAMES)) e.remove(); else e.querySelectorAll?.(FRAMES).forEach((x: Element) => x.remove()); } }).observe(on, { childList: true, subtree: true });
  noFrames(document);
  const shadow = Element.prototype.attachShadow;
  put(Element.prototype, 'attachShadow', function (this: Element, o: ShadowRootInit) { const made = shadow.call(this, o); noFrames(made); return made; });
  document.currentScript?.remove();
}
const inPage = (f: (n?: number) => void, n = 0) => `(${f.toString().replace(/<\/script/gi, '<\\/script')})(${n})`;
// The helper that reports faults and the thing pointed at goes first (preview-report.ts), so it also hears of a fault in the stand-in.
const lines = (s: string) => s.split('\n').length - 1;
const FIRST = `<script>${inPage(report, lines(inPage(report)) + lines(inPage(finder)) + lines(inPage(standIn)))};${inPage(finder)};${inPage(standIn)}</script>`;
/** Hints to connect to a site early (fonts from the internet have them) would do so, whatever the rules say: they are blanked out. */
const HINT = /<link\b[^>]{0,1000}>/gi, noHints = (text: string) => text.replace(HINT, t => /\b(preconnect|dns-prefetch)\b/i.test(t) ? t.replace(/[^\r\n]/g, ' ') : t);
/** A script the page loads from its own address counts as "from elsewhere" (the page has no origin), and the browser then hides what went
 *  wrong in it. Marked like this it is asked for openly, which the address allows, so its faults can be named with file and line.
 *  A module is always asked for like that. Nothing else of the page is changed, and every line stays where it was. */
const SCRIPT = /<script\b(?=[^>]{0,1000}\bsrc\s*=)(?![^>]{0,1000}\b(?:crossorigin\b|type\s*=\s*["']?module))/gi, openScripts = (text: string) => text.replace(SCRIPT, '<script crossorigin');
/** The stand-in goes behind the doctype, so the page is drawn as it would be by itself, and on the same line, so line numbers stay right. */
function withStandIn(text: string): string {
  const at = /^\uFEFF?\s*(?:<!--(?:(?!-->)[\s\S]){0,4000}-->\s*){0,5}<!doctype[^>]{0,300}>/i.exec(text)?.[0].length ?? 0;
  return text.slice(0, at) + FIRST + text.slice(at);
}
/** Does this page stop in the middle? Then whoever writes it is probably not done. */
function cutShort(text: string): boolean {
  const n = (re: RegExp) => text.match(re)?.length ?? 0;
  return !text.trim() || (/<html[\s>]/i.test(text) && !/<\/html\s*>/i.test(text)) || n(/<script[\s>]/gi) > n(/<\/script\s*>/gi) || n(/<style[\s>]/gi) > n(/<\/style\s*>/gi);
}

/** page: one finished page that stands in no workspace (Atlas Proof). Then it is all there is at its address. */
type Preview = { id: string; token: string; ws: string; page?: string; until: number; signedIn: () => boolean;
  at: string;                         // the page it shows now, as it stands in the address
  used: Map<string, string>;          // the files it was given or asked for in vain, each with how it was then
  seen: string; since: number };      // changes noticed, and since when they have stayed the same
/** How a file is right now, in a few letters. */
const print = (full: string) => { try { const s = fs.statSync(full); return `${s.mtimeMs}:${s.size}:${s.ino}`; } catch { return 'gone'; } };

const live: { core: Core; stop(): void }[] = [];

function install({ core, routes, readJson, fail, send, session }: PartDeps) {
  const ws = core.workspaces;
  const all = new Map<string, Preview>();                // by its token
  /** May a preview have this file? Looks at the name asked for and at the file it really is. The answer is the same whatever the reason: no. */
  const allowed = (w: Workspace, full: string): boolean => {
    const fine = (root: string, p: string) => path.relative(root, p).split(/[\\/]/).every(s => s && !s.startsWith('.') && !Workspaces.inGit(s) && !Workspaces.describe(s, 0).sensitive) && !!kindOf(p);
    if (!fine(w.path, full)) return false;
    try { return fine(fs.realpathSync.native(w.path), fs.realpathSync.native(full)); } catch { return !fs.existsSync(full); }
  };
  /** A new random address for a page, for as long as the screen of this session asks for it. */
  const begin = (req: http.IncomingMessage, what: { ws: string; at: string; page?: string }) => {
    const p: Preview = { id: crypto.randomBytes(8).toString('hex'), token: crypto.randomBytes(32).toString('base64url'), ...what, until: Date.now() + PACE.keep, signedIn: session(req), used: new Map(), seen: '', since: 0 };
    all.set(p.token, p);
    while (all.size > MOST) all.delete(all.keys().next().value!);
    return { id: p.id, root: `/preview/${p.token}/`, at: p.at };
  };
  const byId = (id: string) => [...all.values()].find(p => p.id === id && p.until > Date.now() && p.signedIn());

  routes['POST /api/workspaces/([0-9a-f]{12})/preview'] = async (req, _res, _url, m) => {
    const b = await readJson(req), w = ws.get(m[1]), full = ws.resolve(w, b.path, { mustExist: true });
    if (!isPage(full) || !fs.statSync(full).isFile()) throw fail(400, 'Only web pages (.html) can be tried here');
    if (!allowed(w, full)) throw fail(403, 'This file is private or hidden, so it is not run in a preview. You can still read it under "Code".');
    const at = path.relative(w.path, full).split(path.sep).map(encodeURIComponent).join('/');
    return begin(req, { ws: w.id, at });
  };
  // The screen says now and then that it still shows the preview. The page itself cannot do that.
  routes['POST /api/previews/([0-9a-f]{16})'] = (_req, _res, _url, m) => {
    const p = byId(m[1]); if (!p) throw fail(404, 'This preview has ended');
    p.until = Date.now() + PACE.keep; return { ok: true };
  };
  routes['DELETE /api/previews/([0-9a-f]{16})'] = (_req, _res, _url, m) => { const p = byId(m[1]); if (p) all.delete(p.token); return { ok: true }; };

  /** Everything under /preview/. It comes before the sign-in check, because the page has no session: the address is the only key. */
  const serve = (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => {
    const m = /^\/preview\/([\w-]{43})\/(.*)$/.exec(url.pathname), p = m ? all.get(m[1]) : undefined;
    const here = `http://${req.headers.host}`, own = p ? `${here}/preview/${p.token}/` : "'none'";
    const heads: Record<string, string> = {
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'X-DNS-Prefetch-Control': 'off',
      // The page has no origin of its own, so a module or a font it loads from its own address counts as "from elsewhere".
      'Access-Control-Allow-Origin': 'null', 'Cross-Origin-Resource-Policy': 'cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), serial=(), hid=(), midi=(), payment=(), display-capture=(), clipboard-read=(), clipboard-write=()',
      'Content-Security-Policy': `sandbox allow-scripts allow-forms; default-src 'none'; script-src ${own} 'unsafe-inline' 'unsafe-eval' data: blob:; style-src ${own} 'unsafe-inline' data: blob:; img-src ${own} data: blob:; media-src ${own} data: blob:; font-src ${own} data: blob:; `
        + `connect-src ${own} data: blob:; worker-src blob: data:; manifest-src ${own}; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri ${own}; frame-ancestors ${here}; webrtc 'block'`,
    };
    const no = (status: number, words: string) => { res.writeHead(status, { ...heads, 'Content-Type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><title>Preview</title><p style="font:16px system-ui;padding:20px">${words}`); };
    if (req.method !== 'GET') return no(405, 'A preview only reads.');
    if (!p || p.until < Date.now() || !p.signedIn()) { if (p) all.delete(p.token); return no(404, 'This preview has ended. Press Reload above to start it again.'); }
    const missing = 'This file is not there, or a preview may not have it.';
    const page = (text: string) => { const body = Buffer.from(withStandIn(openScripts(noHints(text)))); res.writeHead(200, { ...heads, 'Content-Type': KINDS.html, 'Content-Length': body.length }); res.end(body); };
    if (p.page !== undefined) { if (m![2] === p.at) page(p.page); else no(404, missing); return; }
    let full = '', w: Workspace;
    try { w = ws.get(p.ws); full = ws.resolve(w, decodeURIComponent(m![2]) + (!m![2] || m![2].endsWith('/') ? 'index.html' : '')); } catch { return no(404, missing); }
    if (!allowed(w, full)) return no(404, missing);
    // A page that is opened (not just read by a script) starts a new list of files to look at.
    const opened = isPage(full) && /^(iframe|frame|document|undefined)$/.test(String(req.headers['sec-fetch-dest']));
    if (opened) { p.used.clear(); p.seen = ''; p.at = m![2]; }
    const was = print(full);                               // before it is read, so a change while it is being read counts
    if (p.used.size < MOST_FILES || p.used.has(full)) p.used.set(full, was);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || st.size > (isPage(full) ? MOST_PAGE : MOST_FILE)) return no(404, missing);
      if (isPage(full)) { page(fs.readFileSync(full, 'utf8')); return; }
      res.writeHead(200, { ...heads, 'Content-Type': kindOf(full)! });
      fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
    } catch { if (!res.headersSent) no(404, missing); else res.destroy(); }
  };
  core.parts.preview = { serve, hold: (req: http.IncomingMessage, text: string) => begin(req, { ws: '', at: 'index.html', page: text }) };

  const look = () => {
    for (const p of all.values()) {
      const now = Date.now();
      if (p.until < now || !p.signedIn()) { all.delete(p.token); continue; }
      const other = [...p.used].map(([f, was]) => [f, was, print(f)]).filter(([, was, is]) => was !== is);
      const sum = other.map(o => o.join('|')).join('\n');
      if (sum !== p.seen) { p.seen = sum; p.since = now; continue; }
      if (!other.length || now - p.since < PACE.settle) continue;
      // An empty or missing file, or a page that stops in the middle, gets more time. It may stay like that, so not for ever.
      const half = other.some(([f, , is]) => { if (is === 'gone' || is.split(':')[1] === '0') return true; try { return isPage(f) && cutShort(fs.readFileSync(f, 'utf8')); } catch { return true; } });
      if (half && now - p.since < PACE.half) continue;
      for (const [f, , is] of other) p.used.set(f, is);
      p.seen = '';
      send('preview', { id: p.id, at: p.at });
    }
  };
  const timer = setInterval(look, PACE.look); timer.unref();
  live.push({ core, stop() { clearInterval(timer); all.clear(); } });
}

export const part: Part = { name: 'preview', install, stop() {
  // Only the core that is closing: another one in the same program goes on.
  for (let i = live.length - 1; i >= 0; i--) if (live[i].core.jobs.closing) { live[i].stop(); live.splice(i, 1); }
} };
