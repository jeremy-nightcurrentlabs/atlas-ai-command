// The screens in other languages. The code writes English, and nothing in it has to be marked: this file watches the page and puts
// the translation in place of each finished piece of English before it is seen. words/<language>.json holds the translations under
// their English text, with {1}, {2} for the parts that change. What has no translation stays English.
//   node tools/words.ts            says how much of each language is there, and checks every translation
//   docs/TRANSLATING.md            how to correct a translation or add one
// What people and models wrote (questions, answers, files, commands, names) is never touched: see KEEP.
// The desktop app uses translator() too, for its menu and messages, so nothing here may need a page to be loaded.

export const LANGS = [
  ['en', 'English'], ['ar', 'العربية'], ['cs', 'Čeština'], ['da', 'Dansk'], ['de', 'Deutsch'], ['es', 'Español'], ['fi', 'Suomi'], ['fr', 'Français'], ['he', 'עברית'],
  ['hu', 'Magyar'], ['id', 'Bahasa Indonesia'], ['it', 'Italiano'], ['ja', '日本語'], ['ko', '한국어'], ['nl', 'Nederlands'], ['no', 'Norsk bokmål'], ['pl', 'Polski'],
  ['pt', 'Português (Brasil)'], ['ru', 'Русский'], ['sv', 'Svenska'], ['th', 'ไทย'], ['tr', 'Türkçe'], ['uk', 'Українська'], ['vi', 'Tiếng Việt'], ['zh', '简体中文'],
].map(([code, name]) => ({ code, name, dir: code === 'ar' || code === 'he' ? 'rtl' : 'ltr', tag: { no: 'nb', pt: 'pt-BR', zh: 'zh-Hans' }[code] ?? code }));

