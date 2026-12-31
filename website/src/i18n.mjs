// The website in other languages. A finished English page is cut into its paragraphs, headings, labels and so on. The number of
// each piece is made from its English text, and i18n/<language>.json holds the translation under that number. When an English text
// changes, its number changes too, and the page shows the new English text there until somebody translates it.
//   node src/build.mjs              also writes i18n/en.json, the list of all English pieces
//   node src/i18n.mjs               says how much of each language is there, and checks every translation
//   node src/i18n.mjs todo de       prints the pieces that German still needs, as JSON
//   node src/i18n.mjs add de FILE…  checks translated pieces ({"number": "text"}) and puts them into i18n/de.json
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LANGS = [
  ['en', 'English', 'en_US'], ['ar', 'العربية', 'ar_AR'], ['cs', 'Čeština', 'cs_CZ'], ['da', 'Dansk', 'da_DK'], ['de', 'Deutsch', 'de_DE'], ['es', 'Español', 'es_ES'], ['fi', 'Suomi', 'fi_FI'], ['fr', 'Français', 'fr_FR'],
  ['he', 'עברית', 'he_IL'], ['hu', 'Magyar', 'hu_HU'], ['id', 'Bahasa Indonesia', 'id_ID'], ['it', 'Italiano', 'it_IT'], ['ja', '日本語', 'ja_JP'], ['ko', '한국어', 'ko_KR'], ['nl', 'Nederlands', 'nl_NL'], ['no', 'Norsk bokmål', 'nb_NO'],
  ['pl', 'Polski', 'pl_PL'], ['pt', 'Português (Brasil)', 'pt_BR'], ['ru', 'Русский', 'ru_RU'], ['sv', 'Svenska', 'sv_SE'], ['th', 'ไทย', 'th_TH'], ['tr', 'Türkçe', 'tr_TR'], ['uk', 'Українська', 'uk_UA'], ['vi', 'Tiếng Việt', 'vi_VN'], ['zh', '简体中文', 'zh_CN'],
].map(([code, name, og]) => ({ code, name, og, dir: code === 'ar' || code === 'he' ? 'rtl' : 'ltr', tag: { no: 'nb', pt: 'pt-BR', zh: 'zh-Hans' }[code] ?? code }));

