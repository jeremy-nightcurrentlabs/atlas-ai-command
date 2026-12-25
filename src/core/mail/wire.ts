// The two languages mail servers speak: IMAP to read a mailbox, SMTP to hand over one message.
// The line is always encrypted and the server has to prove its name. There is no way to switch that off in Atlas.
import net from 'node:net';
import tls from 'node:tls';

export class MailError extends Error {
  status: number;
  /** Sending: nobody can say whether the message went out. It must not be tried again by itself. */
  unsure = false;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}
export type Server = { host: string; port: number };
export type SignIn = { user: string; password: string };
/** For tests only: the certificate of a stand-in mail server on this PC. Nothing a brain or a setting can reach. */
export const mailTest: { ca?: string; quickMs?: number } = {};
const WAIT = 30_000, MOST = 40 * 1024 * 1024;
const secure = (host: string) => ({ servername: net.isIP(host) ? '' : host, minVersion: 'TLSv1.2' as const, ...(mailTest.ca ? { ca: mailTest.ca } : {}) });

function why(e: any, host: string): MailError {
  if (e instanceof MailError) return e;
  const c = String(e?.code ?? '');
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return new MailError(502, `The mail server ${host} could not be found. Check the address and the internet connection.`);
  if (c === 'ECONNREFUSED' || c === 'ETIMEDOUT' || c === 'EHOSTUNREACH' || c === 'ENETUNREACH') return new MailError(502, `The mail server ${host} does not answer.`);
  if (/CERT|SELF_SIGNED|UNABLE_TO|ALTNAME|SSL|TLS/i.test(c)) return new MailError(502, `The mail server ${host} could not prove who it is, so nothing was sent to it.`);
  return new MailError(502, `The line to the mail server ${host} broke.`);
}

/** A line to a server, read piece by piece. */
class Line {
  sock!: net.Socket; host: string;
  private have: Buffer[] = []; private size = 0; private wake: (() => void) | null = null; private broken: MailError | null = null;
  constructor(host: string) { this.host = host; }
  private take(sock: net.Socket) {
    this.sock = sock;
    sock.on('data', d => { this.have.push(d); this.size += d.length; if (this.size > MOST) this.fail(new MailError(502, 'The mail server sent more than Atlas takes at once.')); this.wake?.(); });
    sock.on('error', e => this.fail(why(e, this.host)));
    sock.on('close', () => this.fail(new MailError(502, `The mail server ${this.host} closed the line.`)));
  }
  fail(e: MailError) { this.broken ??= e; this.sock?.destroy(); this.wake?.(); }
  get dead() { return !!this.broken; }
  private ready(sock: tls.TLSSocket | net.Socket, event: string) {
    return new Promise<void>((ok, no) => {
      const t = setTimeout(() => { sock.destroy(); no(new MailError(502, `The mail server ${this.host} does not answer.`)); }, mailTest.quickMs ?? WAIT);
      sock.once('error', e => { clearTimeout(t); no(why(e, this.host)); });
      sock.once('close', () => { clearTimeout(t); no(why(null, this.host)); });
      sock.once(event, () => { clearTimeout(t); ok(); });
    });
  }
  async open(at: Server, encrypted: boolean) {
    const sock = encrypted ? tls.connect({ host: at.host, port: at.port, ...secure(at.host) }) : net.connect(at.port, at.host);
    await this.ready(sock, encrypted ? 'secureConnect' : 'connect');
    this.take(sock);
  }
  /** From here on the line is encrypted. Anything that came before that is thrown away: it could be somebody else's. */
  async encrypt() {
    const plain = this.sock; plain.removeAllListeners('data'); plain.removeAllListeners('close'); plain.removeAllListeners('error');
    this.have = []; this.size = 0;
    const sock = tls.connect({ socket: plain, ...secure(this.host) });
    await this.ready(sock, 'secureConnect');
    this.take(sock);
  }
  private async more() {
    if (this.broken) throw this.broken;
    await new Promise<void>(ok => {
      const t = setTimeout(() => this.fail(new MailError(504, `The mail server ${this.host} took too long.`)), mailTest.quickMs ?? WAIT);
      this.wake = () => { clearTimeout(t); this.wake = null; ok(); };
    });
    if (this.broken && !this.size) throw this.broken;
  }
  private joined() { if (this.have.length > 1) this.have = [Buffer.concat(this.have)]; return this.have[0] ?? Buffer.alloc(0); }
  async bytes(n: number): Promise<Buffer> {
    if (n > MOST) throw new MailError(502, 'The mail server sent more than Atlas takes at once.');
    while (this.size < n) await this.more();
    const b = this.joined(), out = b.subarray(0, n); this.have = [b.subarray(n)]; this.size -= n;
    return out;
  }
  async line(): Promise<string> {
    let from = 0;
    for (;;) {
      const b = this.joined(), i = b.indexOf(10, from);
      if (i >= 0) return (await this.bytes(i + 1)).toString('utf8').replace(/\r?\n$/, '');
      if (b.length > 1024 * 1024) throw new MailError(502, 'The mail server sent something Atlas cannot read.');
      from = b.length; await this.more();
    }
  }
  write(b: string | Buffer) { if (this.broken) throw this.broken; this.sock.write(b); }
  end() { this.broken ??= new MailError(502, 'The line was closed.'); this.sock?.destroy(); }
}

