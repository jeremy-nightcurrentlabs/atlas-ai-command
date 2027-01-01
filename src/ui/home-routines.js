// Routines: jobs the owner taught Atlas once. The list, an editor, set times, ready-made ones, and one routine as a file.
import { h, swap, api, act, toast, modal, confirmBox, plural } from './util.js';
import { locale } from './words.js';
import { icon } from './icons.js';
import { setupFold } from './home.js';
import { downloadText } from './answer-tools.js';

const p = {};
let view = null, error = '', asked = 0;
let unsaved = null;            // a new routine whose box was closed by Escape or the cross, so that nothing typed is lost
const changed = new Map();     // and the same for changes to one that is there, by its id
const REPEATS = [['none', 'Only once'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Monday to Friday)'], ['weekly', 'Every week'], ['weeks:2', 'Every other week'], ['monthly', 'Every month']];
const two = n => String(n).padStart(2, '0');
const at = ms => new Date(ms).toLocaleString(locale(), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const often = t => REPEATS.find(([k]) => k === t.repeat && k !== 'none')?.[1] ?? '';
const timeWords = t => `${often(t) || (t.says ? t.says[0].toUpperCase() + t.says.slice(1) : 'Once')}, ${often(t) || t.says ? 'next ' : ''}${at(t.dueAt)}${t.paused ? ', paused' : ''}${t.who ? `, set by ${t.who}` : ''}`;
const button = (key, cls, word, fn, ico) => { const x = h('button', { type: 'button', class: cls, 'data-key': key }, ico ? icon(ico, 15) : null, h('span', { text: word })); x.addEventListener('click', () => fn(x)); return x; };
const steps = text => h('div', { class: 'rt-steps', tabindex: '0', translate: 'no', text });

async function load() {
  const mine = ++asked;
  try { const v = await api('/api/home-routines', { noPin: true }); if (mine !== asked) return; view = v; error = ''; } catch (e) { if (mine !== asked) return; error = e.message; }
  draw();
}

/** One panel of the Abilities tab. */
export const panel = {
  init(live) {
    p.list = h('div', {});
    p.more = setupFold('rt-examples', 'Ready-made routines');
    p.file = h('input', { type: 'file', accept: '.txt,text/plain', hidden: true, 'aria-hidden': 'true', tabindex: -1 });
    p.file.addEventListener('change', () => { const f = p.file.files[0]; p.file.value = ''; if (f) take(f); });
    p.root = h('section', { class: 'panel', id: 'home-routines', 'aria-labelledby': 'rt-title' },
      h('div', { class: 'panel-head' }, h('h2', { id: 'rt-title', text: 'Routines' }),
        h('div', { class: 'row wrap rt-top' }, button('rt-import', 'btn small ghost', 'From a file', () => p.file.click(), 'upload'), button('rt-new', 'btn small', 'New routine', () => { if (view) edit(null); else load(); }, 'plus'))),
      h('p', { class: 'home-p', text: 'Teach Atlas a job once, in your own words. Then run it by its name, or at set times. The result comes in the Home chat.' }), p.file, p.list, p.more.el);
    let seen = ''; live.on('state', st => { const k = JSON.stringify([st.parts?.routines, st.parts?.reminders, st.safety]); if (k !== seen) { seen = k; if (view && p.root.offsetParent) load(); } });
    live.on('look', () => { if (view) draw(); });
    return p.root;
  },
  show() { load(); },
};

function draw() {
  if (!view) { p.more.el.hidden = true; swap(p.list, error ? h('p', { class: 'note bad', role: 'alert', text: error }) : h('p', { class: 'working', text: 'One moment...' })); return; }
  p.more.el.hidden = false;
  swap(p.list, error ? h('p', { class: 'note bad', role: 'alert', text: error }) : null,
    view.routines.length ? h('ul', { class: 'home-list rt-list' }, view.routines.map(row)) : h('p', { class: 'empty', text: 'No routines yet. Write one, or add a ready-made one and change it.' }));
  // Open at first when there are none. Afterwards it stays as the person leaves it, also while they add several.
  p.told ??= (p.more.need(!view.routines.length), true); swap(p.more.meta, plural(view.examples.length, 'example'));
  swap(p.more.body, h('ul', { class: 'home-list home-points' }, view.examples.map(x => h('li', {}, h('span', { class: 'grow' }, h('span', { class: 'strong', text: x.name }), h('span', { class: 'row-sub', text: x.about })),
    button('rt-add-' + x.id, 'btn small', 'Add', b => act(b, async () => { const r = await api('/api/home-routines/example', { method: 'POST', body: { id: x.id } }); toast(`Added: ${r.name}. Change it as you like.`); await load(); }), 'plus')))));
}

const patch = (r, body) => api(`/api/home-routines/${r.id}`, { method: 'PATCH', body });
function row(r) {
  const who = h('select', { id: 'rt-who-' + r.id, 'data-key': 'rt-who-' + r.id, class: 'rt-who' }, [['me', 'Only me'], ['all', 'Everyone I know']].map(([v, w]) => h('option', { value: v, selected: r.who === v, text: w })));
  who.addEventListener('change', async () => {
    const all = who.value === 'all', ok = !all || await confirmBox(`May everyone you know run "${r.name}"?`, ['They run it in a chat, with their own rights and brains, and never with yours. What it looks up is theirs too.', 'Atlas does not show them the steps. An answer can still give away what stands in them, so leave private things out.'], 'Yes, everyone I know', false);
    if (!ok) { who.value = r.who; return; }
    await act(who, async () => { await patch(r, { who: who.value }); toast(all ? 'Everyone you know may run it now.' : 'Only you may run it now.'); }); await load();
  });
  const del = button('rt-del-' + r.id, 'btn small ghost rt-del', 'Delete', async b => { if (await confirmBox(`Delete "${r.name}"?`, ['Its steps are wiped from this PC.', ...(r.times.length ? [`It is set for ${plural(r.times.length, 'time')}. That is deleted too.`] : [])], 'Delete it')) act(b, async () => { toast((await api(`/api/home-routines/${r.id}`, { method: 'DELETE' })).said); await load(); }); }, 'remove');
  del.title = 'Delete'; del.lastElementChild.className = 'sr-only';
  return h('li', { class: 'rt-item' },
    h('div', { class: 'rt-what' }, h('div', { class: 'row wrap rt-name' }, h('span', { class: 'strong', translate: 'no', text: r.name }), r.on ? null : h('span', { class: 'pill grey', text: 'Off' })),
      r.about ? h('div', { class: 'row-sub', text: r.about }) : null,
      r.times.map(t => h('div', { class: 'row-sub rt-time' }, icon('clock', 14), h('span', { text: timeWords(t) }))),
      !r.on ? h('p', { class: 'row-sub', text: r.origin === 'file' ? 'This came from a file. Read it before you turn it on.' : 'It does nothing while it is off.' }) : r.missing.map(t => h('p', { class: 'row-sub rt-missing' }, icon('info', 14), h('span', { text: t })))),
    h('div', { class: 'row wrap home-acts rt-acts' },
      r.on ? [button('rt-run-' + r.id, 'btn small', 'Run', b => act(b, () => run(r)), 'open'), button('rt-time-' + r.id, 'btn small ghost', 'Schedule', () => schedule(r), 'clock')] : button('rt-on-' + r.id, 'btn small', 'Read and turn on', () => turnOn(r), 'eye'),
      button('rt-edit-' + r.id, 'btn small ghost', 'Edit', () => edit(r), 'pencil'), del,
      r.on ? h('div', { class: 'field inline rt-may' }, h('label', { for: who.id, text: 'Who may run it' }), who) : null));
}

// ---------------- boxes ----------------

/** A box with fields and one button that does something. work() may throw: what went wrong is shown in the box, and what was typed stays. */
function box(title, okWord, fields, work, { side = [], calm = true, keeps = false } = {}) {
  return modal(done => {
    const err = h('p', { class: 'pin-error', role: 'alert', hidden: true }), go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'rt-go' }, h('span', { text: okWord }));
    return h('form', { class: 'home-box rt-box', novalidate: '', onsubmit: async e => {
      e.preventDefault(); go.disabled = true; err.hidden = true; done.busy(true);
      try { done(await work() ?? true); return; } catch (x) { if (!x.cancelled) { err.textContent = x.message; err.hidden = false; } done.busy(false, x.cancelled ? '' : x.message); }
      go.disabled = false;
    } }, h('h2', { id: 'dialog-title', text: title }), typeof fields === 'function' ? fields(done) : fields, err,
      h('div', { class: 'row end' }, side.map(x => x(done)), h('button', { type: 'button', class: 'btn', onclick: () => done(false), text: 'Cancel' }), go));
  }, { calm, keeps });
}

