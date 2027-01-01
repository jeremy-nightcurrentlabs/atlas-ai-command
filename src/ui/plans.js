// Adding the owner's own ChatGPT or Grok plan as a brain. The password is typed on the page of OpenAI or xAI in the owner's own browser, never here.
import { h, api, act, toast, modal } from './util.js';
import { need } from './page-settings.js';
import { icon } from './icons.js';
import { copyText } from './answer-tools.js';

export const USAGE_PAGE = 'https://chatgpt.com/settings/usage';
const GROK_INSTALL = 'irm https://x.ai/cli/install.ps1 | iex';
const GROK_INSTALL_UNIX = 'curl -fsSL https://x.ai/cli/install.sh | bash';
const POLL_MS = 1500;
const WHO = {
  chatgpt: { path: '/api/plans/chatgpt', look: '?models=1', to: 'OpenAI', product: 'ChatGPT', button: 'Continue with ChatGPT' },
  grok: { path: '/api/plans/grok', look: '', to: 'xAI', product: 'Grok', button: 'Sign in with Grok' },
};
const mem = { chatgpt: { yes: false, model: '', name: '' }, grok: { yes: false, model: '', name: '' } };

const say = (tone, ico, ...words) => h('div', { class: `note${tone ? ' ' + tone : ''}`, role: 'status' }, icon(ico, 20), h('div', {}, words));
const line = text => h('p', { class: 'muted small', text });
/** A command to paste elsewhere, with a button that copies it. */
const command = (key, text) => h('div', { class: 'row wrap' }, h('code', { text }), h('button', { type: 'button', class: 'btn small', style: { margin: '0' }, 'data-key': key, onclick: () => copyText(text) }, icon('copy', 14), h('span', { text: 'Copy' })));
const out = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });

async function look(kind, redraw) {
  const m = mem[kind]; if (m.loading) return;
  m.loading = true; m.error = '';
  try { m.status = await api(WHO[kind].path + WHO[kind].look, { noPin: true }); } catch (e) { m.status = null; m.error = e.message; }
  m.loading = false; redraw();
  if (m.status?.signingIn) watch(kind, redraw);
}
/** While the owner is on the page of the service. */
function watch(kind, redraw) {
  const m = mem[kind]; clearTimeout(m.timer);
  m.timer = setTimeout(async () => {
    const was = m.status?.url;
    let s; try { s = await api(WHO[kind].path, { noPin: true }); } catch { return watch(kind, redraw); }
    if (!s.signingIn) { m.status = null; m.link = ''; await look(kind, redraw); if (ready(kind, m.status)) toast(`You are signed in with ${WHO[kind].product}.`); return; }
    m.status = s; if (s.url !== was) redraw();
    watch(kind, redraw);
  }, POLL_MS);
}
const ready = (kind, s) => !!s && (kind === 'grok' ? s.state === 'ready' : s.signedIn);

