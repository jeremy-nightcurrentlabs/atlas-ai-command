// Atlas checks itself, once a night. It looks at its own files, settings, people and keys, compares them with the last
// time the owner said "that is fine", and tells the owner, and nobody else, what is different. It looks after Atlas only,
// not after the PC, needs no rights beyond its own, never changes anything, and nothing of it leaves the PC.
//
// Of a setting or a key only a mark is kept (a keyed digest), never what is in it.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_VERSION, buildId } from '../app.ts';
import { log } from '../log.ts';
import type { Part, PartDeps } from '../parts.ts';

type Fact = { key: string; name: string; mark: string; gone?: boolean };
type Changed = { id: string; key: string; name: string; at: number };
type Report = { at: number; looked: number; changed: Changed[]; trouble: string[] };
type State = { on: boolean; space: string; day: string; salt: string; build: string; told: string; report: Report | null };

const FROM = 3, TELL = 8;              // looks from three at night, and speaks from eight in the morning
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
/** Settings that decide who gets in, what goes out and what may run. */
const WATCHED: [string, string][] = [
  ['safety.reach', 'Where Atlas may send your work'], ['safety.pin', 'The PIN'], ['safety.connectors', 'Whether connectors may be used'], ['safety.gitRemote', 'Whether projects may be sent to a git service'],
  ['door.mode', 'Whether other devices can reach Atlas'], ['door.address', 'The address Atlas can be reached at'], ['door.also', 'The address Atlas can be reached at'], ['door.encrypt', 'Whether links to Atlas are encrypted'],
  ['others.allowed', 'Whether other people may use Atlas'], ['tools.enabled', 'Whether brains may use tools'], ['tools.policy', 'What tools may do without asking'], ['tools.trusted', 'The commands you trust'], ['ownTools', 'Your own tools'], ['browserControl', 'What Atlas may do in your browser'],
  ['connectors', 'The connectors'], ['guards.lifted', 'Safeguards that are turned off'], ['commands.fences', 'The fences around commands'], ['commands.fullRights', 'Whether commands run with full rights'], ['terminal.workspaces', 'Where the terminal may be used'],
  ['home.deviceUse', 'Which devices of your home Atlas may use'], ['home.devicesForPeople', 'Whether people you know may use your lights'],
  ['email.trusted', 'The addresses Atlas may write to'], ['pool.on', 'Whether this PC shares its brains'], ['pool.members', 'The PCs that share brains'], ['link.group', 'The PCs linked with this one'], ['channels.matrix.on', 'Whether the chat is on'], ['channels.telegram.on', 'Whether chat through Telegram is on'], ['channels.discord.on', 'Whether chat through Discord is on'], ['workspaces', 'The workspaces'],
];
/** Files with keys in the data folder. rolls: Atlas renews what is in it by itself, so only its being there counts. */
const KEYS: [file: string, name: string, rolls?: boolean][] = [['home-keys.json', 'The keys for searches'], ['paper-keys.json', 'The key for stock prices'], ['home-calendars.json', 'The addresses of your calendars'], ['home-devices-key.json', 'The key for your smart home'], ['github-key.json', 'The key for GitHub'], ['chat-keys.json', 'The tokens of your bots for Telegram and Discord'], ['connector-keys.json', 'The keys of connectors'],
  ['connector-signins.json', 'Sign-ins of connectors', true], ['chatgpt-signin.json', 'The sign-in with ChatGPT', true], ['online-keys.json', 'The keys for models on the internet'], ['pool-keys.json', 'The keys of PCs that share brains'], ['token', 'The sign-in key of your screens']];

/** Every file of the program itself, with a digest of each. */
export function ownFiles(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir + '/' + e.name;
      if (e.isDirectory()) walk(rel); else if (e.isFile() && !/^\.|~$|\.(?:log|tmp|swp)$/.test(e.name)) out.set(rel, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex'));
    }
  };
  walk('src'); return out;
}

