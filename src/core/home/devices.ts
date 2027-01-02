// Lights, plugs, heating, blinds, scenes and sensors, through the open-source program Home Assistant (home-assistant.io) on the
// owner's own network. It is another program than Atlas's own "Home assistant" tab, so people read "your smart home" for it.
// Used as documented at https://developers.home-assistant.io/docs/api/rest/ with a long-lived access token.
//
// The token opens the whole house, so it goes to the one address the owner typed and nowhere else: no redirect is followed, the
// place a name leads to is checked at the moment of connecting, and without encryption only a private address is spoken to.
// What the devices are called is somebody else's text: it is cleaned and cut here, once, before anything else sees it.
import fs from '../rooms/fs.ts';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import dns from 'node:dns';
import type { Store } from '../store.ts';
import { writeFileAtomic } from '../paths.ts';
import { reachOfAddress, type Reach } from '../safety.ts';
import { HomeError } from './search.ts';

export type Kind = 'light' | 'switch' | 'scene' | 'climate' | 'blind' | 'gate' | 'lock' | 'alarm' | 'media' | 'fan' | 'sensor' | 'contact' | 'other';
export type Use = 'use' | 'look' | 'hidden';
export type Device = {
  id: string; kind: Kind; name: string; area: string; use: Use;
  /** Opens or guards the house: whatever is allowed otherwise, the owner is asked every single time. */
  guarded: boolean;
  /** In words for people. */ state: string; on: boolean | null; reachable: boolean;
  dims: boolean; pct: number | null;                                    // how bright, or how far open
  now: number | null; target: number | null; min: number | null; max: number | null; step: number | null; ranged: boolean;     // heating
  cls: string;
};
export type Op = 'on' | 'off' | 'dim' | 'heat' | 'open' | 'close' | 'lock' | 'unlock' | 'arm' | 'disarm';

export const KIND_WORDS: Record<Kind, string> = { light: 'light', switch: 'plug or switch', scene: 'scene', climate: 'heating', blind: 'blind', gate: 'garage, gate or door', lock: 'lock', alarm: 'alarm', media: 'TV or speaker', fan: 'fan', sensor: 'sensor', contact: 'sensor', other: 'other' };
/** What each kind can be told. A kind that is not here can only be looked at. */
export const CAN: Partial<Record<Kind, Op[]>> = { light: ['on', 'off', 'dim'], switch: ['on', 'off'], scene: ['on'], climate: ['on', 'off', 'heat'], blind: ['open', 'close', 'dim'], gate: ['open', 'close'], lock: ['lock', 'unlock'], alarm: ['arm', 'disarm'], media: ['on', 'off'], fan: ['on', 'off'] };
const USUAL: Record<Kind, Use> = { light: 'use', switch: 'use', scene: 'use', climate: 'look', blind: 'look', media: 'look', fan: 'look', sensor: 'look', contact: 'look', gate: 'hidden', lock: 'hidden', alarm: 'hidden', other: 'hidden' };
const MOST = 3000, BYTES = 16_000_000, FILE = 'home-devices-key.json';
export const DEFAULT_ADDRESS = 'http://homeassistant.local:8123';

