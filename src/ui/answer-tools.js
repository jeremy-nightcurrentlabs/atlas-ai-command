// What can be done with an answer from a brain: copy it, copy one piece of code, save code as a file.
// Used by Try it and by "Ask Atlas" on the Workspace screen.
import { h, toast, api, dur, swap } from './util.js';
import { icon } from './icons.js';
import { languageWord } from './ws-editor.js';
import { onlineMark } from './ws-team.js';

/** Copies text, with a second way for windows where the first is not allowed. */
export async function copyText(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(`${what}. You can paste it anywhere.`); return true; }
  catch {
    const t = h('textarea', { class: 'sr-only', 'aria-hidden': 'true' }); t.value = text; document.body.append(t); t.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* not allowed here */ }
    t.remove();
    toast(ok ? `${what}. You can paste it anywhere.` : 'Copying did not work here. Select the text with the mouse and press Ctrl and C.', !ok);
    return ok;
  }
}

/** Saves text through the window's own "save" box, under a suggested name. Nothing is sent anywhere. */
export function downloadText(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = h('a', { href: url, download: name, hidden: true });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const NAMES = { html: 'page.html', javascript: 'script.js', typescript: 'script.ts', css: 'styles.css', markdown: 'notes.md', json: 'data.json', python: 'script.py', shell: 'script.sh', powershell: 'script.ps1', yaml: 'settings.yml', csv: 'table.csv', sql: 'query.sql', xml: 'data.xml', svg: 'picture.svg' };
const SAFE_NAME = /^[\w][\w .\-()]{0,78}\.[A-Za-z0-9]{1,8}$/;

/**
 * A file name for a piece of code: the name the answer gave in `backticks` just before it, if it
 * gave one; otherwise a plain name that suits the language.
 */
export function suggestName(language, before = '') {
  const tail = String(before).slice(-240);
  const named = [...tail.matchAll(/`([^`\n]{1,80})`/g)].map(m => m[1].trim().split(/[\\/]/).pop()).filter(n => SAFE_NAME.test(n));
  if (named.length) return named[named.length - 1];
  return NAMES[language] || 'notes.txt';
}

/**
 * The small bar above a piece of code: what language it is, Copy, and a way to save it.
 * o.save: { words, run(block, btn, bar) }. The bar has a line underneath for what happened.
 */
export function codeBar(block, pre, o = {}) {
  const said = h('div', { class: 'code-said', role: 'status' });
  const copy = h('button', { type: 'button', class: 'code-btn', 'data-key': 'code-copy' }, icon('file', 14), h('span', { text: 'Copy' }));
  copy.addEventListener('click', async () => { if (await copyText(block.text, 'Code copied')) { copy.lastChild.textContent = 'Copied'; setTimeout(() => { copy.lastChild.textContent = 'Copy'; }, 2500); } });
  const save = o.save ? h('button', { type: 'button', class: 'code-btn', 'data-key': 'code-save' }, icon('download', 14), h('span', { text: o.save.words })) : null;
  const wrap = h('div', { class: 'code-wrap' },
    h('div', { class: 'code-bar' }, h('span', { class: 'code-lang', text: block.language ? languageWord(block.language) : 'Code' }), h('span', { class: 'grow' }), copy, save),
    pre, said);
  if (save) save.addEventListener('click', () => o.save.run(block, save, said));
  return wrap;
}

const HELPER = { builder: ['Builder', 'Building'], looker: ['Looker', 'Looking something up'], checker: ['Checker', 'Checking the work'], tester: ['Tester', 'Writing tests from your request alone'] };
/** The helpers a model started for an answer: what each is doing now, or how it ended, and which model it is. companyOf(name): the company behind an online model. */
export function helperLines(helpers, companyOf = () => '') {
  if (!helpers?.length) return null;
  return h('ul', { class: 'helpers', 'aria-label': 'Helpers of this answer' }, helpers.map(p => {
    const [name, busy] = HELPER[p.role] || ['Helper', 'Working'];
    const words = p.state === 'running' ? (p.doing ? `${busy}: ${p.doing}` : busy) : p.state === 'queued' ? 'Waiting for its turn' : p.state === 'paused' ? 'Paused'
      : p.state === 'done' ? (p.found === 'good' ? 'Found nothing wrong' : p.found === 'problems' ? 'Found problems' : 'Finished') : p.state === 'stopped' ? 'Stopped' : 'Did not finish';
    return h('li', { class: p.state }, icon(p.state === 'done' ? (p.found === 'problems' ? 'info' : 'check') : p.state === 'failed' || p.state === 'stopped' ? 'cross' : 'people', 15),
      h('span', {}, h('strong', { text: name }), p.where ? ` on ${p.where}` : '', `: ${words}`,
        p.model ? h('span', { class: 'helper-model' }, h('span', { translate: 'no', text: p.model }), p.online ? onlineMark(companyOf(p.model)) : null) : null));
  }));
}

/** Large work that is built in parts: how each stands. */
export function partLines(parts) {
  if (!parts?.length) return null;
  return h('ul', { class: 'helpers' }, parts.map((p, i) => h('li', { class: p.state === 'working' ? 'running' : p.state === 'open' ? 'queued' : 'done' },
    icon(p.state === 'done' ? 'check' : p.state === 'faults' ? 'info' : p.state === 'working' ? 'people' : 'clock', 15), h('span', { text: `Part ${i + 1} of ${parts.length}: ${p.title}` }))));
}

/** What was asked for, line by line: ticked with what Atlas measured or with what the model saw, or still open. done: the answer has ended. more: what stands under the list. */
export function planLines(plan, done, more) {
  if (!plan?.length) return null;
  const asked = plan.filter(l => !l.skip), n = asked.filter(l => l.done).length, own = plan.filter(l => l.done && l.by === 'atlas').length;
  const under = l => l.skip ? `Only background, nothing to do: ${l.skip}` : l.done ? (l.by === 'atlas' ? `Checked by Atlas: ${l.seen || 'it works'}` : l.seen ? `Not checked by Atlas. The model says: ${l.seen}` : '')
    : l.failed ? `Atlas tried it and it does not work${done ? '' : ' yet'}: ${l.failed}` : done ? 'Not confirmed. Please check this one yourself.' : '';
  return h('div', { class: 'plan' },
    h('p', { class: 'plan-head' }, h('strong', { text: 'What you asked for' }), h('span', { text: `${n} of ${asked.length} confirmed${n ? `, ${own === n ? (n === 1 ? 'checked' : 'all checked') : own ? `${own} checked` : 'none checked'} by Atlas` : ''}` })),
    h('ul', { 'aria-label': 'What you asked for' }, plan.map(l => h('li', { class: l.done ? (l.by === 'atlas' ? 'is-done is-proved' : 'is-done') : l.skip ? '' : done || l.failed ? 'is-open' : '' }, icon(l.done ? 'check' : l.skip || done || l.failed ? 'info' : 'clock', 15),
      h('span', {}, l.what, under(l) ? h('span', { class: 'plan-seen', text: under(l) }) : null)))), more);
}

/** "Copy answer", for the end of a finished answer. */
export function copyAnswer(text) {
  const b = h('button', { type: 'button', class: 'code-btn copy-answer', 'data-key': 'copy-answer' }, icon('file', 14), h('span', { text: 'Copy answer' }));
  b.addEventListener('click', async () => { if (await copyText(text, 'Answer copied')) { b.lastChild.textContent = 'Copied'; setTimeout(() => { b.lastChild.textContent = 'Copy answer'; }, 2500); } });
  return b;
}

const sizeWords = n => (n < 1024 ? `${n} byte${n === 1 ? '' : 's'}` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const filesUrl = (jobId, end) => `/api/jobs/${encodeURIComponent(jobId)}/files${end}`;
/** A card for each file a brain handed over, with Download, and "Download all" when there are several. Its looks are in handed.css. */
export function fileCards(jobId, files) {
  if (!jobId || !files?.length) return null;
  const get = (words, end, name, label, key) => h('a', { class: 'code-btn', href: filesUrl(jobId, end), download: name, 'aria-label': label, 'data-key': key }, icon('download', 14), h('span', { text: words }));
  return h('div', { class: 'given-files', role: 'group', 'aria-label': 'Files made for you' },
    files.map(f => h('div', { class: 'given-file' }, icon('file', 18), h('span', { class: 'given-name', text: f.name }), h('span', { class: 'given-size', text: sizeWords(f.size) }),
      get('Download', '/' + encodeURIComponent(f.id), f.name.split('/').pop(), `Download ${f.name}`, 'file-' + f.id))),
    h('div', { class: 'given-foot' }, files.length > 1 ? get('Download all', '.zip', 'Atlas files.zip', `Download all ${files.length} files as one zip`, 'files-all') : null,
      h('span', { class: 'given-size', text: 'Kept here for one hour.' })));
}
/** What a brain is reminded of about the files it handed over last, so that "make it blue" works: it remembers nothing between two questions. */
export async function filesNote(jobId, files) {
  let note = `\n\n(Files handed over with this answer: ${files.map(f => f.name).join(', ')})`;
  if (files.reduce((n, f) => n + f.size, 0) > 8000) return note;      // too long to send along each time: the names must do
  for (const f of files) try { const r = await fetch(filesUrl(jobId, '/' + encodeURIComponent(f.id)), { credentials: 'same-origin' }); if (r.ok) note += `\n\n${f.name} is now:\n${await r.text()}`; } catch { /* the name alone will do */ }
  return note;
}

/** In Try it there is no folder, so code is saved through the window's own save box. */
export const saveCopy = { words: 'Save a copy as...', run(block, _btn, said) { const name = suggestName(block.language, block.before); downloadText(name, block.text); said.textContent = `Saved as a download named ${name}.`; } };

/** Notes about how the work was checked. The report says all of them (src/core/report.ts). */
const CHECKS = /^(?:a checker (?:tried|read) the work|the last check found problems|the check of the work did not finish|(?:some|all) tests of the project|it also passed tests written from your request)/i;
/**
 * What the core noted about an answer, in plain words. "Left out some tools" gets a "Why?".
 * Notes that only say where the work ran are shown elsewhere and are passed over here.
 * reported: a report stands above that says how the work was checked, so it is not said twice.
 */
export function notesLines(notes, reported = false) {
  const out = [];
  for (const n of notes || []) {
    if (reported && CHECKS.test(n)) continue;
    const left = /^left out some tools to fit this model's memory:\s*(.+)$/i.exec(n);
    if (left) {
      const why = h('p', { class: 'answer-note-why', hidden: true, text: 'A model can only keep so much in mind at once, and describing each tool takes some of that room. To leave more room, switch off connectors you do not need on the Tools screen, or use a brain with more memory.' });
      const ask = h('button', { type: 'button', class: 'linkish', 'data-key': 'note-why', 'aria-expanded': 'false', text: 'Why?' });
      ask.addEventListener('click', () => { why.hidden = !why.hidden; ask.setAttribute('aria-expanded', String(!why.hidden)); });
      out.push(h('div', { class: 'answer-note', 'data-key': 'answer-note' }, h('p', {}, icon('info', 15), h('span', { text: `To fit this model, Atlas left out some tools this time: ${left[1].replace(/\.$/, '')}. ` }), ask), why));
      continue;
    }
    const rounds = /^stopped using tools after (\d+) rounds/i.exec(n);
    const words = /^this brain cannot use tools/i.test(n) ? 'This brain cannot use tools, so it answered without them.'
      : /^the conversation is too long for this model to use tools/i.test(n) ? 'The conversation is too long for this model to use tools as well. Start a new conversation to use tools again.'
        : /^summed up the earlier part/i.test(n) ? 'This conversation got long, so Atlas summed up the earlier part to make room.'
        : /^left out the earlier part/i.test(n) ? 'This conversation got long, and the earlier part could not be summed up, so it was left out of this answer.'
        : /^a checker tried the work and found nothing/i.test(n) ? 'A checker opened this and used it, and found nothing wrong. It may still have missed something.'
        : /^a checker read the work and found nothing/i.test(n) ? 'A checker read this work and found nothing wrong, but did not run it. Try it yourself before you rely on it.'
        : /^the last check found problems/i.test(n) ? 'The last check found problems, and nobody has checked the work since. Try it yourself before you rely on it.'
        : /^the check of the work did not finish/i.test(n) ? 'Atlas wanted to have this work checked, but the check did not finish.'
        : /^some tests of the project still fail/i.test(n) ? 'Some tests of this project still fail. Read what the answer says about them before you rely on this work.'
        : /^all tests of the project passed/i.test(n) ? 'All tests of this project passed after the last change.'
        : /^it also passed tests written from your request/i.test(n) ? 'It also passed tests that a helper wrote from your request alone, without seeing the code.'
        : rounds ? `Atlas stopped using tools after ${rounds[1]} rounds, so the answer may not be finished.`
          : /could not take it, so it ran here$|^started again on this PC$|^stopped on .* at the pause|^these files changed while the work was being tried/i.test(n) ? n.charAt(0).toUpperCase() + n.slice(1) + '.' : '';
    if (words) out.push(h('div', { class: 'answer-note', 'data-key': 'answer-note' }, h('p', {}, icon('info', 15), h('span', { text: words }))));
  }
  return out;
}

/** What "Answered by" and "Drawn by" say for the choice where Atlas picks the model and the PC itself. */
export const AUTO = { id: 'auto', name: 'Automatic (Atlas chooses)' };

/** The options Atlas compared for one request, best first. The chosen one is marked in words. */
export function optionsList(options) {
  const list = (options || []).filter(o => o && typeof o === 'object');
  if (!list.length) return null;
  return h('ol', { class: 'route-options' }, list.map(o => h('li', { class: o.chosen ? 'chosen' : null },
    h('span', { class: 'route-name' }, h('strong', { text: o.model || 'A model' }), h('span', { class: 'route-where', text: o.where ? `on ${o.where}` : '' }), o.chosen ? h('span', { class: 'route-picked' }, icon('check', 14), 'Used') : null),
    h('span', { class: 'route-figs' },
      Number.isFinite(o.score) ? h('span', { text: `mark ${Math.round(o.score)} of 100` }) : null,
      Number.isFinite(o.seconds) ? h('span', { text: `about ${dur(o.seconds * 1000)}` }) : null))));
}

/** Under an automatic answer: who gave it, and on request why this model and PC, and what it was compared with. Nothing when this PC had only one model for it. did: 'Drawn by' for a picture. */
export function routeLine(route, did = 'Answered by') {
  if (!route || !route.why) return null;
  const list = optionsList(route.options), all = (route.options || []).filter(Boolean), by = all.find(o => o.chosen) ?? (all.length === 1 ? all[0] : null);
  if (all.length === 1 && by.where === 'this PC') return null;
  return h('div', { class: 'route-line', 'data-key': 'route-line' },
    by && h('p', {}, icon('mesh', 16), h('span', {}, `${did} `, h('span', { translate: 'no', text: by.model || 'A model' }), by.where && by.where !== 'this PC' ? h('span', { text: ` on ${by.where}` }) : null)),
    h('details', {}, h('summary', { 'data-key': 'route-more', text: 'Why this model?' }), h('p', { text: route.why }), list));
}

/**
 * Thumbs under a finished answer. Pressing the chosen one again takes the vote back.
 * keep(vote) lets the screen remember the vote on its own copy of the job.
 */
export function voteButtons(jobId, vote, keep = () => {}) {
  let now = vote === true || vote === false ? vote : null, busy = false;
  const el = h('span', { class: 'votes', role: 'group', 'aria-label': 'Was this good? Your vote helps Atlas choose.' });
  const make = (up, name, words) => {
    const b = h('button', { type: 'button', class: 'code-btn vote', 'data-key': up ? 'vote-up' : 'vote-down' }, icon(name, 16), h('span', { text: words }));
    b.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      const was = now, want = now === up ? null : up;
      now = want; paint();
      try {
        const out = await api(`/api/jobs/${encodeURIComponent(jobId)}/vote`, { method: 'POST', body: { up: want } });
        if (out && 'vote' in out) now = out.vote === true || out.vote === false ? out.vote : null;
        keep(now);
      } catch (e) { now = was; if (!e.cancelled) toast(e.message, true); }
      busy = false; paint();
    });
    return b;
  };
  const good = make(true, 'thumbup', 'Good'), bad = make(false, 'thumbdown', 'Not good');
  const paint = () => { for (const [b, up] of [[good, true], [bad, false]]) { b.classList.toggle('on', now === up); b.setAttribute('aria-pressed', String(now === up)); } };
  paint();
  swap(el, good, bad);
  return el;
}
