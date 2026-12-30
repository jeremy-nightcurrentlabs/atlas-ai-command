// People and groups: who may use this rig, and what each of them may use.
//
//   - The owner is always there. Everyone else is invited by the owner with a one-time code.
//   - A person belongs to one group. The group says which brains they may use, how much per day,
//     and how their requests rank in the queue.
//   - A person signs in with their own key (made when they accept the invitation). Only a
//     fingerprint of each key and code is stored, so the database never holds anything that signs in.
//   - A person can be linked to their name on a chat network, so a message from them is known to be theirs.
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Store } from './store.ts';
import { ownSignIn, type Brain } from './brains/types.ts';
import { sealOf, tidyCode } from './sealed.ts';

// pc: this "person" is another PC in a pool, not somebody at a keyboard. What a PC sends here is never passed on to a third PC.
export type Person = { id: string; name: string; role: 'owner' | 'member'; priority: number; groupId: string | null; paused: boolean; addedAt: number; pc: boolean };
export type Group = { id: string; name: string; brains: 'local' | string[]; dailyJobs: number; priority: number; pictures: boolean };
class PeopleError extends Error { status: number; constructor(status: number, msg: string) { super(msg); this.status = status; } }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, brains TEXT NOT NULL, daily_jobs INTEGER NOT NULL, priority INTEGER NOT NULL, pictures INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_more (user_id TEXT PRIMARY KEY, group_id TEXT, paused INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS user_handles (kind TEXT NOT NULL, handle TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (kind, handle));
CREATE TABLE IF NOT EXISTS user_keys (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, label TEXT NOT NULL, created_at INTEGER NOT NULL, last_used INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, name TEXT NOT NULL, group_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tool_use (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, tool TEXT NOT NULL, user_id TEXT NOT NULL, space TEXT NOT NULL, ok INTEGER NOT NULL, ms INTEGER NOT NULL);
`;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const name = (v: unknown, what: string) => { if (typeof v !== 'string' || !v.trim() || v.length > 60 || /[\0-\x1f<>]/.test(v)) throw new PeopleError(400, `${what} needs a name of up to 60 letters`); return v.trim(); };
/** On these a person is a number. A name there can be changed and taken by somebody else, so it never stands for a person here. */
const NUMBERED = ['telegram', 'discord'];
const HANDLE = /^[^\s\0-\x1f]{2,255}$/;

const MAX_LIVE = 6;          // requests one invited person may have waiting or running at once

export class People extends EventEmitter {
  /** Set by the core: how many requests this person has waiting or running right now. */
  liveJobs: ((id: string) => number) | null = null;
  private s: Store;
  private wrong = new Map<string, { n: number; until: number; at: number }>();     // wrong codes, counted for each address they came from
  private seals: Map<string, Buffer> | null = null;                    // the secrets of sealed lines, by the name a caller gives
  constructor(store: Store) {
    super(); this.s = store;
    this.on('change', () => { this.seals = null; });
    store.db.exec(SCHEMA);
    // Added later: whether a person, or an invitation, is for a PC in a pool.
    for (const t of ['user_more', 'invites']) if (!store.all<{ name: string }>(`PRAGMA table_info(${t})`).some(c => c.name === 'pc')) store.db.exec(`ALTER TABLE ${t} ADD COLUMN pc INTEGER NOT NULL DEFAULT 0`);
    if (!store.all<{ name: string }>('PRAGMA table_info(invites)').some(c => c.name === 'both')) store.db.exec('ALTER TABLE invites ADD COLUMN both INTEGER NOT NULL DEFAULT 0');
    if (!store.get('SELECT id FROM groups LIMIT 1')) this.s.run('INSERT INTO groups (id, name, brains, daily_jobs, priority, pictures) VALUES (?,?,?,?,?,?)', 'friends', 'Friends and family', '"local"', 100, 5, 1);
  }

  // ---------- groups

  groups(): (Group & { members: number })[] {
    return this.s.all<any>('SELECT g.*, (SELECT COUNT(*) FROM user_more m WHERE m.group_id = g.id) AS members FROM groups g ORDER BY g.name').map(r => ({ id: r.id, name: r.name, brains: JSON.parse(r.brains), dailyJobs: r.daily_jobs, priority: r.priority, pictures: !!r.pictures, members: r.members }));
  }
  group(id: string | null): Group | null { return this.groups().find(g => g.id === id) ?? null; }
  private groupFields(b: any, old?: Group): Omit<Group, 'id'> {
    const brains = b.brains === undefined ? old?.brains ?? 'local' : b.brains;
    if (brains !== 'local' && !(Array.isArray(brains) && brains.length <= 100 && brains.every((x: unknown) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))) throw new PeopleError(400, 'Choose which brains this group may use');
    const int = (v: unknown, lo: number, hi: number, d: number, what: string) => { if (v === undefined) return d; if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw new PeopleError(400, `${what} must be a whole number from ${lo} to ${hi}`); return v as number; };
    if (b.pictures !== undefined && typeof b.pictures !== 'boolean') throw new PeopleError(400, 'Yes or no is needed');
    return { name: b.name === undefined && old ? old.name : name(b.name, 'A group'), brains,
      dailyJobs: int(b.dailyJobs, 1, 100_000, old?.dailyJobs ?? 100, 'Requests per day'), priority: int(b.priority, 0, 8, old?.priority ?? 5, 'Priority'),   // 9 is the owner's alone
      pictures: b.pictures ?? old?.pictures ?? true };
  }
  addGroup(b: unknown): Group {
    const g = { id: crypto.randomBytes(5).toString('hex'), ...this.groupFields(b ?? {}) };
    if (this.groups().length >= 50) throw new PeopleError(409, 'That is a lot of groups. Remove one first.');
    this.s.run('INSERT INTO groups (id, name, brains, daily_jobs, priority, pictures) VALUES (?,?,?,?,?,?)', g.id, g.name, JSON.stringify(g.brains), g.dailyJobs, g.priority, g.pictures ? 1 : 0);
    this.emit('change'); return g;
  }
  updateGroup(id: string, b: unknown): Group {
    const old = this.group(id); if (!old) throw new PeopleError(404, 'That group does not exist');
    const g = { id, ...this.groupFields(b ?? {}, old) };
    this.s.run('UPDATE groups SET name = ?, brains = ?, daily_jobs = ?, priority = ?, pictures = ? WHERE id = ?', g.name, JSON.stringify(g.brains), g.dailyJobs, g.priority, g.pictures ? 1 : 0, id);
    this.s.run('UPDATE users SET priority = ? WHERE id IN (SELECT user_id FROM user_more WHERE group_id = ?)', g.priority, id);
    this.emit('change'); return g;
  }
  removeGroup(id: string) {
    if (!this.group(id)) throw new PeopleError(404, 'That group does not exist');
    if (this.s.get('SELECT 1 AS x FROM user_more WHERE group_id = ? LIMIT 1', id)) throw new PeopleError(409, 'People are still in that group. Move or remove them first.');
    if (this.groups().length <= 1) throw new PeopleError(409, 'One group always stays, because everyone you invite is in a group. Change this one instead.');
    this.s.run('DELETE FROM groups WHERE id = ?', id); this.s.run('DELETE FROM invites WHERE group_id = ?', id);
    this.emit('change');
  }

  // ---------- people

  list(): (Person & { handles: { kind: string; handle: string }[]; keys: number; lastSeen: number | null; today: number })[] { return this.rows(); }
  private rows(only?: string) {
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    // A person with no group recorded counts as being in the first group.
    const fallback = this.s.get<{ id: string }>("SELECT id FROM groups ORDER BY (id = 'friends') DESC, name LIMIT 1")?.id ?? null;
    return this.s.all<any>('SELECT u.*, m.group_id, m.paused, m.added_at, m.pc FROM users u LEFT JOIN user_more m ON m.user_id = u.id ' + (only === undefined ? '' : 'WHERE u.id = ? ') + 'ORDER BY u.role DESC, u.name', ...(only === undefined ? [] : [only])).map(r => ({
      id: r.id, name: r.name, role: r.role === 'owner' ? 'owner' as const : 'member' as const, priority: r.priority, groupId: r.group_id ?? (r.role === 'owner' ? null : fallback), paused: !!r.paused, addedAt: r.added_at ?? 0, pc: !!r.pc,
      handles: this.s.all<any>('SELECT kind, handle FROM user_handles WHERE user_id = ?', r.id),
      keys: this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM user_keys WHERE user_id = ?', r.id)!.n,
      lastSeen: this.s.get<{ t: number | null }>('SELECT MAX(last_used) AS t FROM user_keys WHERE user_id = ?', r.id)!.t,
      today: this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND at >= ? AND space != \'door step\'', r.id, dayStart.getTime())!.n,
    }));
  }
  get(id: string): Person | null { return typeof id === 'string' ? this.rows(id)[0] ?? null : null; }
  isOwner(id: string | undefined): boolean { return id === undefined || id === 'owner'; }
  private add(personName: string, groupId: string, pc = false): Person {
    const g = this.group(groupId); if (!g) throw new PeopleError(404, 'That group does not exist');
    if (this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n >= 500) throw new PeopleError(409, 'That is a lot of people. Remove someone first.');
    const id = 'p-' + crypto.randomBytes(6).toString('hex');
    this.s.run('INSERT INTO users (id, name, role, priority) VALUES (?,?,?,?)', id, personName, 'member', g.priority);
    this.s.run('INSERT INTO user_more (user_id, group_id, paused, added_at, pc) VALUES (?,?,0,?,?)', id, groupId, Date.now(), pc ? 1 : 0);
    this.emit('change');
    return this.get(id)!;
  }
  update(id: string, b: any): Person {
    const p = this.get(id); if (!p) throw new PeopleError(404, 'That person does not exist');
    if (p.role === 'owner') { if (b?.name !== undefined) this.s.run('UPDATE users SET name = ? WHERE id = ?', name(b.name, 'A person'), id); this.emit('change'); return this.get(id)!; }
    if (b?.name !== undefined) this.s.run('UPDATE users SET name = ? WHERE id = ?', name(b.name, 'A person'), id);
    if (b?.groupId !== undefined) { const g = this.group(b.groupId); if (!g) throw new PeopleError(404, 'That group does not exist'); this.s.run('UPDATE user_more SET group_id = ? WHERE user_id = ?', g.id, id); this.s.run('UPDATE users SET priority = ? WHERE id = ?', g.priority, id); }
    if (b?.paused !== undefined) { if (typeof b.paused !== 'boolean') throw new PeopleError(400, 'Yes or no is needed'); this.s.run('UPDATE user_more SET paused = ? WHERE user_id = ?', b.paused ? 1 : 0, id); }
    if (b?.pc !== undefined) { if (typeof b.pc !== 'boolean') throw new PeopleError(400, 'Yes or no is needed'); this.s.run('UPDATE user_more SET pc = ? WHERE user_id = ?', b.pc ? 1 : 0, id); }
    this.emit('change');
    return this.get(id)!;
  }
  /** Removes a person and everything that let them in. Their usage counts stay in the records. */
  remove(id: string) {
    const p = this.get(id); if (!p) throw new PeopleError(404, 'That person does not exist');
    if (p.role === 'owner') throw new PeopleError(400, 'The owner cannot be removed');
    for (const t of ['user_keys', 'user_handles', 'user_more']) this.s.run(`DELETE FROM ${t} WHERE user_id = ?`, id);
    this.s.run('DELETE FROM users WHERE id = ?', id);
    this.emit('change'); this.emit('removed', id);
  }

  // ---------- chat names

  /** Links a person to their name on a chat network (for example kind "matrix", handle "@sam:example.org"). */
  link(id: string, kind: unknown, handle: unknown) {
    if (!this.get(id)) throw new PeopleError(404, 'That person does not exist');
    if (typeof kind !== 'string' || !/^[a-z]{2,20}$/.test(kind) || typeof handle !== 'string' || !HANDLE.test(handle) || (NUMBERED.includes(kind) && !/^\d{2,20}$/.test(handle))) throw new PeopleError(400, 'That is not a usable chat name');
    const taken = this.s.get<{ user_id: string }>('SELECT user_id FROM user_handles WHERE kind = ? AND handle = ?', kind, handle);
    if (taken && taken.user_id !== id) throw new PeopleError(409, 'That chat name already belongs to someone else here');
    this.s.run('INSERT OR REPLACE INTO user_handles (kind, handle, user_id) VALUES (?,?,?)', kind, handle, id);
    this.emit('change');
  }
  unlink(kind: string, handle: string) { this.s.run('DELETE FROM user_handles WHERE kind = ? AND handle = ?', kind, handle); this.emit('change'); }
  /** Who is this on that chat network? null when Atlas does not know them: such a person is never answered. */
  byHandle(kind: string, handle: string): Person | null {
    const r = this.s.get<{ user_id: string }>('SELECT user_id FROM user_handles WHERE kind = ? AND handle = ?', kind, handle);
    return r ? this.get(r.user_id) : null;
  }

  // ---------- invitations and keys

  newCode(): string {
    // Easy to read aloud or type: no look-alike letters.
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.randomBytes(16), x => abc[x % 32]).join('').replace(/(.{4})(?=.)/g, '$1-');
  }
  /** Makes a one-time invitation. The code is shown once, here, and only its fingerprint is kept. code: one made before with newCode. */
  invite(b: any, code = this.newCode()): { code: string; name: string; groupId: string; expiresAt: number; pc: boolean; both: boolean } {
    const who = name(b?.name, 'An invitation'); const g = this.group(b?.groupId ?? 'friends');
    if (!g) throw new PeopleError(404, 'That group does not exist');
    const days = b?.days === undefined ? 7 : b.days;
    if (!Number.isInteger(days) || days < 1 || days > 30) throw new PeopleError(400, 'An invitation lasts from 1 to 30 days');
    if (b?.pc !== undefined && typeof b.pc !== 'boolean') throw new PeopleError(400, 'Yes or no is needed');
    const pc = b?.pc === true;      // the owner says this invitation is for a PC in a pool
    if (b?.both !== undefined && typeof b.both !== 'boolean') throw new PeopleError(400, 'Yes or no is needed');
    const both = pc && b?.both === true;      // and that this PC wants to be let in there as well
    this.s.run('DELETE FROM invites WHERE expires_at < ?', Date.now());
    if (this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM invites')!.n >= 100) throw new PeopleError(409, 'There are many unused invitations. Cancel some first.');
    const expiresAt = Date.now() + days * 86_400_000;
    this.s.run('INSERT INTO invites (hash, name, group_id, created_at, expires_at, pc, both) VALUES (?,?,?,?,?,?,?)', sha(code), who, g.id, Date.now(), expiresAt, pc ? 1 : 0, both ? 1 : 0);
    this.emit('change');
    return { code, name: who, groupId: g.id, expiresAt, pc, both };
  }
  invites() { return this.s.all<any>('SELECT substr(hash, 1, 12) AS id, name, group_id AS groupId, created_at AS createdAt, expires_at AS expiresAt, pc, both FROM invites WHERE expires_at >= ? ORDER BY created_at DESC', Date.now()); }
  /** Takes back an invitation this PC made for itself, by its code. */
  dropCode(code: string) { this.s.run('DELETE FROM invites WHERE hash = ?', sha(code)); this.emit('change'); }
  codeWaits(code: string): boolean { return !!this.s.get('SELECT 1 AS x FROM invites WHERE hash = ?', sha(code)); }
  cancelInvite(id: string) { if (!/^[0-9a-f]{12}$/.test(id)) throw new PeopleError(400, 'That invitation does not exist'); this.s.run('DELETE FROM invites WHERE substr(hash, 1, 12) = ?', id); this.emit('change'); }

  /**
   * An invited person accepts: the code is used up, they become a person here, and get their own key (shown once).
   * isPc: the one joining says it is a PC in a pool. Saying so gives no rights: only an invitation the owner made
   * for a PC makes a PC, whatever the joiner says. A PC that comes with an invitation made for a person is turned
   * away, and the invitation stays good for the person it was made for.
   * from: the address the code came from. Wrong codes are counted for each address, so one guesser cannot lock everyone out.
   */
  async accept(codeIn: unknown, label = 'first device', isPc = false, from = ''): Promise<{ person: Person; key: string; both: boolean }> {
    // Guessing codes is made slow: after five wrong tries, each further try waits.
    const now = Date.now();
    for (const [k, w] of this.wrong) if (w.until < now && now - w.at > 15 * 60_000) this.wrong.delete(k);
    if (this.wrong.size > 2000) this.wrong.clear();
    const wrong = this.wrong.get(from) ?? { n: 0, until: 0, at: now };
    if (now < wrong.until) throw new PeopleError(429, 'Too many wrong codes. Wait a minute and try again.');
    const code = tidyCode(codeIn);
    const row = code.length === 19 ? this.s.get<any>('SELECT * FROM invites WHERE hash = ? AND expires_at >= ?', sha(code), Date.now()) : null;
    if (!row) {
      wrong.at = now; this.wrong.set(from, wrong);
      if (++wrong.n >= 5) { wrong.until = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (wrong.n - 5)); }
      await new Promise(r => setTimeout(r, 300));
      throw new PeopleError(403, 'That invitation code is not right, or it has run out. Ask the owner for a new one.');
    }
    this.wrong.delete(from);
    if (isPc && !row.pc) throw new PeopleError(400, 'That invitation was made for a person, not for a PC. Ask the owner for an invitation for a PC.');
    this.s.run('DELETE FROM invites WHERE hash = ?', row.hash);
    const person = this.add(row.name, row.group_id, !!row.pc);
    return { person, key: this.newKey(person.id, label), both: !!row.both };
  }
  /** A new sign-in key for a person (for another device). Shown once. */
  newKey(id: string, label: unknown = 'device'): string {
    if (!this.get(id)) throw new PeopleError(404, 'That person does not exist');
    if (this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM user_keys WHERE user_id = ?', id)!.n >= 10) throw new PeopleError(409, 'That person already has ten keys. Take their keys away first.');
    const key = 'atlas_' + crypto.randomBytes(32).toString('base64url');
    this.s.run('INSERT INTO user_keys (hash, user_id, label, created_at, last_used) VALUES (?,?,?,?,0)', sha(key), id, typeof label === 'string' ? label.slice(0, 40) : 'device', Date.now());
    this.emit('change');
    return key;
  }
  /** Takes away every key a person has: they are signed out everywhere until given a new one. */
  /** Signing out on one device: the key that device used stops working. Other devices of the same person stay signed in. */
  dropKey(key: string | undefined) { if (typeof key === 'string' && key) { this.s.run('DELETE FROM user_keys WHERE hash = ?', sha(key)); this.emit('change'); this.emit('dropped', sha(key)); } }
  /** A fingerprint of a key, for telling later which open line a dropped key was using. Never the key itself. */
  mark(key: string | undefined): string { return typeof key === 'string' && key ? sha(key) : ''; }
  revokeKeys(id: string) { this.s.run('DELETE FROM user_keys WHERE user_id = ?', id); this.emit('change'); this.emit('revoked', id); }
  /** Who does this key belong to? null for a wrong key, a removed person, or one the owner has paused. */
  byKey(key: unknown): Person | null {
    if (typeof key !== 'string' || !/^atlas_[\w-]{40,50}$/.test(key)) return null;
    const r = this.s.get<{ user_id: string; last_used: number }>('SELECT user_id, last_used FROM user_keys WHERE hash = ?', sha(key));
    if (!r) return null;
    const p = this.get(r.user_id);
    if (!p || p.paused) return null;
    if (Date.now() - r.last_used > 60_000) this.s.run('UPDATE user_keys SET last_used = ? WHERE hash = ?', Date.now(), sha(key));
    return p;
  }

  /**
   * The secret of a sealed line (see sealed.ts), for the name a caller gave: made from the fingerprint of a key, or of
   * an invitation that still waits. null when there is none, and then the line does not come about.
   */
  lineSecret(identity: string): Buffer | null {
    if (!this.seals) {
      this.seals = new Map();
      for (const t of ['user_keys', 'invites']) for (const r of this.s.all<{ hash: string }>(`SELECT hash FROM ${t}`)) { const s = sealOf(r.hash); this.seals.set(s.identity, s.psk); }
    }
    return this.seals.get(identity) ?? null;
  }

  // ---------- what a person may use

  /** Set by the core: does this model run on the cards of several PCs? */
  far: ((b: Brain) => boolean) | null = null;
  /** The brains a person may choose from. */
  mayUse(id: string, brain: Brain): boolean {
    if (this.isOwner(id)) return true;
    const p = this.get(id); const g = p && this.group(p.groupId);
    if (!p || !g || p.paused) return false;
    if (p.pc && this.far?.(brain)) return false;    // it needs the cards of other PCs, and what a PC sends goes one hop only
    if (ownSignIn(brain)) return false;             // the owner's own plan at another service, meant for one person
    if (brain.place === 'pool') return false;       // a brain on another PC in the pool is the owner's to choose, never an invited person's
    if (brain.caps.video) return false;             // a video keeps the card busy for many minutes: for the owner alone
    if (brain.caps.image && !g.pictures) return false;
    return g.brains === 'local' ? brain.place !== 'cloud' : g.brains.includes(brain.row.id);
  }
  /** Checked when a request is made. Throws a plain sentence when it is not allowed. */
  check(id: string, brain: Brain, step = false) {
    if (this.isOwner(id)) return;
    const p = this.get(id);
    if (!p) throw new PeopleError(403, 'That person is not known to Atlas');
    if (p.paused) throw new PeopleError(403, 'The owner has paused your use of this rig for now.');
    const g = this.group(p.groupId);
    if (!g) throw new PeopleError(403, 'You are not in a group yet. Ask the owner.');
    if (!this.mayUse(id, brain)) throw new PeopleError(403, brain.caps.video ? 'Only the owner can make videos on this rig.' : brain.caps.image && !g.pictures ? 'Your group cannot make pictures on this rig.' : `Your group cannot use "${brain.row.name}". Choose another brain.`);
    const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
    const today = this.s.get<{ n: number }>('SELECT COUNT(*) AS n FROM usage WHERE user_id = ? AND at >= ? AND space != \'door step\'', id, dayStart.getTime())!.n;
    // Work still waiting or running counts as well, or many requests sent at once would all slip under the limit.
    const live = this.liveJobs?.(id) ?? 0;
    if (live >= MAX_LIVE) throw new PeopleError(429, `You already have ${live} requests under way on this rig. Wait for one to finish.`);
    // step: a later round of work that was counted when it began.
    if (!step && today + live >= g.dailyJobs) throw new PeopleError(429, `You have reached today's limit of ${g.dailyJobs} requests on this rig. It starts again tomorrow.`);
  }
}