/** A name on one line, with nothing in it that hides, or that a chat or a prompt would take for more than a name. */
export const clean = (v: unknown, n = 60): string => (typeof v === 'string' ? v.slice(0, 1000).replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu, ' ').replace(/[<>`"\u201c\u201d[\]{}|*@\\]/g, ' ').replace(/:\/\//g, ' ').replace(/\s+/g, ' ').trim().slice(0, n).trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** A relay or a cover without a class of its own often moves a garage door. By its name it is treated like one. */
const OPENS = /(?:^|[^a-z])(?:garage[ _]?(?:door|opener)|gate|doors?|locks?|unlock|alarm|siren)(?:[^a-z]|$)/i;

const DOORS = new Set(['door', 'garage_door', 'window', 'opening']);
const WORDS: Record<string, [string, string]> = { motion: ['motion', 'no motion'], occupancy: ['somebody is there', 'nobody there'], presence: ['somebody is there', 'nobody there'], moisture: ['wet', 'dry'], smoke: ['SMOKE', 'no smoke'], gas: ['GAS', 'no gas'], carbon_monoxide: ['CARBON MONOXIDE', 'no carbon monoxide'], lock: ['unlocked', 'locked'], battery: ['battery low', 'battery fine'], connectivity: ['connected', 'not connected'], problem: ['a problem', 'no problem'], safety: ['not safe', 'safe'] };

/** What a scene or a group is made of, as the server says it. */
const membersOf = (x: any): string[] => { const l = x?.attributes?.entity_id; return typeof x?.entity_id === 'string' && Array.isArray(l) ? l.filter(id => typeof id === 'string') : []; };
/** One entry of /api/states, or null when it is not one. */
export function readDevice(x: any, unit: string): Omit<Device, 'use' | 'area'> | null {
  const id = x?.entity_id; if (typeof id !== 'string' || id.length > 200 || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) return null;
  const domain = id.slice(0, id.indexOf('.')), at = x.attributes && typeof x.attributes === 'object' ? x.attributes : {}, cls = clean(at.device_class, 30), raw = typeof x.state === 'string' ? x.state : '';
  const name = clean(at.friendly_name) || clean(id.slice(domain.length + 1).replace(/_/g, ' ')), opens = OPENS.test(`${name} ${id.slice(domain.length + 1)}`);
  const kind: Kind = domain === 'cover' ? (['garage', 'gate', 'door', 'window'].includes(cls) || opens ? 'gate' : 'blind')
    : (({ light: 'light', switch: 'switch', scene: 'scene', climate: 'climate', lock: 'lock', alarm_control_panel: 'alarm', media_player: 'media', fan: 'fan', sensor: 'sensor', binary_sensor: 'contact' }) as Record<string, Kind>)[domain] ?? 'other';
  const reachable = raw !== 'unavailable' && raw !== '', on = !reachable || raw === 'unknown' ? null : ['light', 'switch', 'fan', 'contact'].includes(kind) ? raw === 'on' : kind === 'media' || kind === 'climate' ? raw !== 'off' && raw !== 'standby' : null;
  const bright = num(at.brightness), pos = num(at.current_position), modes: unknown = at.supported_color_modes, features = num(at.supported_features) ?? 0;
  const dims = kind === 'light' ? (Array.isArray(modes) ? modes.some(m => m !== 'onoff') : bright !== null) : kind === 'blind' && (features & 4) !== 0;
  const pct = kind === 'light' ? (bright === null ? null : Math.max(1, Math.min(100, Math.round(bright / 2.55)))) : pos === null ? null : Math.max(0, Math.min(100, Math.round(pos)));
  const now = kind === 'climate' ? num(at.current_temperature) : null, target = kind === 'climate' ? num(at.temperature) : null;
  let state = clean(raw.replace(/_/g, ' '), 30);
  if (!reachable) state = 'not reachable'; else if (raw === 'unknown') state = kind === 'scene' ? 'ready' : 'not known';
  else if (kind === 'scene') state = 'ready';                         // the server gives the time it was last used
  else if (kind === 'contact') { const w = DOORS.has(cls) ? ['open', 'closed'] : WORDS[cls] ?? ['on', 'off']; state = w[raw === 'on' ? 0 : 1]; }
  else if (kind === 'light' && on && pct !== null) state = `on, ${pct}%`;
  else if (kind === 'blind' && pct !== null && pct > 0 && pct < 100) state += `, ${pct}% open`;
  else if (kind === 'climate') state = [now === null ? '' : `${now} ${unit}`, raw === 'off' ? 'off' : target === null ? state : `set to ${target} ${unit}`].filter(Boolean).join(', ');
  // Free text of a sensor may come from anywhere (the last text message, the title of a song), so only figures and single words pass.
  else if (kind === 'sensor') state = /^-?\d+(?:\.\d+)?$/.test(raw) ? `${Number(Number(raw).toFixed(2))}${clean(at.unit_of_measurement, 12) ? ` ${clean(at.unit_of_measurement, 12)}` : ''}` : /^[\w.:+-]{1,30}$/.test(raw) ? state : 'text, not shown';
  else if (kind === 'media' || kind === 'other') state = /^[a-z_]{1,20}$/.test(raw) ? state : 'text, not shown';
  return { id, kind, name, guarded: ['gate', 'lock', 'alarm'].includes(kind) || (kind === 'switch' && opens), state, on, reachable, dims, pct, now, target, min: num(at.min_temp), max: num(at.max_temp), step: num(at.target_temp_step), ranged: kind === 'climate' && target === null && (num(at.target_temp_low) !== null || num(at.target_temp_high) !== null), cls };
}

/** The address as the owner typed it, as scheme, name and port only. */
export function readAddress(v: unknown): string {
  const s = typeof v === 'string' ? v.trim() : ''; let u: URL;
  try { if (!s || s.length > 300) throw 0; u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`); } catch { throw new HomeError(400, `Type the address, for example ${DEFAULT_ADDRESS}`); }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) throw new HomeError(400, `Type only the address itself, for example ${DEFAULT_ADDRESS}`);
  return u.origin;
}

