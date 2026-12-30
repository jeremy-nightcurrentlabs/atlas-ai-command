// Signing in to a connector: the password is typed on the service's own page in the person's own browser, never here.
import { h, swap, api, act, toast, modal, pinField } from './util.js';
import { icon } from './icons.js';

const POLL_MS = 1500;
const wait = ms => new Promise(r => setTimeout(r, ms));
const look = async id => (await api('/api/connectors', { noPin: true })).connectors.find(c => c.id === id);
const post = (c, what, body = {}, pinFor) => api(`/api/connectors/${c.id}/${what}`, { method: 'POST', body, pinFor });

/** Opens an address in the normal browser. The desktop window hands it over; a browser opens a new tab. */
const openOut = url => window.open(url, '_blank', 'noopener,noreferrer');

/** The part of a card that says whether the person is signed in. */
export function signInPart(c, { off, reload }) {
  if (c.signIn !== 'account' || !c.added) return null;
  const blocked = off || !c.enabled;
  const go = h('button', { type: 'button', class: c.signedIn ? 'btn small' : 'btn small primary', 'data-key': 'signin-' + c.id, disabled: blocked }, icon('lock', 16), h('span', { text: c.signedIn ? 'Sign in again' : 'Sign in' }), h('span', { class: 'sr-only', text: ` to ${c.name}` }));
  go.addEventListener('click', async () => { await signInFlow(c); await reload(); });
  const out = c.signedIn ? h('button', { type: 'button', class: 'btn small', 'data-key': 'signout-' + c.id, disabled: off }, h('span', { text: 'Sign out' }), h('span', { class: 'sr-only', text: ` of ${c.name}` })) : null;
  out?.addEventListener('click', () => act(out, async () => {
    const r = await post(c, 'sign-out', {}, `sign out of ${c.name}`);
    toast(r.endedThere ? `Signed out of "${c.name}".` : `Signed out of "${c.name}" on this PC. To end it at the service too, remove Atlas in your account settings there.`);
    await reload();
  }));
  return h('div', { class: 'cn-signin' },
    c.signInProblem ? h('p', { class: 'note warn', role: 'alert' }, icon('warn', 18), h('span', { text: c.signInProblem })) : null,
    h('p', { class: `cn-result${c.signedIn ? ' ok' : ''}` }, icon(c.signedIn ? 'check' : 'info', 16), h('span', { text: c.signedIn ? 'You are signed in.' : 'You are not signed in yet, so Atlas cannot use it.' })),
    h('div', { class: 'cn-foot' }, go, out));
}

/** The sign-in box. Resolves true once the person is signed in. */
export async function signInFlow(c) {
  let waiting = false, over = false;
  const ok = await modal(done => {
    const id = c.needsApp ? h('input', { id: 'cs-id', type: 'text', maxlength: 500, autocomplete: 'off', spellcheck: 'false' }) : null;
    const secret = c.needsApp ? pinField('cs-secret', 'Client secret (if the service gave you one)', 'Kept in a private file on this PC and never shown again.') : null;
    if (secret) secret.input.maxLength = 2000;
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const say = t => { error.textContent = t; error.hidden = !t; };
    const go = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'cs-go' }, icon('send', 17), h('span', { text: 'Open the sign-in page' }));
    const state = h('div', { class: 'cn-signin-state', role: 'status' });
    const watch = async () => {
      while (waiting && !over) {
        await wait(POLL_MS);
        if (!waiting || over) return;
        const now = await look(c.id).catch(() => undefined);
        if (over || now === undefined || now.signingIn) continue;
        waiting = false;
        if (now.signedIn && !now.signInProblem) return done(true);
        swap(state); go.hidden = false; go.disabled = false;
        say(now.signInProblem || 'The sign-in was not finished. Try again.');
      }
    };
    const form = h('form', { class: 'cn-confirm' },
      h('h2', { id: 'dialog-title', text: `Sign in to ${c.name}` }),
      h('p', { text: 'Your normal browser opens the sign-in page of the service. You type your password there, so Atlas never sees it. The service then asks whether Atlas may use your account.' }),
      c.needsApp ? h('div', { class: 'cn-leaves' },
        h('h3', { text: 'First: register Atlas with this service' }),
        h('p', { text: c.register?.help || 'This service does not let programs introduce themselves. In its developer settings, create an app for Atlas with the return address below, and copy the client ID it gives you.' }),
        c.register?.url ? h('p', {}, h('a', { href: c.register.url, target: '_blank', rel: 'noopener noreferrer', text: `Open the developer page of ${c.maker}` })) : null,
        h('div', { class: 'field' }, h('label', { for: 'cs-back', text: 'Return address' }), h('input', { id: 'cs-back', type: 'text', readonly: true, value: c.returnTo, onfocus: e => e.target.select() })),
        h('div', { class: 'field' }, h('label', { for: 'cs-id', text: 'Client ID' }), id, c.hasApp ? h('span', { class: 'hint', text: 'Atlas still has the one you gave before. Leave this empty to use it.' }) : null),
        secret.el) : null,
      h('p', { class: 'hint', text: 'What the service gives Atlas is kept in a private file on this PC. It is never shown and never given to a model. You can sign out at any time.' }),
      state, error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault(); say('');
      const body = {};
      if (id?.value.trim()) { body.clientId = id.value.trim(); if (secret.input.value.trim()) body.clientSecret = secret.input.value.trim(); }
      else if (c.needsApp && !c.hasApp) { say('Paste the client ID first.'); id.focus(); return; }
      go.disabled = true; swap(state, h('p', { class: 'working', text: 'Asking the service where to sign in...' }));
      done.busy?.(true);
      try {
        const { url } = await post(c, 'sign-in', body, `sign in to ${c.name}`);
        waiting = true;
        done.busy?.(false);
        if (over) { await post(c, 'sign-in/cancel').catch(() => {}); return; }
        openOut(url);
        go.hidden = true;
        swap(state, h('p', { class: 'working', text: 'Waiting for you to sign in in your browser...' }),
          h('p', { class: 'hint' }, 'Did no page open? ', h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the sign-in page' })));
        void watch();
      } catch (err) {
        swap(state); go.disabled = false; say(err.message);
        // Atlas may have just learned that this service wants to be told about it first.
        const now = c.needsApp ? null : await look(c.id).catch(() => null);
        done.busy?.(false, err.cancelled ? '' : err.message);
        if (now?.needsApp) { Object.assign(c, now); say(`${err.message} Close this box and press Sign in again to fill that in.`); }
      }
    });
    return form;
  }, { calm: true });
  over = true;
  if (!ok) { if (waiting) await post(c, 'sign-in/cancel').catch(() => {}); return false; }
  toast(`You are signed in to "${c.name}".`);
  // Atlas connects by itself right after; give it a moment so the card shows the outcome.
  for (let i = 0; i < 12; i++) { const now = await look(c.id).catch(() => null); if (!now || now.connected || now.problem) break; await wait(1000); }
  return true;
}
