// Lights, plugs, heating and the rest: a few quick tiles on the Home page, and all of them as a page of its own.
import { make, box, button, own, open, put, press, sure } from './kit.js';
import { got, bad, load, fresh, watch, tell, change, said, undoable, sign, failed, input, onForget } from './home-parts.js';

const SIGN = { light: 'bulb', switch: 'plug', climate: 'heat', scene: 'scene', blind: 'blind', gate: 'gate', lock: 'lock', alarm: 'key', media: 'tv', fan: 'fan', sensor: 'sensor', contact: 'sensor', other: 'sensor' };
const RANK = ['light', 'climate', 'switch', 'scene', 'blind', 'media', 'fan', 'gate', 'lock', 'alarm', 'contact', 'sensor', 'other'], QUICK = 6, USED = 'atlas.home.used';
/** What was just asked of a device. The house often says so only a moment later, and until then the tile shows what was asked. */
const wish = new Map();
const isOn = d => d.on && ['light', 'switch', 'fan', 'media'].includes(d.kind);
function devices() {
  return (got.devices?.devices ?? []).map(d => {
    const w = wish.get(d.id); if (!w) return d;
    if (Date.now() > w.until || Object.entries(w.now).every(([k, v]) => d[k] === v)) { wish.delete(d.id); return d; }
    return { ...d, ...w.now, state: w.state ?? d.state };
  });
}
/** Between right-to-left words the sign and the letter of a temperature would change places. */
const degrees = s => s.replaceAll(/-?[\d.,]+ °[CF]/g, '\u2066$&\u2069');
const used = () => { try { return JSON.parse(localStorage.getItem(USED)) ?? {}; } catch { return {}; } };
function count(id) { try { const u = used(); u[id] = (u[id] ?? 0) + 1; localStorage.setItem(USED, JSON.stringify(u)); } catch { /* the tiles keep their usual order */ } }

