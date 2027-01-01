// Safety: the few protections a person can choose, and the checks that show they are working.
//   - where work may be sent (this PC only, the home network too, or internet services too)
//   - an optional PIN that is asked for before anything is changed
//   - how long pictures are kept, and deleting pictures and records on request
//   - a new sign-in key, and one-time codes for opening the screens in a browser
//   - a list of checks in plain words
import { clearAiLog } from './log.ts';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { execFileSync } from 'node:child_process';
import type { Store } from './store.ts';
import { writeFileAtomic, type Paths } from './paths.ts';
import { ownSignIn, runsOnInternet, type Brain } from './brains/types.ts';
import { verifyEngineFiles } from './engines/fetch.ts';

export type Reach = 'pc' | 'home' | 'internet';
const WIDTH: Record<Reach, number> = { pc: 0, home: 1, internet: 2 };
export const REACH_WORDS: Record<Reach, string> = { pc: 'this PC only', home: 'this PC and your home network', internet: 'this PC, your home network and internet services' };
const KEEP_DAYS = [1, 7, 30];

/** An error the screens can show as it is, with the right kind of refusal. */
export class SafetyError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

/** Where a numeric address is: this PC, a private (home) network, or the internet. */
export function reachOfAddress(ip: string): Reach {
  let a = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (mapped) a = mapped[1];
  if (net.isIPv4(a)) {
    const [p, q] = a.split('.').map(Number);
    if (p === 127 || a === '0.0.0.0') return 'pc';
    if (p === 10 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168) || (p === 169 && q === 254) || (p === 100 && q >= 64 && q <= 127)) return 'home';
    return 'internet';
  }
  if (net.isIPv6(a)) {
    if (a === '::1' || a === '::') return 'pc';
    if (/^f[cd]/.test(a) || /^fe[89ab]/.test(a)) return 'home';
    return 'internet';
  }
  return 'internet';
}

/** Where a web address really leads. A name is looked up, and the furthest place it leads to counts. */
export async function reachOfUrl(url: string, lookup: (host: string) => Promise<string[]> = async h => (await dns.lookup(h, { all: true })).map(x => x.address)): Promise<Reach> {
  let host: string;
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; host = u.hostname.replace(/^\[|\]$/g, ''); } catch { throw new SafetyError(400, 'That address is not a web address'); }
  if (net.isIP(host)) return reachOfAddress(host);
  if (host === 'localhost') return 'pc';      // only the plain name: anything else is looked up like any other name
  let found: string[];
  try { found = await lookup(host); } catch { throw new SafetyError(400, 'That address could not be found. Check the spelling.'); }
  if (!found.length) throw new SafetyError(400, 'That address could not be found. Check the spelling.');
  return found.map(reachOfAddress).sort((x, y) => WIDTH[y] - WIDTH[x])[0];
}

type Deps = {
  store: Store; paths: Paths;
  brains: () => Brain[];
  listening: () => string;                     // the address the screens are served on
  programDir?: string;                         // where the program's own files are
  picturesDir: string;
  setToken: (t: string) => void;
  lookup?: (host: string) => Promise<string[]>;
};

export type Check = { id: string; state: 'good' | 'attention' | 'info'; title: string; detail: string };

