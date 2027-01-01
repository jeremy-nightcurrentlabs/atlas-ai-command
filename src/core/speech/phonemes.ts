// English as the sounds of speech, for the voice that reads sounds and not letters (Kokoro, see talker.ts). The words stand in a list that comes
// with the voice. Numbers, sums of money, times and web addresses are first put into words, and a word that is not in the list is taken apart or
// read by its letters. All of it is Atlas's own, so nothing with a licence that would bind Atlas is needed for it.

/** The list of one kind of English: a word, a space, and its sounds with spaces between. */
export type Sounds = Map<string, string>;
export function readList(text: string): Sounds {
  const out: Sounds = new Map();
  for (const line of text.split('\n')) { const at = line.indexOf(' '); if (at > 0) { const w = line.slice(0, at); if (!out.has(w)) out.set(w, line.slice(at + 1).replaceAll(' ', '').trim()); } }
  return out;
}

// ---------- numbers and signs, as words

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = '- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const BIG: [number, string][] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1000, 'thousand'], [100, 'hundred']];
export function inWords(n: number): string {
  if (n < 20) return ONES[n]; if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  const [by, name] = BIG.find(([b]) => n >= b)!, rest = n % by; return `${inWords(Math.floor(n / by))} ${name}${rest ? ` ${inWords(rest)}` : ''}`;
}
const digits = (s: string) => Array.from(s, c => ONES[Number(c)]).join(' ');
function whole(s: string): string { const t = s.replaceAll(',', ''); return t.length > 15 || (t.length > 1 && t.startsWith('0')) ? digits(t) : inWords(Number(t)); }
const number = (s: string) => { const [a, b] = s.split('.'); return whole(a || '0') + (b ? ` point ${digits(b)}` : ''); };
const ODD: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
const ordinal = (n: number) => inWords(n).replace(/[a-z]+$/, w => ODD[w] ?? (w.endsWith('y') ? w.slice(0, -1) + 'ieth' : w + 'th'));
const year = (s: string) => { const a = Number(s.slice(0, 2)), b = Number(s.slice(2)); if (b === 0) return a % 10 ? `${inWords(a)} hundred` : inWords(a * 100); return a === 20 && b < 10 ? `two thousand ${inWords(b)}` : `${inWords(a)} ${b < 10 ? `oh ${inWords(b)}` : inWords(b)}`; };
const MONEY: Record<string, [string, string, string, string]> = { $: ['dollar', 'dollars', 'cent', 'cents'], '€': ['euro', 'euros', 'cent', 'cents'], '£': ['pound', 'pounds', 'penny', 'pence'] };
const UNITS: Record<string, [string, string]> = {
  km: ['kilometer', 'kilometers'], m: ['meter', 'meters'], cm: ['centimeter', 'centimeters'], mm: ['millimeter', 'millimeters'], kg: ['kilogram', 'kilograms'], g: ['gram', 'grams'], lb: ['pound', 'pounds'], lbs: ['pound', 'pounds'], oz: ['ounce', 'ounces'],
  ft: ['foot', 'feet'], mi: ['mile', 'miles'], mph: ['mile per hour', 'miles per hour'], gb: ['gigabyte', 'gigabytes'], mb: ['megabyte', 'megabytes'], kb: ['kilobyte', 'kilobytes'], tb: ['terabyte', 'terabytes'], ml: ['milliliter', 'milliliters'], min: ['minute', 'minutes'], mins: ['minute', 'minutes'], hr: ['hour', 'hours'], hrs: ['hour', 'hours'], sec: ['second', 'seconds'], ms: ['millisecond', 'milliseconds'], ghz: ['gigahertz', 'gigahertz'], kwh: ['kilowatt hour', 'kilowatt hours'],
};
const SHORT: Record<string, string> = { 'dr.': 'doctor', 'mr.': 'mister', 'mrs.': 'missis', 'ms.': 'miz', 'st.': 'saint', 'vs.': 'versus', 'etc.': 'et cetera', 'e.g.': 'for example', 'i.e.': 'that is', 'no.': 'number', 'approx.': 'approximately', 'dept.': 'department' };
const N = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`, one = (s: string) => /^1(?:\.0*)?$/.test(s);

/** What is written with signs and numbers, as it is said. */
export function spokenOut(text: string): string {
  return text.normalize('NFC').replaceAll(/[‘’ʼ]/g, '\'').replaceAll(/[“”«»„]/g, '"').replaceAll(/[‐‑]/g, '-')
    .replaceAll(/\b(?:https?:\/\/)?(?:www\.)?((?:[a-z\d-]+\.)+[a-z]{2,10})\b((?:\/[\w.%~-]+)*)\/?(?!\.?[a-z])/gi, (all, host: string, path: string) => (/^(?:[a-z]\.)+[a-z]$/i.test(host) ? all : host.replaceAll('.', ' dot ').replaceAll('-', ' dash ') + path.replaceAll('/', ' slash ').replaceAll('.', ' dot ').replaceAll(/[-_]/g, ' ')))
    .replaceAll(/(?<=\w)@(?=\w)/g, ' at ')
    .replaceAll(/(?<![\w.])(?:dr|mrs?|ms|st|vs|etc|e\.g|i\.e|approx|dept)\./gi, w => `${SHORT[w.toLowerCase()]}${/^etc/i.test(w) ? '.' : ''}`).replaceAll(/\bno\.(?= ?\d)/gi, 'number')
    .replaceAll(/\b([ap])\.?m\b(\.?)/gi, (w: string, a: string, dot: string, at: number, all: string) => `${a.toUpperCase()}M${dot && /^(?:\s*$|\s+[A-Z])/.test(all.slice(at + w.length)) ? '.' : ''}`)
    .replaceAll(/\b(\d{1,2}):(\d{2})(?::\d{2})?\b/g, (_, h: string, m: string) => `${inWords(Number(h))}${m === '00' ? '' : Number(m) < 10 ? ` oh ${inWords(Number(m))}` : ` ${inWords(Number(m))}`}`)
    .replaceAll(new RegExp(`([$€£])\\s?(${N})(?:\\s?(thousand|million|billion|trillion|[kmb])\\b)?`, 'gi'), (_, c: string, n: string, big?: string) => {
      const [s, p, cent, cents] = MONEY[c], full = big && ({ k: 'thousand', m: 'million', b: 'billion' }[big.toLowerCase()] ?? big); if (full) return `${number(n)} ${full} ${p}`;
      const [a, b = ''] = n.split('.'), small = b.length === 2 ? Number(b) : -1; if (b && small < 0) return `${number(n)} ${p}`;
      const over = small > 0 ? `${inWords(small)} ${small === 1 ? cent : cents}` : ''; return Number(a.replaceAll(',', '')) === 0 && over ? over : `${whole(a)} ${one(a) ? s : p}${over && ` and ${over}`}`;
    })
    .replaceAll(/\b(\d{1,4})(?:st|nd|rd|th)\b/gi, (_, n: string) => ordinal(Number(n)))
    .replaceAll(new RegExp(`(${N})\\s?°\\s?([CF])?\\b`, 'g'), (_, n: string, t?: string) => `${number(n)} degrees${t === 'C' ? ' Celsius' : t === 'F' ? ' Fahrenheit' : ''}`)
    .replaceAll(new RegExp(`(?<![\\w.])(${N})\\s?(${Object.keys(UNITS).join('|')})\\b(?!')`, 'gi'), (_, n: string, u: string) => `${number(n)} ${UNITS[u.toLowerCase()][one(n) ? 0 : 1]}`)
    .replaceAll(new RegExp(`(${N})\\s?%`, 'g'), (_, n: string) => `${number(n)} percent`)
    .replaceAll(/(?<![\w.-])-(?=\d)/g, 'minus ').replaceAll(/(\d)\s?[-–]\s?(?=\d)/g, '$1 to ')
    .replaceAll(/(?<![\d.,])(1[1-9]|20)\d{2}(?![\d%]|,\d|\.\d)/g, y => year(y))
    .replaceAll(new RegExp(N, 'g'), (n, at: number, all: string) => `${/[a-z]/i.test(all[at - 1] ?? '') ? ' ' : ''}${/^\d{7,}$/.test(n) ? digits(n) : number(n)}${/[a-z]/i.test(all[at + n.length] ?? '') ? ' ' : ''}`)
    .replaceAll('&', ' and ').replaceAll('+', ' plus ').replaceAll('=', ' equals ').replaceAll('%', ' percent ').replaceAll('#', ' number ').replaceAll('@', ' at ').replaceAll(/(?<=\w)\/(?=\w)/g, ' slash ').replaceAll('_', ' ');
}

