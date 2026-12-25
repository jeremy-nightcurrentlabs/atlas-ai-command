// The list of languages, at the top of every screen and on the first page of the setup.
import { h } from './util.js';
import { LANGS, langChoice, useLang } from './words.js';

export function langPicker(id) {
  // A language is called by its own name, so that it can be found by whoever cannot read the one that is on.
  const el = h('select', { id, 'data-key': id, class: 'lang-picker' },
    h('option', { value: 'auto', text: 'Automatic' }), LANGS.map(l => h('option', { value: l.code, lang: l.tag, translate: 'no', text: l.name })));
  el.value = langChoice();
  el.addEventListener('change', async () => {
    if (el.value === 'auto') window.atlasKeep.remove('atlas-lang'); else window.atlasKeep.set('atlas-lang', el.value);
    await useLang(el.value);
    window.dispatchEvent(new Event('atlas-look'));      // dates and numbers are drawn again, and the other list follows
  });
  let drawn = false;
  const follow = () => { if (el.isConnected) drawn = true; else if (drawn) { window.removeEventListener('atlas-look', follow); return; } el.value = langChoice(); };
  window.addEventListener('atlas-look', follow);
  return el;
}