export class SelfCheck {
  private d: PartDeps; private timer: NodeJS.Timeout | null = null; private busy: Promise<Report> | null = null;
  /** Tests put a clock and a folder here. */
  now: () => number = Date.now; root = HERE;
  constructor(d: PartDeps) {
    this.d = d;
    d.core.store.db.exec('CREATE TABLE IF NOT EXISTS self_check (key TEXT PRIMARY KEY, name TEXT NOT NULL, mark TEXT NOT NULL); CREATE TABLE IF NOT EXISTS self_state (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL);');
  }
  private get state(): State {
    let s: any = null; try { s = JSON.parse(this.d.core.store.get<{ state: string }>('SELECT state FROM self_state WHERE id = 1')?.state ?? 'null'); } catch { /* as if it had never run */ }
    return { on: true, space: '', day: '', build: '', told: '', report: null, salt: crypto.randomBytes(16).toString('hex'), ...s };
  }
  private save(s: State) { this.d.core.store.run('INSERT INTO self_state (id, state) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state', JSON.stringify(s)); }

  private facts(salt: string): Fact[] {
    const { store, paths, people } = this.d.core, mark = (v: string | Buffer) => crypto.createHmac('sha256', salt).update(v).digest('hex').slice(0, 32), out: Fact[] = [];
    for (const [rel, sum] of ownFiles(this.root)) out.push({ key: `file:${rel}`, name: rel, mark: mark(sum) });
    // A safeguard that is off for an hour carries times that change by themselves. Settings are read as they are stored.
    for (const [k, name] of WATCHED) { const v = store.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', k)?.value; if (v !== undefined) out.push({ key: `setting:${k}`, name, mark: mark(v) }); }
    for (const [f, name, rolls] of KEYS) { let v: Buffer; try { v = fs.readFileSync(path.join(paths.root, f)); } catch { continue; } out.push({ key: `key:${f}`, name, mark: mark(rolls ? 'there' : v) }); }
    for (const p of people.list().filter(x => !x.pc)) out.push({ key: `person:${p.id}`, name: p.id === 'owner' ? 'Your own chat names and sign-in keys' : `${p.name}, who may use Atlas`, mark: mark(JSON.stringify([p.role, p.paused, p.handles.map(h => `${h.kind}|${h.handle}`).sort(), p.keys])) });
    return out;
  }
  private async trouble(): Promise<string[]> {
    const { core } = this.d, out: string[] = [], add = (t: unknown) => { const s = String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 300); if (s) out.push(s); };
    try { const r = core.store.all<Record<string, string>>('PRAGMA quick_check(3)').map(x => Object.values(x)[0]); if (r[0] !== 'ok') add('The database of Atlas is damaged. Make a copy of the data folder before anything else.'); } catch { add('The database of Atlas could not be checked.'); }
    try { const s = fs.statfsSync(core.paths.root), gb = s.bavail * s.bsize / 1024 ** 3; if (gb < 5) add(`Only ${gb < 1 ? 'less than 1' : Math.floor(gb)} GB is free on the disk where Atlas keeps its data.`); } catch { /* this disk does not say */ }
    try { const e = await core.safety.engineCheck(); if (!e.ok) add(`A program that runs your models is not the one Atlas installed any more: ${e.changed.slice(0, 5).join(', ')}.`); } catch { add('The programs that run your models could not be checked.'); }
    try { for (const c of (await core.safety.view()).checks) if (c.state === 'attention' && !['pin', 'engines'].includes(c.id)) add(`${c.title}.`); } catch { add('The Safety checks could not be made.'); }
    const late = core.parts.reminders?.open?.()?.filter((r: any) => !r.paused && r.dueAt < core.parts.reminders.now() - 15 * 60_000).length; if (late) add(`${late} ${late === 1 ? 'reminder has' : 'reminders have'} not been told on time.`);
    for (const s of core.parts.home?.finds?.list?.() ?? []) if (s.trouble && !s.paused) add(`The search "${String(s.spec.words).slice(0, 60)}" does not work: ${s.trouble}`);
    for (const t of core.parts.home?.search?.lowOnes?.() ?? []) add(t);
    const chat = core.parts.channels?.state?.(); if (/problem/i.test(chat ?? '')) add(chat);
    return out.slice(0, 20);
  }