// ---------- IMAP

type Item = string | Buffer | null | Item[];
/** One answer of the server as lists, texts and pieces of data. Quoted text and data come as Buffer, bare words as string. */
function parse(parts: (string | Buffer)[]): Item[] {
  const top: Item[] = [], stack: Item[][] = [top]; const put = (x: Item) => stack.at(-1)!.push(x);
  for (const p of parts) {
    if (typeof p !== 'string') { put(p); continue; }
    for (let i = 0; i < p.length;) {
      const c = p[i];
      if (c === ' ') { i++; continue; }
      if (c === '(') { const l: Item[] = []; put(l); if (stack.length < 60) stack.push(l); i++; continue; }
      if (c === ')') { if (stack.length > 1) stack.pop(); i++; continue; }
      if (c === '"') { let s = ''; i++; while (i < p.length && p[i] !== '"') { if (p[i] === '\\') i++; s += p[i++] ?? ''; } i++; put(Buffer.from(s)); continue; }
      let e = i, deep = 0; while (e < p.length && (deep || !' ()"'.includes(p[e]))) { if (p[e] === '[') deep++; else if (p[e] === ']') deep = Math.max(0, deep - 1); e++; }
      e = Math.max(e, i + 1); const w = p.slice(i, e); put(w === 'NIL' ? null : w); i = e;
    }
  }
  return top;
}
const text = (x: Item | undefined) => (typeof x === 'string' ? x : Buffer.isBuffer(x) ? x.toString('utf8') : '');

export type Folder = { path: string; name: string; use: '' | 'inbox' | 'sent' | 'drafts' | 'trash' | 'spam' | 'archive' | 'all' };
export type Found = { uid: number; flags: string[]; at: number; size: number; data: Buffer };
const USE: Record<string, Folder['use']> = { '\\sent': 'sent', '\\drafts': 'drafts', '\\trash': 'trash', '\\junk': 'spam', '\\archive': 'archive', '\\all': 'all' };
const NAMES: [Folder['use'], RegExp][] = [['sent', /^sent(?: (?:mail|items|messages))?$/i], ['drafts', /^drafts?$/i], ['trash', /^(?:trash|deleted(?: (?:items|messages))?|bin)$/i], ['spam', /^(?:spam|junk(?: e?-?mail)?)$/i], ['archive', /^archives?$/i]];
/** Folder names in IMAP's own spelling for letters outside plain English. */
const readName = (s: string) => s.replace(/&([^-]*)-/g, (_, b: string) => (b ? Buffer.from(b.replace(/,/g, '/'), 'base64').swap16().toString('utf16le') : '&'));