/** The first language of the list that Atlas speaks: ['nb-NO', 'en'] gives 'no'. */
export function bestLang(wanted) {
  for (const w of wanted ?? []) {
    const c = String(w).toLowerCase().split(/[-_]/)[0], code = { nb: 'no', nn: 'no', iw: 'he', in: 'id' }[c] ?? c;
    if (LANGS.some(l => l.code === code)) return code;
  }
  return 'en';
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
const tokens = s => s.toLowerCase().match(/\p{L}{2,}/gu) ?? [];
const HOLE = /\{(\d)\}/g;

/** Gives a function that turns an English text into the other language, or gives null when it has no words for it. */
export function translator(dict, code) {
  const tag = LANGS.find(l => l.code === code)?.tag ?? code, plurals = new Intl.PluralRules(tag);
  const exact = new Map(), byWord = new Map(), often = new Map(), known = new Map();
  const shapes = [];
  for (const [en, to] of Object.entries(dict)) {
    if (!/\{\d\}/.test(en)) { exact.set(en, to); continue; }
    const fixed = en.replace(HOLE, ' ').trim(), shape = { en, to, words: [...new Set(tokens(fixed))], size: fixed.length, re: null };
    shapes.push(shape);
    for (const w of shape.words) often.set(w, (often.get(w) ?? 0) + 1);
  }
  // The core names days and months in English. The computer knows them in every language.
  for (const [style, ends] of [['weekday', 7], ['month', 12]]) for (let i = 0; i < ends; i++) {
    const day = style === 'month' ? Date.UTC(2024, i, 15) : Date.UTC(2024, 0, 1 + i), name = l => new Intl.DateTimeFormat(l, { [style]: 'long', timeZone: 'UTC' }).format(day);
    if (!exact.has(name('en'))) exact.set(name('en'), name(tag));
  }
  // Each sentence with changing parts is filed under its rarest word, so only a few are ever compared with a text.
  for (const p of shapes) { const w = p.words.sort((a, b) => often.get(a) - often.get(b))[0]; if (w) byWord.set(w, [...(byWord.get(w) ?? []), p]); }

  const pick = (to, n) => (typeof to === 'string' ? to : to[plurals.select(n)] ?? to.other);
  const upper = t => t.charAt(0).toLocaleUpperCase(tag) + t.slice(1);
  const count = s => (/^[\d.,\s\u00A0\u202F]+$/.test(s) ? Number(s.replace(/\D/g, '')) : Number.NaN);

  function shaped(text, deep) {
    let best = null;
    for (const w of new Set(tokens(text))) for (const p of byWord.get(w) ?? []) {
      if (best && p.size <= best.p.size) continue;
      p.re ??= new RegExp('^' + p.en.split(/(\{\d\})/).map(x => (/^\{\d\}$/.test(x) ? '([^]+?)' : escape(x))).join('') + '$', 'u');
      const m = p.re.exec(text);
      // A short shape such as "{1} on {2}" fits half of all sentences. It only counts when its parts are short too.
      if (m && (p.size >= 14 || m.slice(1).every(x => x.length <= 48 && !/[.!?:] |,.*,/.test(x)))) best = { p, m };
    }
    if (!best) return null;
    const { p, m } = best, first = m.slice(1).map(count).find(n => !Number.isNaN(n)) ?? 2;
    // Something in quotation marks is a name or somebody's own words.
    return pick(p.to, first).replace(HOLE, (_, i) => { const quoted = p.en.includes(`"{${i}}"`), s = m[i]; return quoted ? s : say(s, deep + 1) ?? s; });
  }
  function find(text, deep) {
    if (exact.has(text)) return pick(exact.get(text), 2);
    return shaped(text, deep);
  }
  function say(text, deep = 0) {
    if (deep > 3 || text.length > 3000 || !/\p{L}{2}/u.test(text)) return null;
    const [, before, core, after] = /^(\s*)([^]*?)(\s*)$/.exec(text);
    if (known.has(core)) { const k = known.get(core); return k === null ? null : before + k + after; }
    let out = find(core, deep);
    // The core's "waiting: ..." is shown as "Waiting: ...", and a reason may stand with or without its full stop.
    if (out === null) { const c = core.charAt(0), low = c.toLowerCase(); if (c !== low) { const t = find(low + core.slice(1), deep); if (t !== null) out = upper(t); } }
    if (out === null) {
      if (/[^.]\.$/.test(core)) { const t = find(core.slice(0, -1), deep); if (t !== null) out = /[.。।]$/.test(t) ? t : t + (code === 'zh' || code === 'ja' ? '。' : code === 'th' ? '' : '.'); }
      else if (!/[.!?:]$/.test(core)) { const t = find(core + '.', deep); if (t !== null) out = t.replace(/[.。]$/, ''); }
    }
    if (out === null) { const low = core.toLowerCase(); if (low.length < 40 && low !== core && exact.has(low)) out = upper(pick(exact.get(low), 2)); }
    // Several sentences, or a list, that were put together from pieces.
    if (out === null) out = pieces(core.split(/(?<=[.!?]["')]?) (?=["'(]?[\p{Lu}\d])/u), ' ', deep) ?? pieces(core.split('\n'), '\n', deep);
    if (out === null) out = list(core, ' · ', deep) ?? list(core, ', ', deep, code === 'ar' ? '، ' : ', ') ?? label(core, deep);
    if (known.size > 6000) known.clear();
    known.set(core, out);
    return out === null ? null : before + out + after;
  }
  /** Each time the longest row of sentences that is known. A name between them may stay as it is. */
  function pieces(all, glue, deep) {
    if (all.length < 2 || all.length > 40) return null;
    const said = []; let names = 0;
    for (let i = 0; i < all.length;) {
      let j = Math.min(all.length, i + 4), t = null;
      if (j - i === all.length) j--;
      for (; j > i; j--) { const part = all.slice(i, j).join(glue); t = part.trim() ? say(part, deep + 1) : part; if (t !== null) break; }
      if (t === null) { if (all[i].length > 40 || ++names > all.length / 2) return null; t = all[i]; j = i + 1; }
      said.push(t); i = j;
    }
    return names === said.length ? null : said.join(glue);
  }
  /** "Read a file, Search the files.": every part is looked up, and at least one has to be known. */
  function list(core, comma, deep, glue = comma) {
    const dot = core.endsWith('.') ? '.' : '', parts = (dot ? core.slice(0, -1) : core).split(comma);
    if (parts.length < 2 || parts.length > 80 || parts.some(p => /[.!?] /.test(p))) return null;
    const said = parts.map(p => say(p, deep + 1)), known = said.filter(x => x !== null).length;
    return known === 0 || (dot && known < parts.length) ? null : said.map((x, i) => x ?? parts[i]).join(glue) + dot;
  }
  /** "Turn on: check what I ask": a word, a colon, and what it is about. */
  function label(core, deep) {
    const at = core.indexOf(': '); if (at < 1) return null;
    const head = say(core.slice(0, at), deep + 1); if (head === null) return null;
    const rest = core.slice(at + 2); return `${head}: ${say(rest, deep + 1) ?? rest}`;
  }
  return text => say(String(text));
}

// Words of people and models, files, commands and names. They stay as they are.
const KEEP = ['code', 'pre', 'textarea', 'script', 'style', '[translate="no"]', '[contenteditable]', '.mono', '.msg .text', '.msg-extra', '.say', '.bname', '.person-name', '.given-name', '.pick-name', '.mesh-name',
  '.rem-text', '.rem-answer', '.em-text', '.proof-quote', '.ws-name', '.ws-path', '.ws-term-out', '.ws-term-cmd', '.ws-term-what', '.ws-hit-file', '.ws-turn-file', '.ws-code', '.ws-log-what', '.gh-title', '.gh-said', '.gh-path', '.file-name', '.code-name', '.fc-row'].join(',');
// One English word can be two words elsewhere. On a link beside a file, "Open" is something to do and not how Atlas is.
const APART = [['Open', '.linkish', 'Open it']];
const ATTRS = ['aria-label', 'aria-valuetext', 'title', 'placeholder', 'alt', 'data-empty'];

const page = { lang: 'en', choice: 'auto', say: null, base: 'words/', seen: new WeakMap(), attrs: new WeakMap() };

/** For dates and numbers: the chosen language, the way the owner's own country writes it when that is known. */
export function locale() {
  if (typeof navigator === 'undefined') return undefined;
  const own = navigator.languages?.find(l => bestLang([l]) === page.lang && l.toLowerCase().split('-')[0] === LANGS.find(x => x.code === page.lang).tag.split('-')[0]);
  return own ?? LANGS.find(l => l.code === page.lang).tag;
}
/** What was chosen: 'auto', or the code of a language. */
export const langChoice = () => page.choice;
export const langNow = () => page.lang;

function onText(node) {
  const was = page.seen.get(node), en = was && was.out === node.data ? was.en : node.data;
  if (!page.say && !was) return;
  if (!/\p{L}{2}/u.test(en) || node.parentElement?.closest(KEEP)) return;
  const other = APART.find(([word, where]) => word === en && node.parentElement?.closest(where));
  const out = page.say?.(other ? other[2] : en) ?? en;
  page.seen.set(node, { en, out });
  if (node.data !== out) node.data = out;
}
function onAttr(el, name) {
  const now = el.getAttribute(name); if (now === null) return;
  let mine = page.attrs.get(el);
  const was = mine?.[name], en = was && was.out === now ? was.en : now;
  if (!page.say && !was) return;
  if (!/\p{L}{2}/u.test(en) || el.closest('[translate="no"]')) return;
  const out = page.say?.(en) ?? en;
  if (!mine) page.attrs.set(el, mine = {});
  mine[name] = { en, out };
  if (now !== out) el.setAttribute(name, out);
}
function onTree(root) {
  if (root.nodeType === Node.TEXT_NODE) { onText(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = root; n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) onText(n); else for (const a of ATTRS) if (n.hasAttribute(a)) onAttr(n, a);
  }
}

let turn = 0;
/** Shows the page in a language ('auto' follows the computer) and remembers nothing: who calls it does. */
export async function useLang(choice) {
  const mine = ++turn, lang = LANGS.some(l => l.code === choice) ? choice : bestLang(navigator.languages);
  let say = null;
  if (lang !== 'en') {
    try { const r = await fetch(`${page.base}${lang}.json`); if (!r.ok) throw new Error(String(r.status)); say = translator(await r.json(), lang); }
    catch (e) { console.warn(`The words for ${lang} could not be loaded (${e.message}).`); }
  }
  if (mine !== turn) return;
  const l = LANGS.find(x => x.code === (say ? lang : 'en')), root = document.documentElement;
  page.choice = LANGS.some(x => x.code === choice) ? choice : 'auto'; page.lang = l.code; page.say = say;
  root.lang = l.tag; root.dir = l.dir;
  // Two words stand in the style sheets.
  for (const [name, word] of [['--word-show', 'Show'], ['--word-hide', 'Hide']]) root.style.setProperty(name, JSON.stringify(say?.(word) ?? word));
  onTree(root);
}

/** Starts watching the page. Wait for it before drawing, so that English is not seen first. */
export async function startWords({ choice = 'auto', base = 'words/' } = {}) {
  page.base = base;
  new MutationObserver(list => {
    if (!page.say) return;
    for (const m of list) {
      if (m.type === 'characterData') onText(m.target);
      else if (m.type === 'attributes') onAttr(m.target, m.attributeName);
      else for (const n of m.addedNodes) onTree(n);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  await useLang(choice);
}
