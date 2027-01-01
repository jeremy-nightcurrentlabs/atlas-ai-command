// The Commands panel under the editor on the Workspace screen: run a program in the workspace
// folder by typing its command, and read what it prints. Output is shown as plain text only.
import { h, swap, api, confirmBox, toast, act, when, dur } from './util.js';
import { chromiumBlock } from './chromium.js';
import { icon } from './icons.js';
import { follow } from './follow.js';
import { selectAll } from './ws-learned.js';
import { withAddresses } from './ws-words.js';
import { isLifted, liftButton, leftNode, putBack } from './guards.js';

const KEEP = 200_000;            // characters of output kept on the page for one run
const POLL_MS = 700;

/** What a program printed, as plain text: colour codes and other control sequences are taken out. */
export function plainOutput(text) {
  return String(text)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')          // window titles and links
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')                    // colours and cursor moves
    .replace(/\x1b[PX^_][^\x1b]*\x1b\\/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
}

/** How a command ended, in words. */
export function endWords(r) {
  if (r.state === 'running') return 'Running now';
  if (r.state === 'done') return 'Finished. It worked.';
  if (r.state === 'stopped') return 'Stopped before it ended.';
  if (r.state === 'timed-out') return 'Stopped by Atlas, because it took too long.';
  if (r.exitCode === null || r.exitCode === undefined) return 'It could not be run.';
  return window.atlasLook?.view() === 'detailed' ? `Ended and reported a problem (exit code ${r.exitCode}).` : 'Ended and reported a problem.';
}
const FAILED = new Set(['failed', 'timed-out']), TO_ASK = 8000;      // letters of output that go along with a question
const TONE = { running: 'star', done: 'go', failed: 'stop', stopped: 'grey', 'timed-out': 'pause' };

// ---------------- careful commands: commands that run with reduced rights ----------------

const CAREFUL = [
  { mode: 'brains', name: 'Commands a model asks for cannot change the whole PC', sub: 'They run with reduced rights. Commands you type yourself here run with full rights.', tag: 'Recommended' },
  { mode: 'all', name: 'No command can change the whole PC, also not the ones I type', sub: 'The most careful choice. A few tools may not work this way.', tag: 'Safest' },
  { mode: 'off', name: 'Every command can change the whole PC', sub: 'A command can do anything you can do on this PC.' },
];
/** The core's note on a run, said to the owner. Its sentence after a careful command reported a problem is written for a brain. */
const noteWords = (n, how) => (!n ? '' : /^This command ran with reduced rights/.test(n)
  ? (how !== 'bubblewrap' && how !== 'flatpak'
    ? 'This ran with reduced rights, so it could not change most files outside this folder.'
    : 'This ran with reduced rights, so it could change files only in this folder.') + ' If it needed more than that, you can give this folder full rights under "Safety" below.'
  : n);
const CAREFUL_SHORT = { brains: 'Commands a model asks for cannot change the whole PC.', all: 'No command can change the whole PC.', off: 'Every command can change the whole PC.' };

/** What reduced rights do on this kind of computer, in plain words. */
export function carefulWords(how) {
  const base = 'With reduced rights, a command can change files only in its workspace folder and in a scratch folder of its own.';
  if (how === 'windows-low') return [base, 'It cannot change your other folders or workspaces, or your Windows settings.', 'It can still read most of your files. So reduced rights stop changes, not reading, and your yes to each command still matters most.'];
  if (how === 'bubblewrap') return [base, 'It cannot change your other folders. Your home folder looks empty to it, so your keys and sign-ins stay out of its reach.'];
  if (how === 'flatpak') return [base, 'It cannot see your other folders at all, so your keys and sign-ins stay out of its reach.'];
  if (how === 'mac-sandbox') return [base, 'It cannot change your other folders. It can still read your other files.', 'This has not been tried on a Mac yet.'];
  return [base];
}

/**
 * The two safeguards that can be in the way of a command a brain runs, with a way to lift each for a while.
 * Lifting them is for the brains on this PC: a command the owner types follows the choice above it.
 */
const LIFTS = [
  { id: 'careful', on: 'Does a brain need more than reduced rights just now? You can lift them in every workspace for a while.', offer: 'Give full rights for a while...',
    off: 'Off for now, in every workspace: commands a brain on this PC runs have full rights' },
  { id: 'apart', on: 'On Windows, workspaces are kept apart. That can stop a download or a secure connection inside a command. You can lift it for a while.', offer: 'Stop keeping them apart for a while...',
    off: 'Off for now: a command a brain runs in one workspace can also change the others' },
];
function liftRow(x, redraw) {
  const off = isLifted(x.id);
  if (!off) return h('div', { class: 'ws-lift' }, h('p', { text: x.on }), liftButton(x.id, x.offer, redraw));
  const back = h('button', { type: 'button', class: 'btn small', 'data-key': 'lift-back-' + x.id }, icon('safety', 16), h('span', { text: 'Put back' }));
  back.addEventListener('click', async () => { if (await putBack(x.id, back)) redraw(); });
  return h('div', { class: 'ws-lift is-off' }, h('p', {}, x.off, ' (', leftNode(off.until), ').'), back);
}

/**
 * Makes the panel. `get` answers { id, name, write } for the workspace on screen (or null).
 * `onOpen(open)` lets the screen give the panel room. `ask(part)` puts a request in the box of Ask Atlas, and sends nothing.
 */
export function makeTerminal({ live, get, onOpen, allowChanges, ask }) {
  const st = { open: false, over: null, error: '', cur: '', runs: new Map(), typed: '', back: -1, draft: '', answer: '', timer: 0, loading: false, wsId: '' };
  const head = h('button', { type: 'button', class: 'ws-term-head', 'aria-expanded': 'false', 'data-key': 'term-toggle' });
  const body = h('div', { class: 'ws-term-body', hidden: true });
  const el = h('div', { class: 'ws-term' }, head, body);
  let outEl = null, outFollow = null, outOf = '';
  const printed = new WeakMap();

  const wsNow = () => get() || null;
  const mine = () => (st.over?.runs || []).filter(r => r.workspaceId === wsNow()?.id);
  const allowed = () => !!(st.over?.workspaces || []).find(w => w.id === wsNow()?.id)?.allowed;
  const buf = id => { if (!st.runs.has(id)) st.runs.set(id, { text: '', next: 0, missed: false, info: null }); return st.runs.get(id); };
  const curInfo = () => mine().find(r => r.id === st.cur) || buf(st.cur).info;

  function drawHead() {
    const running = mine().filter(r => r.state === 'running').length;
    swap(head, icon('terminal', 18), h('span', { class: 'ws-term-title', text: 'Command window' }),
      h('span', { class: 'ws-term-sum', text: running ? `${running} running now` : st.open ? '' : 'For typed commands' }),
      h('span', { class: 'ws-term-show', text: st.open ? 'Hide' : 'Show' }), icon(st.open ? 'down' : 'right', 16));
    head.setAttribute('aria-expanded', st.open ? 'true' : 'false');
  }

  async function load() {
    try { st.over = await api('/api/terminal'); st.error = ''; } catch (e) { if (!e.cancelled) st.error = e.message; }
  }

  async function read(id) {
    const b = buf(id);
    if (b.busy) return;
    b.busy = true;
    try {
      for (let i = 0; i < 20; i++) {
        const out = await api(`/api/terminal/runs/${id}?from=${b.next}`);
        if (out.missed) b.missed = true;
        if (out.text) b.text = (b.text + plainOutput(out.text)).slice(-KEEP);
        b.next = out.next;
        b.info = { id: out.id, workspaceId: out.workspaceId, command: out.command, startedAt: out.startedAt, endedAt: out.endedAt, exitCode: out.exitCode, state: out.state, userId: out.userId, brain: !!out.brain, careful: !!out.careful, how: out.how || null, note: out.note || null };
        if (out.next >= out.total) break;
      }
    } catch (e) { if (e.status === 404) b.gone = true; }
    b.busy = false;
    if (id === st.cur) paintOutput();
  }

  function tick() {
    clearTimeout(st.timer);
    const r = curInfo();
    if (!st.open || !st.cur || !r || r.state !== 'running') return;
    st.timer = setTimeout(async () => { await read(st.cur); tick(); }, POLL_MS);
  }

  /** Puts the text in the black area. Whole lines stay as they are, so a selection and the place the person scrolled to are kept; only the last line, which may still grow, is made anew. */
  function print(want) {
    let p = printed.get(outEl);
    if (p?.text === want) return;
    if (!p || !want.startsWith(p.text)) { p?.done.remove(); p?.last.remove(); printed.set(outEl, p = { text: '', till: 0, done: h('span'), last: h('span') }); outEl.prepend(p.done, p.last); }
    const put = (el, text) => {
      for (const x of withAddresses(text)) {
        if (x.href) el.append(h('a', { href: x.href, target: '_blank', rel: 'noopener noreferrer', title: 'Open in your browser', text: x.text }));
        else if (el.lastChild?.nodeType === 3) el.lastChild.appendData(x.text); else el.append(x.text);
      }
    };
    const till = want.lastIndexOf('\n') + 1;
    if (till > p.till) { swap(p.last); put(p.done, want.slice(p.till, till)); p.till = till; }
    const now = want.slice(till);
    if (p.last.textContent !== now) { swap(p.last); put(p.last, now); }
    p.text = want;
    outFollow.wrote();
  }

  /** What to do when a command did not work. Only one the person typed is run again from here: one a model asked for had its own yes and its own rights. */
  function failedPart(cur, runNow) {
    if (!FAILED.has(cur.state)) return null;
    const b = (key, ico, text, onclick) => h('button', { type: 'button', class: 'btn small', 'data-key': key, onclick }, icon(ico, 15), h('span', { text }));
    const output = () => buf(cur.id).text.trim();
    return h('div', { class: 'row wrap ws-term-again' },
      cur.brain ? null : b('term-again', 'refresh', 'Run again', e => runNow(cur.command, e.currentTarget)),
      b('term-copy', 'copy', 'Copy', async () => { try { await navigator.clipboard.writeText(`> ${cur.command}\n${output()}`); toast('Copied.'); } catch { toast('This could not be copied here. Select the text and press Ctrl+C.', true); } }),
      ask ? b('term-ask', 'wand', 'Ask Atlas about this', () => ask({ text: output().slice(-TO_ASK) || endWords(cur), words: `I ran this command and it did not work: ${cur.command}\nWhat went wrong, and how do I put it right?` })) : null);
  }

  function paintOutput() {
    if (!outEl) return;
    const b = buf(st.cur);
    const r = curInfo();
    const text = (b.missed ? '(The oldest lines are no longer kept.)\n' : '') + b.text;
    const want = text || (r && r.state === 'running' ? 'Nothing printed yet.' : r ? 'It printed nothing.' : '');
    print(want);
    const stateEl = body.querySelector('.ws-term-state');
    if (stateEl && r) { stateEl.className = `ws-term-state pill ${TONE[r.state] || 'grey'}`; stateEl.textContent = endWords(r) + (r.endedAt ? ` Took ${dur(r.endedAt - r.startedAt)}.` : ''); }
    const live2 = body.querySelector('.ws-term-live');
    if (live2) live2.hidden = !(r && r.state === 'running');
    const tag = body.querySelector('.ws-term-now-head .ws-careful-tag');
    if (tag) tag.hidden = !r?.careful;
    const noteEl = body.querySelector('.ws-term-note');
    if (noteEl) { noteEl.textContent = noteWords(r?.note, r?.how); noteEl.hidden = !r?.note; }
  }

  // ---- reduced rights: the setting for every workspace, and full rights for this one ----
  let carefulOpen = false;
  function carefulPart(w) {
    const c = st.over?.careful;
    if (!c) return null;
    const mode = CAREFUL.some(x => x.mode === c.mode) ? c.mode : 'brains';
    const full = (c.fullRights || []).includes(w.id);
    const blocked = (c.notPossible || []).find(x => x.workspaceId === w.id);
    const save = async (body, btn, words) => act(btn, async () => {
      try { st.over = await api('/api/terminal/careful', { method: 'POST', body, pinFor: 'change how commands run' }); }
      catch (e) { if (e.cancelled) { toast(e.message); return; } throw e; }
      toast(words); draw();
    });
    const pick = async (x, btn) => {
      // Giving commands more rights asks first. Taking rights away never does.
      if (x.mode === 'off' && !(await confirmBox('Let every command run with full rights?', ['A command a brain asks for could then change or delete any of your files, not only the ones in its folder.', 'You still see and approve every command first. You can change this back at any time.'], 'Yes, full rights', false))) return;
      save({ mode: x.mode }, btn, `Saved: ${CAREFUL_SHORT[x.mode].charAt(0).toLowerCase()}${CAREFUL_SHORT[x.mode].slice(1, -1)}.`);
    };
    const opt = x => {
      const on = mode === x.mode;
      const b = h('button', { type: 'button', class: `option${on ? ' on' : ''}`, role: 'radio', 'aria-checked': on ? 'true' : 'false', 'data-key': 'careful-' + x.mode },
        h('span', { class: 'option-name' }, x.name, x.tag ? h('span', { class: 'tag', text: x.tag }) : null), h('span', { class: 'option-sub', text: x.sub }));
      b.addEventListener('click', () => { if (!on) pick(x, b); });
      return b;
    };
    const tick = h('input', { type: 'checkbox', id: 'term-full', 'data-key': 'careful-full', checked: full });
    tick.addEventListener('change', async () => {
      const want = tick.checked;
      tick.checked = !want;
      if (want && !(await confirmBox(`Give commands in "${w.name}" full rights?`, ['Commands here, also the ones a brain asks for, could then change files anywhere on this PC.', 'You still see and approve every command first.'], 'Yes, full rights here', false))) return;
      save({ workspaceId: w.id, fullRights: want }, tick, want ? `Saved: commands in ${w.name} run with full rights.` : `Saved: commands in ${w.name} run with reduced rights again.`);
    });
    const words = carefulWords(c.how);
    const d = h('details', { class: 'ws-careful', 'data-key': 'careful', open: carefulOpen },
      h('summary', {}, icon('lock', 16), h('span', { class: 'ws-careful-title', text: 'Safety' }),
        h('span', { class: 'ws-careful-now', text: isLifted('careful') && mode !== 'off' && c.can && !full && !blocked ? 'Commands a model on this PC runs can change the whole PC for now.' : !c.can ? 'Commands can change the whole PC, because this PC cannot limit them.' : (full || blocked) && mode !== 'off' ? 'Commands in this folder can change the whole PC.' : CAREFUL_SHORT[mode] })),
      h('div', { class: 'ws-careful-in' },
        !c.can && c.why ? h('p', { class: 'note warn', role: 'status' }, icon('warn', 17), h('span', { text: `${c.why} Until then, commands run with full rights.` })) : null,
        c.can && blocked ? h('p', { class: 'note warn', role: 'status' }, icon('warn', 17), h('span', { text: blocked.why })) : null,
        h('div', { class: 'options ws-careful-options', role: 'radiogroup', 'aria-label': 'How commands run' }, CAREFUL.map(opt)),
        c.can ? h('div', { class: 'ws-careful-words' }, words.map(t => h('p', { text: t }))) : null,
        mode !== 'off' ? h('label', { class: 'check-line', for: 'term-full' }, tick,
          h('span', {}, 'Give commands in this folder full rights',
            h('span', { class: 'check-sub', text: 'Only needed when a tool must save settings outside this folder, for example to sign in to a service.' }))) : null,
        // Nothing to lift where commands have full rights anyway.
        mode !== 'off' && c.can ? LIFTS.filter(x => x.id === 'careful' || c.how === 'windows-low').map(x => liftRow(x, draw)) : null));
    d.addEventListener('toggle', () => { carefulOpen = d.open; });
    return d;
  }

  function keep() {
    const c = body.querySelector('#term-command'); if (c) st.typed = c.value;
    const a = body.querySelector('#term-answer'); if (a) st.answer = a.value;
  }

  function draw() {
    drawHead();
    body.hidden = !st.open;
    if (!st.open) return;
    keep();
    const w = wsNow();
    const what = h('p', { class: 'ws-term-what', text: 'Here you can start a program in this folder by typing its command, and read what it prints. A command can change or delete files, so only run one you understand.' });
    if (st.error) { swap(body, what, h('p', { class: 'note bad', role: 'alert' }, icon('warn', 18), h('span', { text: st.error }))); outEl = null; return; }
    if (!st.over || !w) { swap(body, what, h('p', { class: 'working', text: 'Looking...' })); outEl = null; return; }
    if (!allowed()) {
      const go = w.write
        ? h('button', { type: 'button', class: 'btn primary', 'data-key': 'term-allow' }, icon('terminal', 17), h('span', { text: 'Allow commands in this workspace' }))
        : h('button', { type: 'button', class: 'btn', 'data-key': 'term-allow-changes' }, icon('pencil', 17), h('span', { text: 'Allow changes in this workspace first' }));
      go.addEventListener('click', async () => {
        if (!w.write) { allowChanges?.(go); return; }
        if (!(await confirmBox(`Allow commands in "${w.name}"?`, ['You, and a brain you say yes to, will be able to run programs in this folder. A program can do anything you can do on this PC.', 'You can stop allowing it here at any time.'], 'Yes, allow commands', false))) return;
        await act(go, async () => { st.over = await api('/api/terminal/allow', { method: 'POST', body: { workspaceId: w.id, allow: true } }); toast(`Commands are allowed in ${w.name}.`); draw(); });
      });
      swap(body, what,
        h('p', { class: 'ws-term-off' }, icon('lock', 17), h('span', { text: w.write ? ' Commands are not allowed in this workspace yet.' : ' Commands are not allowed here, because Atlas may only read this folder.' })),
        h('p', { class: 'hint detail-only', text: st.over.note || '' }),
        h('div', { class: 'row wrap' }, go));
      outEl = null;
      return;
    }
    const runs = mine();
    if (st.cur && !runs.find(r => r.id === st.cur) && !buf(st.cur).info) st.cur = '';
    if (!st.cur && runs[0]) { st.cur = runs[0].id; read(st.cur); }
    const cur = curInfo();
    const detailed = window.atlasLook?.view() === 'detailed';

    const input = h('input', { type: 'text', id: 'term-command', class: 'ws-term-input', value: st.typed, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', maxlength: 8000, 'aria-describedby': 'term-example', 'data-key': 'term-command' });
    const run = h('button', { type: 'submit', class: 'btn primary', 'data-key': 'term-run' }, icon('open', 16), h('span', { text: 'Run' }));
    const problem = h('p', { class: 'note bad ws-term-problem', role: 'alert', hidden: true });
    const form = h('form', { class: 'ws-term-form' }, h('label', { for: 'term-command', text: 'Command' }), h('div', { class: 'ws-term-line' }, input, run), h('span', { class: 'hint', id: 'term-example', text: /Windows/.test(navigator.userAgent) ? 'For example, dir shows what is in this folder.' : 'For example, ls shows what is in this folder.' }));
    // Up and Down bring back earlier commands, as in any terminal. What was being typed comes back at the end.
    input.addEventListener('input', () => { st.back = -1; });
    input.addEventListener('keydown', e => {
      const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (!step || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      const past = [...new Set(mine().map(r => r.command))], to = st.back + step;
      e.preventDefault();
      if (to < -1 || to >= past.length) return;
      if (st.back === -1) st.draft = input.value;
      st.back = to; input.value = to === -1 ? st.draft : past[to];
      input.setSelectionRange(input.value.length, input.value.length);
    });
    form.addEventListener('submit', e => {
      e.preventDefault();
      const command = input.value;
      if (!command.trim()) { problem.textContent = 'Type a command first.'; problem.hidden = false; input.focus(); return; }
      runNow(command, run, true);
    });
    // typed: from the box, which is then emptied. What is typed there stays when an earlier command is run again.
    const runNow = async (command, btn, typed) => {
      problem.hidden = true;
      await act(btn, async () => {
        try {
          const r = await api('/api/terminal/run', { method: 'POST', body: { workspaceId: w.id, command }, pinFor: `run the command ${command.trim().slice(0, 80)}` });
          if (typed) { st.typed = ''; st.back = -1; input.value = ''; } st.cur = r.id; buf(r.id).info = r;
          await load(); draw(); read(r.id).then(tick);
        } catch (err) {
          // What was typed stays in the box, and the reason is said beside it.
          problem.textContent = !err.cancelled ? err.message : typed ? 'The command was not run, because the PIN was not entered. It is still typed above.' : 'The command was not run, because the PIN was not entered.'; problem.hidden = false; input.focus();
        }
      });
    };

    // The same run keeps its element, and with it the place the person scrolled to.
    const keptAt = outEl && outOf === st.cur ? outEl.scrollTop : -1;
    if (keptAt < 0) {
      outEl = h('pre', { class: 'ws-term-out', role: 'log', 'aria-live': 'off', tabindex: 0, 'data-key': 'term-out', 'aria-label': 'What the command printed', onkeydown: selectAll });
      outFollow = follow(outEl, { words: 'New lines below' }); outOf = st.cur;
    }
    const answer = h('input', { type: 'text', id: 'term-answer', class: 'ws-term-input', value: st.answer, autocomplete: 'off', spellcheck: 'false', 'data-key': 'term-answer' });
    const sendBtn = h('button', { type: 'submit', class: 'btn', 'data-key': 'term-send' }, icon('send', 16), h('span', { text: 'Send answer' }));
    const stop = h('button', { type: 'button', class: 'btn danger-outline', 'data-key': 'term-stop' }, icon('stop', 16), h('span', { text: 'Stop it' }));
    stop.addEventListener('click', () => act(stop, async () => { try { await api(`/api/terminal/runs/${st.cur}/stop`, { method: 'POST' }); } catch (err) { toast(err.message, true); } await load(); await read(st.cur); draw(); }));
    const answerForm = h('form', { class: 'ws-term-answer' },
      h('label', { for: 'term-answer', text: 'If the program asks you something, type your answer here' }),
      h('div', { class: 'ws-term-line' }, answer, sendBtn, stop));
    answerForm.addEventListener('submit', async e => {
      e.preventDefault();
      await act(sendBtn, async () => {
        try { await api(`/api/terminal/runs/${st.cur}/input`, { method: 'POST', body: { text: answer.value + '\n' } }); const b = buf(st.cur); b.text += answer.value + '\n'; paintOutput(); st.answer = ''; answer.value = ''; setTimeout(() => read(st.cur), 250); }
        catch (err) { if (!err.cancelled) toast(err.message, true); }
        answer.focus();
      });
    });

    const earlier = runs.filter(r => r.id !== st.cur).slice(0, detailed ? 30 : 4);
    const list = earlier.length ? h('div', { class: 'ws-term-earlier' },
      h('h3', { text: 'Earlier commands' }),
      h('ul', {}, earlier.map(r => {
        const b = h('button', { type: 'button', class: 'ws-term-run', 'data-key': 'term-earlier' },
          h('span', { class: 'ws-term-cmd', text: r.command }),
          h('span', { class: 'ws-term-tags' }, h('span', { class: `pill ${TONE[r.state] || 'grey'}`, text: endWords(r) }),
            r.careful ? h('span', { class: 'tag plain ws-careful-tag', text: 'Reduced rights' }) : null),
          h('span', { class: 'ws-term-when', text: when(r.startedAt) }),
          r.note ? h('span', { class: 'ws-term-run-note', text: noteWords(r.note, r.how) }) : null);
        b.addEventListener('click', () => { keep(); st.cur = r.id; draw(); read(r.id).then(tick); });
        return h('li', {}, b);
      }))) : null;

    const off = h('button', { type: 'button', class: 'btn small ghost', 'data-key': 'term-disallow', text: 'Stop allowing commands here' });
    off.addEventListener('click', () => act(off, async () => { st.over = await api('/api/terminal/allow', { method: 'POST', body: { workspaceId: w.id, allow: false } }); toast(`Commands are no longer allowed in ${w.name}.`); draw(); }));

    swap(body, what, form, problem,
      cur ? h('div', { class: 'ws-term-now' },
        h('div', { class: 'ws-term-now-head' }, h('span', { class: 'ws-term-cmd', text: cur.command }), h('span', { class: 'ws-term-state pill grey', role: 'status' }),
          h('span', { class: 'tag plain ws-careful-tag', text: 'Reduced rights', hidden: !cur.careful })),
        h('p', { class: 'ws-term-note', role: 'status', hidden: !cur.note, text: noteWords(cur.note, cur.how) }),
        // Right where a brain's command met the reduced rights. For one the owner typed, the choice below decides.
        cur.careful && cur.note && st.over.careful?.mode !== 'all' && !isLifted('careful') ? liftButton('careful', 'Give full rights for a while...', draw) : null,
        outEl, failedPart(cur, runNow), h('div', { class: 'ws-term-live', hidden: true }, answerForm))
        : h('p', { class: 'empty', text: 'Nothing has been run here yet. Type a command above and press Run.' }),
      list,
      carefulPart(w),
      chromiumBlock(live, 'h3'),
      h('div', { class: 'ws-term-foot' }, h('span', { class: 'hint detail-only', text: st.over.note || '' }), off));
    if (!cur) outEl = null; else if (keptAt >= 0) outEl.scrollTop = keptAt;
    paintOutput();
    tick();
  }

  async function setOpen(open) {
    st.open = open;
    onOpen?.(open);
    draw();
    if (open) { await load(); draw(); if (st.cur) read(st.cur).then(tick); } else clearTimeout(st.timer);
  }
  head.addEventListener('click', () => setOpen(!st.open));

  // A command started or ended somewhere (here, or by a brain): look again, and read the rest of what it printed.
  live.on('terminal', async ev => {
    if (!st.open && !st.over) return;
    await load();
    if (ev?.id && (ev.id === st.cur || !st.cur)) { if (!st.cur && mine().find(r => r.id === ev.id)) st.cur = ev.id; await read(ev.id); }
    if (st.open) draw(); else drawHead();
  });
  window.addEventListener('atlas-look', () => { if (st.open) draw(); });
  // Reduced rights were lifted or put back, here or anywhere else.
  let seen = '';
  live.on('state', () => { const k = LIFTS.map(x => isLifted(x.id)?.until ?? (isLifted(x.id) ? 'on' : '')).join(); if (k !== seen) { seen = k; if (st.open) draw(); } });

  drawHead();
  return {
    el,
    /** The workspace on screen changed, or its look-only setting did. */
    async refresh() {
      const id = wsNow()?.id || '';
      if (id !== st.wsId) { st.wsId = id; st.cur = ''; st.typed = ''; st.back = -1; st.answer = ''; }
      if (st.open) { await load(); draw(); } else drawHead();
    },
    isOpen: () => st.open,
  };
}
