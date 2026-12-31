// "Second opinion" in Ask Atlas: a stronger model, mostly one on the internet, looks at finished work once more.
// Set up once for each project, then: see what would be sent, send it, read what was found, and have it repaired.
// The core packs, sends and checks (src/core/parts/online-review.ts). Nothing here sends anything by itself.
import { h, swap, api, act, modal, toast, plural } from './util.js';
import { icon } from './icons.js';
import { onlineMark } from './ws-team.js';

const WHEN = [
  { id: 'button', name: 'When I press the button', sub: 'Under finished work stands "Get a second opinion".' },
  { id: 'unsure', name: 'When Atlas is not sure', sub: 'After work that the checks on this PC could not confirm.' },
  { id: 'after', name: 'After every coding task', sub: 'The most careful, and it costs the most.' },
];
const SEND = [
  { id: 'ask', name: 'Show me first', sub: 'You see the files and the price, and press Send.' },
  { id: 'always', name: 'Send without asking', sub: 'Only in this project. If you have a PIN, it is needed for this.' },
];
const REPAIR = [
  { id: 'ask', name: 'I choose what is repaired', sub: 'You tick the faults and press Repair.' },
  { id: 'self', name: 'Atlas repairs what was found', sub: 'Once for each piece of work. You can undo it.' },
];
/** What the model wrote stays as it wrote it, in its own direction. */
const SAID = { translate: 'no', dir: 'auto' };
const WEIGHT = { breaks: ['Does not work', 'bad'], wrong: ['Wrong result', 'warn'], risk: ['Risky', 'warn'] };
const STAND = { open: 'Not chosen', repairing: 'Being repaired', made: 'Changed as suggested', changed: 'The code there was changed', same: 'The code there is as it was', unknown: 'Look at this one yourself' };

/** An amount in dollars, said so that it means something. */
export const money = n => (n < 0.01 ? 'less than $0.01' : `$${n.toFixed(2)}`);
/** What sending it costs, before it is sent. */
export function costWords(r) {
  if (!r.online) return 'It stays in your home and costs nothing.';
  return r.cost === undefined ? `Atlas does not know the price. It counts on your account at ${r.company}.` : `Costs about ${money(r.cost)} on your account at ${r.company}.`;
}
/** What becomes of one file. */
export function fileWords(f) {
  if (f.off === 'room') return 'Too long to go along';
  if (f.off === 'data') return 'Stays here, because it looks like data and not code';
  if (f.send === 'no') return 'Stays here';
  const part = f.send === 'changes' ? 'Only the changed places' : f.why === 'near' ? 'Not changed, but it belongs to it' : f.why === 'notes' ? 'What the project says about itself' : { made: 'New', deleted: 'Deleted', moved: 'Moved' }[f.change] || 'Changed';
  return f.hidden ? `${part}. ${plural(f.hidden, 'password or key', 'passwords or keys')} blacked out` : part;
}
/** The opinion in one line, and the sign for it. */
export function headWords(r) {
  const n = r.findings.length;
  if (n) return { sign: 'warn', tone: 'warn', text: `${r.model} found ${plural(n, 'fault')}` };
  if (r.opinion?.verdict === 'good') return { sign: 'check', tone: 'good', text: `${r.model} found nothing wrong` };
  return r.opinion?.verdict === 'problems' ? { sign: 'warn', tone: 'warn', text: `${r.model} thinks something is missing` } : { sign: 'info', tone: '', text: `${r.model} gave no clear answer` };
}
/** Which faults are ticked at first: those Atlas found in the files. */
export const firstTicks = r => r.findings.filter(f => f.placed).map(f => f.id);

/**
 * o: { live, redraw(id), here(): the workspace on screen, talk(id): its conversation, waitFor(id, jobId), answered(job), follow(jobId),
 *      jump(): to the end of the conversation, write(): may files be changed, model(): the model chosen under "Answered by", open(path, line) }
 */
