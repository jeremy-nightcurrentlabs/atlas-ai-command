// GitHub in the Workspace screen: signing in, putting a project on GitHub, and its issues and pull requests.
// workspace.js calls githubExtra() inside its GitHub section and gets one element to show there; everything else
// happens in dialogs of its own. What people wrote on GitHub is only ever shown as plain text.
import { h, swap, api, modal, confirmBox, toast, act, plural, ago } from './util.js';
import { icon } from './icons.js';
import { rowsFromUnified, diffTable } from './ws-diff.js';

if (!document.querySelector('link[href="ws-github.css"]')) document.head.append(h('link', { rel: 'stylesheet', href: 'ws-github.css' }));

const NEW_KEY = 'https://github.com/settings/personal-access-tokens/new';
const label = (ico, text, size = 15) => [icon(ico, size), h('span', { text })];
const note = (ico, text, cls = '') => h('p', { class: `note ${cls}` }, icon(ico, 17), h('span', { text }));
const link = (href, text) => h('a', { href, target: '_blank', rel: 'noreferrer noopener', text });
const button = (text, onclick, o = {}) => h('button', { type: 'button', class: `btn${o.primary ? ' primary' : ''}${o.big ? '' : ' small'}`, 'data-key': o.key, disabled: o.disabled, onclick }, o.ico ? label(o.ico, text) : text);
const words = e => (e && e.cancelled ? '' : e.message);

// ---------------- the lines in the GitHub section ----------------

let account = null, asked = false, accountError = '';     // the answer of /api/github/status
let ctx = null;                                          // what workspace.js handed over last
const boxes = { s: null, d: null };                      // one element for each view, kept between drawings

/**
 * One element for the GitHub section, for the workspace on screen.
 *   id, name     the workspace
 *   status       its git status (from /api/workspaces/<id>/git)
 *   write, off   may it be changed; is GitHub turned off on the Safety screen
 *   simple       which of the two views it is for
 *   onStatus(status, send)   called with the new git status after the project was connected; send: the person also chose to send it now
 */
export function githubExtra(o) {
  ctx = o;
  const k = o.simple ? 's' : 'd';
  boxes[k] ??= h('div', { class: 'gh-box' });
  if (!asked && !o.off) { asked = true; refresh(); }
  draw(k);
  return boxes[k];
}

async function refresh() {
  try { account = await api('/api/github/status'); accountError = ''; } catch (e) { account = null; accountError = words(e); }
  drawAll();
}
const drawAll = () => { for (const k of ['s', 'd']) if (boxes[k]) draw(k); };
/** The project on GitHub, "name/project", when the workspace sends to one. */
const projectOf = s => /^https:\/\/github\.com\/([^/]+\/[^/]+)$/.exec(s?.github || '')?.[1] || '';

function draw(k) {
  const box = boxes[k], simple = k === 's', { status: s, write, off } = ctx;
  if (off) { swap(box); return; }
  const project = projectOf(s), connected = !!(s.remote || s.sendsTo);
  if (accountError) { swap(box, note('warn', accountError, 'bad'), button('Try again', refresh, { ico: 'refresh', key: `gh-again-${k}` })); return; }
  if (!account) { swap(box, h('p', { class: 'hint', role: 'status', text: 'Looking at your GitHub sign-in...' })); return; }
  if (!account.signedIn) {
    swap(box, h('p', { class: 'ws-ch-lead', text: connected ? 'Sign in to see issues and pull requests here.' : 'Sign in, and Atlas can make the project on GitHub for you.' }),
      h('div', { class: 'ws-gh-go' }, button('Sign in to GitHub', signInBox, { ico: 'key', key: `gh-in-${k}` })));
    return;
  }
  swap(box,
    account.problem ? note('warn', account.problem, 'bad') : null,
    connected
      ? project ? h('div', { class: 'ws-gh-go' }, button('Issues', () => projectBox('issues'), { ico: 'info', key: `gh-issues-${k}` }), button('Pull requests', () => projectBox('pulls'), { ico: 'branch', key: `gh-pulls-${k}` })) : null
      : write ? h('div', { class: 'ws-gh-go' }, button('Put this project on GitHub', createBox, { ico: 'upload', primary: true, key: `gh-create-${k}` }), button('Use one I already have', pickBox, { ico: 'search', key: `gh-pick-${k}` })) : null,
    h('p', { class: 'gh-who' }, h('span', { text: account.login ? `Signed in as ${account.login}.` : 'Signed in.' }),
      simple ? null : h('span', { text: account.how === 'pc' ? ' With the sign-in git saved on this PC.' : ' With an access key you pasted.' }), ' ',
      h('button', { type: 'button', class: 'gh-link', 'data-key': `gh-out-${k}`, onclick: signOut }, 'Sign out')));
}

