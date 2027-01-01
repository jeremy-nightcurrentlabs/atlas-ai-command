// Adding a model on the internet as a brain, with a key the owner makes at the company. The key goes to the core once and is never shown again.
import { h, api, act, toast, confirmBox, wordsOf } from './util.js';
import { icon } from './icons.js';

const MANY = 12;             // from here on a list gets a box to search in
const mem = { view: null, error: '', loading: false, on: 'anthropic', models: {}, wrong: {}, asking: {}, pick: {}, name: '', find: '', yes: false };

const line = text => h('p', { class: 'muted small', text });
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
const money = n => '$' + (Number.isInteger(n) ? n : n >= 0.1 ? n.toFixed(2) : Number(n.toPrecision(2)));
const words = n => (n >= 1_000_000 ? `${Math.round(n / 100_000) / 10} million` : `${Math.round(n / 1000)},000`);

async function look(redraw) {
  if (mem.loading) return;
  mem.loading = true; mem.error = '';
  try { mem.view = await api('/api/online', { noPin: true }); } catch (e) { mem.view = null; mem.error = e.message; }
  mem.loading = false; redraw();
}
async function list(id, redraw) {
  if (mem.asking[id]) return;
  mem.asking[id] = true; mem.wrong[id] = '';
  try { mem.models[id] = (await api(`/api/online/${id}/models`, { noPin: true })).models; } catch (e) { mem.models[id] = null; mem.wrong[id] = e.message; }
  mem.asking[id] = false; redraw();
}

/** What a model costs, said so that it means something. */
function cost(m) {
  if (!m?.price) return 'Atlas does not know its price. Look at the price list of the company first.';
  if (!m.price.in && !m.price.out) return 'Free at the moment, usually with a low limit for each day.';
  return `About ${money(m.price.in)} for a million tokens it reads and ${money(m.price.out)} for a million it writes. A token is about three quarters of a word. Work on a project reads far more than it writes.`;
}

function keyForm(p, redraw) {
  const key = h('input', { type: 'password', id: 'online-key', autocomplete: 'off', spellcheck: 'false', maxlength: 300 });
  const save = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'online-save' }, icon('lock', 15), h('span', { text: 'Save the key' }));
  return h('form', { class: 'stack', onsubmit: e => {
    e.preventDefault(); if (!key.value.trim()) { toast('Paste the key first.', true); key.focus(); return; }
    act(save, async () => {
      mem.view = await api(`/api/online/${p.id}/key`, { method: 'POST', body: { key: key.value }, pinFor: `save a key for ${p.company}` });
      key.value = ''; mem.models[p.id] = undefined; toast(`${p.company} took the key.`); redraw();
    });
  } },
    h('p', {}, `You need a key of your own from ${p.company}. `, out(p.keyPage, `Make a key at ${p.company}`), '. They bill you for what you use. A ChatGPT, Claude or Gemini subscription does not cover it.'),
    h('div', { class: 'field' }, h('label', { for: 'online-key', text: `Your key for ${p.company}` }), key,
      h('span', { class: 'hint', text: `Atlas tries the key before it keeps it. It is kept in a private file on this PC, is sent to ${p.company} only, and is never shown again.` })),
    line('Tip: set a limit for each month at the company, so that no bill can surprise you.'),
    h('div', { class: 'row end' }, save));
}