// ---------- asking the server

type Answer = { status: number; text: string };
export type Deps = { store: Store; root: string; allowUrl(url: string): Promise<Reach>; reach(): Reach; now?: () => number; timeoutMs?: number };
const WIDTH: Record<Reach, number> = { pc: 0, home: 1, internet: 2 };
const AREAS = '{% set ns = namespace(l=[]) %}{% for a in areas() %}{% set ns.l = ns.l + [[area_name(a), area_entities(a)]] %}{% endfor %}{{ ns.l | to_json }}';

export class SmartHome {
  private d: Deps; private list: Device[] = []; private readAt = 0; private getting: Promise<Device[]> | null = null; private round = 0;
  private areas = new Map<string, string>(); private areasAt = 0; private opening = new Set<string>(); unit = '\u00b0C';
  /** Why the last look did not work, or ''. */ trouble = '';
  constructor(d: Deps) { this.d = d; }
  private now() { return (this.d.now ?? Date.now)(); }

  // The address and the token lie together in a file of their own that only this user can read. The token never goes to a screen again.
  private file() { return path.join(this.d.root, FILE); }
  private saved(): { address: string; token: string } | null { try { const k = JSON.parse(fs.readFileSync(this.file(), 'utf8')); return typeof k?.address === 'string' && typeof k?.token === 'string' ? k : null; } catch { return null; } }
  ready(): boolean { return !!this.saved(); }
  address(): string { return this.saved()?.address ?? ''; }