function edit(r) {
  const kept = r && changed.get(r.id), was = kept ?? r ?? unsaved; let aside = false;      // aside: the box was closed by a button that does something else
  const name = h('input', { type: 'text', id: 'rt-name', maxlength: view.most.name, autocomplete: 'off', value: was?.name ?? '', placeholder: 'For example: weekly shop' }), about = h('input', { type: 'text', id: 'rt-about', maxlength: view.most.about, autocomplete: 'off', value: was?.about ?? '' });
  const text = h('textarea', { id: 'rt-steps', rows: 11, maxlength: view.most.steps, value: was?.steps ?? '', placeholder: '1. Make a list of what we need for a week.\n2. Sort it by the parts of the shop.' }), left = h('span', { class: 'hint rt-count' });
  const count = () => { left.textContent = `${text.value.length.toLocaleString(locale())} of ${view.most.steps.toLocaleString(locale())} letters`; }; text.addEventListener('input', count); count();
  const tool = (key, ico, word, fn) => done => button(key, 'btn ghost rt-side', word, b => act(b, async () => { await fn(); aside = true; done(false); }), ico);
  const typed = () => ({ name: name.value, about: about.value, steps: text.value });
  box(r ? `Change "${r.name}"` : 'New routine', r ? 'Save the changes' : 'Save the routine', [
    kept ? h('p', { class: 'note' }, icon('info', 18), h('span', { text: 'These are your changes from before. They are not saved yet.' })) : null,
    r?.times.length ? h('p', { class: 'note warn' }, icon('clock', 18), h('span', { text: `This runs by itself: ${r.times.map(timeWords).join('; ')}. What you save here is what it does from then on, so your PIN is needed if you set one.` })) : null,
    h('div', { class: 'field' }, h('label', { for: 'rt-name', text: 'Name' }), name),
    h('div', { class: 'field' }, h('label', { for: 'rt-about', text: 'What is it for? One line' }), about),
    h('div', { class: 'field' }, h('label', { for: 'rt-steps', text: 'The steps' }), text, left),
    h('details', { class: 'rt-tips' }, h('summary', { text: 'What helps' }), h('ul', {},
      h('li', { text: 'One short step on each line, with a number in front.' }),
      h('li', { text: 'A word like {town} is asked for each time you run it.' }),
      h('li', { text: 'A line like .weather Austin or .calendar is looked up first, and its result is used in the steps.' }),
      h('li', { text: 'Atlas still asks you before it sends, buys or deletes anything.' })))],
  () => { const b = typed(); return r ? patch(r, b) : api('/api/home-routines', { method: 'POST', body: b }); },
  { side: r ? [tool('rt-file', 'download', 'Save as a file', async () => { const f = await api(`/api/home-routines/${r.id}/file`); downloadText(f.name, f.text); }), ...(r.on ? [tool('rt-off', 'off', 'Switch off', async () => { await patch(r, { on: false }); toast('Switched off.'); await load(); })] : [])] : [], keeps: true })
    .then(async out => {
      const t = typed(), keep = (out === null || aside) && (r ? ['name', 'about', 'steps'].some(k => t[k] !== (r[k] ?? '')) : !!(t.name + t.about + t.steps).trim());
      if (!r) unsaved = keep ? t : null; else if (keep) changed.set(r.id, t); else changed.delete(r.id);
      if (keep) toast('What you typed is kept, but not saved yet. Open it again to go on.');
      if (!out) return;
      toast(out.note || 'Saved.'); await load();
    });
}

