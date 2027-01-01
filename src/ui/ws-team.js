// "Which model does what" in Ask Atlas: which model plans, builds, checks and helps with hard questions in this project, and
// whether an online model may be used for it. The core keeps the choices for each workspace (src/core/parts/team.ts) and asks
// before anything goes out. A core without them answers 404, and then nothing of this is shown.
import { h, swap, api, modal, toast } from './util.js';
import { icon } from './icons.js';

/** The parts, in the order of the work. own: what the empty choice means. */
export const PARTS = [
  { id: 'plan', name: 'Planning', sub: 'Reads the project and writes the plan', own: 'The model you ask' },
  { id: 'build', name: 'Building', sub: 'Changes the files', own: 'The model you ask' },
  { id: 'check', name: 'Checking', sub: 'Looks at the work with fresh eyes', own: 'Atlas chooses' },
  { id: 'expert', name: 'Hard questions', sub: 'A stronger model the others may ask', own: 'Nobody' },
];
const PERMIT = [
  { id: 'ask', name: 'Ask me each time', sub: 'Atlas asks before code goes out. One yes counts until that work is finished.' },
  { id: 'always', name: 'Always in this project', sub: 'Atlas does not ask again. If you have a PIN, it is needed for this.' },
  { id: 'never', name: 'Not in this project', sub: 'No part goes to an online model by itself. If you choose one in the box yourself, it is still used.' },
];

/** The mark on whatever runs on the internet, with the company behind it. short: the company is only said when one points at it. */
export function onlineMark(company, short = false) {
  return h(
    'span',
    { class: 'ws-online', title: `This part goes over the internet${company ? ` to ${company}` : ''}` },
    icon('upload', 13),
    h('span', { text: company && !short ? `online, ${company}` : 'online' }),
  );
}

const andList = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
/** The online models among the choices made, each once. */
export function onlineIn(team, choices) {
  const ids = new Set(PARTS.map(p => team[p.id]).filter(Boolean));
  return choices.filter(c => c.online && ids.has(c.id));
}
/** What a choice of online models means, in plain words. Empty when everything stays on this PC. */
export function sentWords(team, choices) {
  const list = onlineIn(team, choices);
  if (!list.length || team.online === 'never') return '';
  const to = [...new Set(list.map(c => c.company || c.name))];
  return `Code from this project is then sent over the internet to ${andList(to)}. Their own terms say what they do with it.`;
}
/** The parts that were given to a model by name: "Planning: Claude Opus". */
export function teamWords(team, choices) {
  return PARTS.map(p => ({ part: p.name, model: choices.find(c => c.id === team[p.id]) })).filter(x => x.model);
}

const KEEPS = { plan: '', build: '', check: '', expert: '', online: 'ask' };