// ---------- words as sounds

const VOWEL = /^[ˈˌ]*[aeiouæɑɔəɚɛɜɪʊʌɐɒAIOQWYᵻ]/u;
/** Said letter by letter although they look like words, when they are written large. */
const LETTERS = new Set('us it ai id pc tv uk am pm ip os ui ux qa hr ceo cpu gpu usb dvd cd pdf url html css api faq vip diy eta atm gps led lcd hd fm ac dc'.split(' '));
/** Two letters are too few to be sure of, so only these count as parts of a longer word. */
const PARTS = new Set(['ai', 'up', 'my', 'go', 'we', 'in', 'on', 'pc', 'tv', 'id', 'it', 'hi', 'no']);
/** How letters sound when the word is not known: the longest that fits goes first. ^ and $ stand for its beginning and end. */
const RULES: [string, string][] = Object.entries({
  '^kn': 'n', '^wr': 'ɹ', '^ps': 's', '^gn': 'n', '^wh': 'w', '^x': 'z', '^y': 'j', tion: 'ʃən', sion: 'ʒən', ture: 'ʧəɹ', ough: 'O', augh: 'ɔ', eigh: 'A', igh: 'I', tch: 'ʧ', dge: 'ʤ', sch: 'ʃ', chr: 'kɹ', ch: 'ʧ', sh: 'ʃ', th: 'θ', ph: 'f', gh: 'ɡ', ck: 'k', ng: 'ŋ', nk: 'ŋk', qu: 'kw', wh: 'w', zz: 'z',
  eau: 'O', oo: 'u', ee: 'i', ea: 'i', ai: 'A', ay: 'A', ei: 'I', ey: 'i', ie: 'i', oa: 'O', oe: 'O', oi: 'Y', oy: 'Y', ou: 'W', ow: 'O', owa: 'əwɑ', owe: 'Oə', owi: 'Oɪ', au: 'ɔ', aw: 'ɔ', ew: 'u', eu: 'u', ue: 'u', ar: 'ɑɹ', or: 'ɔɹ', er: 'əɹ', ir: 'ɜɹ', ur: 'ɜɹ', ce: 'sə', ci: 'sɪ', cy: 'si', ge: 'ʤə', gi: 'ʤɪ',
  'ce$': 's', 'ge$': 'ʤ', 'es$': 'z', 'ed$': 'd', 'le$': 'əl', 'e$': '', 'a$': 'ə', 'i$': 'i', 'o$': 'O', 'y$': 'i', 'ie$': 'i',
  a: 'æ', b: 'b', c: 'k', d: 'd', e: 'ɛ', f: 'f', g: 'ɡ', h: 'h', i: 'ɪ', j: 'ʤ', k: 'k', l: 'l', m: 'm', n: 'n', o: 'ɑ', p: 'p', q: 'k', r: 'ɹ', s: 's', t: 't', u: 'ʌ', v: 'v', w: 'w', x: 'ks', y: 'i', z: 'z',
}).sort((a, b) => b[0].length - a[0].length);
const LONG: Record<string, string> = { a: 'A', e: 'i', i: 'I', o: 'O', u: 'u' };
/** A guess at a word nobody knows, such as a name. */
export function guess(word: string): string {
  let out = '', i = 0;
  while (i < word.length) {
    // "ake", "ine": the letter before says its name, because of the e at the end.
    if (/^[aeiou][bdfgk-nprstvz]e$/.test(word.slice(i)) && i > 0) { out += LONG[word[i]] + (RULES.find(([k]) => k === word[i + 1])?.[1] ?? ''); break; }
    if (i > 0 && word[i] === word[i - 1] && /[^aeiou]/.test(word[i])) { i++; continue; }
    const hit = RULES.find(([k]) => { const begins = k.startsWith('^'), ends = k.endsWith('$'), t = k.replace(/^\^|\$$/g, ''); return (!begins || i === 0) && word.startsWith(t, i) && (!ends || i + t.length === word.length); });
    if (!hit) { i++; continue; } out += hit[1]; i += hit[0].replace(/^\^|\$$/g, '').length;
  }
  const at = out.search(/[aeiouæɑɔɛɜɪʊʌAIOWY]/u); return at < 0 ? out : `${out.slice(0, at)}ˈ${out.slice(at)}`;
}