/** Fields for the words a routine asks for. */
function blanks(r) {
  const list = r.blanks.map((k, i) => [k, h('input', { type: 'text', id: 'rt-fill-' + i, maxlength: view.most.value, autocomplete: 'off' })]);
  return { fields: list.map(([k, x]) => h('div', { class: 'field' }, h('label', { for: x.id, text: k[0].toUpperCase() + k.slice(1) }), x)),
    read() { const v = {}; for (const [k, x] of list) { v[k] = x.value.replace(/[\s;{}]+/g, ' ').trim(); if (!v[k]) { x.focus(); throw new Error(`Fill in "${k}" first.`); } } return v; } };
}
async function run(r) {
  const send = async v => { await api('/api/home/say', { method: 'POST', body: { text: `.run ${r.name}${v ? `: ${Object.entries(v).map(([k, x]) => `${k} = ${x}`).join('; ')}` : ''}` } }); };
  if (r.blanks.length) { const b = blanks(r); if (!(await box(`Run "${r.name}"`, 'Run', b.fields, () => send(b.read())))) return; } else { try { await send(null); } catch (e) { if (!e.cancelled) toast(e.message, true); return; } }
  location.hash = '#/home';
}

function schedule(r) {
  const d = new Date(Date.now() + 3_600_000); d.setMinutes(0, 0, 0);
  const day = h('input', { type: 'date', id: 'rt-day', value: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }), time = h('input', { type: 'time', id: 'rt-clock', value: `${two(d.getHours())}:00` });
  const repeat = h('select', { id: 'rt-repeat' }, REPEATS.map(([k, w]) => h('option', { value: k, selected: k === 'weekly', text: w }))), b = blanks(r);
  const had = done => (r.times.length ? h('div', { class: 'rt-had' }, h('h3', { class: 'home-sub', text: 'Set already' }), h('ul', { class: 'home-list home-points' }, r.times.map(t => h('li', {}, h('span', { class: 'grow', text: timeWords(t) }),
    button('rt-untime-' + t.id, 'btn small ghost', 'Remove', x => act(x, async () => { await api(`/api/reminders/${t.id}`, { method: 'DELETE' }); toast('That time is taken off.'); done(false); await load(); })))))) : null);
  box(`Run "${r.name}" by itself`, 'Set the time', done => [had(done), b.fields,
    h('div', { class: 'rt-when' }, h('div', { class: 'field' }, h('label', { for: 'rt-day', text: 'First day' }), day), h('div', { class: 'field' }, h('label', { for: 'rt-clock', text: 'Time' }), time)),
    h('div', { class: 'field' }, h('label', { for: 'rt-repeat', text: 'How often?' }), repeat),
    h('p', { class: 'hint', text: 'Atlas must be running then. Nobody may be there to say yes, so a step that needs your yes can be left out. It also stands under Reminders, where you can move or pause it.' })],
  () => { const values = b.read(); if (!day.value) { day.focus(); throw new Error('Choose the day.'); } return api(`/api/home-routines/${r.id}/schedule`, { method: 'POST', body: { when: `${day.value}T${time.value || '09:00'}`, repeat: repeat.value, values } }); })
    .then(async out => { if (!out) return; toast(`It runs by itself ${at(out.dueAt)}.`); await load(); });
}

const whole = r => [h('p', { class: 'strong', translate: 'no', text: r.name }), r.about ? h('p', { translate: 'no', text: r.about }) : null, steps(r.steps)];
const READ = 'Somebody else may have written this. Read every step. Atlas will take them as your own words.';
function turnOn(r) {
  box('Turn this routine on?', 'I read it, turn it on', [h('p', { text: r.origin === 'file' ? READ : 'These are its steps.' }), whole(r)], () => patch(r, { on: true })).then(async out => { if (!out) return; toast('It is on.'); await load(); });
}
async function take(f) {
  let text, r;
  try { if (f.size > 60_000) throw new Error('That file is too big for a routine.'); text = await f.text(); r = await api('/api/home-routines/read', { method: 'POST', body: { text } }); } catch (e) { if (!e.cancelled) toast(e.message, true); return; }
  const out = await box('Keep this routine?', 'Keep it, switched off', [h('p', { text: `${READ} It is kept switched off until you turn it on.` }), whole(r)], () => api('/api/home-routines/import', { method: 'POST', body: { text } }));
  if (out) { toast('Kept, and switched off.'); await load(); }
}
