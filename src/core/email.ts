// Email: the owner's own mailboxes, for brains to search, read, sort, and write answers in.
//
//   - A mailbox is added by the owner on the Email screen, with a password made for one app. The password stays in a private
//     file in the data folder. It is never shown, logged, or given to a brain, and goes to that mailbox's own servers only.
//   - Reading opens a folder so that nothing in it can change, not even "read".
//   - Sending has three locks, and all three are here, not in the tools, so that no caller gets past them:
//       1. the owner said that this mailbox may be sent from (off to begin with),
//       2. every address the email goes to is on the owner's list of trusted addresses, letter for letter,
//       3. the email is still exactly the one that was shown.
//     Only the owner's screens can change the first two. A yes to one email never adds an address.
//   - What comes in was written by other people: it is cleaned, cut to a size, and never treated as instructions.
import crypto from 'node:crypto';
import fs from './rooms/fs.ts';
import path from 'node:path';
import type { Store } from './store.ts';
import { writeFileAtomic, type Paths } from './paths.ts';
import { clean } from './github.ts';
import { Imap, MailError, smtp, type Folder, type Found, type Server } from './mail/wire.ts';
import { oneLine, plainAddress, readHeaders, readMessage, writeMessage, type Email as Message, type Person } from './mail/message.ts';
import { checkDraft, tidyDraft, type Findings } from './mail/check.ts';

export { MailError } from './mail/wire.ts';
type Account = { id: string; address: string; name: string; password: string; send: boolean; imap: Server; smtp: Server };
/** One email a brain or a screen has seen, by a short name such as m12. */
export type Known = { ref: string; account: string; folder: string; uid: number; validity: number; messageId: string; from: Person; subject: string; at: number };
export type Row = Known & { to: Person[]; unread: boolean; star: boolean; size: number };
export type Draft = { id: number; account: string; to: string[]; cc: string[]; subject: string; text: string; at: number; answers?: { ref?: string; messageId: string; references: string[]; from: Person; subject: string; said: string }; found: Findings; unsure?: boolean;
  job?: string; hand?: boolean };      // the answer it was written in; whether the owner changed it by hand