/** What a setting is called on the screens. Settings that only record where Atlas is (not a choice of the owner's) are left out of the list of changes. */
const SETTING_WORDS: Record<string, string> = {
  'talks.keep': 'Keeping your conversations was turned on or off', 'safety.reach': 'Where work may be sent was changed', 'safety.modelDownloads': 'Model downloads were turned on or off', 'safety.updates': 'Looking for new versions of Atlas once a day was turned on or off', 'safety.keepPicturesDays': 'How long pictures are kept was changed',
  'safety.gitRemote': 'Sending and fetching project versions was turned on or off', 'safety.connectors': 'Connectors were turned on or off', 'others.allowed': 'Requests from other people were turned on or off',
  'models.runMode': 'How models run (graphics card only, or shared with the processor) was changed', 'governor.marginMb': 'The spare room kept on the graphics card was changed', 'governor.idleUnloadMs': 'How soon idle models are unloaded was changed',
  'models.together': 'Which models stay loaded was changed',
  'tuning.byItself': 'Testing new models by itself was turned on or off',
  'tools.policy': 'A tool was set to ask, allow or off', 'tools.enabled': 'Tools were turned on or off', 'tools.trusted': 'The list of things Atlas may do without asking was changed', 'ownTools': 'Your own tools were changed', 'terminal.workspaces': 'Where commands may be run was changed',
  'workspaces': 'Your workspaces were changed', 'connectors': 'Your connectors were changed', 'github.signIn': 'How Atlas signs in to GitHub was changed', 'door.mode': 'How other people reach this PC was changed', 'door.port': 'The port for other people was changed', 'door.encrypt': 'Encryption for people in a browser was turned on or off', 'door.address': 'The network address for other people was changed',
  'pool.on': 'Sharing work with other PCs (the pool) was turned on or off', 'pool.auto': 'Sending your own requests to a free PC in your pool was turned on or off', 'pool.members': 'Passing on requests from people you invited to a PC in your pool was turned on or off',
  'door.also': 'Where linked PCs reach this one was changed',
  'mesh.mode': 'How Atlas chooses a brain by itself was changed', 'mesh.shareWork': 'Showing your queue to the PCs in your pool was turned on or off', 'mesh.shareVotes': 'Sharing votes with the PCs in your pool was turned on or off',
  'browserControl': 'What Atlas may do in your browser was changed',
  'home.deviceUse': 'Which devices of your home Atlas may use was changed', 'home.devicesForPeople': 'Lights and plugs in chat for people you know were turned on or off',
  'home.voice': 'How Atlas talks and listens was changed',
  'email.trusted': 'The list of trusted email addresses was changed',
  'home.caps': 'How many searches a month Atlas may use was changed', 'home.place': 'The place Atlas looks around for cars was changed',
  'channels.matrix.on': 'Chat through Matrix was turned on or off', 'channels.telegram.on': 'Chat through Telegram was turned on or off', 'channels.discord.on': 'Chat through Discord was turned on or off', 'channels.roomSettings': 'What Atlas does in its chat rooms was changed', 'channels.voice': 'How Atlas sounds in chat was changed', 'channels.rooms': 'The chat rooms Atlas may join were changed', 'channels.defaultBrain': 'The brain used for chat was changed', 'rig.name': 'The name of this PC was changed', 'setup.done': 'Setup was finished',
};
/** Settings that write a line of their own, in better words. */
for (const k of ['guards.lifted', 'content.off', 'content.owner', 'content.every', 'content.words', 'split.use', 'split.lend']) SETTING_WORDS[k] = '';
export function plainChange(what: string): string | null {
  const m = /^setting (.+)$/.exec(what);
  if (!m) return what;
  return SETTING_WORDS[m[1]] || null;
}

export class Safety {
  /** Set by parts/phone.ts: the names of the owner's own phones. */
  phones: (() => string[]) | null = null;
  /** Set by the core: how the door for invited people stands. */
  door: (() => { open: boolean; encrypted: boolean; webLink: string; guests: boolean; invited: boolean; pcs: string[]; asking: boolean }) | null = null;
  /** Set by the core: whether the pool is on, and the PCs in it. */
  pool: (() => { on: boolean; names: string[] }) | null = null;
  /** Set by the core: whether a chat channel is switched on. */
  chat: (() => string) | null = null;
  /** Set by parts/chat-apps.ts: the other chat apps that are switched on. */
  chatApps: (() => string[]) | null = null;
  /** Does Atlas keep the owner's conversations, and how many are there (parts/talks.ts)? */
  talks: (() => { on: boolean; count: number }) | null = null;
  /** Set by the email part: the mailboxes in Atlas, and what it may send. */
  mail: (() => { mailboxes: string[]; sends: boolean; trusted: number }) | null = null;
  /** Set by the core: what else is forgotten when the owner deletes the records. */
  onForget: (() => void) | null = null;
  /** Set by core.ts: a PIN was turned on or changed. */
  onPin: (() => void) | null = null;
  private d: Deps;
  private tickets = new Map<string, number>();   // who has entered the PIN, and until when
  private codes = new Map<string, number>();
  private timer: NodeJS.Timeout;
  constructor(d: Deps) {
    this.d = d;
    // Forgotten PIN: a file named "reset-pin" put in the data folder removes the PIN at the next start.
    const reset = path.join(d.paths.root, 'reset-pin');
    const resetTxt = reset + '.txt';
    for (const f of [reset, resetTxt]) {
      if (!fs.existsSync(f)) continue;
      if (this.pinSet()) { d.store.run("DELETE FROM settings WHERE key = 'safety.pin'"); d.store.logChange('owner', 'PIN removed with the reset file', null, null); }
      fs.rmSync(f, { force: true });
    }
    this.tidyPictures();
    this.timer = setInterval(() => this.tidyPictures(), 3_600_000);
    this.timer.unref();
  }
  close() { clearInterval(this.timer); }

  // ---------- where work may be sent

  reach(): Reach { const r = this.d.store.getSetting<Reach>('safety.reach', 'pc'); return WIDTH[r] === undefined ? 'pc' : r; }

