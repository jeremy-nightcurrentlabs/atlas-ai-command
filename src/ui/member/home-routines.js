// Routines: jobs the owner taught Atlas once. They run by a touch, or by themselves at set times.
import { make, box, button, facts, own, link, open, put, press, pc, section, sure, toggle, icon } from './kit.js';
import { got, bad, load, fresh, watch, change, said, attempt, ask, small, part, failed, field, input, select, when, today, isoDay, isoTime, otherZone } from './home-parts.js';
import { openTalk, tellHome } from './home-talk.js';
import { repeatWord } from './home-reminders.js';

const REPEATS = [['none', 'Only once'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Monday to Friday)'], ['weekly', 'Every week'], ['weeks:2', 'Every other week'], ['monthly', 'Every month']];
const READ = 'Somebody else may have written this. Read every step. Atlas will take them as your own words.';
const upper = s => s.charAt(0).toUpperCase() + s.slice(1);
const next = r => r.times.filter(t => !t.paused).sort((a, b) => a.dueAt - b.dueAt)[0];

/** Fields for the words a routine asks for, such as a town. */
function blanks(r) {
  const all = r.blanks.map(k => [k, input('', got.routines.most.value)]);
  return { fields: all.map(([k, i]) => field(upper(k), i)), read() { const v = {}; for (const [k, i] of all) { v[k] = i.value.replaceAll(/[\s;{}]+/g, ' ').trim(); if (!v[k]) { i.focus(); throw new Error(`Fill in "${k}" first.`); } } return v; } };
}
async function run(r) {
  const go = v => tellHome(`.run ${r.name}${v ? `: ${Object.entries(v).map(([k, x]) => `${k} = ${x}`).join('; ')}` : ''}`);
  if (r.blanks.length) { const b = blanks(r); if (!await ask(`Run "${r.name}"`, 'Run', b.fields, () => go(b.read()))) return; } else if (!await attempt(() => go())) return;
  openTalk();
}
function row(r) {
  const t = next(r), words = r.on ? (t ? when(t.dueAt) : r.about) : 'Off', b = link(null, own(make('span', '', r.name)), t || !r.on ? words : words ? own(make('span', 'small', words)) : '', () => openRoutine(r.id)); b.dataset.k = `routine ${r.id}`;
  if (!r.on) return b;
  const go = small(`Run ${r.name}`, 'play', x => press(x, () => run(r))); go.dataset.k = `run ${r.id}`; return box('hm-pair', b, go);
}
export function routinesSection() {
  const v = got.routines; if (!v) return null; const l = [...v.routines].sort((a, b) => b.on - a.on || (next(a)?.dueAt ?? Infinity) - (next(b)?.dueAt ?? Infinity) || a.name.localeCompare(b.name));
  const all = link(l.length ? null : 'play', l.length ? 'All routines' : 'Ready-made routines', l.length ? '' : 'Teach Atlas a job once. Then run it by its name, or at set times.', openRoutines, l.length > 3 ? String(l.length) : ''); all.dataset.k = 'all routines';
  return part('Routines', null, ...l.slice(0, 3).map(row), all);
}
export function openRoutines() {
  const o = open('Routines', { closed: () => stop(), look: () => fresh(20, 'routines') });
  const draw = () => {
    if (!o.open()) return; const v = got.routines;
    put(o.el, [['bad', !v && bad.routines ? failed(bad.routines, () => load('routines')) : null],
      ['mine', v?.routines.length ? section('Your routines', ...v.routines.map(row)) : null], ['none', v && !v.routines.length ? box('mg-empty', icon('play', 28), make('h3', '', 'No routines yet'), make('p', '', 'Teach Atlas a job once, in your own words. Then run it by its name, or at set times. The result comes in the Home chat.'), box('mg-acts', button('New routine', 'primary', () => edit(null)))) : null],
      ['ready', v ? section('Ready-made routines', ...v.examples.map(x => box('hm-pair', box('hm-example', make('span', 'mg-link-title', upper(x.name)), make('span', 'small', x.about)),
        button('Add', 'mg-btn', b => press(b, async () => { const r = await change('routines', '/home-routines/example', { id: x.id }); said(`Added: ${r.name}. Change it as you like.`); openRoutine(r.id); }, ''))))) : null]]);
  };
  const add = button(undefined, 'icon-btn', () => { if (got.routines) edit(null); }); add.setAttribute('aria-label', 'New routine'); add.append(icon('add', 24)); o.acts(add); const stop = watch(draw); draw(); load('routines');
}

function edit(r) {
  const most = got.routines.most, name = input(r?.name, most.name, { placeholder: 'For example: weekly shop' }), about = input(r?.about, most.about), steps = make('textarea'); steps.rows = 10; steps.maxLength = most.steps; steps.value = r?.steps ?? ''; for (const i of [name, about, steps]) i.dir = 'auto';
  steps.placeholder = '1. Make a list of what we need for a week.\n2. Sort it by the parts of the shop.'; let saved = false;
  const dirty = () => name.value !== (r?.name ?? '') || about.value !== (r?.about ?? '') || steps.value !== (r?.steps ?? ''), problem = make('p', 'problem'); problem.setAttribute('role', 'alert');
  const o = open(r ? 'Change this routine' : 'New routine', { leave: async () => saved || !dirty() || await sure('Leave without saving?', 'What you typed here is not kept.', 'Leave') });
  const go = button(r ? 'Save the changes' : 'Save the routine', 'primary hm-wide', async () => {
    go.disabled = true; problem.textContent = '';
    try { const out = await change('routines', r ? `/home-routines/${r.id}` : '/home-routines', { name: name.value, about: about.value, steps: steps.value }, { as: r ? 'patch' : '' }); saved = true; o.close(); said(out.note || 'Saved.'); if (!r) openRoutine(out.id); } catch (e) { problem.textContent = e.message; }
    go.disabled = false;
  });
  const tips = make('ul', 'hm-tips'); tips.append(make('li', '', 'One short step on each line, with a number in front.'), make('li', '', 'A word like {town} is asked for each time you run it.'), make('li', '', 'Atlas still asks you before it sends, buys or deletes anything.'));
  o.el.append(field('Name', name), field('What is it for? One line', about), box('hm-field', field('The steps', steps), tips), box('hm-go', problem, go));
}
function schedule(r) {
  const at = today() + 3_600_000, day = input(isoDay(at), 0, { type: 'date' }), time = input(`${isoTime(at).slice(0, 2)}:00`, 0, { type: 'time' }), repeat = select(REPEATS, 'weekly'), b = blanks(r);
  return ask(`Run "${r.name}" by itself`, 'Set the time', [...b.fields, box('hm-two', field('First day', day), field('Time', time)), field('How often?', repeat, 'Atlas must be running then. A step that needs your yes can be left out when nobody is there.'), otherZone()].filter(Boolean), async () => {
    const values = b.read(); if (!day.value) throw new Error('Choose the day.');
    const out = await change('routines', `/home-routines/${r.id}/schedule`, { when: `${day.value}T${time.value || '09:00'}`, repeat: repeat.value, values }); said(`It runs by itself: ${when(out.dueAt)}.`); load('reminders'); return true;
  });
}
export function openRoutine(id) {
  const the = () => got.routines?.routines.find(r => r.id === id); if (!the()) return;
  const o = open(own(make('span', '', the().name)), { closed: () => stop(), look: () => fresh(20, 'routines') }), set = body => change('routines', `/home-routines/${id}`, body, { as: 'patch' });
  const draw = () => {
    if (!o.open()) return; const r = the(); if (!r) { if (got.routines) o.close(); return; } o.name(own(make('span', '', r.name)));
    const on = toggle('On', r.on ? '' : r.origin === 'file' ? 'This came from a file. Read it before you turn it on.' : 'It does nothing while it is off.', r.on, async now => { if (now && r.origin !== 'own' && !await sure('Turn this routine on?', READ, 'I read it, turn it on')) throw new Error('It stays off.'); await set({ on: now }); });
    const times = r.times.map(t => box('hm-pair', box('hm-example', make('span', 'mg-link-title', when(t.dueAt)), facts(t.repeat === 'none' ? 'Only once' : repeatWord(t.repeat), t.paused && 'Paused', t.who && own(make('span', '', t.who)))),
      t.who ? null : small('Take this time off', 'close', async () => { if (await attempt(() => pc(`/reminders/${t.id}`, {}, 'delete'), 'That time is taken off.')) load('routines', 'reminders'); }, 'quiet')));
    const more = button(undefined, 'mg-link-row', () => schedule(r)); more.append(icon('clock'), make('span', 'mg-link-text', 'Set a time'));
    const del = button(undefined, 'mg-link-row', async () => { if (await sure('Delete this routine?', r.times.length ? 'Its steps are wiped from your PC, and its set times too.' : 'Its steps are wiped from your PC.', 'Delete it') && await attempt(() => change('routines', `/home-routines/${id}`, {}, { as: 'delete' }))) { o.close(); said('The routine is deleted.'); load('reminders'); } }); del.append(icon('trash'), make('span', 'mg-link-text', 'Delete'));
    const change1 = button(undefined, 'mg-link-row', () => edit(the())); change1.append(icon('edit'), make('span', 'mg-link-text', 'Change the steps'));
    put(o.el, [['about', r.about ? own(make('p', 'hm-about', r.about)) : null], ['run', r.on ? button('Run now', 'primary hm-wide', b => press(b, () => run(r))) : null], ['missing', r.on && r.missing.length ? box('hm-missing', ...r.missing.map(t => make('p', 'small', t))) : null], ['on', box('mg-card mg-list', on)],
      ['times', r.on ? section('By itself', ...times, more) : null], ['steps', part('The steps', null, own(make('div', 'hm-steps-text', r.steps)))], ['acts', box('mg-card mg-list', change1, del)]]);
  };
  const stop = watch(draw); draw(); load('routines');
}