async function set(d, op, { value, now, state, agreed } = {}) {
  if (now) { wish.set(d.id, { now, state, until: Date.now() + 6000 }); tell(); }
  count(d.id);
  try { await change('devices', '/home-devices/set', { id: d.id, op, ...(value === undefined ? {} : { value }), ...(agreed ? { sure: true } : {}) }, { whole: true }); setTimeout(() => load('devices'), 2500); return true; }
  catch (e) { wish.delete(d.id); tell(); said(e.message, true); return false; }
}
/** What a touch on the tile does: [what to ask of it, the words on a button for it, how it is then]. null: a touch opens its page or does nothing. */
function touch(d) {
  if (d.kind === 'gate') return /^open/.test(d.state) ? ['close', 'Close'] : ['open', 'Open'];
  if (d.kind === 'lock') return d.state === 'locked' ? ['unlock', 'Unlock'] : ['lock', 'Lock'];
  if (d.kind === 'alarm') return d.state === 'disarmed' ? ['arm', 'Turn on'] : ['disarm', 'Turn off'];
  if (d.kind === 'blind') return d.state === 'closed' ? ['open', 'Open', { state: 'open' }] : ['close', 'Close', { state: 'closed' }];
  if (d.kind === 'scene') return ['on', 'Start'];
  if (d.can.includes('on')) return d.on ? ['off', 'Turn off', { on: false }] : ['on', 'Turn on', { on: true }];
  return null;
}
async function press1(d) {
  const t = touch(d); if (!t) return; const [op, words, now] = t;
  if (d.guarded) { if (await sure(`${words}: ${d.name}?`, 'This opens or guards your home, so Atlas asks every time.', words)) await set(d, op, { agreed: true }); return; }
  if (await set(d, op, { now, state: now?.state ?? (now ? (now.on ? 'on' : 'off') : undefined) }) && d.kind === 'scene') said('Started.');
}
function slider(d) {
  const s = make('input', 'hm-range'), blind = d.kind === 'blind', at = d.pct ?? 100, paint = () => s.style.setProperty('--at', `${s.value}%`);
  s.type = 'range'; s.min = blind ? '0' : '1'; s.max = '100'; s.setAttribute('value', String(at)); s.value = String(at); s.dataset.k = `dim ${d.id}`; s.setAttribute('aria-label', `${blind ? 'How far open' : 'How bright'}: ${d.name}`); paint();
  s.addEventListener('input', () => { paint(); const t = s.closest('.hm-tile')?.querySelector('.hm-state'); if (t) t.textContent = `${s.value}%`; });
  s.addEventListener('change', () => { const pct = Number(s.value); set(d, 'dim', { value: pct, now: { pct }, state: blind ? (pct ? `open, ${pct}%` : 'closed') : `on, ${pct}%` }); });
  return s;
}
const turning = new Map();         // the temperature is sent once the finger rests, not with every step
function steps(d) {
  const step = d.step > 0 ? d.step : 0.5, unit = got.devices.unit;
  const go = way => () => {
    const now = devices().find(x => x.id === d.id) ?? d, target = Number((now.target + way * step).toFixed(2)); clearTimeout(turning.get(d.id));
    wish.set(d.id, { now: { target }, until: Date.now() + 8000 }); tell(); turning.set(d.id, setTimeout(() => set(d, 'heat', { value: target, now: { target } }), 700));
  };
  const b = (way, words, name) => { const x = button(undefined, 'hm-step', go(way)); x.append(sign(name, 18)); x.setAttribute('aria-label', `${words}: ${d.name}`); x.dataset.k = `${words} ${d.id}`; return x; };
  return box('hm-steps', b(-1, 'Cooler', 'less'), make('span', 'hm-target', degrees(`${d.target} ${unit}`)), b(1, 'Warmer', 'add'));
}
function tile(d) {
  const may = d.use === 'use' && d.reachable, t = may ? touch(d) : null, heat = d.kind === 'climate', on = isOn(d), still = !t || heat;
  // The heating is not switched off by a touch in passing: it has a switch of its own.
  const b = still ? make('div', 'hm-tile-main') : button(undefined, 'hm-tile-main', () => { const now = devices().find(x => x.id === d.id); if (now) press1(now); });
  const top = box('hm-tile-top', sign(SIGN[d.kind], 22)), name = own(make('span', 'hm-name', d.name)), state = d.kind === 'scene' && may ? t[1] : heat && d.target !== null ? degrees(d.state.split(', ')[0]) : d.state;
  if (d.guarded && t) top.append(make('span', 'hm-does', t[1]));
  b.append(top, name, make('span', 'hm-state', state)); if (!still) { b.dataset.k = `tile ${d.id}`; if (!d.guarded && d.kind !== 'scene' && d.kind !== 'blind') b.setAttribute('aria-pressed', String(on)); else b.setAttribute('aria-label', `${t[1]}: ${d.name}`); }
  const el = box(`hm-tile${on ? ' on' : ''}${may ? '' : ' asleep'}`, b);
  if (heat && may) {
    if (t) { const s = button(undefined, 'hm-power', () => { const now = devices().find(x => x.id === d.id); if (now) press1(now); }); s.setAttribute('role', 'switch'); s.setAttribute('aria-checked', String(!!d.on)); s.setAttribute('aria-label', d.name); s.dataset.k = `power ${d.id}`; s.append(make('span', 'mg-knob')); top.append(s); }
    if (d.target !== null && d.on !== false) el.append(steps(d));
  }
  if (may && !d.guarded && d.dims && (d.kind === 'blind' || d.on)) el.append(slider(d));
  return el;
}
const order = (a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind) || a.name.localeCompare(b.name);
/** Each tile keeps its place and its element, so that one change does not draw the others anew. */
const rooms = new Map();
onForget(() => { rooms.clear(); wish.clear(); quick = []; });
/** The section of one room. It stays the same element, and only what is in it is drawn. */
function room(key, head, list, ...more) {
  if (!rooms.has(key)) { const el = make('section'), tiles = box('hm-tiles'); rooms.set(key, { el, tiles }); }
  const { el, tiles } = rooms.get(key); put(tiles, list.map(d => [d.id, tile(d)])); put(el, [['head', head], ['tiles', list.length ? tiles : null], ...more]); return el;
}