  private async ask(to: { address: string; token: string }, way: 'GET' | 'POST', where: string, body?: unknown): Promise<Answer> {
    const url = new URL(where, to.address), reach = await this.d.allowUrl(url.href);
    if (url.protocol === 'http:' && reach === 'internet') throw new HomeError(400, 'That address is on the internet and not encrypted, so the key could be read on the way. Use an address that begins with https.');
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body)), limit = AbortSignal.timeout(this.d.timeoutMs ?? 10_000);
    return new Promise<Answer>((resolve, reject) => {
      const no = (e: any) => reject(e instanceof HomeError ? e : limit.aborted ? new HomeError(504, 'Your smart home did not answer in time. Is the Home Assistant app (home-assistant.io) running?') : new HomeError(502, troubleWords(e)));
      const req = (url.protocol === 'https:' ? https : http).request(url, { method: way, signal: limit, agent: false,
        headers: { authorization: `Bearer ${to.token}`, accept: 'application/json, text/plain', ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) },
        // Looked up once more by the connection itself: a name that by now leads farther away than what was checked is not spoken to.
        lookup: (name: string, opt: any, done: any) => dns.lookup(name, { ...opt, all: true }, (e, l: any) => {
          if (e) return done(e); const ok = (l as { address: string; family: number }[]).filter(x => WIDTH[reachOfAddress(x.address)] <= WIDTH[reach]);
          if (!ok.length) return done(new HomeError(403, 'That address now leads somewhere else, so nothing was sent.')); return opt.all ? done(null, ok) : done(null, ok[0].address, ok[0].family);
        }) }, res => {
        const parts: Buffer[] = []; let n = 0;
        res.on('data', (c: Buffer) => { n += c.length; if (n > BYTES) { req.destroy(); no(new HomeError(502, 'Your smart home sent far too much at once.')); } else parts.push(c); });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') })); res.on('error', no);
      });
      req.on('error', no); req.end(data);
    });
  }
  /** What a refusal means, in plain words. Nothing the server wrote is repeated. */
  private good(a: Answer): string {
    if (a.status === 200 || a.status === 201) return a.text;
    if (a.status >= 300 && a.status < 400) throw new HomeError(502, 'That address sends me on to another one. The key is not sent there. Type the final address yourself.');
    if (a.status === 401) throw new HomeError(422, 'Your smart home does not accept this key. Make a new one there: your profile, Security, Long-lived access tokens.');
    if (a.status === 403) throw new HomeError(502, 'Your smart home has shut this PC out, which it does after several wrong keys. Look there under its notices.');
    if (a.status === 404) throw new HomeError(502, 'Something answers at that address, but it is not the Home Assistant app (home-assistant.io).');
    throw new HomeError(502, a.status === 400 || a.status === 500 ? 'Your smart home did not do that. The device may not know this, or it wants a code.' : 'Your smart home had a problem. Try again in a moment.');
  }
  private json(text: string): any { try { return JSON.parse(text); } catch { throw new HomeError(502, 'Something answers at that address, but it is not the Home Assistant app (home-assistant.io).'); } }

  private keyOf(b: { address?: unknown; token?: unknown }): { address: string; token: string } {
    const had = this.saved(), address = b.address === undefined && had ? had.address : readAddress(b.address);
    // The saved key only ever goes to the address it was saved with.
    if (b.token === undefined || b.token === '') { if (had && had.address === address) return had; throw new HomeError(400, had ? 'For another address, paste the key once more.' : 'Paste the key too.'); }
    const token = typeof b.token === 'string' ? b.token.trim() : ''; if (!/^[\x21-\x7e]{8,2000}$/.test(token)) throw new HomeError(400, 'That does not look like a key. Copy it once more, all of it.');
    return { address, token };
  }
  /** Does it answer, and does it take the key? Says how many devices there are. */
  async test(b: { address?: unknown; token?: unknown } = {}): Promise<{ devices: number }> {
    const to = this.keyOf(b), hello = this.json(this.good(await this.ask(to, 'GET', '/api/'))); if (typeof hello?.message !== 'string') throw new HomeError(502, 'Something answers at that address, but it is not the Home Assistant app (home-assistant.io).');
    const l = this.json(this.good(await this.ask(to, 'GET', '/api/states'))); if (!Array.isArray(l)) throw new HomeError(502, 'Your smart home sent an answer I cannot read.');
    return { devices: l.filter(x => readDevice(x, '')).length };
  }
  async connect(b: { address?: unknown; token?: unknown }): Promise<void> {
    const to = this.keyOf(b), had = this.saved(); await this.test({ address: to.address, token: to.token });
    if (had && had.address !== to.address) this.d.store.setSetting('home.deviceUse', {});              // the same name may be another device there
    writeFileAtomic(this.file(), JSON.stringify(to)); this.forget(); this.d.store.logChange('owner', 'Atlas was connected to your smart home', null, null);
  }
  disconnect() { const had = this.ready(); fs.rmSync(this.file(), { force: true }); this.d.store.setSetting('home.deviceUse', {}); this.forget(); if (had) this.d.store.logChange('owner', 'Atlas was disconnected from your smart home', null, null); }
  private forget() { this.round++; this.list = []; this.readAt = 0; this.areasAt = 0; this.areas.clear(); this.getting = null; this.trouble = ''; }

  // ---------- the devices

  /** What was read last. Empty until the first look. */
  devices(): Device[] { return this.list; }
  /** The devices as they are, not older than ms. */
  async look(ms = 2000): Promise<Device[]> {
    if (this.readAt && this.now() - this.readAt < ms) return this.list;
    if (this.getting) return this.getting;
    const to = this.saved(), round = this.round; if (!to) throw new HomeError(409, NOT_SET);
    const p = this.read(to).then(l => { if (round === this.round) { this.list = l; this.readAt = this.now(); this.trouble = ''; } return l; }, e => { if (round === this.round) this.trouble = String(e.message).slice(0, 300); throw e; }).finally(() => { if (this.getting === p) this.getting = null; });
    return this.getting = p;
  }
  private async read(to: { address: string; token: string }): Promise<Device[]> {
    // Rooms and the unit of temperature hardly ever change. The rooms need a key of an administrator there: without one it works without rooms.
    if (!this.areasAt || this.now() - this.areasAt > 5 * 60_000) {
      const conf = this.json(this.good(await this.ask(to, 'GET', '/api/config'))); this.unit = /F$/.test(String(conf?.unit_system?.temperature)) ? '\u00b0F' : '\u00b0C';
      const a = await this.ask(to, 'POST', '/api/template', { template: AREAS }), next = new Map<string, string>();
      if (a.status === 200) try { for (const [name, ids] of JSON.parse(a.text)) { const n = clean(name, 40); if (n && Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') next.set(id, n); } } catch { /* without rooms */ }
      this.areas = next; this.areasAt = this.now();
    }
    const l = this.json(this.good(await this.ask(to, 'GET', '/api/states'))); if (!Array.isArray(l)) throw new HomeError(502, 'Your smart home sent an answer I cannot read.');
    // A scene or a group does what its members do. One with a lock, a gate or an alarm in it opens the house just as well, also when a group stands in a group.
    const all = l.slice(0, MOST * 3), next = new Set<string>(all.filter(x => readDevice(x, '')?.guarded).map(x => x.entity_id));
    for (let had = -1; had !== next.size;) { had = next.size; for (const x of all) if (membersOf(x).some(id => next.has(id) || /^(?:lock|alarm_control_panel)\./.test(id))) next.add(x.entity_id); }
    this.opening = next;
    return all.map(x => this.whole(x)).filter((x): x is Device => !!x).slice(0, MOST).sort((a, b) => (a.area || '\uffff').localeCompare(b.area || '\uffff') || a.name.localeCompare(b.name));
  }
  private chosen(): Record<string, Use> { const c = this.d.store.getSetting<Record<string, Use>>('home.deviceUse', {}); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; }
  private useOf(d: { id: string; kind: Kind; guarded: boolean }, all = this.chosen()): Use { const c = Object.hasOwn(all, d.id) ? all[d.id] : null; return c === 'hidden' || c === 'look' || (c === 'use' && CAN[d.kind]) ? c : d.guarded ? 'hidden' : USUAL[d.kind]; }
  private whole(x: any): Device | null { const r = readDevice(x, this.unit), d = r && { ...r, guarded: r.guarded || this.opening.has(r.id) }; return d && { ...d, area: this.areas.get(d.id) ?? '', use: this.useOf(d) }; }
  /** The owner chooses what Atlas may do with a device. */
  choose(id: unknown, use: unknown) {
    const d = this.list.find(x => x.id === id); if (!d) throw new HomeError(404, 'That device is not there any more.');
    if (use !== 'use' && use !== 'look' && use !== 'hidden') throw new HomeError(400, 'Choose use, look only or hidden.');
    if (use === 'use' && !CAN[d.kind]) throw new HomeError(400, 'Atlas can only look at that one.');
    this.d.store.setSetting('home.deviceUse', { ...this.chosen(), [d.id]: use }); this.list = this.list.map(x => ({ ...x, use: this.useOf(x) }));
  }

  /** Tells devices what to do. Who may do that was decided before; whether the owner lets Atlas use them is looked at here once more. */
  async tell(l: Device[], op: Op, value?: number): Promise<void> {
    const to = this.saved(), chosen = this.chosen(); if (!to) throw new HomeError(409, NOT_SET);
    const no = l.find(d => this.useOf(d, chosen) !== 'use' || !CAN[d.kind]?.includes(op)); if (no) throw new HomeError(403, lookOnly(no));
    const by = new Map<string, string[]>(); for (const d of l) { const k = service(d, op); by.set(k, [...(by.get(k) ?? []), d.id]); }
    for (const [what, ids] of by) {
      const data = op === 'heat' ? { temperature: value } : op === 'dim' ? (what.startsWith('light/') ? { brightness_pct: value } : { position: value }) : {};
      const got = this.good(await this.ask(to, 'POST', `/api/services/${what}`, { entity_id: ids.length === 1 ? ids[0] : ids, ...data }));
      // It answers with what changed. The rest is read anew by the next look.
      try { const news = new Map((JSON.parse(got) as any[]).map(x => this.whole(x)).filter((x): x is Device => !!x).map(d => [d.id, d])); this.list = this.list.map(d => news.get(d.id) ?? d); } catch { /* the next look tells */ }
    }
    this.readAt = 0;
  }
  /** The temperature to set on this one, in the unit of the server, or a plain refusal. */
  degrees(d: Device, value: number, unit = ''): number {
    if (d.ranged) throw new HomeError(400, `${d.name} works with two temperatures, a lower and an upper one. Set it in the Home Assistant app (home-assistant.io).`);
    const f = this.unit === '\u00b0F', want = unit === 'c' && f ? value * 1.8 + 32 : unit === 'f' && !f ? (value - 32) / 1.8 : value;
    const lo = Math.max(f ? 41 : 5, d.min ?? -Infinity), hi = Math.min(f ? 86 : 30, d.max ?? Infinity), step = d.step && d.step > 0 && d.step <= 5 ? d.step : 0.5, t = Number((Math.round(want / step) * step).toFixed(2));
    if (!Number.isFinite(want) || t < lo || t > hi) throw new HomeError(400, `Choose a temperature from ${lo} to ${hi} ${this.unit} for ${d.name}.`);
    return t;
  }
}
const service = (d: Device, op: Op): string => { const domain = d.id.slice(0, d.id.indexOf('.')); switch (op) {
  case 'on': return `${domain}/turn_on`; case 'off': return `${domain}/turn_off`; case 'heat': return 'climate/set_temperature'; case 'dim': return domain === 'light' ? 'light/turn_on' : 'cover/set_cover_position';
  case 'open': return 'cover/open_cover'; case 'close': return 'cover/close_cover'; case 'lock': return 'lock/lock'; case 'unlock': return 'lock/unlock'; case 'arm': return 'alarm_control_panel/alarm_arm_away'; case 'disarm': return 'alarm_control_panel/alarm_disarm';
} };
export const NOT_SET = 'Atlas is not connected to your smart home yet. The owner does that on the Home screen, under Abilities.';
export const lookOnly = (d: { name: string }) => `Atlas may not change ${d.name}. The owner chooses that on the Home screen, under Abilities, Your smart home.`;
function troubleWords(e: any): string {
  const c = String(e?.code ?? '');
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'That address could not be found. Try the number of that computer instead, for example http://192.168.1.20:8123';
  if (/CERT|SELF_SIGNED|TLS|SSL|ERR_TLS/.test(c)) return 'The certificate of that address cannot be trusted. On your own network you can use its http address.';
  return 'Your smart home cannot be reached. Is it running, and is the address right?';
}

// ---------- words

const stem = (w: string) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w), SMALL = new Set(['the', 'my', 'our', 'a', 'an', 'in', 'of', 'at', 'to']);
const rawWords = (s: string) => (s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/['\u2019]s\b/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => !SMALL.has(w));
const same = (a: string[], b: string[]) => a.length > 0 && a.length === b.length && a.every((x, i) => x === b[i]);
const SAYS: Record<string, Kind[]> = {};
for (const [l, k] of [['light lamp bulb', ['light']], ['plug outlet socket switch switche', ['switch']], ['heating heat heater thermostat', ['climate']], ['blind curtain shade shutter', ['blind']], ['scene', ['scene']], ['lock', ['lock']], ['alarm', ['alarm']], ['fan', ['fan']]] as [string, Kind[]][]) for (const w of l.split(' ')) SAYS[w] = k;

/** hits: these are meant. several: more than one fits, so somebody has to say which. null: none. */
export type Found = { hits: Device[]; several?: undefined } | { several: Device[]; hits?: undefined } | null;
/**
 * The devices some words mean, by name, by room, or by both. careful: for words nobody marked as a command, a part of a long name
 * is not enough, so that "turn off the computer" is not taken for the "Computer room night light".
 */
export function find(words: string, pool: Device[], careful = false): Found {
  const raw = rawWords(words), every = raw[0] === 'all' || raw[0] === 'every' || raw[0] === 'both'; if (every) raw.shift();
  const w = raw.map(stem); if (!w.length || w.length > 10) return null;
  const pick = (l: Device[], all: boolean): Found => (!l.length ? null : all || l.length === 1 ? { hits: l } : { several: l });
  const named = pool.filter(d => same(rawWords(d.name).map(stem), w)); if (named.length && !every) return pick(named, false);
  const at = SAYS[w.at(-1)!] ? w.length - 1 : SAYS[w[0]] ? 0 : -1, kinds = at < 0 ? null : SAYS[w[at]], rest = at < 0 ? w : w.filter((_, i) => i !== at), many = every || (at >= 0 && raw[at] !== w[at]);
  if (!rest.length) return pick(pool.filter(d => kinds!.includes(d.kind)), many);
  const there = pool.filter(d => same(rawWords(d.area).map(stem), rest));
  if (there.length) { const l = kinds ? there.filter(d => kinds.includes(d.kind)) : ['light', 'switch', 'climate', 'blind', 'gate', 'lock'].map(k => there.filter(d => d.kind === k)).find(x => x.length) ?? []; if (l.length) return pick(l, many || (!kinds && l[0].kind === 'light')); }
  return pick(pool.filter(d => {
    const n = rawWords(d.name).map(stem), a = rawWords(d.area).map(stem); let own = 0, kind = false;
    for (const x of w) { if (n.includes(x)) own++; else if (SAYS[x]?.includes(d.kind)) kind = true; else if (!a.includes(x)) return false; }
    return own > 0 && (!careful || kind || own * 2 >= n.length);
  }), many);
}

export type Wish = { op: Op; what: string; value?: number; unit?: string } | { op: 'ask'; what: string; about: 'on' | 'open' | 'locked' | 'temperature' };
const NAME = /^(?:(?:hey |hi |ok )?@?atlas[,:!]? +)?/i, POLITE = /^(?:please |(?:can|could|would|will) you (?:please )?)/i;
const NUMBER = '(\\d{1,3}(?:[.,]\\d{1,2})?)', number = (s: string) => Number(s.replace(',', '.'));
const HEATED = '(?:heating|heat|thermostat|temperature)';
/** A request about the house in plain words, whole from its first word to its last, or null. Whether there is such a device is seen later. */
export function readWish(text: string): Wish | null {
  if (text.length > 200) return null;
  const s = text.trim().replace(/\s+/g, ' ').replace(/[ ?.!]+$/, '').replace(NAME, '').replace(POLITE, '').replace(/,? please$/i, '').replace(/\u2019/g, "'"); let m: RegExpExecArray | null;
  if (!s || /[\n"]/.test(s) || / (?:if|when|then|because|unless|until|every|tomorrow|tonight|later) /i.test(` ${s} `)) return null;
  if ((m = /^(?:turn|switch|put) (on|off) (.+)$/i.exec(s))) return { op: m[1].toLowerCase() as Op, what: m[2] };
  if ((m = /^(?:turn|switch|put) (.+) (on|off)$/i.exec(s)) || (m = /^(everything|all (?:the )?lights|lights) (on|off)$/i.exec(s))) return { op: m[2].toLowerCase() as Op, what: m[1] };
  if ((m = /^(?:start|activate|set) (?:the )?(.+ scene|scene .+)$/i.exec(s))) return { op: 'on', what: m[1] };
  if ((m = /^(?:dim|set|turn|put|brighten) (.+?) (?:down |up )?(?:to|at) (\d{1,3}) ?(?:%|percent)$/i.exec(s))) return { op: 'dim', what: m[1], value: Number(m[2]) };
  if ((m = new RegExp(`^(?:set|turn|put) (?:the )?${HEATED}(?: (?:in|of) (.+?))? (?:down |up )?to ${NUMBER} ?(?:\u00b0|degrees?)? ?(c|f|celsius|fahrenheit)?$`, 'i').exec(s)) || (m = new RegExp(`^(?:set|turn|put) (.+?) ${HEATED} (?:down |up )?to ${NUMBER} ?(?:\u00b0|degrees?)? ?(c|f|celsius|fahrenheit)?$`, 'i').exec(s))) return { op: 'heat', what: m[1] && !/^the$/i.test(m[1]) ? `${m[1]} heating` : 'heating', value: number(m[2]), unit: (m[3] ?? '').slice(0, 1).toLowerCase() };
  if ((m = /^(open|close|shut|lock|unlock) (.+)$/i.exec(s))) return { op: m[1].toLowerCase().replace('shut', 'close') as Op, what: m[2] };
  if ((m = /^(?:is|are) (.+) (on|off|open|closed|shut|locked|unlocked)$/i.exec(s))) return { op: 'ask', what: m[1], about: /^(?:on|off)$/i.test(m[2]) ? 'on' : /lock/i.test(m[2]) ? 'locked' : 'open' };
  if ((m = /^(?:what(?:'s| is|s) (?:the )?temperature|how (?:warm|cold|hot) is it) (?:in|of) (.+)$/i.exec(s)) || (m = /^what(?:'s| is|s) (?:the )?(?!the temp)(.+) temperature$/i.exec(s))) return { op: 'ask', what: m[1], about: 'temperature' };
  return null;
}
/** The same wish as a command, without its dot, for a set time. Only what may be done then. */
export function asOrder(text: string): string | null {
  const w = readWish(text); if (!w || w.op === 'ask') return null; const what = w.what.replace(/^(?:the|my|our) /i, '');
  if (w.op === 'heat') return `heating ${what.replace(/ ?heating$/i, '')} ${w.value}${w.unit}`.replace(/ {2,}/g, ' ');
  return w.op === 'on' || w.op === 'off' ? `device ${what} ${w.op}` : w.op === 'dim' ? `device ${what} ${w.value}%` : null;
}
const DOING: Record<string, Op> = { on: 'on', off: 'off', open: 'open', close: 'close', lock: 'lock', unlock: 'unlock', arm: 'arm', disarm: 'disarm' };
/** What stands after .lights, .light, .device or .heating. what '' with no op: only to look. */
export function readOrder(command: string, rest: string): { op: Op | null; what: string; value?: number; unit?: string } {
  const s = rest.trim().replace(/\s+/g, ' ').replace(/[?.!]+$/, ''), heat = command === 'heating'; let m: RegExpExecArray | null;
  if (heat && (m = new RegExp(`^(.*?) ?(?:to )?${NUMBER} ?(?:\u00b0|degrees?)? ?(c|f)?$`, 'i').exec(s))) return { op: 'heat', what: m[1].replace(/ to$/i, ''), value: number(m[2]), unit: (m[3] ?? '').toLowerCase() };
  if ((m = /^(.*?) ?(?:to )?(\d{1,3}) ?%$/.exec(s))) return { op: 'dim', what: m[1], value: Number(m[2]) };
  if (command === 'device' && (m = new RegExp(`^(.+) (?:to )?${NUMBER} ?(?:\u00b0|degrees?)? ?(c|f)$`, 'i').exec(s))) return { op: 'heat', what: m[1], value: number(m[2]), unit: m[3].toLowerCase() };
  if ((m = /^(?:(.+) )?(on|off|open|close|lock|unlock|arm|disarm)$/i.exec(s)) || (m = /^(?:)(on|off) (.+)$/i.exec(s))) { const first = DOING[(m[1] ?? '').toLowerCase()] && m[2] && !DOING[m[2].toLowerCase()]; return first ? { op: DOING[m[1].toLowerCase()], what: m[2] } : { op: DOING[m[2].toLowerCase()], what: m[1] ?? '' }; }
  return { op: null, what: s };
}

// ---------- what is said

const DONE: Record<Op, string> = { on: 'on', off: 'off', dim: '', heat: '', open: 'opening', close: 'closing', lock: 'locking', unlock: 'unlocking', arm: 'arming', disarm: 'turning off' };
export const names = (l: { name: string }[], most = 12) => `${l.slice(0, most).map(d => d.name).join(', ')}${l.length > most ? ` and ${l.length - most} more` : ''}`;
export function sayDone(l: Device[], op: Op, value: number | undefined, unit: string): string {
  const to = op === 'dim' ? `${value}%` : op === 'heat' ? `set to ${value} ${unit}` : DONE[op];
  if (l.length === 1) return l[0].kind === 'scene' ? `${l[0].name} is started.` : `${l[0].name}: ${to}.${op === 'heat' && l[0].on === false ? ' It is off right now, so it does not heat until you turn it on.' : ''}`;
  const what = l.every(d => d.kind === 'light') ? 'lights' : l.every(d => ['light', 'switch'].includes(d.kind)) ? 'lights and plugs' : 'devices';
  return `${l.length} ${what} ${op === 'on' || op === 'off' ? `turned ${op}` : `are now ${to}`}: ${names(l)}.`;
}
export const line = (d: Device) => `${d.name}${d.area && !d.name.toLowerCase().includes(d.area.toLowerCase()) ? ` (${d.area})` : ''}: ${d.state}`;
/** The state of the house in a few lines. */
export function overview(l: Device[]): string {
  const seen = l.filter(d => d.use !== 'hidden'), of = (f: (d: Device) => boolean) => seen.filter(f), out: string[] = [];
  const add = (what: string, x: Device[], none = '') => { if (x.length) out.push(`${what}: ${names(x)}.`); else if (none) out.push(none); };
  const lights = of(d => d.kind === 'light'); add('Lights on', lights.filter(d => d.on), lights.length ? 'All lights are off.' : '');
  add('Plugs on', of(d => d.kind === 'switch' && d.on === true));
  const ways = of(d => d.kind === 'gate' || (d.kind === 'contact' && DOORS.has(d.cls))); add('Open', ways.filter(d => /^open/.test(d.state)), ways.length ? 'Every door and window I can see is closed.' : '');
  add('Not locked', of(d => d.kind === 'lock' && d.reachable && d.state !== 'locked'));
  add('LOOK AT THIS', of(d => d.kind === 'contact' && d.on === true && ['smoke', 'gas', 'carbon_monoxide', 'moisture', 'safety'].includes(d.cls)).map(d => ({ ...d, name: `${d.name} (${d.state})` })));
  for (const d of of(d => d.kind === 'climate' || d.kind === 'alarm').slice(0, 10)) out.push(`${line(d)}.`);
  const warm = of(d => d.kind === 'sensor' && d.cls === 'temperature' && d.reachable); if (warm.length) out.push(`Temperatures: ${warm.slice(0, 10).map(d => `${d.name} ${d.state}`).join(', ')}.`);
  add('Not reachable', of(d => !d.reachable && !['sensor', 'contact'].includes(d.kind)));
  return seen.length ? out.join('\n') : 'I see no devices. The owner chooses them on the Home screen, under Abilities, Your smart home.';
}