export class Imap {
  private l: Line; private n = 0; private can = new Set<string>(); private at = ''; private writable = false; validity = 0;
  private constructor(l: Line) { this.l = l; }
  static async open(at: Server, who: SignIn): Promise<Imap> {
    const l = new Line(at.host), me = new Imap(l);
    try {
      await l.open(at, true);
      if (!/^\* (?:OK|PREAUTH)/i.test(await l.line())) throw new MailError(502, `The mail server ${at.host} refused the line.`);
      try { await me.ask(['LOGIN ', { s: who.user }, ' ', { s: who.password }]); }
      catch (e) { if ((e as any).refused) throw new MailError(401, 'The mailbox did not accept this address and password. Many services want a password made for one app, not your usual one.'); throw e; }
      for (const r of await me.ask(['CAPABILITY'])) if (text(r[0]).toUpperCase() === 'CAPABILITY') me.can = new Set(r.slice(1).map(x => text(x).toUpperCase()));
      return me;
    } catch (e) { l.end(); throw e; }
  }
  get dead() { return this.l.dead; }
  close() { if (!this.l.dead) { try { this.l.write(`z${++this.n} LOGOUT\r\n`); } catch { /* it is gone */ } } this.l.end(); }

  /** One answer, with the pieces of data inside it. */
  private async answer(): Promise<(string | Buffer)[]> {
    const out: (string | Buffer)[] = []; let all = 0;
    for (;;) {
      const s = await this.l.line(), m = /\{(\d{1,10})\}$/.exec(s);
      if (!m) { out.push(s); return out; }
      if ((all += Number(m[1])) > MOST || out.length > 4000) throw new MailError(502, 'The mail server sent more than Atlas takes at once.');
      out.push(s.slice(0, m.index), await this.l.bytes(Number(m[1])));
    }
  }
  /** Sends one order. A text ({ s }) is handed over so that nothing in it can become part of the order. */
  private async ask(order: (string | { s: string } | { data: Buffer })[]): Promise<Item[][]> {
    const tag = `a${++this.n}`, got: Item[][] = []; let line = `${tag} `;
    const refused = (s: string) => Object.assign(new MailError(502, `The mail server refused that: ${s.replace(/[^\x20-\x7e]/g, ' ').slice(0, 160)}`), { refused: true });
    const read = async (until: 'more' | 'end'): Promise<void> => {
      for (;;) {
        const a = await this.answer(), s = typeof a[0] === 'string' ? a[0] : '';
        if (s.startsWith('+')) { if (until === 'more') return; continue; }
        if (s.startsWith(tag + ' ')) { const w = s.slice(tag.length + 1); if (/^OK/i.test(w) && until === 'end') return; throw refused(w); }
        if (/^\* BYE/i.test(s)) continue;
        if (s.startsWith('* ')) { got.push(parse([s.slice(2), ...a.slice(1)])); if (got.length > 200_000) throw new MailError(502, 'The mail server sent more than Atlas takes at once.'); }
      }
    };
    for (const p of order) {
      if (typeof p === 'string') { line += p; continue; }
      const b = 'data' in p ? p.data : Buffer.from(p.s);
      if ('s' in p && /^[\x20-\x7e]*$/.test(p.s)) { line += `"${p.s.replace(/["\\]/g, '\\$&')}"`; continue; }
      this.l.write(`${line}{${b.length}}\r\n`); await read('more'); this.l.write(b); line = '';
    }
    this.l.write(line + '\r\n'); await read('end');
    return got;
  }