// ---------------- signing in ----------------

async function signOut(e) {
  const btn = e.currentTarget;
  if (!(await confirmBox('Sign out of GitHub?', account?.how === 'key' ? 'Atlas deletes the access key you pasted. On GitHub the key stays valid until you delete it there too.' : 'Atlas stops using the sign-in git saved on this PC. Git itself stays signed in.', 'Sign out', false))) return;
  await act(btn, async () => { account = await api('/api/github/sign-out', { method: 'POST', pinFor: 'sign out of GitHub' }); toast('Signed out of GitHub.'); });
  drawAll();
}

/** A dialog with a form: what is wrong is said inside it, and it stays open until it worked. */
function formBox({ title, ok, ico, build, send, cls = '' }) {
  return modal(done => {
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const go = h('button', { type: 'submit', class: 'btn primary' }, label(ico, ok, 17));
    const form = h('form', { class: `gh-form ${cls}` }, h('h2', { id: 'dialog-title', text: title }), build(go), error,
      h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), go));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true; error.hidden = true; done.busy(true);
      try { done(await send()); } catch (x) { done.busy(false, words(x)); if (words(x)) { error.textContent = words(x); error.hidden = false; } go.disabled = false; }
    });
    return form;
  }, { calm: true });
}

async function signInBox() {
  const pc = h('input', { type: 'radio', name: 'gh-how', id: 'gh-how-pc', checked: true }), own = h('input', { type: 'radio', name: 'gh-how', id: 'gh-how-key' });
  const key = h('input', { id: 'gh-key', type: 'password', autocomplete: 'off', spellcheck: 'false', maxlength: 1000 });
  const more = h('div', { class: 'gh-key', hidden: true },
    h('p', { text: 'Make a key on GitHub, copy it, and paste it here. You decide on GitHub which projects it is for and what it may do.' }),
    h('p', {}, link(NEW_KEY, 'Make an access key on GitHub')),
    h('p', { text: 'Under "Repository access" choose your projects. Under "Permissions" choose, for repositories:' }),
    h('ul', {},
      h('li', { text: 'Issues: Read and write, for issues and comments.' }),
      h('li', { text: 'Pull requests: Read and write, to see and make them.' }),
      h('li', { text: 'Contents: Read and write, to merge them.' }),
      h('li', { text: 'Commit statuses: Read-only, to see what checks said. Some checks cannot be seen with a key of this kind.' }),
      h('li', { text: 'Administration: Read and write, only if Atlas should make new projects for you. The key must then be for all repositories.' })),
    h('div', { class: 'field' }, h('label', { for: 'gh-key', text: 'The access key' }), key),
    h('p', { class: 'hint', text: 'Atlas keeps the key in a private file on this PC. It is never shown again and never given to a model. Sending and getting versions still uses the sign-in of git itself.' }));
  const pick = () => { const said = more.closest('form')?.querySelector('.pin-error'); if (said) said.hidden = true; more.hidden = !own.checked; if (own.checked) key.focus(); };
  pc.addEventListener('change', pick); own.addEventListener('change', pick);
  const choice = (input, title, text) => h('label', { class: 'gh-choice', for: input.id }, input, h('span', {}, h('strong', { text: title }), h('span', { class: 'gh-sub', text })));
  const out = await formBox({
    title: 'Sign in to GitHub', ok: 'Sign in', ico: 'key',
    build: () => [h('p', { text: 'Atlas can then show issues and pull requests, and make new projects. Before a model writes anything there, Atlas asks you, unless you change that yourself.' }),
      h('fieldset', { class: 'gh-choices' }, h('legend', { class: 'sr-only', text: 'How to sign in' }),
        choice(pc, 'Use the sign-in this PC already has', 'The easy way, if you have sent a project to GitHub from this PC before. It usually reaches all your projects, private ones too.'),
        choice(own, 'Paste an access key', 'The careful way. The key reaches only the projects you choose.')),
      more],
    send: async () => {
      if (own.checked && !key.value.trim()) { key.focus(); throw new Error('Paste the access key first.'); }
      return api('/api/github/sign-in', { method: 'POST', body: own.checked ? { how: 'key', key: key.value.trim() } : { how: 'pc' }, pinFor: 'sign in to GitHub' });
    },
  });
  key.value = '';
  if (!out) return;
  account = out; accountError = ''; asked = true;
  toast(account.login ? `Signed in as ${account.login}.` : 'Signed in to GitHub.');
  drawAll();
}

