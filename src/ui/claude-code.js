// Adding the owner's own Claude Code as a brain. Atlas only asks that program whether it is signed in; signing in happens there, never here.
import { h, api, toast } from './util.js';
import { icon } from './icons.js';

const MODEL = { '': 'Whatever Claude Code chooses', opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable' };
let status = null, loading = false, error = '';
let model = '', name = 'My Claude Code', yes = false;

async function look(redraw, fresh) {
  loading = true; error = '';
  if (fresh) redraw();
  try { status = await api('/api/claude-code' + (fresh ? '?fresh=1' : '')); } catch (e) { status = null; error = e.message; }
  loading = false; redraw();
}

const say = (tone, ico, ...words) => h('div', { class: `note${tone ? ' ' + tone : ''}`, role: 'status' }, icon(ico, 20), h('div', {}, words));
const line = text => h('p', { class: 'muted small', text });

/** What stands in the way, or null when Claude Code is ready. */
function hurdle(s) {
  if (s.state === 'missing') return say('warn', 'info', h('div', { class: 'strong', text: 'Claude Code was not found on this PC.' }), line('The Claude desktop app is not enough: it keeps a copy for itself. Install Claude Code from Anthropic as a program of its own, open it, and sign in there. Then press Look again.'));
  if (s.state === 'old') return say('warn', 'info', h('div', { class: 'strong', text: `This Claude Code is too old for Atlas${s.version ? ` (${s.version})` : ''}.` }), line('Update it by typing "claude update" in a terminal. Then press Look again.'));
  if (s.state === 'signed-out') return say('warn', 'info', h('div', { class: 'strong', text: 'Claude Code is here, but not signed in.' }), line('Open Claude Code and sign in with your Claude account there. Atlas never sees your password or your sign-in. Then press Look again.'));
  if (s.state !== 'ready') return say('warn', 'info', h('div', { text: 'Claude Code did not say whether it is signed in. Open it once, then press Look again.' }));
  return null;
}

export function claudeForm({ live, run, redraw }) {
  if (!status && !loading && !error) look(redraw);
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': 'claude-again', disabled: loading, onclick: () => look(redraw, true) }, icon('refresh', 13), h('span', { text: 'Look again' }));
  if (loading) return h('div', {}, h('p', { class: 'muted', text: 'Asking Claude Code whether it is signed in...' }));
  if (error) return h('div', {}, h('p', { class: 'note bad', text: error }), again);
  const stop = hurdle(status);
  if (stop) return h('div', { class: 'stack' }, stop, h('div', {}, again));
  if (!status.allowed) return h('div', { class: 'stack' }, h('div', { class: 'note warn', role: 'status' }, icon('safety', 20), h('div', {},
    h('div', { text: 'Claude Code sends your work to the internet, and your safety setting does not allow that yet.' }),
    h('a', { class: 'btn small', href: '#/safety/choices' }, icon('safety', 15), h('span', { text: 'Open Safety' })))), h('div', {}, again));

  const nameIn = h('input', { type: 'text', id: 'claude-name', maxlength: 80, value: name });
  nameIn.addEventListener('input', () => { name = nameIn.value; });
  const pick = h('select', { id: 'claude-model' }, (status.models || ['']).map(m => h('option', { value: m, text: MODEL[m] || m, selected: m === model })));
  pick.addEventListener('change', () => { model = pick.value; });
  const tick = h('input', { type: 'checkbox', id: 'claude-yes', 'data-key': 'claude-yes', checked: yes });
  const add = h('button', { type: 'submit', class: 'btn primary', disabled: !yes }, icon('plus', 15), h('span', { text: 'Add this brain' }));
  tick.addEventListener('change', () => { yes = tick.checked; add.disabled = !yes; });
  const pays = status.pays === 'plan' ? `Signed in with your Claude ${status.plan ? status.plan.charAt(0).toUpperCase() + status.plan.slice(1) + ' ' : ''}plan. What you use here counts toward that plan's limits.`
    : 'Signed in with an API key or a Console account. Anthropic bills that by use.';
  return h('form', { onsubmit: e => {
    e.preventDefault();
    if (!tick.checked) return;
    run(add, async () => {
      const b = await api('/api/claude-code', { method: 'POST', body: { agreed: true, model, name: nameIn.value } });
      yes = false; toast(`Added ${b.name}.`);
      const st = await api('/api/state'); live.state = st; live.emit('state', st); redraw();
    });
  } },
    h('div', { class: 'row wrap' }, h('span', { class: 'pill go' }, icon('check', 11), 'Ready'), h('span', { class: 'muted small', text: `Claude Code ${status.version || ''}` }), again),
    h('p', { text: pays }),
    h('div', { class: 'field' }, h('label', { for: 'claude-model', text: 'Which Claude model' }), pick),
    h('div', { class: 'field' }, h('label', { for: 'claude-name', text: 'Name' }), nameIn),
    say('', 'info', h('div', { class: 'strong', text: 'Before you say yes' }), h('ul', {},
      h('li', { text: 'What you ask this brain, and the parts of your files it reads for that, are sent to Anthropic. Models that run on this PC do not do that.' }),
      h('li', { text: 'It works with the tools of Atlas only, so Atlas asks you before changes and commands as it always does.' }),
      h('li', { text: 'It is for you alone. People you invite and other PCs cannot use it, and Atlas never picks it by itself.' }),
      h('li', { text: 'Atlas does not read or keep your sign-in.' }))),
    h('label', { class: 'tick', for: 'claude-yes' }, tick, h('span', { text: 'Yes, my work may be sent to Anthropic when I choose this brain' })),
    h('div', { class: 'row end' }, add));
}