let quick = [];
/** Which tiles stand on the Home page: those used most on this phone. Chosen when the page is opened, so that none moves under a finger. */
export function chooseQuick() {
  const u = used(), l = devices().filter(d => d.use === 'use' && d.can.length);
  l.sort((a, b) => (u[b.id] ?? 0) - (u[a.id] ?? 0) || order(a, b));
  // Not six lamps while there is heating too: at first three of a kind, and more where there is room.
  const some = l.filter((d, i) => u[d.id] || l.slice(0, i).filter(x => x.kind === d.kind).length < 3); quick = [...new Set([...some, ...l])].slice(0, QUICK).sort(order).map(d => d.id);
}
const lit = () => devices().filter(d => d.kind === 'light' && d.use === 'use' && d.reachable && d.on);
async function dark(b) {
  const l = lit(), all = async op => { for (const d of l) await change('devices', '/home-devices/set', { id: d.id, op }, { whole: true }); };
  for (const d of l) wish.set(d.id, { now: { on: false }, state: 'off', until: Date.now() + 6000 }); tell();
  if (await press(b, () => all('off'))) undoable('The lights are off.', () => all('on')); else { for (const d of l) wish.delete(d.id); load('devices'); }
}
/** Doors and windows that stand open, and locks that are open. */
function gaps() {
  const l = devices().filter(d => (d.kind === 'contact' && d.state === 'open') || (d.kind === 'gate' && /^open/.test(d.state)) || (d.kind === 'lock' && d.state === 'unlocked')); if (!l.length) return null;
  const p = make('p', 'hm-gaps'); p.append(make('span', '', 'Open right now'), own(make('span', '', l.slice(0, 5).map(d => d.name).join(', ')))); return p;
}
export function devicesSection() {
  const v = got.devices, l = devices(); if (!v?.ready || (!l.length && !v.trouble)) return null;
  if (quick.length < QUICK || quick.some(id => !l.some(d => d.id === id))) { const was = quick.join(); chooseQuick(); if (was && quick.join() === was) quick = quick.filter(id => l.some(d => d.id === id)); }
  const all = button('All devices', 'hm-text', () => openDevices()); all.dataset.k = 'all devices';
  return room('home', box('hm-head', make('h2', 'mg-cap', 'Devices'), lit().length > 1 ? button('All lights off', 'hm-text', dark) : null, l.length > quick.length ? all : null), quick.map(id => l.find(d => d.id === id)).filter(Boolean),
    ['trouble', v.trouble ? make('p', 'problem hm-trouble', v.trouble) : null], ['gaps', gaps()]);
}

export function openDevices() {
  const find = input('', 60, { type: 'search', placeholder: 'A name, a room or a kind' }), list = box('hm-rooms'); find.setAttribute('aria-label', 'Find a device');
  const o = open('Devices', { closed: () => { stop(); for (const k of [...rooms.keys()]) if (k !== 'home') rooms.delete(k); }, look: () => fresh(10, 'devices') });
  const draw = () => {
    if (!o.open()) return; const v = got.devices, l = devices(), w = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = l.filter(d => w.every(x => `${d.name} ${d.area} ${d.what}`.toLowerCase().includes(x))), by = new Map(); for (const d of hit) by.set(d.area, [...(by.get(d.area) ?? []), d]);
    find.hidden = l.length < 9 && !w.length;
    put(list, [['bad', !v && bad.devices ? failed(bad.devices, () => load('devices')) : null], ['trouble', v?.trouble ? make('p', 'problem', v.trouble) : null],
      ...[...by].sort(([a], [b]) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b)).map(([area, all]) => {
        const h = make('h2', 'mg-cap', area || (by.size > 1 ? 'No room' : 'Devices')), act = all.filter(d => d.can.length).sort(order), look = all.filter(d => !d.can.length).sort(order); if (area) own(h);
        return [`room ${area}`, room(`room ${area}`, h, act, ['look', look.length ? box('mg-card mg-list hm-look', ...look.map(d => box('mg-group', box('mg-row', own(make('span', '', d.name)), make('span', 'mg-value hm-state', degrees(d.state)))))) : null])];
      }), ['none', v && !hit.length ? make('p', 'small mg-none', w.length ? 'No device fits.' : 'Atlas sees no device yet.') : null],
      ['foot', v ? make('p', 'small mg-foot', 'What Atlas may use is chosen on the PC, on the Home screen under Abilities.') : null]]);
  };
  find.addEventListener('input', draw); o.el.append(find, list); const stop = watch(draw); draw(); load('devices');
}
