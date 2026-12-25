// A stand-in for a mail service, on this PC only: a small IMAP and SMTP server with one mailbox in memory. For tests, for
// trying the Email tab, and for trying real models on pretend emails. Nothing it is given ever leaves this PC.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type net from 'node:net';
import tls from 'node:tls';
import type { AddressInfo } from 'node:net';

export type Mail = { uid: number; flags: Set<string>; at: number; raw: Buffer };
type Folder = { use: string; validity: number; next: number; mails: Mail[] };
export type FakeMail = Awaited<ReturnType<typeof fakeMail>>;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number) => String(n).padStart(2, '0');

/** A certificate for 127.0.0.1, made up on the spot. */
export function madeUpCertificate(dir: string, openssl = 'openssl') {
  const key = path.join(dir, 'mail-key.pem'), cert = path.join(dir, 'mail-cert.pem');
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  return { key: fs.readFileSync(key, 'utf8'), cert: fs.readFileSync(cert, 'utf8') };
}
/** A plain email as it would arrive. */
export const letter = (o: { from: string; to?: string; subject: string; text: string; id: string; at?: number; reply?: string; refs?: string[]; more?: string[]; type?: string }) => Buffer.from([
  ...(o.more ?? []), `From: ${o.from}`, `To: ${o.to ?? 'Rosa Lind <rosa@home.example>'}`, `Subject: ${o.subject}`, `Date: ${new Date(o.at ?? Date.now()).toUTCString()}`, `Message-ID: <${o.id}>`,
  ...(o.reply ? [`In-Reply-To: <${o.reply}>`, `References: ${(o.refs ?? [o.reply]).map(r => `<${r}>`).join(' ')}`] : []), 'MIME-Version: 1.0', `Content-Type: ${o.type ?? 'text/plain; charset=utf-8'}`, '', o.text.replace(/\r?\n/g, '\r\n'), ''].join('\r\n'));