  /** Refuses an address further away than the owner allows. */
  async allowUrl(url: string): Promise<Reach> {
    const where = await reachOfUrl(url, this.d.lookup);
    const allowed = this.reach();
    if (WIDTH[where] > WIDTH[allowed]) {
      throw new SafetyError(403, where === 'internet'
        ? `That address is on the internet. Your safety setting allows ${REACH_WORDS[allowed]}. You can change this in Settings.`
        : `That address is another computer on your network. Your safety setting allows ${REACH_WORDS[allowed]}. You can change this in Settings.`);
    }
    return where;
  }
  /** An online brain runs on the owner's own account with that service: other people may use it only if the owner shared it on purpose. */
  async allowPerson(userId: unknown, b: Brain): Promise<void> {
    if (userId !== undefined && userId !== 'owner' && ownSignIn(b)) throw new SafetyError(403, b.row.kind === 'online' ? `"${b.row.name}" works with the owner's own key, which is for the owner alone. Choose another brain.` : `"${b.row.name}" works with the owner's own plan, which is for the owner alone. Choose another brain.`);
    if (userId === undefined || userId === 'owner' || b.managed || typeof b.row.config.url !== 'string') return;
    if (b.row.config.shareWithOthers === true) return;
    let where: Reach; try { where = await reachOfUrl(b.row.config.url); } catch { where = 'internet'; }
    if (where === 'internet') throw new SafetyError(403, `"${b.row.name}" is an online service on the owner's own account, and is not shared with other people. Choose a brain that runs on the owner's computer.`);
  }
  /** Checked every time a brain is about to be used, so a tighter setting takes effect at once. */
  async allowBrain(b: Brain): Promise<void> {
    if (b.managed) return;
    if (ownSignIn(b) || runsOnInternet(b)) {
      if (this.reach() !== 'internet') throw new SafetyError(403, `"${b.row.name}" sends your work to the internet, and your safety setting allows ${REACH_WORDS[this.reach()]}. Nothing was sent.`);
      return;
    }
    if (typeof b.row.config.url !== 'string') throw new SafetyError(400, `"${b.row.name}" has no proper address. Nothing was sent.`);
    try { await this.allowUrl(b.row.config.url); } catch (e) {
      if ((e as SafetyError).status === 403) throw new SafetyError(403, `"${b.row.name}" is not on this PC, and your safety setting allows ${REACH_WORDS[this.reach()]}. Nothing was sent.`);
      throw e;
    }
  }

  // ---------- PIN for changes