export function secondDesk(o) {
  document.head.append(h('link', { rel: 'stylesheet', href: 'ws-second.css' }));
  const known = new Map(); // workspace -> { settings, choices, budget, spent }
  const all = new Map(); // answer -> the newest second opinion on it
  const ui = new Map(); // second opinion -> what the person is doing with it: { ticks, off, on, never }
  const url = (id, end = '') => `/api/second-look/of/${encodeURIComponent(id)}${end}`;
  const ws = id => `/api/second-look/${encodeURIComponent(id)}`;
  const uiOf = r => ui.get(r.id) || ui.set(r.id, {}).get(r.id);

  const turnOf = r => o.talk(r.workspaceId)?.turns.find(t => t.jobId === r.answer);
  function take(r) {
    const was = all.get(r.answer);
    if (r.gone) {
      if (was?.id === r.id) all.delete(r.answer);
    } else if (!was || was.id === r.id || was.createdAt <= r.createdAt) all.set(r.answer, r);
    if (r.repair) begin(r);
    o.redraw(r.workspaceId);
  }
  /** The repair is an ordinary answer, with a turn of its own in the conversation. Atlas may have begun it by itself. */
  function begin(r, model) {
    const talk = o.talk(r.workspaceId);
    const { jobId } = r.repair;
    // Only beside the work it belongs to: a conversation that was begun anew stays empty.
    if (!talk || !turnOf(r) || talk.turns.some(t => t.jobId === jobId)) return;
    const words = 'Repair what the second opinion found.';
    const turn = { question: words, sent: words, jobId, text: '', done: false, error: '', note: '', brain: model || turnOf(r).brain || 'Atlas', bodyKey: '', startWords: '' };
    talk.turns.push(turn);
    if (r.repair.state === 'running' && !talk.jobId) {
      o.waitFor(r.workspaceId, jobId);
      if (o.here() === r.workspaceId) o.follow(jobId);
    }
    void catchUp(r.workspaceId, turn);
  }
  async function catchUp(id, turn) {
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(turn.jobId)}`, { noPin: true });
      if (turn.done) return;
      if (job.result) return void o.answered(job);
      if ((job.text || '').length > turn.text.length) Object.assign(turn, { text: job.text, bodyKey: '' });
      if (job.plan) turn.plan = job.plan;
      o.redraw(id);
    } catch {
      /* its news still comes by itself */
    }
  }

  async function load(id) {
    if (!id) return;
    try {
      const { reviews, ...rest } = await api(ws(id), { noPin: true });
      known.set(id, rest);
      for (const r of reviews) all.set(r.answer, r);
      for (const r of reviews) if (r.repair) begin(r);
    } catch (e) {
      if (e.status === 404) known.delete(id);
    }
    o.redraw(id);
  }
  o.live.on('second-look', take);
  o.live.on('connection', up => {
    if (up && o.here()) void load(o.here());
  });

  // ---------- setting it up

  async function setup(id, name) {
    await load(id); // a model may have been added since
    const now = known.get(id);
    if (!now) return void toast('This cannot be chosen right now.', true);
    const s = { ...now.settings };
    const { choices } = now;
    let budget = String(now.budget);
    const saved = await modal(
      done => {
        const rest = h('div', { class: 'ws-second-rest' });
        const error = h('p', { class: 'note bad', role: 'alert', hidden: true });
        const pick = (title, key, list) => [
          h('h3', { id: `second-${key}`, text: title }),
          h(
            'div',
            { class: `options${list.length === 2 ? ' two' : ''}`, role: 'radiogroup', 'aria-labelledby': `second-${key}` },
            list.map(p =>
              h(
                'button',
                { type: 'button', class: `option${s[key] === p.id ? ' on' : ''}`, role: 'radio', 'aria-checked': String(s[key] === p.id), 'data-key': `second-${p.id}`, onclick: () => { s[key] = p.id; draw(p.id); } },
                h('span', { class: 'option-name', text: p.name }),
                h('span', { class: 'option-sub', text: p.sub }),
              ),
            ),
          ),
        ];
        const draw = focus => {
          const m = choices.find(c => c.id === s.brain);
          swap(
            rest,
            m
              ? [
                  m.online
                    ? h('p', { class: 'note warn' }, icon('upload', 17), h('span', { text: `Your request and the files that were changed are then sent over the internet to ${m.company || m.name}. Their own terms say what they do with it. Files that usually hold passwords never go along.` }))
                    : h('p', { class: 'note' }, icon('home', 17), h('span', { text: 'This model is not on the internet, so nothing leaves your home.' })),
                  pick('When?', 'when', WHEN),
                  m.online ? pick('Before anything is sent', 'send', SEND) : null,
                  m.online && s.when !== 'button' && s.send === 'always'
                    ? h(
                        'div',
                        { class: 'field' },
                        h('label', { for: 'second-budget', text: 'At most, in dollars a month' }),
                        h('input', { id: 'second-budget', type: 'number', min: 0, max: 10_000, step: 1, value: budget, 'data-key': 'second-budget', oninput: e => (budget = e.target.value) }),
                        h('span', { class: 'hint', text: `For all projects together, for what Atlas sends by itself. So far this month: $${now.spent.toFixed(2)}. Where a company tells no price, Atlas sends at most 30 a day.` }),
                      )
                    : null,
                  pick('Afterwards', 'repair', REPAIR),
                ]
              : null,
          );
          if (focus) rest.querySelector(`[data-key="second-${focus}"]`)?.focus();
        };
        const save = h('button', { type: 'button', class: 'btn primary', 'data-key': 'second-save', text: 'Save' });
        save.addEventListener('click', async () => {
          const body = Object.fromEntries(['brain', 'when', 'send', 'repair'].filter(k => s[k] !== now.settings[k]).map(k => [k, s[k]]));
          if (budget.trim() !== '' && Number(budget) !== now.budget) body.budget = Number(budget);
          if (!Object.keys(body).length) return done(null);
          save.disabled = true;
          done.busy(true);
          try {
            const { reviews: _, ...got } = await api(ws(id), { method: 'PUT', body, pinFor: 'send work out for a second opinion' });
            known.set(id, got);
            done(true);
          } catch (e) {
            done.busy(false, e.message);
            error.textContent = e.message;
            error.hidden = false;
            save.disabled = false;
          }
        });
        draw();
        queueMicrotask(() => rest.closest('dialog')?.classList.add('ws-second-box'));
        return [
          h('h2', { id: 'dialog-title', text: 'Second opinion' }),
          h('p', { text: `For the project "${name}". When work is finished, a stronger model looks at it once more and names what is wrong. The model on your PC then repairs it.` }),
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'second-brain', text: 'Who looks at it' }),
            h(
              'select',
              { id: 'second-brain', 'data-key': 'second-brain', onchange: e => { s.brain = e.target.value; draw(); } },
              h('option', { value: '', text: 'Nobody', selected: !s.brain }),
              choices.map(c => h('option', { value: c.id, selected: c.id === s.brain, text: c.online ? `${c.name} (online${c.company ? `, ${c.company}` : ''})` : c.name })),
            ),
          ),
          choices.some(c => c.online) ? null : h('p', { class: 'ws-no-online' }, 'There is no online model yet. ', h('a', { href: '#/brains', text: 'Add one on the Brains screen.' })),
          rest,
          error,
          h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), save),
        ];
      },
      { calm: true },
    );
    if (saved) toast('Saved.');
    o.redraw(id);
    if (document.activeElement === document.body) document.querySelector('[data-key="ws-second"]')?.focus({ preventScroll: true });
    return known.get(id)?.settings.brain;
  }

  // ---------- one second opinion

  async function start(t, btn) {
    const id = o.here();
    if (!known.get(id)?.settings.brain && !(await setup(id, btn.dataset.name))) return;
    await act(btn, async () => take(await api(ws(id), { method: 'POST', body: { answer: t.jobId, goal: t.question }, pinFor: 'get a second opinion' })));
  }
  const files = (r, btn) =>
    act(btn, async () => {
      const u = uiOf(r);
      take(await api(url(r.id, '/files'), { method: 'POST', body: { off: [...(u.off || [])], on: [...(u.on || [])], ...(u.never ? { never: [...u.never] } : {}) }, pinFor: 'choose what is sent' }));
    });
  async function send(r, btn) {
    await act(btn, async () => {
      try {
        take(await api(url(r.id, '/send'), { method: 'POST', body: { print: r.print }, pinFor: 'send work out for a second opinion' }));
      } catch (e) {
        await load(r.workspaceId); // the package may be a new one now
        throw e;
      }
    });
  }
  const stop = (r, btn) => act(btn, async () => { const now = await api(url(r.id, '/stop'), { method: 'POST' }); if (r.state === 'ready') take({ ...now, gone: true }); });
  async function repair(r, btn) {
    if (o.talk(r.workspaceId)?.jobId) return void toast('Wait for the answer to finish first.', true);
    const ticks = uiOf(r).ticks || firstTicks(r);
    await act(btn, async () => {
      const out = await api(url(r.id, '/repair'), { method: 'POST', body: { findings: ticks, brainId: o.model() }, pinFor: 'repair what was found' });
      begin(out.review, out.model);
      take(out.review);
      o.jump();
    });
  }
  /** Word for word what goes out. */
  async function words(r, btn) {
    let got;
    await act(btn, async () => (got = await api(url(r.id, '/text'), { noPin: true })));
    if (!got) return;
    await modal(
      done => {
        const box = h('div', { class: 'ws-second-words' }, h('h3', { text: 'What it is told to do' }), h('pre', { translate: 'no', tabindex: 0, text: got.order }), h('h3', { text: 'The work' }), h('pre', { translate: 'no', tabindex: 0, text: got.text }));
        queueMicrotask(() => box.closest('dialog')?.classList.add('ws-second-box'));
        return [h('h2', { id: 'dialog-title', text: r.state === 'ready' ? 'This is sent, word for word' : 'This was sent, word for word' }), box, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Close' }))];
      },
      { calm: true },
    );
  }

  const button = (cls, key, words2, fn, more = {}) => h('button', { type: 'button', class: `btn small ${cls}`, 'data-key': key, onclick: e => fn(e.currentTarget), ...more }, words2);
  const link = (key, text, fn) => h('button', { type: 'button', class: 'linkish', 'data-key': key, onclick: e => fn(e.currentTarget) }, text);
  const head = (sign, tone, text, r) => h('p', { class: `ws-second-head ${tone}` }, icon(sign, 17), h('strong', { text }), r?.online ? onlineMark(r.company, true) : null);

  function readyCard(r) {
    const u = uiOf(r);
    const go = r.files.filter(f => f.send !== 'no').length;
    const never = new Set(u.never || known.get(r.workspaceId)?.settings.never || []);
    const tick = (f, on) => {
      u.off ||= new Set(r.files.filter(x => x.off === 'you' && !never.has(x.path)).map(x => x.path));
      u.on ||= new Set();
      if (on) { u.off.delete(f.path); u.on.add(f.path); } else { u.off.add(f.path); u.on.delete(f.path); }
      return files(r);
    };
    const forever = (f, on) => {
      u.never = new Set(never);
      if (on) u.never.add(f.path); else { u.never.delete(f.path); u.off?.delete(f.path); }
      return files(r);
    };
    return [
      head('upload', '', `Ready to send to ${r.model}`, r),
      h('p', { class: 'ws-second-line', text: r.online ? `Nothing has been sent yet. Your request, these files and the names of the other files of code would go to ${r.company}. ${costWords(r)}` : costWords(r) }),
      r.note ? h('p', { class: 'note warn', text: r.note }) : null,
      h(
        'ul',
        { class: 'ws-second-files', 'aria-label': 'Files that go along' },
        r.files.map(f =>
          h(
            'li',
            {},
            h('label', { class: 'check-line' }, h('input', { type: 'checkbox', 'data-key': `second-file:${f.path}`, checked: f.send !== 'no', disabled: f.off === 'room', onchange: e => tick(f, e.target.checked) }), h('span', {}, h('span', { class: 'ws-second-path', translate: 'no', text: f.path }), h('span', { class: 'check-sub', text: fileWords(f) }))),
            f.off === 'you' ? link(`second-never:${f.path}`, never.has(f.path) ? 'Allow it again' : 'Never send this file', () => forever(f, !never.has(f.path))) : null,
          ),
        ),
        r.left.map(l => h('li', { class: 'ws-second-left' }, icon('lock', 15), h('span', {}, h('span', { class: 'ws-second-path', translate: 'no', text: l.path }), h('span', { class: 'check-sub', text: l.why })))),
      ),
      h('div', { class: 'row wrap' }, button('', 'second-send', r.online ? `Send to ${r.company || r.model}` : 'Start', b => send(r, b), { disabled: !go }), button('', 'second-words', 'Read what is sent', b => words(r, b)), button('ghost', 'second-stop', 'Do not send', b => stop(r, b))),
    ];
  }

  function findingRow(r, f) {
    const u = uiOf(r);
    const ticks = new Set(u.ticks || firstTicks(r));
    const [weight, tone] = WEIGHT[f.weight];
    const open = !r.repair && o.write();
    const body = [
      h('span', { class: 'ws-second-title', ...SAID, text: f.title }),
      h('span', { class: `ws-second-tag ${tone}`, text: weight }),
      f.state !== 'open' || r.repair ? h('span', { class: 'ws-second-tag', text: STAND[f.state] }) : null,
      !f.placed ? h('span', { class: 'check-sub', text: 'Atlas could not find this place in your files, so it may be a mistake of the reviewer.' }) : null,
    ];
    return h(
      'li',
      {},
      open
        ? h('label', { class: 'check-line' }, h('input', { type: 'checkbox', 'data-key': `second-tick:${f.id}`, checked: ticks.has(f.id), onchange: e => { if (e.target.checked) ticks.add(f.id); else ticks.delete(f.id); u.ticks = [...ticks]; o.redraw(r.workspaceId); } }), h('span', {}, body))
        : h('div', { class: 'ws-second-done' }, body),
      h(
        'details',
        { open: !!u[`open:${f.id}`], ontoggle: e => (u[`open:${f.id}`] = e.currentTarget.open) },
        h('summary', { 'data-key': `second-more:${f.id}` }, 'Where and why'),
        f.file ? h('p', {}, h('button', { type: 'button', class: 'linkish', 'data-key': `second-open:${f.id}`, translate: 'no', onclick: () => o.open(f.file, f.line), text: f.line ? `${f.file}:${f.line}` : f.file })) : null,
        f.why ? h('p', { class: 'ws-second-text', ...SAID, text: f.why }) : null,
        f.how ? h('p', { class: 'ws-second-text', ...SAID, text: f.how }) : null,
        f.exact ? f.edits.map(e => h('pre', { class: 'ws-second-edit', translate: 'no' }, e.old ? h('del', { text: e.old }) : null, e.new ? h('ins', { text: e.new }) : null)) : null,
      ),
    );
  }

  function doneCard(r) {
    const { sign, tone, text } = headWords(r);
    const { opinion } = r;
    const missing = opinion.wishes.filter(w => w.ok === false);
    const n = (uiOf(r).ticks || firstTicks(r)).length;
    const exact = r.findings.filter(f => f.exact).length;
    return [
      head(sign, tone, text, r),
      opinion.summary ? h('p', { class: 'ws-second-text', ...SAID, text: opinion.summary }) : null,
      opinion.cut ? h('p', { class: 'note warn', text: 'The answer ended in the middle, so there may be more.' }) : null,
      missing.length && !r.findings.length ? h('ul', { class: 'ws-second-missing' }, missing.map(w => h('li', { ...SAID, text: w.why ? `${w.what}: ${w.why}` : w.what }))) : null,
      r.findings.length ? h('ul', { class: 'ws-second-found', 'aria-label': 'What was found' }, r.findings.map(f => findingRow(r, f))) : null,
      opinion.missing.length ? h('p', { class: 'hint' }, 'To be sure, it would also need to see: ', h('span', { translate: 'no', text: opinion.missing.join(', ') })) : null,
      r.note ? h('p', { class: 'note warn', text: r.note }) : null,
      r.repair
        ? h('p', { class: 'hint', role: 'status', text: r.repair.state === 'running' ? 'The repair is under way below.' : r.repair.state === 'done' ? 'The repair has ended. See below how it stands.' : 'The repair ended early. See below how far it came.' })
        : r.findings.length && o.write()
          ? h('div', { class: 'row wrap' }, button('', 'second-repair', 'Repair the chosen faults', b => repair(r, b), { disabled: !n }), exact ? h('span', { class: 'hint', text: `Atlas makes ${plural(exact, 'change')} itself, word for word. Your model checks them and does the rest.` }) : null)
          : null,
      h('p', { class: 'hint' }, r.online && r.cost !== undefined ? `It cost ${money(r.cost)}. ` : '', 'This is the opinion of a model, not a proof. ', link('second-words', 'What was sent', b => words(r, b))),
    ];
  }

  function card(r, t) {
    if (r.state === 'ready') return readyCard(r);
    if (r.state === 'sending') return [head('clock', '', `${r.model} is looking at the work`, r), h('p', { class: 'ws-second-line', role: 'status', text: 'This can take a few minutes. You can go on working.' }), h('div', { class: 'row' }, button('', 'second-stop', 'Stop', b => stop(r, b)))];
    if (r.state === 'done') return doneCard(r);
    return [head('info', r.state === 'failed' ? 'warn' : '', r.state === 'failed' ? `${r.model} gave no second opinion` : 'The second opinion was stopped', r), r.note ? h('p', { class: 'ws-second-text', text: r.note }) : null, h('div', { class: 'row' }, button('', 'second-start', 'Try again', b => start(t, b)))];
  }

  return {
    load,
    /** Beside "Who does what". */
    line: (id, name) =>
      known.has(id) ? h('button', { type: 'button', class: 'linkish ws-team-link', 'data-key': 'ws-second', onclick: () => setup(id, name), text: 'Second opinion' }) : null,
    /** Under a finished answer: the button, or how its second opinion stands. can: it changed something that is still there. Says true when there is something new to read. */
    draw(t, can, name) {
      const id = o.here();
      const fresh = !t.secondEl;
      t.secondEl ||= h('div', { class: 'ws-second-slot' });
      const r = t.done && known.has(id) ? all.get(t.jobId) : null;
      const key = r ? JSON.stringify([r, uiOf(r).ticks, o.write(), known.get(id).settings.never]) : t.done && can && known.has(id) ? 'button' : '';
      if (t.secondKey === key) return false;
      t.secondKey = key;
      const news = !fresh && !!r && r.state !== 'sending' && r.id + r.state !== t.secondSeen;
      t.secondSeen = r ? r.id + r.state : '';
      const at = t.secondEl.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      const again = [...all.values()].some(x => x.repair?.jobId === t.jobId);
      swap(
        t.secondEl,
        r
          ? h('section', { class: 'ws-second', 'aria-label': 'Second opinion' }, card(r, t))
          : key
            ? button('', 'second-start', again ? 'Have it looked at again' : 'Get a second opinion', b => start(t, b), { 'data-name': name, title: 'A stronger model looks at this work once more. You see what is sent first.' })
            : null,
      );
      if (at) [...t.secondEl.querySelectorAll('[data-key]')].find(b => b.dataset.key === at && !b.disabled)?.focus({ preventScroll: true });
      return news;
    },
  };
}