  async folders(): Promise<Folder[]> {
    const out: Folder[] = [];
    for (const r of await this.ask(['LIST "" "*"'])) {
      if (text(r[0]).toUpperCase() !== 'LIST' || !Array.isArray(r[1])) continue;
      const flags = r[1].map(x => text(x).toLowerCase()), path = text(r[3]); if (!path || flags.includes('\\noselect') || flags.includes('\\nonexistent')) continue;
      const name = readName(path), last = name.split(text(r[2]) || '/').at(-1)!;
      out.push({ path, name, use: path.toUpperCase() === 'INBOX' ? 'inbox' : flags.map(f => USE[f]).find(Boolean) ?? '' });
      // A server that does not say which folder is which: by the usual names, one for each use.
      if (!out.at(-1)!.use) (out.at(-1) as any).last = last;
    }
    for (const [use, re] of NAMES) if (!out.some(f => f.use === use)) { const f = out.find(x => !x.use && re.test((x as any).last ?? '')); if (f) f.use = use; }
    return out.map(({ path, name, use }) => ({ path, name, use }));
  }
  /** Goes to a folder. For reading it is opened so that nothing in it can change, not even "read". */
  async go(folder: string, change = false): Promise<void> {
    if (this.at === folder && (this.writable || !change)) return;
    this.at = '';
    const got = await this.ask([change ? 'SELECT ' : 'EXAMINE ', { s: folder }]);
    this.validity = 0;
    for (const r of got) { const m = /^\[UIDVALIDITY (\d+)\]?/i.exec(r.map(text).join(' ').replace(/^OK /i, '')); if (m) this.validity = Number(m[1]); }
    this.at = folder; this.writable = change;
  }
  /** Numbers of the messages that fit, newest last. `what` is a list of pairs such as ['FROM', 'ann']. */
  async search(what: ([string] | [string, string])[]): Promise<number[]> {
    const far = what.some(w => w[1] && !/^[\x20-\x7e]*$/.test(w[1]));
    const got = await this.ask(['UID SEARCH', ...(far ? [' CHARSET UTF-8'] : []), ...(what.length ? what : [['ALL'] as [string]]).flatMap(([k, v]) => (v === undefined ? [` ${k}`] : [` ${k} `, { s: v }]))]);
    return got.filter(r => text(r[0]).toUpperCase() === 'SEARCH').flatMap(r => r.slice(1).map(x => Number(text(x)))).filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  }
  private async fetch(uids: number[], what: string): Promise<Found[]> {
    if (!uids.length) return [];
    const out: Found[] = [];
    for (const r of await this.ask([`UID FETCH ${uids.join(',')} (UID FLAGS INTERNALDATE RFC822.SIZE ${what})`])) {
      if (text(r[1]).toUpperCase() !== 'FETCH' || !Array.isArray(r[2])) continue;
      const f: Found = { uid: 0, flags: [], at: 0, size: 0, data: Buffer.alloc(0) }, l = r[2];
      for (let i = 0; i + 1 < l.length; i += 2) {
        const k = text(l[i]).toUpperCase(), v = l[i + 1];
        if (k === 'UID') f.uid = Number(text(v)); else if (k === 'FLAGS' && Array.isArray(v)) f.flags = v.map(x => text(x).toLowerCase());
        else if (k === 'INTERNALDATE') f.at = Date.parse(text(v).trim().replace(/-/, ' ').replace(/-/, ' ')) || 0; else if (k === 'RFC822.SIZE') f.size = Number(text(v)) || 0; else if (k.startsWith('BODY[') && Buffer.isBuffer(v)) f.data = v;
      }
      if (uids.includes(f.uid)) out.push(f);
    }
    return out;
  }
  heads(uids: number[]) { return this.fetch(uids, 'BODY.PEEK[HEADER.FIELDS (FROM TO CC REPLY-TO SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES)]'); }
  async message(uid: number, most: number): Promise<Found | null> { return (await this.fetch([uid], `BODY.PEEK[]<0.${most}>`))[0] ?? null; }
  async mark(uids: number[], flag: '\\Seen' | '\\Flagged', on: boolean) { await this.ask([`UID STORE ${uids.join(',')} ${on ? '+' : '-'}FLAGS.SILENT (${flag})`]); }
  async move(uids: number[], to: string) {
    if (this.can.has('MOVE')) { await this.ask([`UID MOVE ${uids.join(',')} `, { s: to }]); return; }
    // Without UIDPLUS, clearing out would also take messages another program marked. Then nothing is moved at all.
    if (!this.can.has('UIDPLUS')) throw new MailError(501, 'This mail server cannot move messages safely, so nothing was moved.');
    await this.ask([`UID COPY ${uids.join(',')} `, { s: to }]);
    await this.ask([`UID STORE ${uids.join(',')} +FLAGS.SILENT (\\Deleted)`]); await this.ask([`UID EXPUNGE ${uids.join(',')}`]);
  }
  async add(folder: string, raw: Buffer, flag: '\\Seen' | '\\Draft') { await this.ask(['APPEND ', { s: folder }, ` (${flag}) `, { data: raw }]); }
}