// ---------------- putting a project on GitHub ----------------

const base = id => `/api/workspaces/${id}`;

async function createBox(e) {
  const o = ctx, btn = e.currentTarget;
  const facts = await act(btn, () => Promise.all([api(`${base(o.id)}/github`), api(`${base(o.id)}/git/log`).catch(() => [])]));
  if (!facts) return;
  const [here, log] = facts, secret = here.privateFiles || [], unsaved = o.status.files.length;
  const name = h('input', { id: 'gh-name', type: 'text', maxlength: 100, autocomplete: 'off', spellcheck: 'false', value: String(o.name || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') });
  const about = h('input', { id: 'gh-about', type: 'text', maxlength: 300, autocomplete: 'off' });
  const open = h('input', { type: 'checkbox', id: 'gh-public' });
  const send = h('input', { type: 'checkbox', id: 'gh-send', checked: !!log.length && !secret.length, disabled: !log.length });
  const all = h('p', { class: 'note warn', hidden: true }, icon('warn', 17), h('span', { text: 'Everybody on the internet will be able to see everything you send, earlier versions too.' }));
  open.addEventListener('change', () => { all.hidden = !open.checked; });
  const tick = (input, text) => h('label', { class: 'gh-tick', for: input.id }, input, h('span', { text }));
  const out = await formBox({
    title: 'Put this project on GitHub', ok: 'Make the project', ico: 'upload',
    build: () => [h('p', { text: 'Atlas makes a new, empty project in your GitHub account and connects this workspace to it. It is private: only you, and people you invite on GitHub, can see it.' }),
      h('div', { class: 'field' }, h('label', { for: 'gh-name', text: 'Name on GitHub' }), name),
      h('div', { class: 'field' }, h('label', { for: 'gh-about', text: 'What it is, in a few words (you can leave this empty)' }), about),
      tick(open, 'Let everybody see it (public)'), all,
      tick(send, 'Send the saved versions right away'),
      !log.length ? h('p', { class: 'hint', text: 'No version has been saved yet, so there is nothing to send. Save a version first, then press Send to GitHub.' })
        : unsaved ? h('p', { class: 'hint', text: `${plural(unsaved, 'file')} changed since the last saved version. Only saved versions are sent.` }) : null,
      secret.length ? note('warn', `These files usually hold passwords or keys, and would be sent too: ${secret.slice(0, 5).join(', ')}${secret.length > 5 ? ` and ${secret.length - 5} more` : ''}. Take them out of the history before you send.`, 'bad') : null],
    send: () => {
      if (!name.value.trim()) { name.focus(); throw new Error('Type a name first.'); }
      return api('/api/github/create', { method: 'POST', body: { workspaceId: o.id, name: name.value.trim(), about: about.value.trim(), private: !open.checked }, pinFor: 'make the project on GitHub' });
    },
  });
  if (!out) return;
  toast(`Made ${out.repo} on GitHub.`);
  if (ctx.id === o.id) o.onStatus?.(out.status, send.checked);
}

async function pickBox(e) {
  const o = ctx, got = await act(e.currentTarget, () => api('/api/github/repos'));
  if (!got) return;
  const list = h('ul', { class: 'gh-list gh-scroll' }), find = h('input', { type: 'search', id: 'gh-find', autocomplete: 'off', spellcheck: 'false' });
  const out = await modal(done => {
    const error = h('p', { class: 'pin-error', role: 'alert', hidden: true });
    const use = async (r, btn) => {
      btn.disabled = true; done.busy(true);
      try { done(await api(`${base(o.id)}/remote`, { method: 'POST', body: { url: `${r.url}.git` }, pinFor: 'connect this workspace' })); } catch (x) { btn.disabled = false; done.busy(false, words(x)); if (words(x)) { error.textContent = words(x); error.hidden = false; } }
    };
    const paint = () => {
      const t = find.value.trim().toLowerCase(), some = got.repos.filter(r => r.name.toLowerCase().includes(t));
      swap(list, some.length ? some.map(r => h('li', {}, h('button', { type: 'button', class: 'gh-row', onclick: ev => use(r, ev.currentTarget) },
        h('span', { class: 'gh-title', text: r.name }), h('span', { class: 'gh-meta', text: `${r.private ? 'Private' : 'Public'}${r.about ? `. ${r.about}` : ''}` })))) : h('li', { class: 'empty', text: got.repos.length ? 'Nothing matches.' : 'There are no projects this sign-in can see.' }));
    };
    find.addEventListener('input', paint); paint();
    return h('div', { class: 'gh-form' }, h('h2', { id: 'dialog-title', text: 'Which project on GitHub?' }), h('p', { text: 'This workspace will send to the project you choose. Nothing is sent yet.' }),
      h('div', { class: 'field' }, h('label', { for: 'gh-find', text: 'Find' }), find), list, error, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' })));
  }, { calm: true });
  if (!out) return;
  toast('Connected.');
  if (ctx.id === o.id) o.onStatus?.(out, false);
}

// ---------------- issues and pull requests ----------------

const KIND = { issues: { one: 'issue', many: 'Issues', path: 'issues' }, pulls: { one: 'pull request', many: 'Pull requests', path: 'pull' } };
const STATE = { open: 'Open', closed: 'Closed', merged: 'Merged' };
const CHECK = { passed: ['check', 'Passed'], failed: ['cross', 'Failed'], waiting: ['clock', 'Still running'], other: ['info', 'No verdict'] };
const HOW = { merge: ['Merge, keeping every version', 'every saved version is kept'], squash: ['Squash into one version', 'they become one version'], rebase: ['Rebase, one after the other', 'they are put on top, one by one'] };
const CHANGE = { added: 'New', removed: 'Deleted', renamed: 'Renamed', changed: 'Changed' };

/** One dialog with the list, one item, and the form for a new one. */
function projectBox(first) {
  const o = ctx, project = projectOf(o.status), at = `${base(o.id)}/github`, web = `https://github.com/${project}`;
  const view = h('div', { class: 'gh-view' });
  let kind = first, state = 'open', turn = 0;
  /** Shows a waiting line, then what came back; an answer that is no longer wanted is dropped. */
  const load = async (what, get, paint) => {
    const mine = ++turn;
    swap(view, what, h('p', { class: 'working', role: 'status', text: 'Asking GitHub...' }));
    let got, bad = '';
    try { got = await get(); } catch (e) { bad = words(e) || 'Nothing was done.'; }
    if (mine !== turn || !view.isConnected) return;
    if (bad) swap(view, what, note('warn', bad, 'bad'), h('div', { class: 'row' }, button('Try again', () => load(what, get, paint), { ico: 'refresh' })));
    else paint(got);
  };
  const head = text => h('h3', { class: 'gh-head', tabindex: -1, text });
  const landed = () => view.querySelector('.gh-head')?.focus({ preventScroll: true });
  const back = () => h('div', { class: 'row gh-back' }, button(`All ${KIND[kind].many.toLowerCase()}`, list, { ico: 'left', key: 'gh-back' }));

  const bar = () => {
    const tab = (k) => h('button', { type: 'button', class: `tab${kind === k ? ' on' : ''}`, 'aria-pressed': kind === k ? 'true' : 'false', 'data-key': `gh-t-${k}`, onclick: () => { kind = k; list(); } }, KIND[k].many);
    const seg = (k) => h('button', { type: 'button', class: `seg-btn${state === k ? ' on' : ''}`, 'aria-pressed': state === k ? 'true' : 'false', 'data-key': `gh-s-${k}`, onclick: () => { state = k; list(); } }, STATE[k]);
    return h('div', { class: 'gh-bar' }, h('div', { class: 'tabs' }, tab('issues'), tab('pulls')), h('div', { class: 'seg-buttons' }, seg('open'), seg('closed')),
      kind === 'issues' || o.status.branch ? button(`New ${KIND[kind].one}`, form, { ico: 'plus', key: 'gh-new' }) : null);
  };
  function list() {
    load(bar(), () => api(`${at}/${kind}?state=${state}`), got => {
      const rows = got[kind];
      swap(view, bar(), rows.length ? h('ul', { class: 'gh-list' }, rows.map(i => h('li', {}, h('button', { type: 'button', class: 'gh-row', 'data-key': `gh-i-${i.number}`, onclick: () => open(i.number) },
        h('span', { class: 'gh-title', text: i.title || '(no title)' }),
        h('span', { class: 'gh-meta', text: `#${i.number}, by ${i.author}, ${ago(i.updatedAt)}${i.state === 'merged' ? ', merged' : ''}${i.draft ? ', draft' : ''}${i.comments ? `, ${plural(i.comments, 'comment')}` : ''}` }),
        kind === 'pulls' ? h('span', { class: 'gh-meta detail-only', text: `${i.from} into ${i.into}` }) : i.labels.length ? h('span', { class: 'gh-meta detail-only', text: i.labels.join(', ') }) : null))))
        : h('p', { class: 'empty', text: `There are no ${state} ${KIND[kind].many.toLowerCase()}.` }),
      h('p', { class: 'hint' }, link(`${web}/${kind}`, 'See them on GitHub')));
    });
  }

  /** Ctrl+Enter presses the button that sends it, and in a box of one line Enter does. */
  const pressOn = (key, line = false) => e => { if (e.key === 'Enter' && !e.isComposing && (line || e.ctrlKey || e.metaKey)) { e.preventDefault(); view.querySelector(`[data-key="${key}"]`)?.click(); } };
  const said = (author, when, text) => h('article', { class: 'gh-said' }, h('p', { class: 'gh-meta' }, h('strong', { text: author }), when ? `, ${ago(when)}` : ''), h('div', { class: 'gh-text', text: text || 'Nothing was written here.' }));
  const comment = n => {
    const t = h('textarea', { id: 'gh-comment', rows: 3, maxlength: 5000, onkeydown: pressOn('gh-send') });
    return h('div', { class: 'gh-write' }, h('div', { class: 'field' }, h('label', { for: 'gh-comment', text: 'Write a comment' }), t),
      h('div', { class: 'row' }, button('Send the comment', e => act(e.currentTarget, async () => {
        if (!t.value.trim()) { t.focus(); throw new Error('Write something first.'); }
        await api(`${at}/${kind}/${n}/comment`, { method: 'POST', body: { text: t.value }, pinFor: 'send your comment to GitHub' });
        toast('Sent the comment.'); open(n);
      }), { ico: 'send', key: 'gh-send' })));
  };
  function open(n) {
    load(back(), () => api(`${at}/${kind}/${n}`), i => {
      swap(view, back(), head(i.title || '(no title)'),
        h('p', { class: 'gh-meta' }, h('span', { class: `tag plain gh-${i.state}`, text: STATE[i.state] }), ` ${kind === 'issues' ? 'Issue' : 'Pull request'} #${i.number}. `, link(`${web}/${KIND[kind].path}/${i.number}`, 'Open on GitHub')),
        kind === 'pulls' ? h('p', { class: 'gh-meta', text: `Takes the branch ${i.from} into ${i.into}.${i.draft ? ' It is a draft.' : ''}` }) : null,
        said(i.author, 0, i.text), kind === 'pulls' ? pullParts(i) : null,
        i.talk.length ? [h('h4', { class: 'ws-h', text: plural(i.talk.length, 'comment') }), i.talk.map(c => said(c.author, c.at, c.text))] : null,
        comment(n), kind === 'pulls' ? mergePart(i) : statePart(i));
      landed();
    });
  }
  const statePart = i => h('div', { class: 'row' }, button(i.state === 'open' ? 'Close this issue' : 'Open this issue again', e => act(e.currentTarget, async () => {
    await api(`${at}/issues/${i.number}/state`, { method: 'POST', body: { open: i.state !== 'open' }, pinFor: i.state === 'open' ? 'close the issue' : 'open the issue again' });
    toast(i.state === 'open' ? 'Closed the issue.' : 'The issue is open again.'); open(i.number);
  }), { ico: i.state === 'open' ? 'check' : 'refresh' }));

  function pullParts(p) {
    const failed = (p.checks || []).filter(c => c.state === 'failed').length, waiting = (p.checks || []).filter(c => c.state === 'waiting').length;
    const sum = p.checks === null ? 'What automatic checks say cannot be seen with this sign-in.' : !p.checks.length ? 'There are no automatic checks.' : failed ? `${failed} of ${plural(p.checks.length, 'automatic check')} failed.` : waiting ? `${waiting} of ${plural(p.checks.length, 'automatic check')} still running.` : 'No automatic check failed.';
    const file = f => {
      const body = h('div', { class: 'gh-diff' });
      const box = h('details', { class: 'gh-file' }, h('summary', {}, h('span', { class: 'gh-path', text: f.was ? `${f.was}, now ${f.path}` : f.path }), h('span', { class: 'gh-meta', text: `${CHANGE[f.change]}, ${f.added} added, ${f.removed} removed` })), body);
      // Drawn when it is opened: a big pull request has many thousands of lines.
      box.addEventListener('toggle', () => { if (box.open && !body.firstChild) body.append(f.patch ? diffTable(rowsFromUnified(f.patch), { stacked: true }) : h('p', { class: 'empty', text: 'There is nothing to show as text.' }), f.cut ? h('p', { class: 'hint', text: 'This is long, so only the first part is shown.' }) : ''); });
      return box;
    };
    return [h('h4', { class: 'ws-h', text: 'Checks' }), h('p', { class: 'ws-ch-lead', text: sum }),
      p.checks?.length ? h('ul', { class: 'gh-checks detail-only' }, p.checks.map(c => h('li', { class: `gh-check ${c.state}` }, icon(CHECK[c.state][0], 16), h('span', { text: `${c.name}: ${CHECK[c.state][1]}` })))) : null,
      h('h4', { class: 'ws-h', text: `${plural(p.fileCount, 'file')} changed` }), p.files.map(file),
      p.fileCount > p.files.length ? h('p', { class: 'hint', text: `Only the first ${p.files.length} files are shown. The rest is on GitHub.` }) : null];
  }
  function mergePart(p) {
    if (p.state !== 'open') return null;
    if (p.draft) return h('p', { class: 'hint', text: 'This is a draft. It can be merged once its author marks it as ready on GitHub.' });
    if (p.canMerge === false) return note('warn', `It cannot be merged as it is, because it conflicts with changes in ${p.into}.`, 'warn');
    const how = h('select', { id: 'gh-how' }, Object.entries(HOW).map(([v, [t]]) => h('option', { value: v, text: t })));
    return h('div', { class: 'gh-merge' }, h('div', { class: 'field detail-only' }, h('label', { for: 'gh-how', text: 'How to merge' }), how),
      h('div', { class: 'row' }, button('Merge', async e => {
        const btn = e.currentTarget, bad = (p.checks || []).filter(c => c.state === 'failed').length;
        if (!(await confirmBox(`Merge #${p.number} into ${p.into}?`, [`"${p.title}" is taken into ${p.into} of ${project}, and ${HOW[how.value][1]}. Everybody who uses the project gets it.`, bad ? `${plural(bad, 'automatic check')} failed.` : '', 'Atlas cannot undo this for you.'].filter(Boolean), 'Merge'))) return;
        await act(btn, async () => { await api(`${at}/pulls/${p.number}/merge`, { method: 'POST', body: { method: how.value, sha: p.sha, into: p.into }, pinFor: 'merge the pull request' }); toast('Merged. Press Get latest to have it here too.'); open(p.number); });
      }, { ico: 'branch', primary: true })));
  }

  function form() {
    turn++;
    const isPull = kind === 'pulls', s = o.status;
    const title = h('input', { id: 'gh-new-title', type: 'text', maxlength: 250, onkeydown: pressOn('gh-make', true), autocomplete: 'off' }), text = h('textarea', { id: 'gh-new-text', rows: 6, maxlength: 5000, onkeydown: pressOn('gh-make') });
    const into = h('input', { id: 'gh-new-into', type: 'text', maxlength: 200, autocomplete: 'off', spellcheck: 'false', placeholder: 'the main branch' });
    swap(view, back(), head(`New ${KIND[kind].one}`),
      isPull ? [h('p', { class: 'ws-ch-lead', text: `This asks to have your branch ${s.branch} taken into the main branch of ${project}.` }),
        s.ahead || !s.upstream ? note('info', 'Some saved versions of this branch may not have been sent yet. Send them first, so they are part of it.') : null] : h('p', { class: 'ws-ch-lead', text: `Everybody who can see ${project} can read it.` }),
      h('div', { class: 'field' }, h('label', { for: 'gh-new-title', text: 'Title' }), title),
      h('div', { class: 'field' }, h('label', { for: 'gh-new-text', text: isPull ? 'What you changed, and why' : 'What it is about' }), text),
      isPull ? h('div', { class: 'field detail-only' }, h('label', { for: 'gh-new-into', text: 'Into the branch' }), into) : null,
      h('div', { class: 'row' }, button(`Make the ${KIND[kind].one}`, e => act(e.currentTarget, async () => {
        if (!title.value.trim()) { title.focus(); throw new Error('Type a title first.'); }
        const out = await api(`${at}/${kind}`, { method: 'POST', body: { title: title.value, text: text.value, ...(isPull && into.value.trim() ? { into: into.value.trim() } : {}) }, pinFor: `make the ${KIND[kind].one} on GitHub` });
        toast(`Made ${KIND[kind].one} #${out.number}.`); open(out.number);
      }), { ico: 'send', primary: true, key: 'gh-make' })));
    title.focus();
  }

  const shown = modal(done => h('div', { class: 'gh-project' },
    h('div', { class: 'gh-top' }, h('h2', { id: 'gh-title', text: project })), view), { calm: true, label: 'gh-title' });
  list();
  return shown;
}