  /** Looks now. Two at once are one. The first time there is nothing to compare with, so everything is taken as it is. */
  run(): Promise<Report> { return (this.busy ??= this.look().finally(() => { this.busy = null; })); }
  private async look(): Promise<Report> {
    const { store } = this.d.core, trouble = await this.trouble(), s = this.state, facts = this.facts(s.salt), build = `${APP_VERSION} ${buildId(this.root)}`, now = this.now();
    const had = new Map(store.all<{ key: string; name: string; mark: string }>('SELECT key, name, mark FROM self_check').map(r => [r.key, r])), changed: Changed[] = [], old = new Map((s.report?.changed ?? []).map(c => [c.key, c.at]));
    const note = (key: string, name: string) => changed.push({ id: crypto.createHash('sha256').update(key).digest('hex').slice(0, 10), key, name, at: old.get(key) ?? now });
    // An update brings new files. That is no surprise.
    const updated = !!s.build && s.build !== build, first = !had.size, files: string[] = [];
    if (first) this.keep(facts);
    else {
      if (updated) { store.run("DELETE FROM self_check WHERE key LIKE 'file:%'"); this.keep(facts.filter(f => f.key.startsWith('file:'))); }
      else {
        const is = new Map(facts.map(f => [f.key, f.mark])); for (const [k, r] of had) if (k.startsWith('file:') && is.get(k) !== r.mark) files.push(r.name);
        for (const f of facts) if (f.key.startsWith('file:') && !had.has(f.key)) files.push(f.name);
        if (files.length) note('files', `Files of Atlas itself, without an update: ${files.slice(0, 5).join(', ')}${files.length > 5 ? ` and ${files.length - 5} more` : ''}`);
      }
      const is = new Map(facts.map(f => [f.key, f]));
      for (const f of facts) if (!f.key.startsWith('file:') && had.get(f.key)?.mark !== f.mark) note(f.key, had.has(f.key) ? `Changed: ${f.name}` : `New: ${f.name}`);
      for (const [k, r] of had) if (!k.startsWith('file:') && !is.has(k)) note(k, `Not there any more: ${r.name}`);
    }
    const report: Report = { at: now, looked: facts.length, changed, trouble }, s2 = this.state;
    this.save({ ...s2, salt: s.salt, build, report }); this.d.changed();
    return report;
  }
  private keep(facts: Fact[]) { const st = this.d.core.store; for (const f of facts) st.run('INSERT INTO self_check (key, name, mark) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, mark = excluded.mark', f.key, f.name, f.mark); }
  /** "That was me": this is how it should be from now on. Only what was shown counts: anything that changed again since is told again. */
  accept(ids: string[] | 'all'): number {
    const s = this.state, r = s.report; if (!r) return 0; if (this.busy) throw this.d.fail(409, 'Atlas is looking right now. Try again in a moment.');
    const take = r.changed.filter(c => ids === 'all' || ids.includes(c.id)), facts = this.facts(s.salt), store = this.d.core.store;
    for (const c of take) {
      if (c.key === 'files') { store.run("DELETE FROM self_check WHERE key LIKE 'file:%'"); this.keep(facts.filter(f => f.key.startsWith('file:'))); continue; }
      const f = facts.find(x => x.key === c.key); if (f) this.keep([f]); else store.run('DELETE FROM self_check WHERE key = ?', c.key);
    }
    this.save({ ...s, report: { ...r, changed: r.changed.filter(c => !take.includes(c)) } }); this.d.changed();
    return take.length;
  }
  set(b: { on?: boolean; space?: string }) { this.save({ ...this.state, ...b }); this.d.changed(); }
  view() { const { on, space, report } = this.state; return { on, chat: !!space, busy: !!this.busy, report: report && { ...report, changed: report.changed.map(({ id, name, at }) => ({ id, name, at })) } }; }