function signIn(kind, redraw) {
  const w = WHO[kind], m = mem[kind], s = m.status;
  if (s.signingIn) {
    const url = kind === 'grok' ? s.url : m.link;
    return h('div', { class: 'stack' }, h('p', { class: 'working', text: `Waiting for you to sign in on ${w.to}'s page in your browser...` }),
      s.code ? h('p', {}, 'If the page asks for a code, or shows one, it is ', h('strong', { text: s.code })) : null,
      url ? h('p', { class: 'hint' }, 'Did no page open? ', out(url, 'Open the sign-in page')) : null,
      h('div', {}, h('button', { type: 'button', class: 'btn', 'data-key': `${kind}-cancel`, onclick: async () => { await api(w.path + '/cancel', { method: 'POST' }).catch(() => {}); clearTimeout(m.timer); m.status = null; look(kind, redraw); } }, 'Cancel')));
  }
  const go = h('button', { type: 'button', class: 'btn primary', 'data-key': `${kind}-signin` }, icon('lock', 16), h('span', { text: w.button }));
  go.addEventListener('click', () => act(go, async () => {
    const r = await api(w.path + '/sign-in', { method: 'POST', pinFor: `sign in with ${w.product}` });
    if (r.url) { m.link = r.url; window.open(r.url, '_blank', 'noopener,noreferrer'); }
    m.status = { ...s, signingIn: true, problem: '' }; redraw(); watch(kind, redraw);
  }));
  return h('div', { class: 'stack' },
    s.problem ? h('p', { class: 'note warn', role: 'alert' }, icon('warn', 18), h('span', { text: s.problem })) : null,
    h('p', { text: kind === 'grok' ? 'Use your SuperGrok or X Premium subscription in Atlas. xAI decides which subscriptions include this.' : 'Use your ChatGPT plan in Atlas. You need no API key, and Atlas charges you nothing for it.' }),
    line(kind === 'grok' ? 'Your normal browser opens xAI\'s page, and you sign in there. Grok Build, xAI\'s own program, keeps the sign-in. Atlas never sees your password and does not read the sign-in.'
      : 'Your normal browser opens OpenAI\'s page, and you sign in there. Atlas never sees your password. What OpenAI gives Atlas is kept in a private file on this PC and never shown.'),
    h('div', {}, go));
}

function welcome() {
  return modal(done => [h('h2', { id: 'dialog-title', text: 'You\'re using your ChatGPT plan' }),
    h('p', { text: 'What you ask this brain uses your ChatGPT plan and counts toward its limits. You can see and manage that in your ChatGPT settings.' }),
    h('div', { class: 'row end' }, out(USAGE_PAGE, 'Manage usage'), h('button', { type: 'button', class: 'btn primary', onclick: () => done(true), text: 'Got it' }))], { calm: true });
}