const MOST_MESSAGE = 12 * 1024 * 1024, MOST_DRAFTS = 100, MOST_TRUSTED = 500, MOST_TO = 20, IDLE = 60_000;
/** Services whose addresses are known. The owner can also type the servers of any other. */
export const SERVICES: { name: string; domains: string[]; imap: string; smtp: string; help: string; no?: string }[] = [
  { name: 'Gmail', domains: ['gmail.com', 'googlemail.com'], imap: 'imap.gmail.com', smtp: 'smtp.gmail.com', help: 'https://myaccount.google.com/apppasswords' },
  { name: 'Forward Email', domains: ['forwardemail.net'], imap: 'imap.forwardemail.net', smtp: 'smtp.forwardemail.net', help: 'https://forwardemail.net/my-account/domains' },
  { name: 'iCloud', domains: ['icloud.com', 'me.com', 'mac.com'], imap: 'imap.mail.me.com', smtp: 'smtp.mail.me.com:587', help: 'https://account.apple.com' },
  { name: 'Yahoo', domains: ['yahoo.com', 'ymail.com'], imap: 'imap.mail.yahoo.com', smtp: 'smtp.mail.yahoo.com', help: 'https://login.yahoo.com/account/security' },
  { name: 'Fastmail', domains: ['fastmail.com', 'fastmail.fm'], imap: 'imap.fastmail.com', smtp: 'smtp.fastmail.com', help: 'https://app.fastmail.com/settings/security' },
  { name: 'Outlook', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com'], imap: '', smtp: '', help: '', no: 'Outlook.com only lets programs in through a Microsoft sign-in, which Atlas does not have yet.' },
];
function server(v: unknown, port: number): Server {
  const m = /^((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::(\d{2,5}))?$/i.exec(typeof v === 'string' ? v.trim() : '');
  if (!m || Number(m[2] ?? port) > 65_535) throw new MailError(400, 'That is not the address of a mail server. It looks like imap.example.com.');
  return { host: m[1].toLowerCase(), port: Number(m[2] ?? port) };
}

/** Who an answer goes to. Answering one's own email goes on writing to the same people. */
export function answerTo(e: Message, own: string): Person { const p = e.replyTo ?? e.from; return p.address === own && e.to[0] ? e.to[0] : p; }

export class Email {
  private store: Store; private paths: Paths;
  private refs = new Map<string, Known>(); private byKey = new Map<string, string>(); private n = 0;
  /** Addresses that stand in emails a brain was shown. */
  private met = new Set<string>();
  /** The short names in the last list, for a model that copies something else out of it. */
  private listed: string[] = [];
  private lines = new Map<string, { imap: Imap; folders: Folder[]; timer?: NodeJS.Timeout }>(); private turn = new Map<string, Promise<unknown>>();
  private sending = new Set<number>();
  changed: () => void = () => {};
  constructor(d: { store: Store; paths: Paths }) { this.store = d.store; this.paths = d.paths; }
  close() { for (const l of this.lines.values()) { clearTimeout(l.timer); l.imap.close(); } this.lines.clear(); }

  // ---------- the owner's choices

  private file(name: string) { return path.join(this.paths.root, name); }
  private read<T>(name: string): T[] { try { const v = JSON.parse(fs.readFileSync(this.file(name), 'utf8')); return Array.isArray(v) ? v : []; } catch { return []; } }
  private accounts(): Account[] { return this.read<Account>('email-accounts.json').filter(a => a && typeof a.id === 'string' && plainAddress(a.address) === a.address); }
  private keep(l: Account[]) { writeFileAtomic(this.file('email-accounts.json'), JSON.stringify(l)); this.changed(); }
  ready() { return this.accounts().length > 0; }
  maySend() { return this.trusted().length > 0 && this.accounts().some(a => a.send); }
  list() { return this.accounts().map(({ password, ...a }) => a); }
  private account(which?: unknown): Account {
    const all = this.accounts(), want = typeof which === 'string' ? which.trim().toLowerCase() : '';
    if (!all.length) throw new MailError(409, 'No mailbox has been added yet. The owner adds one under Tools, Email.');
    const a = want ? all.find(x => x.id === want || x.address === want) : all[0];
    if (!a) throw new MailError(404, `There is no mailbox "${want.slice(0, 80)}" here. There is: ${all.map(x => x.address).join(', ')}.`);
    return a;
  }
  async addAccount(b: any) {
    const address = plainAddress(b?.address), password = typeof b?.password === 'string' ? b.password.trim() : '';
    if (!address) throw new MailError(400, 'That is not an email address.');
    if (!password || password.length > 500 || /[\u0000-\u001f]/.test(password)) throw new MailError(400, 'Paste the password you made for Atlas at your email service.');
    const domain = address.split('@')[1], s = SERVICES.find(x => x.name === b.service) ?? SERVICES.find(x => x.domains.includes(domain));
    if (s?.no) throw new MailError(400, s.no);
    const own = typeof b.imap === 'string' && b.imap.trim();
    if (!s && !own) throw new MailError(400, `Atlas does not know the mail servers of ${domain}. Choose your email service, or type its servers.`);
    const imap = server(own ? b.imap : s!.imap, 993), out = server(own ? b.smtp || String(b.imap).replace(/^imap\./i, 'smtp.').replace(/:\d+$/, '') : s!.smtp, 465);
    // Google shows its app passwords in four groups. The spaces are not part of them.
    const pass = /(?:^|\.)gmail\.com$/.test(imap.host) ? password.replace(/\s+/g, '') : password, send = b.send === true;
    const line = await Imap.open(imap, { user: address, password: pass }); line.close();
    if (send) await smtp(out, { user: address, password: pass });
    const all = this.accounts(), old = all.find(a => a.address === address);
    const a: Account = { id: old?.id ?? crypto.randomBytes(6).toString('hex'), address, name: oneLine(b.name, 80), password: pass, send, imap, smtp: out };
    if (!old && all.length >= 10) throw new MailError(409, 'Ten mailboxes are the most.');
    this.drop(a.id); this.keep(old ? all.map(x => (x === old ? a : x)) : [...all, a]);
    this.store.logChange('owner', `Mailbox ${old ? 'signed in again' : 'added'}: ${address}${send ? ', may send to trusted addresses' : ', reading only'}`, null, null);
    return this.view();
  }
  async setAccount(id: string, b: any) {
    const a = this.account(id);
    if (typeof b?.send !== 'boolean') throw new MailError(400, 'Yes or no is needed');
    if (b.send && !a.send) await smtp(a.smtp, { user: a.address, password: a.password });
    this.keep(this.accounts().map(x => (x.id === a.id ? { ...x, send: b.send } : x)));
    this.store.logChange('owner', `Sending from ${a.address} was turned ${b.send ? 'on, to trusted addresses only' : 'off'}`, null, null);
    return this.view();
  }
  removeAccount(id: string) {
    const a = this.account(id);
    this.drop(a.id); for (const [k, r] of this.refs) if (r.account === a.id) { this.refs.delete(k); this.byKey.delete(this.key(r)); }
    this.keepDrafts(this.drafts().filter(d => d.account !== a.id)); this.keep(this.accounts().filter(x => x.id !== a.id));
    this.store.logChange('owner', `Mailbox removed from Atlas: ${a.address}`, null, null);
    return this.view();
  }
  /** The only addresses anything is ever sent to. */
  trusted(): string[] { const v = this.store.getSetting<unknown>('email.trusted', []); return Array.isArray(v) ? v.filter(x => plainAddress(x) === x) : []; }
  setTrusted(b: any) {
    const a = plainAddress(b?.address), all = this.trusted();
    if (!a) throw new MailError(400, 'That is not one whole email address. Each address is trusted by itself: a whole domain cannot be.');
    if (typeof b.trusted !== 'boolean') throw new MailError(400, 'Yes or no is needed');
    if (b.trusted && !all.includes(a)) { if (all.length >= MOST_TRUSTED) throw new MailError(409, 'That is a lot of addresses. Remove some first.'); this.store.setSetting('email.trusted', [...all, a].sort()); }
    if (!b.trusted) this.store.setSetting('email.trusted', all.filter(x => x !== a));
    this.changed();
    return this.view();
  }
  view() { return { accounts: this.list(), trusted: this.trusted(), drafts: this.drafts().map(d => ({ ...d, answers: d.answers && { from: d.answers.from, subject: d.answers.subject }, print: this.print(d), untrusted: this.untrusted(d), locked: this.locked(d) })).reverse(), services: SERVICES.map(({ name, domains, help, no, imap }) => ({ name, domains, help, no, imap })) }; }

  // ---------- one mailbox, one thing at a time

  private drop(id: string) { const l = this.lines.get(id); if (l) { clearTimeout(l.timer); l.imap.close(); this.lines.delete(id); } }
  private async within<T>(a: Account, fn: (i: Imap, folders: Folder[]) => Promise<T>): Promise<T> {
    const before = this.turn.get(a.id) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(async () => {
      let l = this.lines.get(a.id);
      if (l?.imap.dead) { this.drop(a.id); l = undefined; }
      if (!l) { const imap = await Imap.open(a.imap, { user: a.address, password: a.password }); try { l = { imap, folders: await imap.folders() }; } catch (e) { imap.close(); throw e; } this.lines.set(a.id, l); }
      clearTimeout(l.timer);
      try { return await fn(l.imap, l.folders); }
      finally { if (this.lines.get(a.id) === l) { l.timer = setTimeout(() => this.drop(a.id), IDLE); l.timer.unref(); } }
    });
    this.turn.set(a.id, mine);
    return mine;
  }
  private folder(all: Folder[], want: string): Folder | undefined {
    const w = want.trim().toLowerCase(), use = ({ junk: 'spam', bin: 'trash', deleted: 'trash', 'all mail': 'all', '': 'inbox' } as Record<string, string>)[w] ?? w;
    return all.find(f => f.use === use) ?? all.find(f => f.name.toLowerCase() === w || f.path.toLowerCase() === w);
  }

  // ---------- finding and reading

  private key(r: { account: string; folder: string; validity: number; uid: number }) { return [r.account, r.folder, r.validity, r.uid].join('\0'); }
  private known(r: Omit<Known, 'ref'>): Known {
    const k = this.key(r), had = this.byKey.get(k), ref = had ?? `m${++this.n}`, out = { ...r, ref };
    this.refs.set(ref, out); this.byKey.set(k, ref);
    if (this.refs.size > 3000) { const [old, o] = this.refs.entries().next().value!; this.refs.delete(old); this.byKey.delete(this.key(o)); }
    return out;
  }
  private meet(l: string[]) { for (const a of l) if (a) this.met.add(a.toLowerCase()); if (this.met.size > 20_000) this.met = new Set([...this.met].slice(-10_000)); }
  /** Whether an address comes from somewhere: an email, the owner's list, or what the person said. Everything else a brain made up. */
  private comes(a: string, asked: string) { return this.met.has(a) || this.trusted().includes(a) || this.accounts().some(x => x.address === a) || asked.toLowerCase().includes(a) || this.drafts().some(d => d.hand && d.to.includes(a)); }
  ref(v: unknown): Known {
    const r = this.refs.get(String(v ?? '').trim().toLowerCase().replace(/^#?(\d)/, 'm$1'));
    if (!r) throw new MailError(404, `There is no email called "${String(v).slice(0, 40)}". ${this.listed.length ? `The names in the last list are ${this.listed.slice(0, 25).join(', ')}. Use one of these.` : 'Use find_email first, and then the short name at the start of a line.'}`);
    return r;
  }
  /** quiet: for the owner's own eyes. What a brain may write to does not change by what the owner looked at. */
  private row(a: Account, folder: string, validity: number, f: Found, quiet = false): Row {
    const h = readHeaders(f.data); if (!quiet) this.meet([h.from, ...h.to].map(p => p.address));
    return { ...this.known({ account: a.id, folder, validity, uid: f.uid, messageId: h.messageId, from: h.from, subject: h.subject, at: f.at || h.at }), to: h.to, unread: !f.flags.includes('\\seen'), star: f.flags.includes('\\flagged'), size: f.size };
  }

  async find(q: { account?: unknown; words?: unknown; from?: unknown; to?: unknown; subject?: unknown; days?: unknown; unread?: unknown; folder?: unknown; count?: unknown }, quiet = false): Promise<{ rows: Row[]; total: number; where: string; note: string }> {
    const a = this.account(q.account), t = (v: unknown) => oneLine(v, 200), most = Math.max(1, Math.min(quiet ? 200 : 25, Number(q.count) || 10));
    const DULL = new Set(['the', 'and', 'for', 'from', 'with', 'about', 'email', 'emails', 'mail', 'message', 'my', 'a', 'an', 'of', 'to', 'in', 'on', 're']);
    const said = t(q.words), whole = /^"(.+)"$/.exec(said)?.[1], split = said.split(/\s+/).filter(Boolean), sharp = split.filter(w => !DULL.has(w.toLowerCase())), words = whole ? [whole] : (sharp.length ? sharp : split).slice(0, 6);
    const base: ([string] | [string, string])[] = [];
    for (const [k, v] of [['FROM', t(q.from)], ['TO', t(q.to)], ['SUBJECT', t(q.subject)]]) if (v) base.push([k, v]);
    if (q.unread === true) base.push(['UNSEEN']);
    const days = Number(q.days); if (days > 0) base.push([`SINCE ${new Date(Date.now() - Math.min(days, 36_500) * 86_400_000).toDateString().replace(/^\w+ (\w+) 0?(\d+) (\d+)$/, '$2-$1-$3')}`]);
    return this.within(a, async (i, all) => {
      const f = this.folder(all, t(q.folder)); if (!f) throw new MailError(404, `There is no folder "${t(q.folder)}". There is: ${all.map(x => x.name).slice(0, 40).join(', ')}.`);
      const look = async (at: Folder): Promise<{ uids: number[]; note: string }> => {
        await i.go(at.path);
        const got = await i.search([...base, ...words.map(w => ['TEXT', w] as [string, string])]);
        if (got.length || words.length < 2) return { uids: got, note: '' };
        // Nothing has all of the words. A person remembers a word wrongly now and then: those with the most of them come first.
        const hits = new Map<number, number>();
        for (const w of words) for (const u of await i.search([...base, ['TEXT', w]])) hits.set(u, (hits.get(u) ?? 0) + 1);
        const top = Math.max(0, ...hits.values());
        return { uids: [...hits].filter(([, n]) => n === top).map(([u]) => u).sort((x, y) => x - y), note: top ? `No email has all of these words. These have ${top} of the ${words.length}.` : '' };
      };
      let at = f, got = await look(f);
      const wide = all.find(x => x.use === 'all') ?? all.find(x => x.use === 'archive');
      if (!got.uids.length && !t(q.folder) && wide && (base.length || words.length) && q.unread !== true) { at = wide; got = await look(wide); if (got.uids.length) got.note = `Not in the inbox. Found in "${wide.name}". ${got.note}`.trim(); }
      const rows = (await i.heads(got.uids.slice(-most))).map(x => this.row(a, at.path, i.validity, x, quiet)).sort((x, y) => y.at - x.at);
      if (!quiet) this.listed = rows.map(r => r.ref);
      return { rows, total: got.uids.length, where: `${a.address}, ${at.name}`, note: got.note };
    });
  }
  /** For code, not for a brain: recent emails that fit any of several fixed searches, newest first, with their text. Opened so that nothing changes. */
  async sweep(id: string, any: [string, string][], days: number, most: number): Promise<{ list: { at: number; email: Message }[]; more: number }> {
    const a = this.account(id), since = new Date(Date.now() - days * 86_400_000).toDateString().replace(/^\w+ (\w+) 0?(\d+) (\d+)$/, '$2-$1-$3');
    return this.within(a, async (i, all) => {
      const whole = all.find(f => f.use === 'all'), places = whole ? [whole] : all.filter(f => f.use === 'inbox' || f.use === 'archive'), heads: { at: number; uid: number; folder: string }[] = [], list: { at: number; email: Message }[] = [], seen = new Set<string>();
      for (const f of places) {
        await i.go(f.path); const uids = new Set<number>();
        for (const x of any) for (const u of await i.search([[`SINCE ${since}`], x])) uids.add(u);
        // Higher numbers came later. More than this are not even looked at.
        for (const h of await i.heads([...uids].sort((x, y) => x - y).slice(-most * 2))) heads.push({ at: h.at, uid: h.uid, folder: f.path });
      }
      heads.sort((x, y) => y.at - x.at);
      for (const f of places) {
        const mine = heads.slice(0, most).filter(h => h.folder === f.path); if (mine.length) await i.go(f.path);
        for (const h of mine) { const m = await i.message(h.uid, 400_000); if (!m) continue; const email = readMessage(m.data); if (email.messageId && seen.has(email.messageId)) continue; seen.add(email.messageId); list.push({ at: h.at || email.at, email }); }
      }
      return { list: list.sort((x, y) => y.at - x.at), more: Math.max(0, heads.length - most) };
    });
  }
  /** For code, not for a brain: who wrote the unread emails of the inbox, and about what. No text is read, nothing is marked, and no short names are given out. */
  async unread(id: string, days: number, most: number): Promise<{ list: { id: string; from: Person; subject: string; at: number; star: boolean }[]; total: number }> {
    const a = this.account(id), since = new Date(Date.now() - days * 86_400_000).toDateString().replace(/^\w+ (\w+) 0?(\d+) (\d+)$/, '$2-$1-$3');
    return this.within(a, async (i, all) => {
      const f = this.folder(all, 'inbox'); if (!f) return { list: [], total: 0 };
      await i.go(f.path); const uids = (await i.search([['UNSEEN'], [`SINCE ${since}`]])).sort((x, y) => x - y);
      const list = (await i.heads(uids.slice(-most))).map(x => { const h = readHeaders(x.data), at = x.at || h.at; return { id: h.messageId || `${h.from.address} ${at} ${h.subject}`, from: h.from, subject: h.subject, at, star: x.flags.includes('\\flagged') }; });
      return { list: list.sort((x, y) => y.at - x.at), total: uids.length };
    });
  }
  private async fetch(i: Imap, k: Known, quiet = false): Promise<Message> {
    const again = quiet ? 'Look at the list again.' : 'Search again with find_email.';
    await i.go(k.folder);
    if (i.validity !== k.validity) throw new MailError(409, `The mailbox was put in a new order. ${again}`);
    const f = await i.message(k.uid, MOST_MESSAGE);
    if (!f) throw new MailError(404, `This email is not there any more. It was moved or deleted. ${again}`);
    const e = readMessage(f.data); if (!quiet) this.meet([...[e.from, ...(e.replyTo ? [e.replyTo] : []), ...e.to, ...e.cc].map(p => p.address), ...(e.text.slice(0, 200_000).match(/[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g) ?? [])]);
    return e;
  }
  async open(v: unknown, quiet = false): Promise<{ known: Known; email: Message; account: string }> {
    if (quiet && !this.refs.has(String(v))) throw new MailError(404, 'This email is not in the list any more. Look at the list again.');
    const k = this.ref(v), a = this.account(k.account);
    return { known: k, email: await this.within(a, i => this.fetch(i, k, quiet)), account: a.address };
  }
  /** The whole talk an email belongs to, oldest first, answers of the owner included. */
  async talk(v: unknown, most = 12): Promise<{ list: { known: Known; email: Message }[]; more: number }> {
    const k = this.ref(v), a = this.account(k.account);
    return this.within(a, async (i, all) => {
      const one = await this.fetch(i, k), root = one.references[0] ?? (one.inReplyTo || one.messageId);
      if (!root) return { list: [{ known: k, email: one }], more: 0 };
      const places = [...new Set([k.folder, ...(all.some(f => f.use === 'all') ? all.filter(f => f.use === 'all') : all.filter(f => ['inbox', 'sent', 'archive'].includes(f.use))).map(f => f.path)])];
      const found = new Map<string, Known>([[one.messageId || k.ref, k]]);
      for (const p of places) {
        await i.go(p); const uids = new Set<number>();
        for (const x of [['HEADER Message-ID', root], ['HEADER References', root], ['HEADER In-Reply-To', root]] as [string, string][]) for (const u of await i.search([x])) uids.add(u);
        for (const f of await i.heads([...uids].slice(-60))) { const r = this.row(a, p, i.validity, f); if (!found.has(r.messageId)) found.set(r.messageId || r.ref, r); }
      }
      const inOrder = [...found.values()].sort((x, y) => x.at - y.at), list: { known: Known; email: Message }[] = [];
      for (const r of inOrder.slice(-most)) list.push({ known: r, email: r.ref === k.ref ? one : await this.fetch(i, r) });
      return { list, more: Math.max(0, inOrder.length - most) };
    });
  }
  async sort(refs: Known[], what: string): Promise<string> {
    if (!refs.length || refs.length > 25) throw new MailError(400, 'Name one to 25 emails.');
    if (new Set(refs.map(r => r.account + '\0' + r.folder)).size > 1) throw new MailError(400, 'These emails are in different folders. Sort those of one folder at a time.');
    const a = this.account(refs[0].account), uids = refs.map(r => r.uid);
    return this.within(a, async (i, all) => {
      const flag = ({ read: ['\\Seen', true], unread: ['\\Seen', false], star: ['\\Flagged', true], unstar: ['\\Flagged', false] } as Record<string, ['\\Seen' | '\\Flagged', boolean]>)[what];
      const to = flag ? undefined : what === 'archive' ? all.find(f => f.use === 'archive') ?? all.find(f => f.use === 'all') : all.find(f => f.use === what && ['trash', 'spam', 'inbox'].includes(what));
      if (!flag && !to) throw new MailError(400, `This mailbox has no folder for "${what.slice(0, 20)}", so nothing was moved.`);
      await i.go(refs[0].folder, true);
      if (refs.some(r => r.validity !== i.validity)) throw new MailError(409, 'The mailbox was put in a new order. Search again with find_email.');
      if (flag) { await i.mark(uids, ...flag); return `Marked as ${({ star: 'starred', unstar: 'not starred' } as Record<string, string>)[what] ?? what}.`; }
      if (to!.path === refs[0].folder) return `They are in "${to!.name}" already.`;
      await i.move(uids, to!.path); return `Moved to "${to!.name}".`;
    });
  }

  // ---------- drafts: kept in Atlas, sent by nobody until the owner says so

  drafts(): Draft[] { return this.read<Draft>('email-drafts.json').filter(d => d && Number.isInteger(d.id)); }
  private keepDrafts(l: Draft[]) { writeFileAtomic(this.file('email-drafts.json'), JSON.stringify(l.slice(-MOST_DRAFTS))); this.changed(); }
  draft(id: unknown): Draft { const d = this.drafts().find(x => x.id === Number(id)); if (!d) throw new MailError(404, `There is no draft number ${String(id).slice(0, 12)}.`); return d; }
  /** What was shown, in one word: anything that would go out differently gives another one. */
  print(d: Draft) { return crypto.createHash('sha256').update(JSON.stringify([d.id, d.account, d.to, d.cc, d.subject, d.text, d.answers?.messageId ?? ''])).digest('hex'); }
  private who(v: unknown, what: string): string[] {
    const l = (typeof v === 'string' ? v.split(/[,;\n]/) : Array.isArray(v) ? v : []).map(x => String(x).trim()).filter(Boolean);
    return [...new Set(l.map(x => { const a = plainAddress(x) || plainAddress(/^[^<>@]*<([^<>\s]+)>$/.exec(x)?.[1]); if (!a) throw new MailError(400, `"${x.slice(0, 80)}" under ${what} is not an email address. Use the address itself, such as ann@example.com. Never make one up: find_email shows the address of anybody who has written.`); return a; }))];
  }
  /** Writes a draft, or writes one anew. `asked` is what the person said, so that made-up facts stand out. */
  async write(b: { draft?: unknown; answer?: unknown; to?: unknown; cc?: unknown; subject?: unknown; text?: unknown; account?: unknown }, asked = '', brain?: { job: string }): Promise<Draft> {
    const all = this.drafts(); let old = b.draft === undefined ? undefined : this.draft(b.draft);
    if (old && this.sending.has(old.id)) throw new MailError(409, 'This draft is being sent right now.');
    let account = old ? this.account(old.account) : this.account(b.account), answers = old?.answers;
    if (b.answer !== undefined && b.answer !== '') {
      const o = await this.open(b.answer, !brain), e = o.email; account = this.account(o.known.account);
      answers = { ref: o.known.ref, messageId: e.messageId, references: [...e.references, ...(e.messageId ? [e.messageId] : [])].slice(-20), from: answerTo(e, account.address), subject: e.subject, said: `${e.from.name} ${e.from.address}\n${e.subject}\n${e.text}\n${e.quoted}`.slice(0, 40_000) };
    }
    const to = b.to !== undefined && b.to !== '' ? this.who(b.to, 'to') : old?.to.length && b.answer === undefined ? old.to : answers ? this.who(answers.from.address, 'the sender') : [];
    if (!to.length) throw new MailError(400, 'Say who it goes to: an address in "to", or in "answer" the short name of the email it answers.');
    const made = (l: string[]) => { for (const x of l) if (brain && !this.comes(x, asked)) throw new MailError(400, `${x} stands neither in what the person said nor in an email you have seen, so no draft was written. Never make an address up. Look for the person with find_email, and if there is none, ask for the address.`); };
    made(to);
    const cc = b.cc !== undefined ? this.who(b.cc, 'cc').filter(x => !to.includes(x)) : old?.cc ?? []; made(cc);
    if (to.length + cc.length > MOST_TO) throw new MailError(400, `One email goes to ${MOST_TO} addresses at the most.`);
    // Told to repair or change a draft, small models write a second one beside it. The one that was meant is written anew.
    if (brain && !old) {
      old = all.filter(d => !d.hand && !d.unsure && !this.sending.has(d.id) && d.account === account.id && (d.job === brain.job || Date.now() - d.at < 2 * 3_600_000)
        && (answers?.messageId ? d.answers?.messageId === answers.messageId : !d.answers && d.to.join() === to.join() && (!b.subject || !d.subject || oneLine(b.subject, 250).toLowerCase() === d.subject.toLowerCase() || (d.job === brain.job && d.found.must.length > 0)))).at(-1);
    }
    const re = answers ? (/^re\s*:/i.test(answers.subject) ? answers.subject : `Re: ${answers.subject}`) : '';
    const subject = oneLine(b.subject, 250) || old?.subject || re, text = b.text === undefined && old ? old.text : tidyDraft(clean(b.text, 50_000), brain || !old ? account.name : '', !!brain);
    const d: Draft = { id: old?.id ?? Math.max(0, ...all.map(x => x.id), this.store.getSetting('email.lastDraft', 0)) + 1, account: account.id, to, cc, subject, text, at: Date.now(), ...(answers ? { answers } : {}), ...(brain ? { job: brain.job } : { hand: true }), found: { must: [], look: [] } };
    d.found = checkDraft(d, { me: account.name, them: answers?.from.name, known: `${asked}\n${answers?.said ?? ''}\n${old ? old.answers?.said ?? '' : ''}\n${account.name} ${account.address}` });
    // An email the owner answers by hand stays in the mailbox: its words were only needed for the check above.
    if (!brain && !old && d.answers) d.answers = { ...d.answers, said: '' };
    if (!old) this.store.run("INSERT INTO settings (key, value) VALUES ('email.lastDraft', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(d.id));
    // Others may have been written while the email that is answered was fetched.
    this.keepDrafts([...this.drafts().filter(x => x.id !== d.id), d]);
    return d;
  }
  removeDraft(id: unknown) { const d = this.draft(id); if (this.sending.has(d.id)) throw new MailError(409, 'This draft is being sent right now.'); this.keepDrafts(this.drafts().filter(x => x.id !== d.id)); }
  from(d: Draft) { return this.account(d.account).address; }
  untrusted(d: Draft): string[] { const ok = new Set(this.trusted()); return [...d.to, ...d.cc].filter(a => !ok.has(a)); }
  /** Why this draft cannot be sent now, in plain words, or nothing. */
  locked(d: Draft): string {
    const a = this.accounts().find(x => x.id === d.account), no = this.untrusted(d);
    if (!a) return 'Its mailbox is not in Atlas any more.';
    if (no.length || !d.to.length) return `${no.join(', ') || 'Nobody'} is not on the list of trusted addresses. Only the owner can add an address, under Tools, Email.`;
    if (!a.send) return `Sending from ${a.address} is turned off. Only the owner can turn it on, under Tools, Email.`;
    if (d.unsure) return 'Nobody can say whether this one went out already. Look in the Sent folder of the mailbox. If it is not there, write it anew.';
    return '';
  }
  /** Sends a draft that is still exactly what was shown (its print). This is the only place in Atlas an email goes out. */
  async send(id: unknown, shown: string): Promise<{ draft: Draft; copy: boolean }> {
    const d = this.draft(id);
    if (this.sending.has(d.id)) throw new MailError(409, 'This draft is being sent right now.');
    if (typeof shown !== 'string' || shown !== this.print(d)) throw new MailError(409, 'This email was changed after it was shown, so it was not sent. Look at it again.');
    const no = this.locked(d); if (no) throw new MailError(403, `It was not sent. ${no}`);
    if (!d.text.trim() || !d.subject.trim()) throw new MailError(400, 'It was not sent, because its text or its subject is empty.');
    const a = this.account(d.account), m = writeMessage({ from: { name: a.name, address: a.address }, to: d.to, cc: d.cc, subject: d.subject, text: d.text, inReplyTo: d.answers?.messageId, references: d.answers?.references });
    this.sending.add(d.id);
    try { await smtp(a.smtp, { user: a.address, password: a.password }, { from: a.address, to: [...d.to, ...d.cc], raw: m.raw }); }
    catch (e) { if ((e as MailError).unsure) this.keepDrafts(this.drafts().map(x => (x.id === d.id ? { ...x, unsure: true } : x))); throw e; }
    finally { this.sending.delete(d.id); }
    this.keepDrafts(this.drafts().filter(x => x.id !== d.id));
    // From here on it is out. Nothing that goes wrong below may look as if it was not.
    let copy = false;
    try {
      copy = await this.within(a, async (i, all) => {
        const sent = all.find(f => f.use === 'sent'); if (!sent) return false;
        // Many services put a copy there by themselves, a moment later.
        for (const wait of [0, 1500]) { await new Promise(r => setTimeout(r, wait)); await i.go(sent.path); if ((await i.search([['HEADER Message-ID', m.messageId]])).length) return true; }
        if (/(?:^|\.)gmail\.com$/.test(a.imap.host)) return true;
        await i.add(sent.path, m.raw, '\\Seen'); return true;
      });
    } catch { /* said below */ }
    return { draft: d, copy };
  }
  /** Puts a draft in the Drafts folder of the mailbox, for the owner to finish in their own mail program. Nothing is sent. */
  async handOver(id: unknown): Promise<string> {
    const d = this.draft(id), a = this.account(d.account), m = writeMessage({ from: { name: a.name, address: a.address }, to: d.to, cc: d.cc, subject: d.subject, text: d.text, inReplyTo: d.answers?.messageId, references: d.answers?.references });
    return this.within(a, async (i, all) => { const f = all.find(x => x.use === 'drafts'); if (!f) throw new MailError(404, 'This mailbox has no folder for drafts.'); await i.add(f.path, m.raw, '\\Draft'); return f.name; });
  }
}