  /** The report in words. */
  words(r: Report | null = this.state.report): string {
    if (!r) return 'I have not checked myself yet. I do that every night, or now with .check now.';
    const when = new Date(r.at).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' }), l = [r.changed.length || r.trouble.length ? `I checked myself ${when}.` : `I checked myself ${when}: nothing has changed, and nothing is wrong.`];
    if (r.changed.length) l.push('', 'Changed since you last said it was fine:', ...r.changed.map((c, i) => `${i + 1}. ${c.name}`), '', 'Was that you? Send .check fine, or .check fine 1 for one of them. If it was not you, look in Settings, under Safety.');
    if (r.trouble.length) l.push('', 'Needs a look:', ...r.trouble.map(t => `- ${t}`));
    return l.join('\n');
  }
  /** .check in a chat. Who may ask, and where, was looked at before. */
  async command(rest: string, space: string): Promise<string> {
    const m = /^(?:(now|run)|(?:fine|ok|accept)(?: (all|\d{1,3}))?|(here|on|off))$/i.exec(rest.trim());
    if (!rest.trim()) return this.words();
    if (!m) throw this.d.fail(400, '.check - what I found last night\n.check now - look now\n.check fine - all of it was me. .check fine 2 for one\n.check here - tell me in this chat\n.check off and .check on');
    if (m[1]) return this.words(await this.run());
    if (m[3]) {
      if (/here/i.test(m[3])) { this.set({ on: true, space: space.startsWith('home:') ? '' : space }); return 'I will tell you here in the morning when something changed in the night. When all is well I say nothing.'; }
      const on = /on/i.test(m[3]); this.set({ on }); return on ? 'I check myself every night again.' : 'I do not check myself at night any more. .check now still works.';
    }
    const l = this.state.report?.changed ?? []; if (!l.length) return 'Nothing is waiting for your word.';
    const one = m[2] && !/all/i.test(m[2]) ? l[Number(m[2]) - 1] : null; if (one === undefined) throw this.d.fail(404, `The list has numbers 1 to ${l.length}.`);
    const n = this.accept(one ? [one.id] : 'all'); return `Noted: ${n} ${n === 1 ? 'change was' : 'changes were'} yours.`;
  }

  /** Once a night, or as soon as the PC is on again. What is new is told in the morning, once. */
  async tick() {
    const t = new Date(this.now()), s = this.state, day = `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
    if (!s.on || this.busy) return;
    if (s.day !== day && t.getHours() >= FROM) { this.save({ ...s, day }); await this.run(); }
    if (t.getHours() < TELL) return;
    const now = this.state, r = now.report; if (!r) return;
    const what = crypto.createHash('sha256').update(JSON.stringify([r.changed.map(c => [c.key, c.name]), r.trouble])).digest('hex'), quiet = !r.changed.length && !r.trouble.length;
    if (now.told === what) return;
    this.save({ ...now, told: what }); if (quiet) return;
    this.d.send('self-check', { changed: r.changed.length, trouble: r.trouble.length });
    // Told in the chat only while the owner is still alone there.
    if (now.space && (await this.d.core.parts.channels?.private?.(now.space)) === true) await this.d.core.parts.channels.speak(now.space, this.words(r));
  }
  start() { this.timer = setInterval(() => { this.tick().catch(e => log('self-check', 'the nightly check did not work: ' + String((e as Error).message).slice(0, 160))); }, 60_000); this.timer.unref(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = null; }
}

const live = new Set<SelfCheck>();
export const part: Part = {
  name: 'selfCheck',
  install(d) {
    const c = new SelfCheck(d); d.core.parts.selfCheck = c; live.add(c); c.start();
    Object.assign(d.routes, {
      'GET /api/self-check': () => c.view(),
      'POST /api/self-check/run': async () => { await c.run(); return c.view(); },
      'POST /api/self-check/fine': async (req: any) => { d.pin(req); const b = await d.readJson(req); if (b?.all !== true && !(Array.isArray(b?.ids) && b.ids.length <= 200 && b.ids.every((x: unknown) => typeof x === 'string'))) throw d.fail(400, 'Choose what was yours.'); c.accept(b.all === true ? 'all' : b.ids); return c.view(); },
      'POST /api/self-check': async (req: any) => { d.pin(req); const b = await d.readJson(req); if (typeof b?.on !== 'boolean') throw d.fail(400, 'Yes or no is needed.'); c.set({ on: b.on }); return c.view(); },
    });
  },
  stop() { for (const c of live) c.stop(); live.clear(); },
};