export const number = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 10);
const INLINE = new Set(['a', 'b', 'strong', 'em', 'i', 'code', 'span', 'time', 'small', 'sup', 'sub', 'kbd', 'bdi', 'br']);
const VOID = new Set(['img', 'br', 'hr', 'source', 'input', 'meta', 'link']);
const ATTRS = /(\s(?:alt|title|aria-label|placeholder|data-l|data-say|data-text)=")([^"]+)(")/g;
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = s => s.replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const tidy = s => s.replace(/&nbsp;| /g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ');

/** translate: (English text) => text in the other language, or null. lang: the language tag for dates and sizes.
 * label: (name of a button or screen) => what Atlas itself calls it in that language, or nothing. */
export function pageIn(html, translate, lang, label = () => null) {
  const ask = translate; translate = s => (s ? ask(s) : null);
  const day = d => new Date(d).toLocaleDateString(lang, { dateStyle: 'long', timeZone: 'UTC' }), attrs = tag => tag.replace(ATTRS, (m, a, v, z) => { const t = /\p{L}/u.test(v) && !/https:/.test(v) && translate(unesc(v).replace(/\s+/g, ' ').trim()); return t ? a + esc(t) + z : m; });
  const parts = [...html.matchAll(/<!--[\s\S]*?-->|<(script|style|svg|pre|noscript)\b[\s\S]*?<\/\1>|<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|[^>"])*)>|[^<]+/gi)].map(m => ({ s: m[0], tag: m[3]?.toLowerCase(), end: !!m[2], whole: !!m[1], at: m[4] ?? '' }));
  let out = '', run = [];
  const flush = () => { if (run.length) out += piece(run); run = []; };
  // The text in a drawing, such as "free on the card".
  const drawing = s => attrs(s).replace(/(<text\b[^>]*>)([^<]*\p{L}{3}[^<]*)(<\/text>)/gu, (m, a, x, z) => { const t = translate(tidy(x).trim()); return t ? a + t + z : m; });
  for (const p of parts) {
    if (!p.tag) { if (p.whole || p.s.startsWith('<!--')) { flush(); out += /^<svg/i.test(p.s) ? drawing(p.s) : p.s; } else run.push(p); continue; }
    if (INLINE.has(p.tag)) run.push(p); else { flush(); out += attrs(p.s); }
  }
  flush(); return out;

  function piece(l) {
    // Which end belongs to which start? A tag without its other half stands at the edge of a piece.
    const mate = new Map(), open = [];
    l.forEach((p, i) => { if (!p.tag || VOID.has(p.tag)) return; if (!p.end) return open.push(i); const j = open.at(-1); if (j !== undefined && l[j].tag === p.tag) { open.pop(); mate.set(i, j); mate.set(j, i); } });
    const cut = l.findIndex((p, i) => p.tag && !VOID.has(p.tag) && !mate.has(i));
    if (cut >= 0) return (cut ? piece(l.slice(0, cut)) : '') + attrs(l[cut].s) + (cut + 1 < l.length ? piece(l.slice(cut + 1)) : '');
    // A tag around all of it is not part of the text, and neither is the space at its edges.
    const blank = p => !p.tag && !tidy(p.s).trim();
    if (!l.length || l.every(blank)) return l.map(p => p.s).join('');
    if (blank(l[0])) return l[0].s + piece(l.slice(1)); if (blank(l.at(-1))) return piece(l.slice(0, -1)) + l.at(-1).s;
    // The name of a language stays as it is.
    if (mate.get(0) === l.length - 1 && /\slang=/.test(l[0].at)) return l.map(p => p.s).join('');
    if (mate.get(0) === l.length - 1 && !kept(l, 0, l.length - 1)) return attrs(l[0].s) + piece(l.slice(1, -1)) + l.at(-1).s;
    // Links that stand side by side with no text between them are pieces of their own.
    if (l[0].tag && mate.get(0) < l.length - 1) { let i = 0, n = 0; while (i < l.length && (blank(l[i]) || (l[i].tag && mate.has(i) && !kept(l, i, mate.get(i))))) { if (l[i].tag) n++, i = mate.get(i); i++; } if (i === l.length && n > 1) { const c = mate.get(0) + 1; return piece(l.slice(0, c)) + piece(l.slice(c)); } }
    // Tags become <1>…</1>. Names from the program, code, versions, dates and labels become [[…]].
    const tags = [], hold = new Map(); let text = '', n = 0;
    const put = (name, h) => { let k = name; if (name[0] === '#') for (let i = 2; hold.has(k); i++) k = name + i; hold.set(k, h); text += `[[${k}]]`; };
    for (let i = 0; i < l.length; i++) {
      const p = l[i];
      if (!p.tag) { text += p.s; continue; }
      if (p.tag === 'br') { put('#br', p.s); continue; }
      if (p.end) { text += `</${tags.find(t => t.end === i).n}>`; continue; }
      const e = mate.get(i), k = kept(l, i, e);
      if (k) { put(k[0], k[1]()); i = e; } else { tags.push({ n: ++n, end: e, a: attrs(p.s), z: l[e].s }); text += `<${n}>`; }
    }
    const raw = l.map(p => p.s).join(''), key = tidy(text).trim();
    if (!/\p{L}/u.test(key.replace(/\[\[.*?\]\]|<\/?\d+>/g, ''))) return l.length === 1 ? raw : key.startsWith('[[') || n ? fill(tidy(text)) : raw;
    const t = plain(translate(key), key), lead = /^\s*/.exec(text)[0], tail = /\s*$/.exec(text)[0];
    return t ? lead + fill(tie(t)) + tail : fill(text);
    function fill(s) { return s.replace(/\[\[(.*?)\]\]/g, (m, k) => hold.get(k) ?? m).replace(/<(\/?)(\d+)>/g, (m, z, i) => { const x = tags[i - 1]; return x ? (z ? x.z : x.a) : m; }); }
  }
  // "[[Delete]] (löschen)": the meaning behind a name is not needed any more once the name itself is shown in that language.
  function plain(t, en) { return t?.replace(/(\[\[([^\]#][^\]]*)\]\])\s?[(（][^()（）[\]]{1,60}[)）]/g, (m, name, k) => (label(k) && !en.includes(name + ' (') ? name : m)); }
  function kept(l, i, e) {
    const p = l[i], all = () => l.slice(i, e + 1).map(x => x.s).join(''), inside = () => l.slice(i + 1, e).map(x => x.s).join('');
    const swap = s => () => p.s + esc(s) + l[e].s;
    if (/\sdata-(?:version|n|hash)\b/.test(p.at)) return [/data-n\b/.test(p.at) ? '#n' : '#version', all];
    if (/\sdata-size=/.test(p.at)) return ['#size', swap(sizeIn(inside(), lang))];
    if (/\sdata-names=/.test(p.at)) return ['#names', swap(new Intl.ListFormat(lang).format(unesc(/data-names="([^"]*)"/.exec(p.at)[1]).split('|')))];
    if (/\sdata-date\b/.test(p.at)) return ['#date', swap(day(inside() + ' UTC'))];
    if (p.tag === 'time') return ['#date', swap(day(/datetime="([^"]+)"/.exec(p.at)[1]))];
    if (/\sclass="(?:state|since)\b/.test(p.at)) return ['#label', () => attrs(p.s) + piece(l.slice(i + 1, e)) + l[e].s];
    if (/\saria-hidden="true"/.test(p.at)) return ['#sign', all];
    if (p.tag === 'code' || p.tag === 'kbd') return [tidy(inside()).trim(), all];
    if (/\sclass="ui"/.test(p.at)) { const name = tidy(inside()).trim(), own = label(unesc(name)); return [name, own ? swap(own) : all]; }
  }
}
const sizeIn = (s, lang) => { const m = /^([\d.]+) GB$/.exec(s.trim()); return m ? new Intl.NumberFormat(lang, { style: 'unit', unit: 'gigabyte', minimumFractionDigits: 1 }).format(+m[1]).replace(/^GB\u200F(.+)$/, '$1 GB') : s; };
const tie = s => s.replace(/&(?!(?:amp|lt|gt|quot|nbsp);)/g, '&amp;');

/** What is wrong with a translation, or nothing. */
export function wrong(en, t) {
  if (typeof t !== 'string' || !t.trim()) return 'empty';
  const holds = s => (s.match(/\[\[.*?\]\]/g) ?? []).sort().join(' '), tags = s => (s.match(/<\/?\d+>/g) ?? []).sort().join(''), words = s => (s.match(/\{\w+\}/g) ?? []).sort().join('');
  if (holds(en) !== holds(t)) return `needs exactly these: ${holds(en) || 'no [[…]]'}`;
  if (tags(en) !== tags(t)) return `needs exactly these tags: ${tags(en) || 'none'}`;
  const open = []; for (const [, z, n] of t.matchAll(/<(\/?)(\d+)>/g)) if (!z) open.push(n); else if (open.pop() !== n) return 'the tags are not closed in order';
  if (words(en) !== words(t)) return `needs exactly these: ${words(en)}`;
  if (/[<>]/.test(t.replace(/\[\[.*?\]\]|<\/?\d+>/g, ''))) return 'has a < or > of its own (write &lt; or &gt;)';
  if (/[—–]/.test(t) && !/[—–]/.test(en)) return 'has a long dash';
  if (en.length > 60 && t === en) return 'is still English';
  if (t.length > en.length * 4 + 60 || t.length * 7 < en.length) return 'has a strange length';
}

/** The words that Atlas's own screens use in a language: { English: translation }. A guide then names a button as the person sees it. */
export const screenWords = c => ['src/ui/member/words-', 'src/ui/words/'].map(f => path.join(root, '..', f + c + '.json')).reduce((o, f) => (fs.existsSync(f) ? Object.assign(o, JSON.parse(fs.readFileSync(f, 'utf8'))) : o), Object.create(null));

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), at = c => path.join(root, 'i18n', c + '.json');
export const load = c => (fs.existsSync(at(c)) ? JSON.parse(fs.readFileSync(at(c), 'utf8')) : null);
export const save = (c, o) => { fs.mkdirSync(path.join(root, 'i18n'), { recursive: true }); fs.writeFileSync(at(c), JSON.stringify(o, null, 0).replace(/","/g, '",\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}\n')); };

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [what, code, ...files] = process.argv.slice(2), en = load('en') ?? {}, known = LANGS.slice(1).map(l => l.code); let bad = 0;
  if (what === 'todo') { const have = load(code) ?? {}; console.log(JSON.stringify(Object.fromEntries(Object.entries(en).filter(([k]) => !have[k])), null, 1)); }
  else if (what === 'add') {
    if (!known.includes(code)) throw new Error(`no such language: ${code}`);
    const have = load(code) ?? {}; let n = 0;
    for (const f of files) for (const [k, t] of Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')))) { const w = en[k] ? wrong(en[k], t) : 'no such number'; if (w) { bad++; console.log(`${k}: ${w}\n   ${en[k] ?? ''}\n   ${t}`); } else { have[k] = t.trim(); n++; } }
    save(code, Object.fromEntries(Object.keys(en).filter(k => have[k]).map(k => [k, have[k]]))); console.log(`${n} added, ${bad} not. Still missing: ${Object.keys(en).filter(k => !have[k]).length}`);
  } else for (const c of known) {
    const have = load(c); if (!have) { console.log(`${c}: nothing yet`); continue; }
    const off = Object.entries(have).filter(([k, t]) => en[k] && wrong(en[k], t)); bad += off.length;
    console.log(`${c}: ${Object.keys(en).filter(k => have[k]).length} of ${Object.keys(en).length}${off.length ? `, ${off.length} wrong: ${off.slice(0, 5).map(([k]) => k)}` : ''}`);
  }
  process.exitCode = bad ? 1 : 0;
}
