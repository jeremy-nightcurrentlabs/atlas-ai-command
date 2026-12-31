// Pages that come from a server of the project, for the checks Atlas runs itself. Such a page shows nothing of use when it is opened
// as a file, because it asks its server for everything. In a check it is named by its address, "/" or "/admin", and `start` is the
// command of the server. What is here only reads texts. parts/served.ts starts the server and opens the page.
import type { Check } from './proof.ts';

/** A page or script that asks its own server for things. */
export const ASKS = /\b(?:fetch|axios(?:\.\w+)?|EventSource|WebSocket)\s*\(\s*["'`](?!https?:|wss?:|data:|blob:)|\.open\s*\(\s*["'](?:GET|POST|PUT|PATCH|DELETE)["']/;
/** Code that listens for requests. */
export const LISTENS = /\bcreateServer\s*\(|\.listen\s*\(|\b(?:Flask|FastAPI|HTTPServer|TCPServer|TcpListener::bind|ListenAndServe|HttpListener|serve)\s*\(|\bhttp\.server\b/;
export const HTML = /<!doctype html|<html[\s>]|\btext\/html\b/i;
/** Commands that are a server by themselves, whatever stands in the files. */
const SERVER = /\b(?:vite|next|nuxt|astro|react-scripts|webpack|parcel|http-server|serve|flask|uvicorn|gunicorn|streamlit|runserver|http\.server)\b/;
const LOCAL = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])(?::(?:\d+|\{?\$?\{?port\}?\}?))?(?=[/?#]|$)/i;

/** The address of a page of the project's own server, without the port: "/", "/admin?day=1". null: this names a file or something else. */
export function addressOf(page: string): string | null {
  const p = page.trim().replace(/^(?:GET|open)\s+/i, ''), rest = LOCAL.test(p) ? p.replace(LOCAL, '') : /^\/(?![/\\])/.test(p) ? p : null; if (rest === null) return null;
  // A place to fill in, such as "/item/{id}", stays as it is written.
  try { const u = new URL(rest.startsWith('/') ? rest : `/${rest}`, 'http://localhost'); return u.host === 'localhost' ? `${u.pathname}${u.search}${u.hash}`.replace(/%7B(\w+)%7D/gi, '{$1}') : null; } catch { return null; }
}

/** The command that starts the server, out of what a model wrote. '' : it names none, such as a page to open. */
export function commandOf(text: string | undefined): string {
  let t = (text ?? '').replace(/\s+/g, ' ').trim(); const quoted = /`([^`]+)`/.exec(t)?.[1]; if (quoted) t = quoted;
  t = t.replace(/^(?:run|start(?: it)?(?: with)?)\s*:?\s+(?=\S)/i, '').replace(/\s*(?:,|;|\(|\band\b|\bthen\b|&&|#|->)\s*(?:and |then )*(?:open|visit|go to|browse)\b[\s\S]*$/i, '').replace(/^(?:npm|pnpm|yarn) (?:install|i|ci)\s*(?:&&|;|,? then)\s*/i, '').replace(/[.,;]$/, '').trim();
  return !t || t.length > 300 || LOCAL.test(t) || /^\S+\.html?$/i.test(t) || /^(?:open|visit)\b/i.test(t) ? '' : t;
}
/** The script of a package.json that starts it. A plain program is run as it is, anything else needs the tools npm finds. */
export function startIn(json: string): string {
  let s: unknown; try { s = JSON.parse(json)?.scripts?.start; } catch { return ''; }
  return typeof s !== 'string' || !s.trim() ? '' : /^(?:node|python3?|deno|bun)\s[^&|;<>]+$/.test(s.trim()) ? s.trim() : 'npm start';
}

/** Where the server gives a page that is kept in a file. server: its code, which may name an address of its own for it. */
export function addressFor(file: string, server = ''): string {
  const p = file.replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '').replace(/^(?:(?:public|static|www|web|client|frontend|src|dist|views|templates|pages)\/)+/i, ''), dir = p.replace(/[^/]*$/, ''), bare = p.replace(/\.html?$/i, '');
  if (/(?:^|\/)index$/i.test(bare)) return `/${dir}`;
  return ['"', '\'', '`'].some(q => server.includes(`${q}/${bare}${q}`)) ? `/${bare}` : `/${p}`;
}

/** Does this project have a server that gives pages? The command that starts it, and the page to begin with and those of `made`, each with its file when that is known. null: no. */
export function siteOf(files: { path: string; text: string }[], start: string, made: string[]): { start: string; pages: { path: string; file?: string }[] } | null {
  const text = (p: string) => files.find(f => f.path === p)?.text ?? '', runs = (c: string) => { const f = scriptOf(c); return !!c && (!f || files.some(x => x.path === f)); };
  const cmd = [/\.html?\W*$/i.test(start) && !files.some(f => ASKS.test(f.text)) ? '' : commandOf(start) || startIn(text('package.json')), startIn(text('package.json'))].find(runs); if (!cmd) return null;
  const code = files.filter(f => /\.(?:[cm]?[jt]s|py|go|rb|php|java|cs|rs)$/i.test(f.path) && LISTENS.test(f.text)), pages = files.filter(f => /\.(?:html?|vue|svelte|[jt]sx)$/i.test(f.path));
  if ((!code.length && !SERVER.test(cmd)) || (!pages.length && !files.some(f => HTML.test(f.text)))) return null;
  const all = code.map(f => f.text).join('\n'), out = new Map<string, { path: string; file?: string }>([['/', { path: '/' }]]);
  for (const f of pages) if (/\.html?$/i.test(f.path)) { const at = addressFor(f.path, all); if (at === '/' || made.includes(f.path)) out.set(at, { path: at, file: f.path }); }
  return { start: cmd, pages: [...out.values()].slice(0, 4) };
}
/** "node src/server.mjs --x": the file it runs. */
export const scriptOf = (command: string) => /^(?:\w+=\S+\s+)*(?:node|python3?|py|deno run|bun(?: run)?)\s+(?:-{1,2}[\w-]+(?:=\S+)?\s+)*["']?(?:\.\/)?([^\s"'-][^\s"']*\.\w+)/.exec(command)?.[1] ?? '';

/** A page of a server, and not a file. */
export const served = (c: Check | null | undefined): boolean => !!c && !c.program && addressOf(c.page) !== null;
