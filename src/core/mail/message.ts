// One email, read and written. No package is used: this reads what is needed of the mail formats (RFC 5322, 2045 to 2047, 2231).
//
// What comes in was written by strangers, so nothing here may throw on odd input, take long on odd input, or let through
// text that a person would not see: hidden parts of a page are left out, and so are characters that cannot be seen.
import crypto from 'node:crypto';
import { clean } from '../github.ts';

export type Person = { name: string; address: string };
export type Attachment = { name: string; type: string; bytes: number; data: Buffer };
export type Email = {
  from: Person; replyTo: Person | null; to: Person[]; cc: Person[]; subject: string; at: number;
  messageId: string; inReplyTo: string; references: string[];
  /** What this message itself says, and what it repeats of older ones below that. */
  text: string; quoted: string;
  links: { words: string; url: string }[];
  attachments: Attachment[];
  /** What the receiving mail server found out about the sender: null when it did not say. */
  proven: boolean | null;
};

const MOST_TEXT = 400_000, MOST_PARTS = 200, MOST_DEPTH = 12;

/** A name or a subject: one line, nothing invisible. */
export const oneLine = (v: unknown, max = 300) => (typeof v === 'string' ? clean(v.slice(0, max * 4), max * 4) : '').replace(/\s+/g, ' ').trim().slice(0, max);
/** The one kind of address Atlas deals with: plain letters, no spaces, no brackets. Anything unusual is refused, never guessed at. */
export function plainAddress(v: unknown): string {
  const a = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return a.length <= 254 && /^[a-z0-9][a-z0-9._%+'=-]{0,63}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(a) && !a.includes('..') ? a : '';
}

// ---------- reading

function decodeText(b: Buffer, charset: string): string {
  const name = charset.toLowerCase().replace(/^['"]|['"]$/g, '') || 'utf-8';
  try { return new TextDecoder(name === 'us-ascii' || name === 'ascii' ? 'utf-8' : name).decode(b); } catch { return b.toString('latin1'); }
}
function unQuoted(s: string, inHeader = false): Buffer {
  const t = inHeader ? s.replace(/_/g, ' ') : s.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '');
  return Buffer.from(t.replace(/=([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1');
}
/** =?utf-8?B?...?= and the like, as people see them. */
export function decodeWords(s: string): string {
  return s.replace(/(=\?[^?\s]{1,40}\?[bq]\?[^?\s]*\?=)\s+(?==\?[^?\s]{1,40}\?[bq]\?)/gi, '$1')
    .replace(/=\?([^?*\s]{1,40})(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi, (_, set, how, text) => decodeText(/b/i.test(how) ? Buffer.from(text, 'base64') : unQuoted(text, true), set));
}
type Head = Map<string, string[]>;
function readHead(raw: string): Head {
  const out: Head = new Map();
  for (const l of raw.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = l.indexOf(':'); if (i < 1 || i > 80) continue;
    const k = l.slice(0, i).trim().toLowerCase(); out.set(k, [...(out.get(k) ?? []), l.slice(i + 1).trim()]);
  }
  return out;
}
/** Headers may be plain UTF-8 these days. */
const headText = (b: Buffer) => { const u = b.toString('utf8'); return u.includes('\ufffd') ? b.toString('latin1') : u; };
const first = (h: Head, k: string) => h.get(k)?.[0] ?? '';

/** "Text/Plain; charset=x; name*=utf-8''a%20b" into its kind and its settings. */
function settings(v: string): { kind: string; set: Record<string, string> } {
  const set: Record<string, string> = {}, long = new Map<string, string[]>();
  const kind = v.split(';', 1)[0].trim().toLowerCase();
  for (const m of v.slice(0, 4000).matchAll(/;\s*([\w-]{1,40}(?:\*\d{1,2})?\*?)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g)) {
    const val = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : m[3], k = m[1].toLowerCase(), p = /^([\w-]+)\*(\d+)/.exec(k);
    if (p) { const l = long.get(p[1]) ?? []; l[Number(p[2])] = val; long.set(p[1], l); } else set[k] = val;
  }
  for (const [k, l] of long) set[/^[\w.-]*'[^']*'/.test(l[0] ?? '') ? k + '*' : k] ??= l.filter(x => x !== undefined).join('');
  for (const k of Object.keys(set)) if (k.endsWith('*')) {
    const m = /^([\w.-]*)'[^']*'(.*)$/s.exec(set[k]), text = m ? m[2] : set[k];
    set[k.slice(0, -1)] = decodeText(Buffer.from(text.replace(/%([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1'), m?.[1] ?? '');
  }
  return { kind, set };
}

/** The people in a From or To line. A comma inside a quoted name does not end it. */
export function people(v: string): Person[] {
  const out: Person[] = []; let part = '', quoted = false, inside = 0;
  const end = () => {
    const m = /^(.*)<([^<>]*)>[^<>]*$/s.exec(part), address = (m ? m[2] : part).trim(), name = m ? m[1].trim().replace(/^"(.*)"$/s, '$1').replace(/\\(.)/g, '$1') : '';
    const shown = address.includes('@') ? oneLine(address, 254).toLowerCase() : '';
    if (shown) out.push({ name: oneLine(decodeWords(name), 120), address: shown });
    part = '';
  };
  for (const c of v.slice(0, 40_000)) {
    if (c === '"' && !part.endsWith('\\')) quoted = !quoted;
    if (!quoted && c === '(') { inside++; continue; }
    if (inside) { if (c === ')') inside--; continue; }
    if (!quoted && (c === ',' || c === ';')) { end(); continue; }
    if (!quoted && c === ':' && !part.includes('<')) { part = ''; continue; }      // the name of a group
    part += c;
    if (out.length >= 200) break;
  }
  end();
  return out;
}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢', deg: '°', times: '×', laquo: '«', raquo: '»', eacute: 'é', egrave: 'è', agrave: 'à', uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ntilde: 'ñ', ccedil: 'ç', zwnj: '', zwj: '', shy: '' };
const entities = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,10});/gi, (all, e: string) => {
  if (e[0] !== '#') return ENTITY[e] ?? ENTITY[e.toLowerCase()] ?? all;
  const n = /x/i.test(e[1]) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n < 0x110000 && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '';
});
const EMPTY = new Set(['br', 'img', 'hr', 'meta', 'link', 'input', 'col', 'area', 'base', 'wbr', 'source', 'embed', 'param', 'track']);
const NEVER = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'svg', 'object', 'iframe', 'select', 'textarea']);
const LINES = new Set(['p', 'div', 'tr', 'table', 'ul', 'ol', 'section', 'article', 'header', 'footer', 'center', 'pre', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'address']);
const attr = (tag: string, name: string) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag); return m ? entities(m[1] ?? m[2] ?? m[3]) : ''; };
/** Would a person not see this part? Such parts carry preview texts, trackers, and sometimes orders to a model. */
function unseen(tag: string): boolean {
  if (/\shidden(?=[\s>=/])/i.test(tag) && !/\shidden\s*=\s*["']?until/i.test(tag)) return true;
  const st = attr(tag, 'style').toLowerCase().replace(/\s+|!important/g, '');
  return /(?:^|;)(?:display:none|visibility:(?:hidden|collapse)|mso-hide:all|opacity:0(?:\.0+)?(?:;|$)|font-size:(?:0|1)(?:\.\d+)?(?:px|pt|em|rem|%)?(?:;|$)|color:transparent|(?:max-)?(?:height|width):0(?:px)?(?:;|$).*overflow:hidden|text-indent:-\d{3,})/.test(st);
}

/** A page as plain text, the way a person would read it. Repeated older mail comes out with > in front, as in plain mail. */
export function pageText(html: string): { text: string; links: { words: string; url: string }[] } {
  const src = html.slice(0, MOST_TEXT * 4), links: { words: string; url: string }[] = [];
  const open: { name: string; hide: boolean; quote: boolean }[] = []; let hide = 0, quote = 0, out = '', at = 0, link: { url: string; from: number } | null = null;
  const nl = (n = 1) => { const have = /\n*$/.exec(out.slice(-3))![0].length; if (out && have < n) out += '\n'.repeat(n - have); };
  const put = (raw: string) => { if (hide || !raw) return; let t = entities(raw).replace(/[ \t\r\n\u00a0]+/g, ' '); if (!out || /[\n ]$/.test(out)) t = t.trimStart(); if (!t) return; if (quote && (!out || out.endsWith('\n'))) out += '> '.repeat(Math.min(quote, 5)); out += t; };
  const shut = (o: { hide: boolean; quote: boolean }) => { if (o.hide) hide--; if (o.quote) { nl(); quote--; } };
  while (at < src.length && out.length < MOST_TEXT) {
    const lt = src.indexOf('<', at);
    if (lt < 0) { put(src.slice(at)); break; }
    put(src.slice(at, lt));
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); if (e < 0) break; at = e + 3; continue; }
    const gt = src.indexOf('>', lt); if (gt < 0) break;
    const tag = src.slice(lt, Math.min(gt + 1, lt + 8000)), m = /^<(\/?)([a-z][a-z0-9:]*)/i.exec(tag);
    at = gt + 1;
    if (!m) { if (!/^<[!?/]/.test(tag)) { put('<'); at = lt + 1; } continue; }
    const name = m[2].toLowerCase();
    if (m[1]) {
      if (name === 'a' && link) { const words = out.slice(link.from).replace(/\s+/g, ' ').trim(); if (words && links.length < 200) links.push({ words: words.slice(0, 200), url: link.url }); link = null; }
      const i = open.findLastIndex(o => o.name === name);
      if (i >= 0) for (const o of open.splice(i)) shut(o);
      if (!hide && LINES.has(name)) nl(name === 'p' || /^h\d$/.test(name) ? 2 : 1);
      if (!hide && (name === 'td' || name === 'th') && out && !/[\n ]$/.test(out)) out += '  ';
      continue;
    }
    if (name === 'br') { if (!hide) out += '\n'; continue; }
    if (NEVER.has(name) && !tag.endsWith('/>')) { const e = src.toLowerCase().indexOf(`</${name}`, at); if (e < 0) { if (name === 'head') continue; break; } const g = src.indexOf('>', e); at = g < 0 ? src.length : g + 1; continue; }
    if (EMPTY.has(name) || tag.endsWith('/>')) { if (name === 'hr' && !hide) nl(); if (name === 'img') { const alt = attr(tag, 'alt'); if (alt.trim() && !unseen(tag)) put(` [picture: ${oneLine(alt, 80)}] `); } continue; }
    if (!hide && LINES.has(name)) nl();
    const o = { name, hide: unseen(tag), quote: name === 'blockquote' || (name === 'div' && /\bgmail_quote\b/.test(attr(tag, 'class')) && !/gmail_quote_container/.test(attr(tag, 'class'))) };
    if (o.hide) hide++;
    if (o.quote) quote++;
    if (open.length < 2000) open.push(o); else shut(o);
    if (name === 'li' && !hide) { nl(); put('- '); }
    if (name === 'a' && !hide) { const url = attr(tag, 'href').trim(); link = /^https?:\/\//i.test(url) ? { url: url.slice(0, 2000), from: out.length } : null; }
  }
  return { text: tidy(out), links };
}
const tidy = (s: string) => clean(s, MOST_TEXT).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const REPEATS = [/^-{2,}\s*(?:original message|forwarded message|ursprüngliche nachricht|message d'origine|mensaje original)\s*-{2,}$/i, /^_{20,}$/];
const HEADS = /^\*?(?:from|von|de|da|van|från|fra)\*?:\s*\S/i, NEXT = /^\*?(?:sent|date|to|subject|gesendet|datum|an|betreff|envoyé|à|objet|enviado|para|asunto|cc)\*?:/i;
/** Cuts the older mail that is repeated below an answer. Answers written between the repeated lines stay where they are. */
export function splitQuoted(text: string): { text: string; quoted: string } {
  const l = text.split('\n'), forwarded = /^-{2,}\s*forwarded message/i;
  let cut = l.length;
  for (let i = 0; i < l.length; i++) {
    const t = l[i].trim();
    if (forwarded.test(t)) return { text, quoted: '' };             // what was passed on is the message itself
    if (REPEATS[0].test(t) || (HEADS.test(t) && [1, 2, 3].some(n => NEXT.test((l[i + n] ?? '').trim())) && l.slice(0, i).some(x => x.trim()))) { cut = i; break; }
  }
  if (cut === l.length) {
    let i = l.length - 1; while (i >= 0 && (!l[i].trim() || l[i].startsWith('>'))) i--;
    if (l.slice(i + 1).some(x => x.startsWith('>'))) cut = i + 1;
  }
  if (cut === l.length) return { text, quoted: '' };
  // "On Monday Ann wrote:" above it belongs to it, also when it runs over two lines.
  let head = cut; while (head > 0 && !l[head - 1].trim()) head--;
  const near = l.slice(Math.max(0, head - 3), head).map(x => x.trim());
  if (/:$/.test(near.at(-1) ?? '') && near.join(' ').length < 400) { const n = [1, 2, 3].find(k => /^(?:on|am|le|el|il|op|den|em)\b.*\d/i.test(near.slice(-k).join(' ')) && !!near.at(-k)); if (n) cut = head - n; }
  if (REPEATS[1].test((l[cut - 1] ?? '').trim())) cut--;
  const own = l.slice(0, cut).join('\n').trim();
  return own ? { text: own, quoted: l.slice(cut).join('\n').trim() } : { text, quoted: '' };
}

/** Did the receiving server find that the sender is who they say? Only its own line counts, which is the topmost one. */
function provenBy(h: Head): boolean | null {
  const v = first(h, 'authentication-results').toLowerCase(); if (!v) return null;
  const m = /\bdmarc=(\w+)/.exec(v);
  return m?.[1] === 'pass' ? true : m?.[1] === 'fail' ? false : null;
}
export const ids = (v: string) => (v.slice(0, 20_000).match(/<[^<>\s]{1,400}>/g) ?? []).slice(-40);

export function readHeaders(raw: Buffer) {
  const h = readHead(headText(raw)), at = Date.parse(first(h, 'date').replace(/\([^)]*\)/g, ''));
  return { h, from: people(first(h, 'from'))[0] ?? { name: oneLine(decodeWords(first(h, 'from')), 120), address: '' }, replyTo: people(first(h, 'reply-to'))[0] ?? null, to: people(h.get('to')?.join(',') ?? ''), cc: people(h.get('cc')?.join(',') ?? ''),
    subject: oneLine(decodeWords(first(h, 'subject'))), at: Number.isFinite(at) ? at : 0, messageId: ids(first(h, 'message-id'))[0] ?? '', inReplyTo: ids(first(h, 'in-reply-to'))[0] ?? '', references: ids(first(h, 'references')) };
}

export function readMessage(raw: Buffer): Email {
  const plain: string[] = [], pages: string[] = [], attachments: Attachment[] = []; let parts = 0;
  const cutHead = (b: Buffer): [Buffer, Buffer] => { const a = b.indexOf('\r\n\r\n'), c = b.indexOf('\n\n'); return a >= 0 && (c < 0 || a < c) ? [b.subarray(0, a), b.subarray(a + 4)] : c >= 0 ? [b.subarray(0, c), b.subarray(c + 2)] : [b, Buffer.alloc(0)]; };
  const walk = (b: Buffer, depth: number) => {
    if (++parts > MOST_PARTS || depth > MOST_DEPTH) return;
    const [hb, body] = b[0] === 10 || (b[0] === 13 && b[1] === 10) ? [Buffer.alloc(0), b.subarray(b[0] === 10 ? 1 : 2)] : cutHead(b);
    const h = readHead(headText(hb)), t = settings(first(h, 'content-type') || 'text/plain'), d = settings(first(h, 'content-disposition'));
    if (t.kind.startsWith('multipart/') && t.set.boundary) {
      const edge = Buffer.from('--' + t.set.boundary), at: number[] = [];
      for (let i = body.indexOf(edge); i >= 0 && at.length <= MOST_PARTS; i = body.indexOf(edge, i + edge.length)) if (i === 0 || body[i - 1] === 10) at.push(i);
      const kids = at.map((s, i) => { const line = body.indexOf(10, s); return body.subarray(s + edge.length, s + edge.length + 2).toString() === '--' || line < 0 ? null : body.subarray(line + 1, i + 1 < at.length ? Math.max(line + 1, at[i + 1] - (body[at[i + 1] - 2] === 13 ? 2 : 1)) : body.length); }).filter(x => !!x);
      for (const k of kids) walk(k, depth + 1);
      return;
    }
    const how = first(h, 'content-transfer-encoding').toLowerCase();
    const data = how === 'base64' ? Buffer.from(body.toString('latin1'), 'base64') : how === 'quoted-printable' ? unQuoted(body.toString('latin1')) : body;
    const name = oneLine(decodeWords(d.set.filename ?? t.set.name ?? ''), 150);
    if ((t.kind === 'text/plain' || t.kind === 'text/html') && d.kind !== 'attachment' && !(name && plain.length + pages.length)) (t.kind === 'text/html' ? pages : plain).push(decodeText(data, t.set.charset ?? ''));
    else attachments.push({ name: name || (t.kind === 'message/rfc822' ? 'attached email' : t.kind === 'text/calendar' ? 'invitation.ics' : 'no name'), type: oneLine(t.kind, 80), bytes: data.length, data });
  };
  walk(raw, 0);
  const { h, ...head } = readHeaders(cutHead(raw)[0]);
  const page = pages.length ? pageText(pages.join('<br>')) : { text: '', links: [] };
  const own = tidy(plain.join('\n\n').slice(0, MOST_TEXT));
  // The plain version is used, unless it is a mere hint to look at the page. What the page hides from people never counts.
  const usePlain = own && !(page.text.length > own.length * 3 && own.length < 400), all = usePlain ? own : page.text || own;
  return { ...head, ...splitQuoted(all), links: page.links, attachments, proven: provenBy(h) };
}

// ---------- writing

const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : [...s].reduce<string[]>((l, c) => { const last = l.length - 1; if (last >= 0 && Buffer.byteLength(l[last] + c) <= 42) l[last] += c; else l.push(c); return l; }, []).map(x => `=?utf-8?B?${Buffer.from(x).toString('base64')}?=`).join('\r\n '));
const named = (p: Person) => (p.name ? `${/^[\x20-\x7e]*$/.test(p.name) ? `"${p.name.replace(/["\\]/g, '')}"` : word(p.name)} <${p.address}>` : p.address);
function quotedText(s: string): string {
  return s.split('\n').map(l => {
    let out = '', col = 0; const b = Buffer.from(l);
    b.forEach((c, i) => {
      const t = (c >= 33 && c <= 126 && c !== 61) || ((c === 32 || c === 9) && i < b.length - 1) ? String.fromCharCode(c) : '=' + c.toString(16).toUpperCase().padStart(2, '0');
      if (col + t.length > 75) { out += '=\r\n'; col = 0; }
      out += t; col += t.length;
    });
    return out;
  }).join('\r\n');
}
export type Outgoing = { from: Person; to: string[]; cc: string[]; subject: string; text: string; inReplyTo?: string; references?: string[]; at?: number };
/** The message as it goes out: plain text only, so that what the owner read is all there is. */
export function writeMessage(o: Outgoing): { raw: Buffer; messageId: string } {
  const messageId = `<${crypto.randomBytes(16).toString('hex')}@${o.from.address.split('@')[1]}>`;
  const refs = [...new Set([...(o.references ?? []), ...(o.inReplyTo ? [o.inReplyTo] : [])])].filter(x => /^<[\x21-\x7e]{1,400}>$/.test(x)).slice(-20);
  const reply = o.inReplyTo && /^<[\x21-\x7e]{1,400}>$/.test(o.inReplyTo) ? o.inReplyTo : '';
  const head = [`From: ${named({ name: oneLine(o.from.name, 120), address: o.from.address })}`, `To: ${o.to.join(',\r\n ')}`, ...(o.cc.length ? [`Cc: ${o.cc.join(',\r\n ')}`] : []), `Subject: ${word(oneLine(o.subject))}`,
    `Date: ${new Date(o.at ?? Date.now()).toUTCString().replace('GMT', '+0000')}`, `Message-ID: ${messageId}`, ...(reply ? [`In-Reply-To: ${reply}`] : []), ...(refs.length ? [`References: ${refs.join('\r\n ')}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable'];
  return { raw: Buffer.from(`${head.join('\r\n')}\r\n\r\n${quotedText(clean(o.text, 200_000))}\r\n`), messageId };
}