// ---------- SMTP

/** Hands one message over, or only tries the sign-in when there is no message. All of the addresses are taken, or nothing is sent. */
export async function smtp(at: Server, who: SignIn, msg?: { from: string; to: string[]; raw: Buffer }): Promise<void> {
  const l = new Line(at.host);
  const reply = async (): Promise<{ code: number; words: string }> => { let words = ''; for (;;) { const s = await l.line(), m = /^(\d{3})([ -]?)(.*)$/.exec(s); if (!m) throw new MailError(502, 'The mail server sent something Atlas cannot read.'); words += (words ? '\n' : '') + m[3]; if (m[2] !== '-') return { code: Number(m[1]), words }; if (words.length > 100_000) throw new MailError(502, 'The mail server sent something Atlas cannot read.'); } };
  const say = (s: string) => { l.write(s + '\r\n'); return reply(); };
  const must = (r: { code: number; words: string }, what: string) => { if (r.code >= 200 && r.code < 400) return; throw new MailError(502, `The mail server ${what}: ${r.words.replace(/[^\x20-\x7e]+/g, ' ').slice(0, 200)}`); };
  let handed = false;
  try {
    const direct = at.port !== 587 && at.port !== 25 && at.port !== 2587;
    await l.open(at, direct);
    must(await reply(), 'refused the line');
    let hello = await say('EHLO [127.0.0.1]'); must(hello, 'refused the line');
    if (!direct) {
      if (!/^STARTTLS\b/im.test(hello.words)) throw new MailError(502, `The mail server ${at.host} offers no encrypted line here, so nothing was sent to it.`);
      must(await say('STARTTLS'), 'refused an encrypted line'); await l.encrypt();
      hello = await say('EHLO [127.0.0.1]'); must(hello, 'refused the line');
    }
    const ways = (/^AUTH[ =](.*)$/im.exec(hello.words)?.[1] ?? '').toUpperCase().split(/\s+/), b64 = (s: string) => Buffer.from(s).toString('base64');
    let r: { code: number; words: string };
    if (ways.includes('PLAIN')) r = await say(`AUTH PLAIN ${b64(`\0${who.user}\0${who.password}`)}`);
    else if (ways.includes('LOGIN')) { must(await say('AUTH LOGIN'), 'refused the sign-in'); must(await say(b64(who.user)), 'refused the sign-in'); r = await say(b64(who.password)); }
    else throw new MailError(502, `The mail server ${at.host} offers no way to sign in that Atlas knows.`);
    if (r.code !== 235) throw new MailError(401, 'The mail server did not accept this address and password for sending.');
    if (!msg) { await say('QUIT').catch(() => {}); return; }
    must(await say(`MAIL FROM:<${msg.from}>`), 'refused the sender');
    for (const to of msg.to) must(await say(`RCPT TO:<${to}>`), `refused the address ${to}, so nothing was sent`);
    must(await say('DATA'), 'refused the message');
    handed = true;
    l.write(Buffer.concat([Buffer.from(msg.raw.toString('latin1').replace(/^\./gm, '..'), 'latin1'), Buffer.from(msg.raw.subarray(-2).toString() === '\r\n' ? '.\r\n' : '\r\n.\r\n')]));
    const end = await reply(); handed = false;
    must(end, 'refused the message');
    try { l.write('QUIT\r\n'); } catch { /* it has the message, and that is what counts */ }
  } catch (e) {
    const out = why(e, at.host);
    if (handed) { const u = new MailError(504, 'The line broke at the very end, so nobody can say whether the email went out. Look in the Sent folder before you try again.'); u.unsure = true; throw u; }
    throw out;
  } finally { l.end(); }
}
