// The PC itself, from far away: how it is, what waits, its models, what was kept and done there, and Atlas itself. What runs right now and
// pausing stand on the overview. Each row opens a page of its own; those are in the control-*.js files beside this one.
import { make, box, bar, pc, section, link, press, put, calmly, named } from './kit.js';
import { mem, size, when, failed, lamp, name, tool } from './control-kit.js';
import { openModels, openShop } from './control-models.js';
import { openLine, openCut, openPlans, openDrafts } from './control-work.js';
import { openTalks, openPictures } from './control-kept.js';
import { openHeat, openPrograms, openActivity, openChanges, openUsage, warmth } from './control-pc.js';
import { openAtlas, openCheck } from './control-atlas.js';

let place = null, data = null, now = null, looks = 0, turn = 0, error = null, slow = 0;

const fact = (label, value, tone = '') => box('ct-stat', make('span', 'small', label), make('span', `ct-stat-value ${tone}`.trim(), value));
const number = n => (n ? String(n) : '');
function status() {
  const c = data.card, heat = [['Card', data.heat.gpu], ['Processor', data.heat.cpu]].filter(([, s]) => s.c !== null), card = box('mg-card ct-status');
  if (c) card.append(box('mg-row', name(c.name.replace(/^NVIDIA (?:GeForce )?/, '')), make('span', 'mg-value', `${mem(c.usedMb)} of ${mem(c.totalMb)}`)), bar(c.usedMb, c.totalMb, 'Memory of the graphics card in use'));
  else card.append(make('p', '', 'No graphics card was found, so models run on the processor.'));
  const stats = heat.map(([label, s]) => { const w = warmth(s); return fact(label, `${s.c} °C`, w?.[1] === 'go' ? '' : w?.[1]); });
  if (data.diskFreeMb !== null) stats.push(fact('Free on the disk', size(data.diskFreeMb * 1048576)));
  if (c && data.card.otherMb > 512) stats.push(fact('Other programs', mem(data.card.otherMb)));
  card.append(box('ct-stats', ...stats)); return card;
}
function draw() {
  if (!place) return;
  if (!data) { put(place, error ? [['failed', failed(error, () => load())]] : [['wait', slow ? make('p', 'small ct-wait', 'Loading') : null]]); return; }
  const line = (now?.jobs ?? []).filter(j => j.place).length, loads = (now?.downloads ?? []).filter(d => d.totalBytes), up = data.update, found = data.check?.found ?? 0, row = (path, words, run, value = '', more = '') => named(link(path, words, more, run, value), words);
  const todo = [data.plans ? row('list', 'Plans that wait for your go', openPlans, number(data.plans)) : null, data.cut ? row('clock', 'Work that was cut off', openCut, number(data.cut)) : null, data.drafts ? row('mail', 'Emails written for you', openDrafts, number(data.drafts)) : null,
    found ? row('search', 'Atlas found something when it checked itself', openCheck, number(found)) : null, up?.found ? row('down', `Atlas ${up.found} is out`, openAtlas, up.ready ? 'Downloaded' : '') : null].filter(Boolean);
  const got = loads.length ? `${Math.floor(loads.reduce((n, d) => n + d.doneBytes, 0) / loads.reduce((n, d) => n + d.totalBytes, 0) * 100)}%` : '', on = now?.loaded.length ?? 0;
  put(place, [['status', status()], ['todo', todo.length ? section('Waiting for you', ...todo) : null],
    ['models', section('Models', row('brain', 'Models', openModels, on ? `${on} loaded` : ''), row('down', 'Get models', openShop, got), row('list', 'The line', () => openLine(now), line ? `${line} waiting` : ''))],
    ['kept', section('On your PC', row('chat', 'Conversations', openTalks), row('bulb', 'Pictures', openPictures))],
    ['records', section('Records', row('clock', 'What Atlas did', openActivity), row('overview', 'Use', openUsage), row('gear', 'Changes of settings', openChanges))],
    ['pc', section('This PC', row('sun', 'Temperatures', openHeat), row('card', 'Programs on the graphics card', openPrograms), row('search', 'Self-check', openCheck, data.check ? lamp(when(data.check.at), found ? 'wait' : 'go') : ''), row('control', 'Atlas', openAtlas, up?.version ?? ''))]]);
}
const paint = () => calmly('control', draw);
async function load() {
  const mine = ++turn; if (!data) { clearTimeout(slow); slow = 0; setTimeout(() => { if (!data && !error && mine === turn) { slow = 1; draw(); } }, 300); }
  try { const out = await pc('/control'); if (mine !== turn) return; data = out; error = null; } catch (e) { if (mine !== turn) return; error = e; }
  paint();
}

export const control = {
  build(el) { if (!document.querySelector('link[href="control.css"]')) { const css = make('link'); css.rel = 'stylesheet'; css.href = 'control.css'; document.head.append(css); } place = el; draw(); },
  show() { void load(); },
  // What the PC says anyway every five seconds is used as it is. The rest is asked for every ten.
  look(said) { now = said; if (++looks % 2 === 0) void load(); else if (data) paint(); },
  clear() { place = data = now = error = null; },
  buttons: () => [tool('refresh', 'Look again', b => press(b, load))],
};