export class Reader {
  private list: Sounds;
  constructor(list: Sounds) { this.list = list; }
  private spelled(w: string): string { const all = Array.from(w, c => this.list.get(c) ?? '').filter(Boolean); return all.map((s, i) => (i < all.length - 1 ? s.replaceAll('ˈ', 'ˌ') : s)).join(''); }
  private ending(stem: string, end: 's' | 'd'): string {
    const last = stem.at(-1) ?? ''; if (end === 's') return stem + (/[szʃʒʧʤ]/u.test(last) ? 'ᵻz' : /[ptkfθ]/u.test(last) ? 's' : 'z');
    return stem + (/[td]/.test(last) ? 'ᵻd' : /[pkfθsʃʧ]/u.test(last) ? 't' : 'd');
  }
  /** One that is made of a known one. */
  private made(w: string): string {
    const stems = (cut: number) => { const s = w.slice(0, -cut); return [s, s + 'e', /(.)\1$/.test(s) ? s.slice(0, -1) : ''].map(x => this.list.get(x)).find(Boolean); };
    if (w.length > 4) {
      let s: string | undefined;
      if (w.endsWith('\'s') && (s = this.known(w.slice(0, -2)))) return this.ending(s, 's');
      if (w.endsWith('ies') && (s = this.list.get(w.slice(0, -3) + 'y'))) return this.ending(s, 's');
      if (/[^s]s$/.test(w) && (s = this.list.get(w.slice(0, -1)) ?? (w.endsWith('es') ? this.list.get(w.slice(0, -2)) : undefined))) return this.ending(s, 's');
      if (w.endsWith('ed') && (s = stems(2))) return this.ending(s, 'd'); if (w.endsWith('ing') && (s = stems(3))) return s + 'ɪŋ';
      if (w.endsWith('ly') && (s = this.list.get(w.slice(0, -2)))) return s + 'li'; if (w.endsWith('er') && (s = stems(2))) return s + 'əɹ';
    }
    return '';
  }
  /** "atlasaicommand": as few known words as possible. Nothing when it cannot be done. */
  private joined(w: string): string[] {
    if (w.length < 5 || w.length > 40) return []; const best: (string[] | null)[] = [[]];
    for (let end = 1; end <= w.length; end++) { best[end] = null; for (let at = 0; at < end; at++) { const x = w.slice(at, end), had = best[at]; if (had && (x.length > 2 ? this.list.has(x) : PARTS.has(x)) && had.length < (best[end]?.length ?? 5)) best[end] = [...had, x]; } }
    return best[w.length] ?? [];
  }
  private known(w: string): string {
    const one = this.list.get(w) ?? this.made(w); if (one) return one;
    return this.joined(w).map((x, i) => { const s = LETTERS.has(x) && x !== 'it' && x !== 'us' ? this.spelled(x) : this.list.get(x)!; return i ? s.replaceAll('ˈ', 'ˌ') : s; }).join('');
  }
  word(w: string, next = ''): string {
    const low = w.toLowerCase();
    if (low === 'a') return 'ɐ'; if (low === 'the') return VOWEL.test(next) ? 'ði' : 'ðə'; if (low === 'to') return VOWEL.test(next) ? 'tʊ' : 'tə';
    if (w.length > 1 && w === w.toUpperCase() && /^[A-Z]+$/.test(w) && (LETTERS.has(low) || !this.list.has(low)) && w.length <= 5) return this.spelled(low);
    const bare = low.normalize('NFD').replaceAll(/\p{M}/gu, ''), s = this.known(low) || this.known(bare); if (s) return s;
    if (low.endsWith('\'s')) return this.ending(this.word(w.slice(0, -2)), 's');
    if (low.includes('-')) return low.split('-').filter(Boolean).map(x => this.word(x)).join(' ');
    const letters = bare.replaceAll(/[^a-z]/g, ''); return !/[aeiouy]/.test(letters) ? this.spelled(letters) : guess(letters);
  }
  /** The sounds of a text, in parts that the voice can take in one go. */
  read(text: string, most = 380): string[] {
    const bits = spokenOut(text).match(/[\p{L}\p{M}]+(?:['-][\p{L}\p{M}]+)*|\.{3}|…|[.!?,;:—–()"]/gu) ?? [], out: string[] = []; let all = '', after = '';
    // From the end to the beginning: how "the" sounds depends on the word that follows.
    const done: string[] = []; for (let i = bits.length - 1; i >= 0; i--) { const b = bits[i], sign = !/[\p{L}]/u.test(b); done[i] = sign ? (b === '...' ? '…' : b === '–' ? '—' : b) : this.word(b, after); after = sign ? '' : done[i]; }
    const cut = () => { if (/[^\s.!?,;:—…()"]/u.test(all)) out.push(all.trim()); all = ''; };
    for (const d of done) { if (!d) continue; const sign = /^[.!?,;:…]$/u.test(d); if (all.length + d.length > most) cut(); all += (sign || !all ? '' : ' ') + d; if (/[.!?…]/u.test(d) && all.length > most * 0.6) cut(); }
    cut(); return out;
  }
}
