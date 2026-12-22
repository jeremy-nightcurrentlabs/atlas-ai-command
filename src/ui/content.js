// What this PC refuses to make for other people: the kinds, and the owner's own words. Shown on the Safety screen.
//
// Making the check stricter never asks anything. Loosening it says what that means first, and needs the PIN if there is one.
import { h, api, act, toast, confirmBox } from './util.js';
import { icon } from './icons.js';

export const loadContent = () => api('/api/content', { noPin: true });

const EXTRA = [
  { key: 'owner', title: 'Check what I ask myself, too', words: 'When this is off, what you ask on this PC\'s own screens is not checked, except for sexual content involving anyone under 18. Turn this on when others use these screens as well.' },
  { key: 'every', title: 'Have a model look at every request', words: 'When this is off, a model on this PC looks only when the words give a reason to. When it is on, it looks at every request that is checked. That catches more, also in other languages, but each request takes a little longer and a model may refuse something harmless.' },
];

let draft = null;        // words being typed, kept while the panel is drawn again

/** The panel. `view` is the core's answer of GET /api/content; `took` gets the new one after a change. */
export function contentPanel(view, took) {
  const send = async (btn, body, words, pinFor) => act(btn, async () => { const v = await api('/api/content', { method: 'POST', body, pinFor }); toast(words); took(v); });
  const row = (key, title, words, on, onWords, offWords, press, label) => {
    const btn = h('button', { type: 'button', class: 'btn small', 'data-key': 'content-' + key, 'aria-label': `${label}: ${title}` }, h('span', { text: label }));
    btn.addEventListener('click', () => press(btn));
    return h('li', {}, h('div', { class: 'grow' }, h('h3', { text: title }),
      h('p', { class: `pill ${on ? 'go' : 'grey'}` }, icon(on ? 'check' : 'info', 14), h('span', { text: on ? onWords : offWords })),
      h('p', { class: 'row-sub', text: words })), btn);
  };
  const kinds = view.kinds.map(k => row(k.id, k.title, k.words, k.refused, 'Refused', 'Allowed', async btn => {
    if (k.refused && !(await confirmBox(`Allow this for other people: ${k.title.charAt(0).toLowerCase() + k.title.slice(1)}?`, [k.risk, 'You can change this back at any time.'], 'Yes, allow it'))) return;
    await send(btn, { id: k.id, refused: !k.refused }, k.refused ? 'Saved: this PC no longer refuses that.' : 'Saved: this PC refuses that again.', 'change what this PC refuses');
  }, k.refused ? 'Allow...' : 'Refuse'));
  const extra = EXTRA.map(x => row(x.key, x.title, x.words, view[x.key], 'On', 'Off', btn => send(btn, { [x.key]: !view[x.key] }, 'Saved.', 'change what this PC checks'), view[x.key] ? 'Turn off' : 'Turn on'));

  const area = h('textarea', { id: 'content-words', rows: 4, spellcheck: 'false', 'data-key': 'content-words', 'aria-describedby': 'content-words-hint' });
  area.value = draft ?? view.words.join('\n');
  area.addEventListener('input', () => { draft = area.value; });
  const save = h('button', { type: 'button', class: 'btn small', 'data-key': 'content-words-save' }, h('span', { text: 'Save the list' }));
  save.addEventListener('click', () => act(save, async () => {
    const v = await api('/api/content', { method: 'POST', body: { words: area.value.split('\n') }, pinFor: 'change your own list of refused words' });
    draft = null; toast('Saved: your own list.'); took(v);
  }));

  return [
    h('div', { class: 'panel-head' }, h('h2', { text: 'What this PC refuses to make' })),
    h('p', { class: 'question-sub', text: 'This is for requests from other people, other PCs and chat rooms. Who asks is told that this PC does not permit it. Your PC decides, so they cannot switch it off.' }),
    view.on ? null : h('p', { class: 'note', role: 'status' }, icon('unlock', 17), h('span', { text: 'This check is off for now. Only sexual content involving anyone under 18 is refused.' })),
    h('ul', { class: 'guards' }, kinds, extra),
    h('div', { class: 'field content-own' }, h('label', { for: 'content-words', text: 'Your own words to refuse' }), area,
      h('span', { class: 'hint', id: 'content-words-hint', text: `One word or phrase on each line, up to ${view.mostWords}. A request that holds one of them is refused.` }), h('div', { class: 'row end' }, save)),
    h('p', { class: 'row-sub', text: 'No check is perfect. It reads what is asked, not the finished picture or answer, and a clever wording can get past it. Share this PC only with people you trust.' }),
  ];
}