export async function fakeMail(o: { key: string; cert: string; user?: string; password?: string; can?: string }) {
  const user = o.user ?? 'rosa@home.example', password = o.password ?? 'pretend-app-password';
  const folder = (use: string): Folder => ({ use, validity: 7, next: 1, mails: [] });
  const folders = new Map<string, Folder>([['INBOX', folder('')], ['Sent', folder('\\Sent')], ['Drafts', folder('\\Drafts')], ['Trash', folder('\\Trash')], ['Archive', folder('\\Archive')], ['Junk', folder('\\Junk')]]);
  /** sent: every message this server was asked to deliver. orders: every IMAP order, passwords left out. */
  const sent: { from: string; to: string[]; raw: string }[] = [], orders: string[] = [], open = new Set<net.Socket>(), set = { refuse: '', cutAtEnd: false, keepsCopy: false };
  const put = (where: string, raw: Buffer, flags: string[] = [], at = Date.now()) => { const f = folders.get(where)!, m = { uid: f.next++, flags: new Set(flags), at, raw }; f.mails.push(m); return m.uid; };
  const track = (s: net.Socket) => { open.add(s); s.on('close', () => open.delete(s)); s.on('error', () => {}); };

  const imap = tls.createServer({ key: o.key, cert: o.cert }, sock => {
    track(sock); sock.write('* OK pretend mail\r\n');
    let buf = Buffer.alloc(0), args: (string | Buffer)[] = [], need = -1, at: Folder | null = null, change = false, inn = false;
    const say = (s: string) => sock.write(s + '\r\n');
    const run = () => {
      // The order as words; texts and data that were handed over are put back whole.
      const words: string[] = []; let raw: Buffer | null = null;
      for (const a of args) { if (typeof a !== 'string') { words.push(a.toString('utf8')); raw = a; continue; } for (const m of a.matchAll(/"((?:[^"\\]|\\.)*)"|\([^)]*\)|[^\s"]*\[[^\]]*\]\S*|[^\s"]+/g)) words.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[0]); }
      const whole = args.map(a => (typeof a === 'string' ? a : '{…}')).join(''); args = [];
      const tag = words.shift()!; let cmd = (words.shift() ?? '').toUpperCase(); const uid = cmd === 'UID'; if (uid) cmd = (words.shift() ?? '').toUpperCase();
      orders.push(cmd === 'LOGIN' ? 'LOGIN' : whole.slice(tag.length + 1));
      const ok = (s = 'done') => say(`${tag} OK ${s}`), no = (s: string) => say(`${tag} NO ${s}`);
      if (cmd === 'CAPABILITY') { say(`* CAPABILITY IMAP4rev1 ${o.can ?? 'MOVE UIDPLUS'}`); return ok(); }
      if (cmd === 'LOGOUT') { say('* BYE'); ok(); sock.end(); return; }
      if (cmd === 'LOGIN') { inn = words[0] === user && words[1] === password; return inn ? ok() : no('[AUTHENTICATIONFAILED] Invalid credentials'); }
      if (!inn) return no('sign in first');
      if (cmd === 'LIST') { for (const [n, f] of folders) say(`* LIST (\\HasNoChildren${f.use ? ' ' + f.use : ''}) "/" "${n}"`); return ok(); }
      if (cmd === 'SELECT' || cmd === 'EXAMINE') { at = folders.get(words[0]) ?? null; if (!at) return no('no such folder'); change = cmd === 'SELECT'; say(`* ${at.mails.length} EXISTS`); say(`* OK [UIDVALIDITY ${at.validity}] ok`); return ok(); }
      if (cmd === 'APPEND') { put(words[0], raw!, [...(words[1] ?? '').matchAll(/\\\w+/g)].map(m => m[0])); return ok(); }
      if (!at) return no('no folder');
      const box = at, chosen = () => { const ids = new Set(words[0].split(',').map(Number)); return box.mails.filter(m => ids.has(m.uid)); };
      if (cmd === 'SEARCH') {
        if (words[0] === 'CHARSET') words.splice(0, 2);
        let left = box.mails;
        while (words.length) {
          const k = words.shift()!.toUpperCase(), head = (m: Mail) => m.raw.toString('utf8').split('\r\n\r\n')[0].replace(/\r\n\s+/g, ' ');
          const has = (n: string, v: string) => (m: Mail) => head(m).split('\r\n').some(l => l.toLowerCase().startsWith(n.toLowerCase() + ':') && l.toLowerCase().includes(v.toLowerCase()));
          if (k === 'ALL') continue; if (k === 'UNSEEN') { left = left.filter(m => !m.flags.has('\\Seen')); continue; }
          const v = words.shift() ?? '';
          if (k === 'TEXT') left = left.filter(m => m.raw.toString('utf8').toLowerCase().includes(v.toLowerCase())); else if (k === 'SINCE') left = left.filter(m => m.at >= Date.parse(v.replace(/-/g, ' ')));
          else if (k === 'HEADER') { const x = words.shift() ?? ''; left = left.filter(has(v, x)); } else left = left.filter(has(k, v));
        }
        say(`* SEARCH ${left.map(m => m.uid).join(' ')}`); return ok();
      }
      if (cmd === 'FETCH') {
        for (const m of chosen()) {
          const part = /BODY\.PEEK\[\]<0\.(\d+)>/i.exec(whole), d = part ? m.raw.subarray(0, Number(part[1])) : Buffer.concat([m.raw.subarray(0, m.raw.indexOf('\r\n\r\n')), Buffer.from('\r\n\r\n')]), t = new Date(m.at);
          sock.write(`* ${box.mails.indexOf(m) + 1} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}) INTERNALDATE "${two(t.getUTCDate())}-${MONTH[t.getUTCMonth()]}-${t.getUTCFullYear()} ${two(t.getUTCHours())}:${two(t.getUTCMinutes())}:${two(t.getUTCSeconds())} +0000" RFC822.SIZE ${m.raw.length} ${part ? 'BODY[]<0>' : 'BODY[HEADER.FIELDS (FROM TO)]'} {${d.length}}\r\n`); sock.write(d); say(')');
        }
        return ok();
      }
      if (!change) return no('opened for reading only');
      if (cmd === 'STORE') { for (const m of chosen()) for (const f of whole.match(/\\\w+/g) ?? []) if (whole.includes('+FLAGS')) m.flags.add(f); else m.flags.delete(f); return ok(); }
      if (cmd === 'MOVE' || cmd === 'COPY') { const to = words[1]; if (!folders.has(to)) return no('no such folder'); for (const m of chosen()) { put(to, m.raw, [...m.flags], m.at); if (cmd === 'MOVE') box.mails.splice(box.mails.indexOf(m), 1); } return ok(); }
      if (cmd === 'EXPUNGE') { for (const m of chosen()) if (m.flags.has('\\Deleted')) box.mails.splice(box.mails.indexOf(m), 1); return ok(); }
      say(`${tag} BAD what?`);
    };
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (need >= 0) { if (buf.length < need) return; args.push(Buffer.from(buf.subarray(0, need))); buf = buf.subarray(need); need = -1; continue; }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const l = buf.subarray(0, i).toString('utf8'), m = /\{(\d+)\}$/.exec(l); buf = buf.subarray(i + 2);
        args.push(m ? l.slice(0, m.index) : l);
        if (m) { need = Number(m[1]); say('+ go on'); } else run();
      }
    });
  });

  const smtp = tls.createServer({ key: o.key, cert: o.cert }, sock => {
    track(sock); sock.write('220 pretend mail\r\n');
    let buf = '', from = '', to: string[] = [], data = false, inn = false; const say = (s: string) => sock.write(s + '\r\n');
    sock.on('data', d => {
      buf += d.toString('latin1');
      for (;;) {
        if (data) {
          const e = buf.indexOf('\r\n.\r\n'); if (e < 0) return;
          const raw = buf.slice(0, e + 2).replace(/^\.\./gm, '.'); buf = buf.slice(e + 5); data = false;
          sent.push({ from, to, raw: Buffer.from(raw, 'latin1').toString('utf8') });
          if (set.cutAtEnd) { sock.destroy(); return; }
          if (set.keepsCopy) put('Sent', Buffer.from(raw, 'latin1'), ['\\Seen']);
          say('250 taken'); continue;
        }
        const i = buf.indexOf('\r\n'); if (i < 0) return;
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (/^EHLO/i.test(l)) { say('250-pretend'); say('250 AUTH PLAIN LOGIN'); } else if (/^AUTH PLAIN /i.test(l)) { inn = Buffer.from(l.slice(11), 'base64').toString() === `\0${user}\0${password}`; say(inn ? '235 in' : '535 no'); }
        else if (/^QUIT/i.test(l)) { say('221 bye'); sock.end(); } else if (!inn) say('530 sign in first');
        else if (/^MAIL FROM:/i.test(l)) { from = /<(.*)>/.exec(l)![1]; to = []; say('250 ok'); } else if (/^RCPT TO:/i.test(l)) { const a = /<(.*)>/.exec(l)![1]; if (a === set.refuse) say('550 nobody here'); else { to.push(a); say('250 ok'); } }
        else if (/^DATA/i.test(l)) { data = true; say('354 go on'); } else say('500 what?');
      }
    });
  });
  for (const s of [imap, smtp]) await new Promise<void>(r => s.listen(0, '127.0.0.1', () => r()));
  const at = (s: tls.Server) => `localhost:${(s.address() as AddressInfo).port}`;
  return { user, password, folders, sent, orders, set, put, imap: at(imap), smtp: at(smtp),
    close: async () => { for (const s of open) s.destroy(); for (const s of [imap, smtp]) await new Promise<void>(r => s.close(() => r())); } };
}
