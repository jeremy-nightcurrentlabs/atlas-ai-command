// "Second opinion" in Ask Atlas: a stronger model, mostly one on the internet, looks at finished work once more.
// Set up once for each project, then: see what would be sent, send it, read what was found, and have it repaired.
// Here too: the primary and the backup model for coding in every project. The backup is a second opinion by a model of this PC that
// repairs what it finds itself, wherever a project has no reviewer of its own.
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
const BACKUP_WHEN = [
  { id: 'unsure', name: 'When the work is not confirmed', sub: 'A check failed, the work ended early, or nobody could check it. Finished and checked work does not wait for the checker.' },
  { id: 'after', name: 'After every coding task', sub: 'The most careful, and the slowest.' },
  { id: 'button', name: 'When I press the button', sub: 'Under finished work stands "Let the checker look at it".' },
];
const TIPS = [
  'Main model: the best model for code that fits on your graphics card. Speed counts most here.',
  'Checker: the strongest model for code that your PC can run at all. It may be slow.',
  'Take two different families, for example Qwen and Mistral. Two sizes of the same model tend to miss the same things.',
  'Both need to be able to use tools. If a model is called too big for this computer, choose a smaller one.',
  'With one small graphics card, keep "When the work is not confirmed". Then easy work stays quick.',
  'Projects with tests gain the most: Atlas sees when something is wrong, and tells the checker what failed.',
];
const BACKUP_REPAIR = [
  { id: 'self', name: 'The checker repairs what it finds', sub: 'Once for each piece of work. You can undo it.' },
  { id: 'ask', name: 'I choose what is repaired', sub: 'You tick the faults, and the checker repairs those.' },
];
/** How the two models share the graphics card. Empty when Atlas cannot tell. */
export function pairWords(a, b, roomMb) {
  if (!b) return '';
  if (!a?.needMb || !b.needMb || !roomMb) return 'Where both do not fit at the same time, Atlas unloads one before it loads the other.';
  return a.needMb + b.needMb <= roomMb
    ? 'Both fit on your graphics card at the same time, so the checker can begin at once.'
    : 'Both do not fit on your graphics card at the same time. Atlas unloads one before it loads the other, and loading a large model can take some minutes.';
}
/** What the button under finished work says. */
export const askWords = (backup, again) => (backup ? 'Let the checker look at it' : again ? 'Have it looked at again' : 'Get a second opinion');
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
 *      jump(): to the end of the conversation, write(): may files be changed, model(): the model chosen under "Answered by", primary(id, first): the primary model is this one; first: as Atlas was opened, open(path, line) }
 */