export function planForm(kind, { live, run, redraw }) {
  const w = WHO[kind], m = mem[kind], s = m.status;
  if (!s && !m.loading && !m.error) look(kind, redraw);
  const again = h('button', { type: 'button', class: 'btn small', 'data-key': `${kind}-again`, onclick: () => { m.status = null; m.error = ''; look(kind, redraw); redraw(); } }, icon('refresh', 13), h('span', { text: 'Look again' }));
  if (m.error) return h('div', { class: 'stack' }, h('p', { class: 'note bad', text: m.error }), h('div', {}, again));
  if (!s) return h('div', {}, h('p', { class: 'muted', text: `Looking whether you are signed in with ${w.product}...` }));
  if (s.state === 'missing') return h('div', { class: 'stack' }, say('warn', 'info', h('div', { class: 'strong', text: 'First install Grok Build, xAI\'s own program.' }),
    line('xAI lets other programs use a Grok subscription through it. In PowerShell on Windows, paste:'), command('grok-copy-win', GROK_INSTALL), line('On Linux or macOS, in a terminal:'), command('grok-copy-unix', GROK_INSTALL_UNIX), line('You need not sign in there. Come back here and press Look again.')), h('div', {}, again));
  if (s.state === 'unknown') return h('div', { class: 'stack' }, say('warn', 'info', h('div', { text: 'Grok Build did not answer. Type "grok update" in a terminal, then press Look again.' })), h('div', {}, again));
  if (!s.allowed) return h('div', { class: 'stack' }, need('internet', `${w.product} works on the internet, and your safety setting does not allow that yet.`, { then: () => { m.status = null; m.error = ''; look(kind, redraw); redraw(); } }), h('div', {}, again));
  if (s.signingIn || !ready(kind, s)) return signIn(kind, redraw);

  const leave = h('button', { type: 'button', class: 'btn small', 'data-key': `${kind}-signout` }, h('span', { text: 'Sign out' }));
  leave.addEventListener('click', () => act(leave, async () => {
    const r = await api(w.path + '/sign-out', { method: 'POST', pinFor: `sign out of ${w.product}` });
    toast(kind === 'chatgpt' && !r.endedThere ? 'Signed out on this PC. OpenAI did not confirm it: to be sure, disconnect Atlas in your ChatGPT settings.' : kind === 'grok' && !r.done ? 'Grok Build did not confirm the sign-out. Try again.' : `Signed out of ${w.product}.`, kind === 'grok' && !r.done);
    m.status = null; look(kind, redraw);
  }));
  const top = h('div', { class: 'row wrap' }, h('span', { class: 'pill go' }, icon('check', 11), 'Signed in'), leave, again);
  if (!s.models?.length) return h('div', { class: 'stack' }, top, h('p', { class: 'note warn', role: 'alert', text: s.problem || `${w.to} listed no models for your plan.` }));

  if (!s.models.some(x => x.id === m.model)) m.model = s.models[0].id;
  const named = () => { const n = s.models.find(x => x.id === m.model).name; return kind === 'chatgpt' ? `ChatGPT ${n}` : n; };
  const nameIn = h('input', { type: 'text', id: `${kind}-name`, maxlength: 80, value: m.name || named() });
  nameIn.addEventListener('input', () => { m.name = nameIn.value; });
  const pick = h('select', { id: `${kind}-model` }, s.models.map(x => h('option', { value: x.id, text: x.name, selected: x.id === m.model })));
  pick.addEventListener('change', () => { m.model = pick.value; if (!m.name) nameIn.value = named(); });
  const tick = h('input', { type: 'checkbox', id: `${kind}-yes`, 'data-key': `${kind}-yes`, checked: m.yes });
  const add = h('button', { type: 'submit', class: 'btn primary', disabled: !m.yes }, icon('plus', 15), h('span', { text: 'Add this brain' }));
  tick.addEventListener('change', () => { m.yes = tick.checked; add.disabled = !m.yes; });
  return h('form', { onsubmit: e => {
    e.preventDefault(); if (!tick.checked) return;
    run(add, async () => {
      const b = await api(w.path, { method: 'POST', body: { agreed: true, model: m.model, name: nameIn.value } });
      m.yes = false; m.name = ''; toast(`Added ${b.name}.`);
      const st = await api('/api/state'); live.state = st; live.emit('state', st); redraw();
      if (kind === 'chatgpt' && !window.atlasKeep.get('atlas.chatgpt.told')) { window.atlasKeep.set('atlas.chatgpt.told', '1'); await welcome(); }
    });
  } }, top,
    h('div', { class: 'field' }, h('label', { for: `${kind}-model`, text: 'Which model' }), pick),
    h('div', { class: 'field' }, h('label', { for: `${kind}-name`, text: 'Name' }), nameIn),
    say('', 'info', h('div', { class: 'strong', text: 'Before you say yes' }), h('ul', {},
      h('li', { text: `What you ask this brain, and the parts of your files it reads for that, are sent to ${w.to}. Models that run on this PC do not do that.` }),
      h('li', { text: `It counts toward the limits of your ${w.product} plan. That includes long jobs, and reminders for which you choose this brain, while you are away.` }),
      h('li', { text: 'It works with the tools of Atlas only, so Atlas asks you before changes and commands as it always does. It cannot look at pictures you attach.' }),
      h('li', { text: 'It is for you alone. People you invite and other PCs cannot use it, and Atlas never picks it by itself.' }))),
    h('label', { class: 'tick', for: `${kind}-yes` }, tick, h('span', { text: `Yes, my work may be sent to ${w.to} when I choose this brain` })),
    h('div', { class: 'row end' }, add));
}

/** Beside the list of brains: OpenAI asks programs to say when the plan is used, and where to see how much. */
export const planLine = brain => (brain?.kind === 'chatgpt' ? h('p', { class: 'hint plan-line' }, 'Using ChatGPT plan. ', out(USAGE_PAGE, 'Manage usage')) : null);