/** o: { redraw(id) }. Keeps what the core said for each workspace. */
export function teamDesk(o) {
  const known = new Map();
  const url = id => `/api/team/${encodeURIComponent(id)}`;
  const keep = (id, out) => {
    const was = known.get(id);
    known.set(id, { team: { ...KEEPS, ...(out?.team || out) }, choices: out?.choices || was?.choices || [] });
  };

  async function load(id) {
    try {
      keep(id, await api(url(id), { noPin: true }));
    } catch (e) {
      if (e.status === 404) known.delete(id);
    }
    o.redraw(id);
  }

  async function open(id, name) {
    await load(id); // a model may have been added since
    const now = known.get(id);
    if (!now) return toast('This cannot be chosen right now.', true);
    const { choices } = now;
    const team = { ...now.team };
    const saved = await modal(
      done => {
        const permit = h('div', { class: 'ws-team-permit' });
        const error = h('p', { class: 'note bad', role: 'alert', hidden: true });
        const draw = () => {
          const online = onlineIn(team, choices);
          const words = sentWords(team, choices);
          swap(
            permit,
            online.length
              ? [
                  h('h3', { id: 'team-permit', text: `May Atlas use ${andList(online.map(c => c.name))}?` }),
                  h(
                    'div',
                    { class: 'options', role: 'radiogroup', 'aria-labelledby': 'team-permit' },
                    PERMIT.map(p =>
                      h(
                        'button',
                        {
                          type: 'button',
                          class: `option${team.online === p.id ? ' on' : ''}`,
                          role: 'radio',
                          'aria-checked': String(team.online === p.id),
                          'data-key': `team-${p.id}`,
                          onclick: () => {
                            team.online = p.id;
                            draw();
                          },
                        },
                        h('span', { class: 'option-name', text: p.name }),
                      ),
                    ),
                  ),
                  h(
                    'div',
                    { role: 'status' },
                    h('p', { text: PERMIT.find(p => p.id === team.online)?.sub || '' }),
                    words ? h('p', { class: 'note warn' }, icon('upload', 17), h('span', { text: words })) : null,
                  ),
                ]
              : null,
          );
        };
        const save = h('button', { type: 'button', class: 'btn primary', 'data-key': 'team-save', text: 'Save' });
        save.addEventListener('click', async () => {
          const body = Object.fromEntries(Object.entries(team).filter(([k, v]) => k in KEEPS && v !== now.team[k]));
          if (!Object.keys(body).length) return done(null);
          save.disabled = true;
          done.busy(true);
          try {
            keep(id, await api(url(id), { method: 'PUT', body, pinFor: 'let online models work in this project' }));
            done(true);
          } catch (e) {
            done.busy(false, e.message);
            error.textContent = e.message;
            error.hidden = false;
            save.disabled = false;
          }
        });
        draw();
        queueMicrotask(() => permit.closest('dialog')?.classList.add('ws-team-box'));
        return [
          h('h2', { id: 'dialog-title', text: 'Which model does what' }),
          h('p', { text: `For the project "${name}". One model can do everything, so leave a part as it is when you are not sure.` }),
          h(
            'div',
            { class: 'ws-team-parts' },
            PARTS.map(p =>
              h(
                'div',
                { class: 'ws-team-part' },
                h(
                  'label',
                  { for: `team-${p.id}` },
                  h('strong', { text: p.name }),
                  h('span', { class: 'ws-team-sub', text: p.sub }),
                ),
                h(
                  'select',
                  {
                    id: `team-${p.id}`,
                    'data-key': `team-part-${p.id}`,
                    onchange: e => {
                      team[p.id] = e.target.value;
                      draw();
                    },
                  },
                  h('option', { value: '', text: p.own, selected: !choices.some(c => c.id === team[p.id]) }),
                  choices.map(c =>
                    h('option', {
                      value: c.id,
                      selected: c.id === team[p.id],
                      text: c.online ? `${c.name} (online${c.company ? `, ${c.company}` : ''})` : c.name,
                    }),
                  ),
                ),
              ),
            ),
          ),
          permit,
          choices.some(c => c.online) ? null : noOnline(),
          error,
          h('div', { class: 'row end' }, h('button', { type: 'button', class: 'btn', onclick: () => done(null), text: 'Cancel' }), save),
        ];
      },
      { calm: true },
    );
    if (saved) toast('Saved.');
    o.redraw(id);
    // The button that opened this was drawn anew, so the keyboard goes to the new one.
    if (document.activeElement === document.body) document.querySelector('[data-key="ws-team"]')?.focus({ preventScroll: true });
  }

  return {
    load,
    open,
    known: id => known.has(id),
    /** Is there an online model to choose? Undefined while this is not known. */
    online: id => (known.has(id) ? known.get(id).choices.some(c => c.online) : undefined),
    company: name => [...known.values()].flatMap(k => k.choices).find(c => c.name === name || c.id === name)?.company || '',
    /** Beside the chosen model the way to change who does what, and under it one quiet line that says who was given a part. */
    line(id, name) {
      const now = known.get(id);
      if (!now) return null;
      // Only what may leave this PC is always in sight: one line for each online model. The rest is behind the button.
      const given = Map.groupBy(now.team.online === 'never' ? [] : teamWords(now.team, now.choices).filter(x => x.model.online), x => x.model);
      return [
        h('button', {
          type: 'button',
          class: 'linkish ws-team-link',
          'data-key': 'ws-team',
          onclick: () => open(id, name),
          text: 'Which model does what',
        }),
        given.size
          ? h(
              'div',
              { class: 'ws-team-line' },
              [...given].map(([model, parts]) =>
                h(
                  'span',
                  { class: 'ws-team-who' },
                  `${andList(parts.map((x, i) => (i ? x.part.toLowerCase() : x.part)))}: `,
                  h('span', { translate: 'no', text: model.name }),
                  onlineMark(model.company, true),
                ),
              ),
            )
          : null,
      ];
    },
  };
}

/** There is no online model yet: one quiet line, never more. */
export const noOnline = () =>
  h('p', { class: 'ws-no-online' }, 'Want a stronger model for the hard parts? ', h('a', { href: '#/brains', text: 'Add an online model on the Brains screen.' }));