function modelForm(p, { live, run, redraw }) {
  const all = mem.models[p.id];
  const leave = h('button', { type: 'button', class: 'btn small', 'data-key': 'online-forget' }, h('span', { text: 'Remove the key' }));
  leave.addEventListener('click', async () => {
    if (!(await confirmBox(`Remove the key for ${p.company}?`, ['Atlas deletes it from this PC. Your brains from there stay in the list, but cannot answer until you add a key again.', 'To make the key useless everywhere, delete it at the company too.'], 'Remove it'))) return;
    act(leave, async () => { mem.view = await api(`/api/online/${p.id}/key`, { method: 'DELETE', pinFor: `remove the key for ${p.company}` }); mem.models[p.id] = undefined; toast(`The key for ${p.company} was removed.`); redraw(); });
  });
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': 'online-again', onclick: () => { mem.models[p.id] = undefined; mem.wrong[p.id] = ''; redraw(); } }, icon('refresh', 13), h('span', { text: 'Refresh' }));
  const top = h('div', { class: 'row wrap' }, h('span', { class: 'pill go' }, icon('check', 11), 'Key saved'), leave, again);
  if (mem.wrong[p.id]) return h('div', { class: 'stack' }, top, h('p', { class: 'note warn', role: 'alert', text: mem.wrong[p.id] }));
  if (!all) { list(p.id, redraw); return h('div', { class: 'stack' }, top, h('p', { class: 'muted', text: `Asking ${p.company} for its models...` })); }
  if (!all.length) return h('div', { class: 'stack' }, top, h('p', { class: 'note warn', role: 'alert', text: `${p.company} listed no models for your key.` }));

  const chosen = () => all.find(m => m.id === mem.pick[p.id]);
  if (!chosen()) mem.pick[p.id] = all[0].id;
  const nameIn = h('input', { type: 'text', id: 'online-name', maxlength: 80, value: mem.name || chosen().name.slice(0, 80) });
  nameIn.addEventListener('input', () => { mem.name = nameIn.value; });
  const price = h('p', { class: 'hint', role: 'status' }), size = Math.min(8, Math.max(3, all.length));
  const pick = h('select', { id: 'online-model', size });
  const tell = () => { const m = chosen(); price.textContent = `${cost(m)}${m.ctx ? ` It remembers about ${words(wordsOf(m.ctx))} words at a time.` : ''}`; if (!mem.name) nameIn.value = m.name.slice(0, 80); };
  const fill = () => {
    const q = mem.find.toLowerCase().split(/\s+/).filter(Boolean), some = all.filter(m => q.every(w => `${m.name} ${m.id}`.toLowerCase().includes(w)));
    if (some.length && !some.some(m => m.id === mem.pick[p.id])) mem.pick[p.id] = some[0].id;
    pick.replaceChildren(...(some.length ? some.map(m => h('option', { value: m.id, text: m.name, selected: m.id === mem.pick[p.id] })) : [h('option', { disabled: true, value: '', text: 'No model with that name' })]));
    tell();
  };
  pick.addEventListener('change', () => { if (pick.value) { mem.pick[p.id] = pick.value; tell(); } });
  const find = all.length > MANY ? h('input', { type: 'search', id: 'online-find', value: mem.find, placeholder: 'Part of its name', autocomplete: 'off' }) : null;
  find?.addEventListener('input', () => { mem.find = find.value; fill(); });
  // Enter while searching goes on to the models found. It must not add the brain.
  find?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pick.focus(); } });
  fill();
  const tick = h('input', { type: 'checkbox', id: 'online-yes', 'data-key': 'online-yes', checked: mem.yes });
  const add = h('button', { type: 'submit', class: 'btn primary', disabled: !mem.yes, 'data-key': 'online-add' }, icon('plus', 15), h('span', { text: 'Add this brain' }));
  tick.addEventListener('change', () => { mem.yes = tick.checked; add.disabled = !mem.yes; });
  return h('form', { onsubmit: e => {
    e.preventDefault(); if (!tick.checked) return;
    run(add, async () => {
      const b = await api(`/api/online/${p.id}/brain`, { method: 'POST', body: { agreed: true, model: mem.pick[p.id], name: nameIn.value }, pinFor: 'add a brain' });
      mem.yes = false; mem.name = ''; toast(`Added ${b.name}.`);
      const st = await api('/api/state'); live.state = st; live.emit('state', st); redraw();
    });
  } }, top,
    find ? h('div', { class: 'field' }, h('label', { for: 'online-find', text: 'Search the models' }), find) : null,
    h('div', { class: 'field' }, h('label', { for: 'online-model', text: 'Which model' }), pick, price),
    h('div', { class: 'field' }, h('label', { for: 'online-name', text: 'Name' }), nameIn),
    h('div', { class: 'note', role: 'note' }, icon('info', 20), h('div', {}, h('div', { class: 'strong', text: 'Before you say yes' }), h('ul', {},
      h('li', { text: `What you ask this brain, the pictures you add and the parts of your files it reads are sent to ${p.company}. Models that run on this PC do not do that.` }),
      p.id === 'openrouter' ? h('li', { text: 'OpenRouter passes your work on to the company that runs the model you choose. Free models often keep what they are sent.' }) : null,
      h('li', { text: `${p.company} bills you for each answer. Long work with many steps can cost several dollars.` }),
      h('li', { text: 'It is for you alone. People you invite and other PCs cannot use it, and Atlas never picks it by itself.' })))),
    h('label', { class: 'tick', for: 'online-yes' }, tick, h('span', { text: `Yes, my work may be sent to ${p.company} when I choose this brain` })),
    h('div', { class: 'row end' }, add));
}

export function onlineForm({ live, run, redraw }) {
  const v = mem.view;
  if (!v && !mem.loading && !mem.error) look(redraw);
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': 'online-look', onclick: () => { mem.view = null; mem.error = ''; redraw(); } }, icon('refresh', 13), h('span', { text: 'Refresh' }));
  if (mem.error) return h('div', { class: 'stack' }, h('p', { class: 'note bad', text: mem.error }), h('div', {}, again));
  if (!v) return h('p', { class: 'muted', text: 'Looking...' });
  if (!v.allowed) return h('div', { class: 'stack' }, h('div', { class: 'note warn', role: 'status' }, icon('safety', 20), h('div', {},
    h('div', { text: 'These models work on the internet, and your safety setting does not allow that yet.' }),
    h('a', { class: 'btn small', href: '#/safety/choices' }, icon('settings', 15), h('span', { text: 'Open Settings' })))), h('div', {}, again));
  const p = v.providers.find(x => x.id === mem.on) || v.providers[0];
  const who = h('select', { id: 'online-who' }, v.providers.map(x => h('option', { value: x.id, selected: x.id === p.id, text: `${x.company}: ${x.name}${x.hasKey ? ' (key saved)' : ''}` })));
  who.addEventListener('change', () => { Object.assign(mem, { on: who.value, name: '', find: '', yes: false }); redraw(); document.getElementById('online-who')?.focus(); });
  return h('div', { class: 'stack' }, h('div', { class: 'field' }, h('label', { for: 'online-who', text: 'Which company' }), who),
    p.hasKey ? modelForm(p, { live, run, redraw }) : keyForm(p, redraw));
}