export function secondDesk(o) {
  document.head.append(h('link', { rel: 'stylesheet', href: 'ws-second.css' }));
  const known = new Map(); // workspace -> { settings, choices, budget, spent }
  const all = new Map(); // answer -> the newest second opinion on it
  const ui = new Map(); // second opinion -> what the person is doing with it: { ticks, off, on, never }
  let pairs; // the better pair Atlas proposes. undefined: not asked yet, null: there is none
  let here = ''; // the name of the workspace on screen
  const url = (id, end = '') => `/api/second-look/of/${encodeURIComponent(id)}${end}`;
  const ws = id => `/api/second-look/${encodeURIComponent(id)}`;
  const uiOf = r => ui.get(r.id) || ui.set(r.id, {}).get(r.id);

  const turnOf = r => o.talk(r.workspaceId)?.turns.find(t => t.jobId === r.answer);
  function take(r) {
    const was = all.get(r.answer);
    if (r.gone) {
      if (was?.id === r.id) all.delete(r.answer);
    } else if (!was || was.id === r.id || was.createdAt <= r.createdAt) all.set(r.answer, r);
    if (r.repair) begin(r, r.backup ? r.model : '');
    o.redraw(r.workspaceId);
  }
  /** The repair is an ordinary answer, with a turn of its own in the conversation. Atlas may have begun it by itself. */
  function begin(r, model) {
    const talk = o.talk(r.workspaceId);
    const { jobId } = r.repair;
    // Only beside the work it belongs to: a conversation that was begun anew stays empty.
    if (!talk || !turnOf(r) || talk.turns.some(t => t.jobId === jobId)) return;
    const words = r.backup ? 'Repair what the checker found.' : 'Repair what the second opinion found.';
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
    pairs = undefined;
    try {
      const { reviews, ...rest } = await api(ws(id), { noPin: true });
      known.set(id, rest);
      o.primary(rest.coding?.primary || '', true);
      for (const r of reviews) all.set(r.answer, r);
      for (const r of reviews) if (r.repair) begin(r, r.backup ? r.model : '');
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

  /** The backup model, where it is the one that looks at the work of this project. */
  const backupOf = id => {
    const k = known.get(id);
    return k?.choices.find(c => c.id === k.coding?.backup);
  };
  /** Who looks at the work of this project. Empty: nobody. */
  const reviewer = id => {
    const own = known.get(id)?.settings.brain;
    return own === 'none' ? '' : own || backupOf(id)?.id || '';
  };
  /** Would the model chosen in Ask Atlas look at its own work? Two entries of one model count as one. */
  const alone = id => {
    const list = known.get(id)?.choices || [];
    const twin = x => list.find(c => c.id === x)?.twin;
    const by = reviewer(id);
    return !!by && !!twin(by) && twin(by) === twin(o.model());
  };
  async function askPair(id) {
    pairs = null;
    try {
      pairs = (await api('/api/coding-models', { noPin: true })).suggest;
    } catch {
      return; // the words stay, without the button
    }
    o.redraw(id);
  }
  const takePair = (id, { primary, backup }, btn) =>
    act(btn, async () => {
      await api('/api/coding-models', { method: 'PUT', body: { primary: primary.id, backup: backup.id }, pinFor: 'choose the models for coding' });
      toast('Saved.');
      await load(id);
      o.primary(primary.id);
      o.redraw(id);
    });
  /** Under the choice of the model: nobody else looks at its work, and the way out of that. */
  function aloneNote(id) {
    const own = !byBackup(id);
    if (!own && pairs === undefined) void askPair(id);
    return h(
      'div',
      { class: 'note warn ws-pair-alone', role: 'status' },
      icon('warn', 17),
      h(
        'div',
        {},
        h('p', { text: own ? 'This model also gives the second opinion in this project, so nobody else checks its work.' : 'This model is also your checker, so nobody else checks its work.' }),
        own
          ? link('pair-own', 'Choose another model', () => setup(id, here))
          : pairs
            ? button('', 'pair-take', `Use ${pairs.primary.name}, checked by ${pairs.backup.name}`, b => takePair(id, pairs, b))
            : pairs === null
              ? h('p', {}, 'Atlas sees no better pair among the models on this PC. ', h('a', { href: '#/models', text: 'Download one on the Models screen.' }))
              : null,
      ),
    );
  }
  const byBackup = id => !known.get(id)?.settings.brain && !!backupOf(id);
  /** One choice out of a few. s[key] is what is chosen, draw(id) shows it anew with the keyboard on it. */
  const options = (s, title, key, list, draw) => [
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

  async function setup(id, name) {
    await load(id); // a model may have been added since
    const now = known.get(id);
    if (!now) return void toast('This cannot be chosen right now.', true);
    const s = { ...now.settings };
    const { choices } = now;
    const backup = backupOf(id);
    let budget = String(now.budget);
    const saved = await modal(
      done => {
        const rest = h('div', { class: 'ws-second-rest' });
        const error = h('p', { class: 'note bad', role: 'alert', hidden: true });
        const pick = (title, key, list) => options(s, title, key, list, draw);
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
          h('p', { text: `Only for the project "${name}", in place of your checker. When work is finished, the model you choose here looks at it once more and names what is wrong. The model that did the work then repairs it.` }),
          h(
            'div',
            { class: 'field' },
            h('label', { for: 'second-brain', text: 'Who looks at it' }),
            h(
              'select',
              { id: 'second-brain', 'data-key': 'second-brain', onchange: e => { s.brain = e.target.value; draw(); } },
              h('option', { value: '', text: backup ? `Your checker: ${backup.name}` : 'Nobody', selected: !s.brain }),
              backup ? h('option', { value: 'none', text: 'Nobody in this project', selected: s.brain === 'none' }) : null,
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
    return reviewer(id);
  }

  // ---------- the primary and the backup model, for all projects

  async function pair(id, name) {
    let got;
    try {
      got = await api('/api/coding-models', { noPin: true });
    } catch (e) {
      return void toast(e.message, true);
    }
    const was = got.models;
    const s = { ...was };
    const next = await modal(
      done => {
        const rest = h('div', { class: 'ws-second-rest' });
        const error = h('p', { class: 'note bad', role: 'alert', hidden: true });
        const of = key => got.choices.find(c => c.id === s[key]);
        const fit = key => {
          const c = of(key);
          return c?.fitWords ? h('p', { class: `note${c.fit === 'no' ? ' warn' : ''}` }, icon(c.fit === 'no' ? 'warn' : 'info', 17), h('span', {}, h('strong', { translate: 'no', text: `${c.name}: ` }), h('span', { text: c.fitWords }))) : null;
        };
        const draw = focus => {
          const b = of('backup');
          const own = known.get(id)?.settings.brain;
          swap(rest, [
            fit('primary'),
            fit('backup'),
            b ? h('p', { class: 'hint', text: pairWords(of('primary'), b, got.roomMb) }) : null,
            b ? options(s, 'When does the checker work?', 'when', BACKUP_WHEN, draw) : null,
            b ? options(s, 'What does it do?', 'repair', BACKUP_REPAIR, draw) : null,
            b && own ? h('p', { class: 'note' }, icon('info', 17), h('span', { text: 'This project has a choice of its own under "Second opinion", so the checker does not work here.' })) : null,
          ]);
          if (focus) rest.querySelector(`[data-key="second-${focus}"]`)?.focus();
        };
        const select = (key, title, sub, none, list) =>
          h(
            'div',
            { class: 'field' },
            h('label', { for: `pair-${key}`, text: title }),
            h(
              'select',
              { id: `pair-${key}`, 'data-key': `pair-${key}`, 'aria-describedby': `pair-${key}-sub`, onchange: e => { s[key] = e.target.value; draw(); } },
              h('option', { value: '', text: none, selected: !s[key] }),
              list.map(c => h('option', { value: c.id, selected: c.id === s[key], text: c.online ? `${c.name} (online${c.company ? `, ${c.company}` : ''})` : c.name })),
            ),
            h('span', { class: 'hint', id: `pair-${key}-sub`, text: sub }),
          );
        const save = h('button', { type: 'button', class: 'btn primary', 'data-key': 'pair-save', text: 'Save' });
        save.addEventListener('click', async () => {
          const body = Object.fromEntries(['primary', 'backup', 'when', 'repair'].filter(k => s[k] !== was[k]).map(k => [k, s[k]]));
          if (was.missing && !s.backup) body.backup = '';
          if (!Object.keys(body).length) return done('same');
          save.disabled = true;
          done.busy(true);
          try {
            await api('/api/coding-models', { method: 'PUT', body, pinFor: 'choose the models for coding' });
            done('saved');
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
          h('h2', { id: 'dialog-title', text: 'Main model and checker' }),
          h('p', { text: 'For coding in all your projects. The main model does the work. The checker is a second model that looks at it and repairs what is wrong.' }),
          was.missing ? h('p', { class: 'note warn', text: 'The model that checks the work is not there any more. Choose another one.' }) : null,
          select('primary', 'Main model', 'A fast one that fits well on your graphics card. It does most of the work.', 'The one chosen under "Ask Atlas"', got.choices),
          select('backup', 'Checker', 'A stronger one. It may be slower, because it only works when it is needed.', 'Nobody', got.choices.filter(c => !c.online)),
          got.choices.length < 2 ? h('p', { class: 'ws-no-online' }, 'For a checker you need a second model. ', h('a', { href: '#/models', text: 'Download one on the Models screen.' })) : null,
          rest,
          h(
            'details',
            { class: 'ws-second-tips' },
            h('summary', { 'data-key': 'pair-tips', text: 'How do I choose two models?' }),
            h('ul', {}, TIPS.map(text => h('li', { text }))),
          ),
          h('p', { class: 'hint' }, 'The checker is never a model on the internet. To have such a model look at this project: ', h('button', { type: 'button', class: 'linkish', 'data-key': 'ws-second-own', onclick: () => done('own') }, 'Second opinion')),
          error,
          h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), save),
        ];
      },
      { calm: true },
    );
    if (next === 'own') return setup(id, name);
    if (next === 'saved') {
      toast('Saved.');
      await load(id);
      if (s.primary !== was.primary && s.primary) o.primary(s.primary);
    }
    o.redraw(id);
    if (document.activeElement === document.body) document.querySelector('[data-key="ws-second"]')?.focus({ preventScroll: true });
    return reviewer(id);
  }

  // ---------- one second opinion

  async function start(t, btn) {
    const id = o.here();
    if (!reviewer(id) && !(await pair(id, btn.dataset.name))) return;
    await act(btn, async () => {
      const r = await api(ws(id), { method: 'POST', body: { answer: t.jobId, goal: t.question }, pinFor: 'get a second opinion' });
      take(r);
      // Nothing leaves this PC with the backup, so there is nothing to look at first.
      if (r.backup && !r.online) take(await api(url(r.id, '/send'), { method: 'POST', body: { print: r.print }, pinFor: 'get a second opinion' }));
    });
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
      const out = await api(url(r.id, '/repair'), { method: 'POST', body: { findings: ticks, ...(r.backup ? {} : { brainId: o.model() }) }, pinFor: 'repair what was found' });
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
        return [h('h2', { id: 'dialog-title', text: r.backup ? 'What it was given' : r.state === 'ready' ? 'This is sent, word for word' : 'This was sent, word for word' }), box, h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Close' }))];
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
    const failed = r.backup && r.broken.length;
    return [
      head(sign, tone, text, r),
      opinion.summary ? h('p', { class: 'ws-second-text', ...SAID, text: opinion.summary }) : null,
      opinion.cut ? h('p', { class: 'note warn', text: 'The answer ended in the middle, so there may be more.' }) : null,
      missing.length && !r.findings.length ? h('ul', { class: 'ws-second-missing' }, missing.map(w => h('li', { ...SAID, text: w.why ? `${w.what}: ${w.why}` : w.what }))) : null,
      r.findings.length ? h('ul', { class: 'ws-second-found', 'aria-label': 'What was found' }, r.findings.map(f => findingRow(r, f))) : null,
      failed ? h('div', {}, h('p', { class: 'ws-second-line', text: 'What Atlas saw after the work, which the checker repairs too:' }), h('ul', { class: 'ws-second-missing' }, r.broken.map(text => h('li', { text })))) : null,
      opinion.missing.length ? h('p', { class: 'hint' }, 'To be sure, it would also need to see: ', h('span', { translate: 'no', text: opinion.missing.join(', ') })) : null,
      r.note ? h('p', { class: 'note warn', text: r.note }) : null,
      r.repair
        ? h('p', { class: 'hint', role: 'status', text: r.repair.state === 'running' ? 'The repair is under way below.' : r.repair.state === 'done' ? 'The repair has ended. See below how it stands.' : 'The repair ended early. See below how far it came.' })
        : (r.findings.length || failed) && o.write()
          ? h('div', { class: 'row wrap' }, button('', 'second-repair', r.backup ? 'Let the checker repair it' : 'Repair the chosen faults', b => repair(r, b), { disabled: !n && !failed }), exact ? h('span', { class: 'hint', text: `Atlas makes ${plural(exact, 'change')} itself, word for word. ${r.backup ? 'The checker' : 'Your model'} checks them and does the rest.` }) : null)
          : null,
      h('p', { class: 'hint' }, r.online && r.cost !== undefined ? `It cost ${money(r.cost)}. ` : '', 'This is the opinion of a model, not a proof. ', link('second-words', r.backup ? 'What it was given' : 'What was sent', b => words(r, b))),
    ];
  }

  function card(r, t) {
    if (r.state === 'ready') return readyCard(r);
    if (r.state === 'sending') return [head('clock', '', `${r.model} is looking at the work`, r), h('p', { class: 'ws-second-line', role: 'status', text: r.backup ? 'The checker is loaded first, then it reads the work. This can take some minutes.' : 'This can take a few minutes. You can go on working.' }), h('div', { class: 'row' }, button('', 'second-stop', 'Stop', b => stop(r, b)))];
    if (r.state === 'done') return doneCard(r);
    if (r.state === 'skipped') return [head('info', '', 'Not checked by another model', r), h('p', { class: 'ws-second-line', text: r.note }), h('div', { class: 'row wrap' }, button('', 'second-other', 'Choose another model', () => (r.backup ? pair : setup)(r.workspaceId, here)), button('ghost', 'second-start', known.get(r.workspaceId)?.choices.find(c => c.id === reviewer(r.workspaceId))?.name === r.model ? 'Let it look anyway' : askWords(byBackup(r.workspaceId), false), b => start(t, b)))];
    return [head('info', r.state === 'failed' ? 'warn' : '', r.state === 'failed' ? `${r.model} gave no second opinion` : 'The second opinion was stopped', r), r.note ? h('p', { class: 'ws-second-text', text: r.note }) : null, h('div', { class: 'row' }, button('', 'second-start', 'Try again', b => start(t, b)))];
  }

  return {
    load,
    setup,
    pair,
    /** For the tips: who looks at the work of this project, and how many models there are for it. */
    looks(id) {
      const k = known.get(id);
      return { backup: byBackup(id), second: !!reviewer(id) && !byBackup(id), own: k?.choices.filter(c => !c.online).length ?? 0, online: !!k?.choices.some(c => c.online) };
    },
    /** Beside "Which model does what". */
    line(id, name) {
      here = name;
      return known.has(id) ? h('button', { type: 'button', class: 'linkish ws-team-link', 'data-key': 'ws-second', onclick: () => pair(id, name), text: 'Main model and checker' }) : null;
    },
    /** Under it: who the two are, or that the backup is gone. */
    who(id) {
      const k = known.get(id);
      if (k?.coding?.missing) return h('p', { class: 'ws-no-online', text: 'The model that checks the work is not there any more. Choose another one.' });
      if (alone(id)) return aloneNote(id);
      const b = byBackup(id) ? backupOf(id) : null;
      return b ? h('span', { class: 'ws-team-who', title: 'The checker is a second model that looks at finished work and repairs what is wrong.' }, 'Checked by ', h('span', { translate: 'no', text: b.name })) : null;
    },
    /** Under a finished answer: the button, or how its second opinion stands. can: it changed something that is still there. Says true when there is something new to read. */
    draw(t, can, name) {
      const id = o.here();
      const fresh = !t.secondEl;
      t.secondEl ||= h('div', { class: 'ws-second-slot' });
      const r = t.done && known.has(id) ? all.get(t.jobId) : null;
      const key = r ? JSON.stringify([r, r.state === 'skipped' && reviewer(id), uiOf(r).ticks, o.write(), known.get(id).settings.never]) : t.done && can && known.has(id) ? `button${byBackup(id)}` : '';
      if (t.secondKey === key) return false;
      t.secondKey = key;
      const news = !fresh && !!r && !['sending', 'skipped'].includes(r.state) && r.id + r.state !== t.secondSeen;
      t.secondSeen = r ? r.id + r.state : '';
      const at = t.secondEl.contains(document.activeElement) ? document.activeElement.dataset.key : '';
      const again = [...all.values()].some(x => x.repair?.jobId === t.jobId);
      swap(
        t.secondEl,
        r
          ? h('section', { class: 'ws-second', 'aria-label': 'Second opinion' }, card(r, t))
          : key
            ? button('', 'second-start', askWords(byBackup(id), again), b => start(t, b), { 'data-name': name, title: byBackup(id) ? 'The checker looks at this work once more. Nothing leaves your home.' : 'A stronger model looks at this work once more. You see what is sent first.' })
            : null,
      );
      if (at) [...t.secondEl.querySelectorAll('[data-key]')].find(b => b.dataset.key === at && !b.disabled)?.focus({ preventScroll: true });
      return news;
    },
  };
}