  pinSet(): boolean { return !!this.d.store.get("SELECT 1 FROM settings WHERE key = 'safety.pin'"); }
  private hash(pin: string, salt: Buffer) { return crypto.scryptSync(pin.normalize('NFKC'), salt, 32, { N: 16384, r: 8, p: 1 }); }
  private pinMatches(pin: unknown): boolean {
    const row = this.d.store.get<{ value: string }>("SELECT value FROM settings WHERE key = 'safety.pin'");
    if (!row || typeof pin !== 'string') return false;
    const { salt, hash } = JSON.parse(row.value);
    const got = this.hash(pin, Buffer.from(salt, 'base64')), want = Buffer.from(hash, 'base64');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }
  /**
   * Wrong tries are slowed down: after five, a wait that doubles each time, up to 15 minutes.
   * The count is kept in the database, so closing and opening Atlas does not give fresh tries.
   */
  private tries(): { wrong: number; waitUntil: number } {
    try { return JSON.parse(this.d.store.get<{ value: string }>("SELECT value FROM settings WHERE key = 'safety.pinTries'")?.value ?? '') ; } catch { return { wrong: 0, waitUntil: 0 }; }
  }
  private saveTries(t: { wrong: number; waitUntil: number }) {
    this.d.store.run("INSERT INTO settings (key, value) VALUES ('safety.pinTries', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(t));
  }
  private tryPin(pin: unknown) {
    const now = Date.now(), t = this.tries();
    if (now < t.waitUntil) throw new SafetyError(429, `Too many wrong tries. Wait ${Math.ceil((t.waitUntil - now) / 1000)} seconds and try again.`);
    if (this.pinMatches(pin)) { if (t.wrong) this.saveTries({ wrong: 0, waitUntil: 0 }); return; }
    t.wrong++;
    if (t.wrong >= 5) t.waitUntil = now + Math.min(15 * 60_000, 60_000 * 2 ** (t.wrong - 5));
    this.saveTries(t);
    throw new SafetyError(403, t.wrong >= 5 ? 'That PIN is not right. Too many wrong tries: wait a minute before trying again.' : 'That PIN is not right.');
  }
  private ticketGood(ticket?: string): boolean { const until = ticket ? this.tickets.get(ticket) : undefined; return !!until && until > Date.now(); }
  private newTicket() {
    const now = Date.now();
    for (const [k, until] of this.tickets) if (until <= now) this.tickets.delete(k);
    const ticket = crypto.randomBytes(18).toString('base64url'), unlockedUntil = now + 10 * 60_000;
    this.tickets.set(ticket, unlockedUntil);
    return { ticket, unlockedUntil };
  }
  /** Locked for this screen: a PIN is set, and this screen has not entered it in the last ten minutes. */
  locked(ticket?: string): boolean { return this.pinSet() && !this.ticketGood(ticket); }
  /** Entering the PIN unlocks the screen that entered it, not every screen. */
  unlock(pin: unknown) { if (!this.pinSet()) return { ticket: '', unlockedUntil: 0 }; this.tryPin(pin); return this.newTicket(); }
  lock() { this.tickets.clear(); }
  /** Called before anything is changed. */
  needUnlocked(ticket?: string) { if (this.locked(ticket)) throw new SafetyError(423, 'Enter your PIN to make changes.'); }
  private tooEasy(pin: string): boolean {
    const p = pin.toLowerCase();
    if (/^(.)\1+$/.test(p) || /^(..?)\1+$/.test(p)) return true;                      // 0000, 1212, abab
    if (/^\d+$/.test(p)) {
      const d = [...p].map(Number);
      if (d.every((x, i) => i === 0 || x === (d[i - 1] + 1) % 10) || d.every((x, i) => i === 0 || x === (d[i - 1] + 9) % 10)) return true;   // 1234, 4321, 7890
      if (['2580', '0852', '1379', '9731', '1397', '7139', '2468', '8642', '1357', '7531', '1470', '0741', '3690', '0963'].includes(p)) return true;       // straight lines on a keypad, and skips
    }
    return ['password', 'passw0rd', 'qwerty', 'letmein', 'atlas', 'admin', 'welcome', 'iloveyou', 'abcd', 'abc123', 'pin1234'].includes(p);
  }
  setPin(pin: unknown, current?: unknown) {
    if (this.pinSet()) this.tryPin(current);
    if (typeof pin !== 'string' || pin.length < 4 || pin.length > 64) throw new SafetyError(400, 'A PIN needs at least 4 numbers or letters.');
    if (this.tooEasy(pin)) throw new SafetyError(400, 'That PIN is too easy to guess. Choose another.');
    const salt = crypto.randomBytes(16);
    const value = JSON.stringify({ salt: salt.toString('base64'), hash: this.hash(pin, salt).toString('base64') });
    const had = this.pinSet();
    this.d.store.run("INSERT INTO settings (key, value) VALUES ('safety.pin', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", value);
    this.d.store.logChange('owner', had ? 'PIN changed' : 'PIN for changes turned on', null, null);
    this.onPin?.();
    this.tickets.clear();
    return this.newTicket();
  }
  removePin(current: unknown) {
    if (!this.pinSet()) return;
    this.tryPin(current);
    this.d.store.run("DELETE FROM settings WHERE key = 'safety.pin'");
    this.d.store.logChange('owner', 'PIN for changes turned off', null, null);
    this.tickets.clear();
  }

  // ---------- pictures and records

  /** May Atlas fetch the model list and download models from the internet when the owner asks? */
  modelDownloads(): boolean { return this.d.store.getSetting('safety.modelDownloads', true) === true; }
  /** May Atlas send to and fetch from GitHub when the owner presses the button? */
  gitRemote(): boolean { return this.d.store.getSetting('safety.gitRemote', true) === true; }
  /** May Atlas use connectors (links to other services and tools) the owner has added? */
  connectors(): boolean { return this.d.store.getSetting('safety.connectors', true) === true; }
  /** Whether Atlas looks for a new version of itself once a day. Off until the owner says yes. */
  updates(): boolean { return this.d.store.getSetting('safety.updates', false) === true; }
  keepDays(): number { const n = this.d.store.getSetting('safety.keepPicturesDays', 7); return KEEP_DAYS.includes(n) ? n : 7; }
  tidyPictures(): number {
    let n = 0;
    try {
      const limit = this.keepDays() * 86_400_000;
      for (const f of fs.readdirSync(this.d.picturesDir)) { const p = path.join(this.d.picturesDir, f); if (Date.now() - fs.statSync(p).mtimeMs > limit) { fs.rmSync(p, { force: true }); n++; } }
    } catch { /* nothing to tidy */ }
    return n;
  }
  deletePictures(): number {
    let n = 0;
    try { for (const f of fs.readdirSync(this.d.picturesDir)) { fs.rmSync(path.join(this.d.picturesDir, f), { force: true }); n++; } } catch { /* none */ }
    this.d.store.logChange('owner', `all saved pictures deleted (${n})`, null, null);
    return n;
  }
  /** Activity and usage records: all of them, or those of some time only. The list of changes is kept, and gains a line saying this was done. */
  deleteRecords(which: unknown = 'all'): number {
    if (which !== 'all') {
      const now = Date.now(), DAY = 86_400_000, [from, to, words] = ({ hour: [now - DAY / 24, Infinity, 'of the last hour'], day: [now - DAY, Infinity, 'of the last day'], old: [0, now - 30 * DAY, 'older than 30 days'] } as Record<string, [number, number, string]>)[String(which)] ?? [];
      if (from === undefined || to === undefined) throw new SafetyError(400, 'Say which records to delete.');
      const end = to === Infinity ? Number.MAX_SAFE_INTEGER : to, some = Number(this.d.store.run('DELETE FROM usage WHERE at >= ? AND at < ?', from, end).changes);
      clearAiLog(at => at >= from && at < to);
      this.d.store.run('UPDATE change_log SET before = NULL, after = NULL WHERE at >= ? AND at < ?', from, end);
      this.d.store.logChange('owner', `activity records ${words} deleted (${some})`, null, null);
      this.d.store.scrub();
      return some;
    }
    const n = Number(this.d.store.run('DELETE FROM usage').changes);
    this.onForget?.();
    clearAiLog();
    // The list of changes keeps what was done and when, but no longer the old and new settings (addresses, file names).
    this.d.store.run('UPDATE change_log SET before = NULL, after = NULL');
    this.d.store.logChange('owner', `all activity records deleted (${n})`, null, null);
    this.d.store.scrub();
    return n;
  }

  set(b: { reach?: unknown; keepPicturesDays?: unknown; modelDownloads?: unknown; gitRemote?: unknown; connectors?: unknown; updates?: unknown }) {
    if (b.updates !== undefined) {
      if (typeof b.updates !== 'boolean') throw new SafetyError(400, 'Choose yes or no');
      this.d.store.setSetting('safety.updates', b.updates);
    }
    if (b.connectors !== undefined) {
      if (typeof b.connectors !== 'boolean') throw new SafetyError(400, 'Choose yes or no');
      this.d.store.setSetting('safety.connectors', b.connectors);
    }
    if (b.gitRemote !== undefined) {
      if (typeof b.gitRemote !== 'boolean') throw new SafetyError(400, 'Choose yes or no');
      this.d.store.setSetting('safety.gitRemote', b.gitRemote);
    }
    if (b.modelDownloads !== undefined) {
      if (typeof b.modelDownloads !== 'boolean') throw new SafetyError(400, 'Choose yes or no');
      this.d.store.setSetting('safety.modelDownloads', b.modelDownloads);
    }
    if (b.reach !== undefined) {
      if (WIDTH[b.reach as Reach] === undefined) throw new SafetyError(400, 'Choose this PC, home network or internet');
      this.d.store.setSetting('safety.reach', b.reach);
    }
    if (b.keepPicturesDays !== undefined) {
      if (!KEEP_DAYS.includes(b.keepPicturesDays as number)) throw new SafetyError(400, 'Choose 1, 7 or 30 days');
      this.d.store.setSetting('safety.keepPicturesDays', b.keepPicturesDays);
      this.tidyPictures();
    }
  }

  // ---------- sign-in

  /** A new sign-in key. Every browser that was signed in has to sign in again. */
  newKey(): string {
    const t = crypto.randomBytes(24).toString('base64url');
    writeFileAtomic(this.d.paths.token, t);
    this.d.setToken(t);
    this.codes.clear();
    this.d.store.logChange('owner', 'new sign-in key made', null, null);
    return t;
  }
  /** A code that signs a browser in once, within a minute. The real key never goes into a browser's history. */
  browserCode(): string {
    const now = Date.now();
    for (const [c, until] of this.codes) if (until < now) this.codes.delete(c);
    const code = crypto.randomBytes(18).toString('base64url');
    this.codes.set(code, now + 60_000);
    return code;
  }
  useCode(code: string): boolean {
    const until = this.codes.get(code);
    this.codes.delete(code);
    return !!until && until >= Date.now();
  }

  // ---------- the checks

  /**
   * Windows: the permissions of a folder for the groups that mean "everybody on this PC"
   * (Everyone, Authenticated Users, Users, Interactive), read in the form that is the same in every language.
   */
  private everybody(dir: string): { any: boolean; canChange: boolean } {
    const tmp = path.join(this.d.paths.root, `acl-${process.pid}.tmp`);
    try {
      execFileSync('icacls', [dir, '/save', tmp], { windowsHide: true, timeout: 5000, stdio: 'ignore' });
      const sddl = fs.readFileSync(tmp, 'utf16le');
      let any = false, canChange = false;
      for (const m of sddl.matchAll(/\(A;[^;]*;([^;]*);[^;]*;[^;]*;(WD|AU|BU|IU)\)/g)) {
        any = true;
        const r = m[1];
        // Reading and running only: FR, FX, GR, GX, or the number that means "read and run".
        const readOnly = /^(FR|FX|GR|GX)+$/.test(r) || /^0x1200a9$/i.test(r) || /^0x120089$/i.test(r) || /^0xa0000000$/i.test(r);
        if (!readOnly) canChange = true;
      }
      return { any, canChange };
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  private folderPrivate(): 'yes' | 'no' | 'unknown' {
    const root = this.d.paths.root;
    try {
      if (process.env.ATLAS_SERVICE === '1' && process.platform !== 'win32') return this.serviceFolderPrivate(root);
      if (process.platform === 'win32') return this.everybody(root).any ? 'no' : 'yes';
      return (fs.statSync(root).mode & 0o077) === 0 ? 'yes' : 'no';
    } catch { return 'unknown'; }
  }
  /**
   * Linux and macOS, background service: the folder belongs to the service account; its group (the owners)
   * may only pass through it, and the only files anyone else may read are the sign-in key and the address
   * (for the owners group) and the service file (which holds no secret).
   */
  private serviceFolderPrivate(root: string): 'yes' | 'no' {
    const st = fs.statSync(root);
    if (st.uid !== process.getuid?.() || (st.mode & 0o067) !== 0) return 'no';      // the owners group may pass through (--x), nothing more
    for (const name of fs.readdirSync(root)) {
      const m = fs.lstatSync(path.join(root, name)).mode & 0o077;
      if (name === 'service.json' ? (m & 0o022) !== 0 : name === 'token' || name === 'runtime.json' ? (m & ~0o040) !== 0 : m !== 0) return 'no';
    }
    return 'yes';
  }
  /** Can another account on this PC change the program itself? If so it could make Atlas do anything at the next start. */
  private programSafe(): 'yes' | 'no' | 'unknown' {
    const dir = this.d.programDir;
    if (!dir) return 'unknown';
    try {
      if (process.platform === 'win32') return this.everybody(dir).canChange ? 'no' : 'yes';
      return (fs.statSync(dir).mode & 0o022) === 0 ? 'yes' : 'no';
    } catch { return 'unknown'; }
  }

  async engineCheck(): Promise<{ at: number; ok: boolean; changed: string[]; checked: number; firstRecord: number }> {
    const s = this.d.store;
    const r = await verifyEngineFiles(this.d.paths, {
      get: name => s.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'engineRecord.' + name)?.value ?? null,
      set: (name, sum) => { s.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'engineRecord.' + name, sum); },
    });
    const out = { at: Date.now(), ok: r.changed.length === 0, changed: r.changed.slice(0, 20), checked: r.checked, firstRecord: r.firstRecord };
    this.d.store.run("INSERT INTO settings (key, value) VALUES ('safety.engineCheck', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(out));
    return out;
  }

  /** Only a person's browser can be without encryption: linked PCs never are. So it asks for attention only where there are people. */
  private doorCheck(d: ReturnType<NonNullable<Safety['door']>>): Check {
    const at = `The door for other people is open at ${d.webLink}`;
    if (d.encrypted) return { id: 'door', state: 'info', title: 'People you invited can reach Atlas', detail: `${at} on your private network, and the connection is encrypted. They can only send their own requests. Close it under People.` };
    if (d.guests || d.invited) return { id: 'door', state: 'attention', title: 'People you invited can reach Atlas', detail: `${at} on your home network, and their browsers are not encrypted. Press "Encrypt the link" under People, or switch to Tailscale there.` };
    return { id: 'door', state: 'info', title: 'People can reach Atlas once you invite them', detail: `${at} on your home network. You have invited nobody yet. PCs you linked are encrypted by Atlas itself. Close it under People.` };
  }

  async view(ticket?: string) {
    const s = this.d.store;
    const allowed = this.reach();
    const brains: { id: string; name: string; where: Reach | 'unknown'; allowed: boolean }[] = [];
    for (const b of this.d.brains()) {
      if (b.managed) { brains.push({ id: b.row.id, name: b.row.name, where: 'pc', allowed: true }); continue; }
      if (ownSignIn(b) || runsOnInternet(b)) { brains.push({ id: b.row.id, name: b.row.name, where: 'internet', allowed: allowed === 'internet' }); continue; }
      if (typeof b.row.config.url !== 'string') { brains.push({ id: b.row.id, name: b.row.name, where: 'unknown', allowed: false }); continue; }
      try { const w = await reachOfUrl(b.row.config.url, this.d.lookup); brains.push({ id: b.row.id, name: b.row.name, where: w, allowed: WIDTH[w] <= WIDTH[allowed] }); }
      catch { brains.push({ id: b.row.id, name: b.row.name, where: 'unknown', allowed: false }); }
    }
    const talks = this.talks?.() ?? { on: false, count: 0 };
    const away = brains.filter(b => b.where !== 'pc');
    const blocked = brains.filter(b => !b.allowed);
    const listening = this.d.listening();
    const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(listening);
    const priv = this.folderPrivate();
    const prog = this.programSafe();
    const waiting = s.get<{ n: number }>('SELECT COUNT(*) AS n FROM jobs WHERE checkpoint IS NOT NULL')!.n;
    const eng = s.getSetting<{ at: number; ok: boolean; changed: string[]; checked: number; firstRecord?: number } | null>('safety.engineCheck', null);
    const engNew = !!eng && eng.ok && !!eng.firstRecord && eng.firstRecord >= eng.checked;
    const checks: Check[] = [
      { id: 'local', state: local ? 'good' : 'attention', title: local ? (this.door?.().open || this.door?.().pcs.length || this.door?.().asking ? 'Your own screens stay on this PC' : 'Only this PC can reach Atlas') : 'Atlas may be reachable from other computers',
        detail: local ? 'The screens answer on this PC only. Nothing on your network or the internet can open them.' : 'Atlas is not listening on this PC only. Quit Atlas and start it again.' },
      ...(this.door?.().open ? [this.doorCheck(this.door())] : []),
      ...(this.phones?.().length ? [{ id: 'phones', state: 'info', title: 'Your phone can manage Atlas', detail: `These phones see what is running, and can say yes or no for you: ${this.phones!().join(', ')}. Lost one? Take it off the list under People, and it is out at once.` } as Check] : []),
      ...(this.door?.().pcs.length ? [{ id: 'linked', state: 'info', title: 'PCs you linked can reach Atlas', detail: `They come in at ${this.door().pcs.join(' and ')}, over a line that Atlas encrypts. Nobody else is let in there. Remove a PC under People to end that.` } as Check] : []),
      ...(this.door?.().asking ? [{ id: 'asking', state: 'info', title: 'Other PCs can ask to be linked right now', detail: 'You pressed "Link another PC". For ten minutes other PCs on your network can see the name of this PC and ask. Nothing is linked without your Accept.' } as Check] : []),
      ...(this.pool?.().on ? [{ id: 'pool', state: 'info', title: 'Atlas may send requests to other PCs in your pool',
        detail: (this.pool().names.length ? `Atlas may send requests to these PCs: ${this.pool().names.join(', ')}.` : 'The pool is on, and no other PC has been added yet.') + ' The owner of the PC that runs a request could see it. Requests that use tools, and brains that reach the internet, are never sent. You can turn the pool off at any time.' } as Check] : []),
      ...(this.chat && this.chat() !== 'off' ? [{ id: 'chat', state: 'info', title: 'Atlas answers in your chat rooms', detail: 'Chat through Matrix is on. Answers to people you linked are sent to your chat server, also when work otherwise stays on this PC. In encrypted rooms only the people in the room can read them. Turn it off under People.' } as Check] : []),
      ...(this.chatApps?.().length ? [{ id: 'chat-apps', state: 'info', title: `Atlas answers in ${this.chatApps().join(' and ')}`, detail: `What you and the people you linked write to Atlas there, and its answers, can be read by the company behind ${this.chatApps().length > 1 ? 'each app' : 'the app'}. Atlas keeps your private things and your own tools out of it. Turn it off under People, Chat.` } as Check] : []),
      ...(this.mail?.().mailboxes.length ? [{ id: 'email', state: 'info', title: this.mail().sends ? 'Atlas can read your email, and send to trusted addresses' : 'Atlas can read your email, and cannot send any',
        detail: `Brains can read ${this.mail().mailboxes.join(' and ')} when you ask them to. ${this.mail().sends ? `An email goes out only after you have read it and said yes, and only to the ${this.mail().trusted === 1 ? 'one address' : `${this.mail().trusted} addresses`} on your list.` : 'Drafts stay in Atlas.'} A brain on the internet sees what it reads. Change this under Tools, Email.` } as Check] : []),
      { id: 'key', state: 'good', title: 'A sign-in key is needed', detail: 'Every screen and every action needs the sign-in key. The desktop app uses it for you.' },
      ...(process.env.ATLAS_SERVICE === '1' ? [{ id: 'service', state: 'info', title: 'Atlas runs as a background service, under its own account', detail: 'It starts with the computer, before anyone signs in. Its account cannot open your own files, only the folders you said yes to, and your account can read only its sign-in key and address. Administrators of this PC can still read and change everything Atlas keeps.' } as Check] : []),
      ...(process.env.ATLAS_SERVICE === '1' ? [{ id: 'folder', state: priv === 'yes' ? 'good' : priv === 'no' ? 'attention' : 'info', title: priv === 'no' ? 'Other accounts on this PC may be able to read Atlas data' : 'Atlas data is private to the Atlas service',
        detail: priv === 'yes' ? 'Only the Atlas service, the system and this PC\'s administrators can open the data folder. Your own account can read just two files in it: the sign-in key and the address Atlas listens on.' : priv === 'no' ? 'The data folder of the Atlas service can be opened by other accounts on this PC. Ask an administrator to remove the service and set it up again (npm run service -- remove, then install); your data is kept.' : 'This could not be checked just now.' } as Check] : [
      { id: 'folder', state: priv === 'yes' ? 'good' : priv === 'no' ? 'attention' : 'info', title: priv === 'no' ? 'Other accounts on this PC may be able to read Atlas data' : 'Atlas data is private to your account',
        detail: priv === 'yes' ? 'Only your Windows account, and this PC\'s administrators, can open the data folder.' : priv === 'no' ? 'The data folder can be opened by other accounts on this PC. Quit Atlas and start it again; if this stays, ask for help.' : 'This could not be checked just now.' } as Check]),
      { id: 'program', state: prog === 'yes' ? 'good' : prog === 'no' ? 'attention' : 'info', title: prog === 'no' ? 'Other accounts on this PC can change the Atlas program' : 'The Atlas program can only be changed by you',
        detail: prog === 'yes' ? 'Other accounts on this PC cannot alter the program files.' : prog === 'no' ? 'The folder Atlas runs from can be written to by other accounts on this PC. Someone using another account could alter Atlas. Keep Atlas in a folder inside your own user folder, or ask for help.' : 'This could not be checked just now.' },
      { id: 'content', state: 'good', title: talks.on ? 'Your conversations stay on this PC' : talks.count ? 'New conversations are not kept' : 'Your conversations are not kept',
        detail: `${talks.on ? 'Your conversations in Try it, Home and the Workspace are kept on this PC, until you delete them. Files you attach are not kept with them.' : 'You turned off keeping conversations.'}${talks.count ? ` ${talks.count} ${talks.count === 1 ? 'is' : 'are'} on this PC now. You can delete ${talks.count === 1 ? 'it' : 'them'} in Settings, under Clean up.` : ''} What people you invited ask is not kept. Activity holds counts and times, never the words. The Proof screen keeps its own work until you delete that proof. Reminders keep their words too, and finished pictures and videos are files.` + (waiting ? ` Right now ${waiting} unanswered request${waiting === 1 ? ' is' : 's are'} saved, waiting to be answered.` : '') },
      { id: 'reach', state: blocked.length ? 'attention' : 'good', title: blocked.length ? (blocked.length === 1 ? 'One brain is outside what you allow' : `${blocked.length} brains are outside what you allow`) : allowed === 'pc' ? 'Your work stays on this PC' : `Work may be sent to ${REACH_WORDS[allowed]}`,
        detail: blocked.length ? `${blocked.map(b => '"' + b.name + '"').join(', ')} ${blocked.length === 1 ? 'is' : 'are'} outside what you allow, so Atlas will not use ${blocked.length === 1 ? 'it' : 'them'}.`
          : away.length ? `${away.map(b => '"' + b.name + '"').join(', ')} ${away.length === 1 ? 'is' : 'are'} not on this PC. What you ask ${away.length === 1 ? 'that brain' : 'those brains'} is sent there.`
          : 'Every brain is on this PC. Nothing you ask leaves it.' },
      { id: 'downloads', state: 'info', title: this.modelDownloads() ? 'Atlas may download models when you ask' : 'Atlas never goes to the internet for models',
        detail: this.modelDownloads() ? 'Only when you press Refresh or Download on the Models screen (a download that was cut off carries on by itself), only from Hugging Face, and only from well-known publishers. Nothing about you or your work is sent. Every download is checked against its published fingerprint.' : 'Refresh and Download on the Models screen are turned off. Models can still be added from files already on this PC.' },
      { id: 'updates', state: 'info', title: this.updates() ? 'Atlas looks for a new version of itself once a day' : 'Atlas looks for a new version of itself only when you press for it',
        detail: 'It asks GitHub which versions there are. Nothing about you or your work is sent, but GitHub sees the internet address of this computer, as every website does. Nothing is downloaded or installed until you press for it.' },
      { id: 'engines', state: !eng || engNew ? 'info' : eng.ok ? 'good' : 'attention', title: !eng || engNew ? 'The model programs were checked when they were downloaded' : eng.ok ? 'The model programs are unchanged' : 'A model program has changed since it was installed',
        detail: !eng ? 'Each download is compared with a known fingerprint and refused if it differs. Press "Check now" to check the installed files again.'
          : engNew ? `A record of ${eng.checked} installed files was made just now. From now on "Check now" will notice any file that changes.`
          : eng.ok ? `${eng.checked} files match the record made when they were installed.` : `Changed: ${eng.changed.join(', ')}. Do not use Atlas until this is understood; ask for help.` },
      { id: 'pin', state: this.pinSet() ? 'good' : 'info', title: this.pinSet() ? 'A PIN is asked for before changes' : 'No PIN is set',
        detail: this.pinSet() ? 'The screens ask for the PIN before brains or settings are changed. It guards against accidents and casual changes by people you share this PC with. It is not a defence against other programs on this PC. The owner switch always works without it.' : 'Anyone using these screens can change brains and settings. A PIN is optional; turn it on under Your choices if you share this PC.' },
    ];
    return {
      overall: checks.some(c => c.state === 'attention') ? 'attention' : 'good',
      checks,
      talks,
      settings: { reach: allowed, keepPicturesDays: this.keepDays(), keepChoices: KEEP_DAYS, modelDownloads: this.modelDownloads(), gitRemote: this.gitRemote(), connectors: this.connectors(), updates: this.updates(), pinSet: this.pinSet(), locked: this.locked(ticket), unlockedUntil: (ticket && this.tickets.get(ticket)) || 0 },
      brains,
      engineCheck: eng,
      pictures: (() => { try { return fs.readdirSync(this.d.picturesDir).length; } catch { return 0; } })(),
      records: s.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage')!.n,
      changes: s.all<{ at: number; what: string }>("SELECT at, what FROM change_log ORDER BY id DESC LIMIT 200").map(c => ({ at: c.at, what: plainChange(c.what) })).filter((c): c is { at: number; what: string } => !!c.what).slice(0, 20),
    };
  }
}
