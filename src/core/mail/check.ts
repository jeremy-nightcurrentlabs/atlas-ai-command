// Looks an email over before anybody sends it, the way the page checks look over a page a model built.
//
// Small models write good sentences and make the same few mistakes: a [Name] left standing, a price nobody mentioned, a
// Tuesday that is a Thursday, "see attached" with nothing attached, words to the owner inside the email. All of that can be
// found without a model. `must` has to be repaired before a model may ask to send; `look` is told to the model and the owner.
export type Findings = { must: string[]; look: string[] };
type Draft = { subject: string; text: string; to: string[] };
type About = {
  me: string;                     // the name the owner writes under
  them?: string;                  // the name of the person who is answered
  /** Everything the facts may come from: the emails before, and what the person asked for. */
  known: string;
  now?: number;
};

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const short = (s: string, n = 60) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const list = (l: string[]) => [...new Set(l)].slice(0, 6).map(x => `"${short(x)}"`).join(', ');

/** Small slips that need no question: they are put right, and what is kept is what was meant. */
export function tidyDraft(text: string, me = '', sign = false): string {
  let t = text.replace(/\r\n?/g, '\n');
  if (!t.includes('\n') && /\\n/.test(t)) t = t.replace(/\\n/g, '\n');                                    // line breaks written as two letters
  t = t.replace(/^\s*```[a-z]*\n([\s\S]*?)\n```\s*$/i, '$1');
  t = t.replace(/^\s*(?:here(?:'s| is| are)|sure|certainly|of course)\b[^\n]{0,120}:\s*\n+(?=\S)/i, '');    // "Here is the email:"
  t = t.replace(/^\s*subject:[^\n]*\n+/i, '');
  t = t.replace(/\*\*([^*\n]{1,200})\*\*/g, '$1').replace(/^#{1,4} +/gm, '');                             // an email shows no Markdown
  t = t.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  // "Best regards," and then nothing: the name of the person who writes belongs there.
  const bye = /\n(?:(?:best|kind|warm|many)(?: (?:regards|wishes|thanks))?|regards|sincerely(?: yours)?|yours(?: (?:truly|sincerely))?|cheers|thanks|thank you|love),?$/i.test(t);
  // sign: written by a brain, and an email that ends without a name looks torn off.
  const first = me.trim().split(/\s+/)[0].toLowerCase(), end = t.split('\n').filter(l => l.trim()).slice(-3).join('\n').toLowerCase();
  return me && t && bye ? `${t}\n${me}` : first && t && sign && !end.includes(first) ? `${t}\n\n${me}` : t;
}

/** Promises and excuses the person never spoke of. Models like to be polite in somebody else's name. */
function added(t: string, known: string): string[] {
  const low = known.toLowerCase(), plain = new Set(['will', 'have', 'that', 'this', 'with', 'your', 'then', 'them', 'they', 'when', 'what', 'from', 'here', 'there', 'just', 'also', 'well', 'very', 'happy', 'glad', 'make', 'sure', 'know', 'let', 'ready', 'about', 'some', 'into', 'over', 'for', 'you', 'and', 'the', 'can', 'any', 'all', 'out', 'are']);
  return t.split(/(?<=[.!?])\s+|\n+/).filter(s => {
    if (/\blet (?:me|us) know if (?:you need|there(?:['’]s| is)) any|\bneed any(?:thing| further) (?:else|help)/i.test(s)) return !low.includes('let me know') && !low.includes('let us know');
    if (/\b(?:apolog\w*|sorry|short notice|inconvenience)\b/i.test(s)) return !/\b(?:apolog|sorry|short notice|inconvenience)/.test(low);
    if (!/\b(?:i|we)(?:['’]ll| will| can| could)\b|\b(?:happy|glad) to\b/i.test(s) || /\?\s*$/.test(s)) return false;
    const words = (s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter(w => !plain.has(w));
    return words.filter(w => low.includes(w.slice(0, 5))).length * 3 < words.length || !words.length;
  });
}

const minutes = (h: string, m: string | undefined, half: string | undefined) => (Number(h) % 12 + (/p/i.test(half ?? '') ? 12 : 0)) * 60 + Number(m ?? 0);
function times(s: string): Map<number, string> {
  const out = new Map<number, string>();
  for (const m of s.matchAll(/\b(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\b/gi)) if (Number(m[1]) <= 12) out.set(minutes(m[1], m[2], m[3]), m[0]);
  for (const m of s.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s?[ap]\.?m)/gi)) out.set(Number(m[1]) * 60 + Number(m[2]), m[0]);
  return out;
}
/** Numbers as they are meant: 1,250.00 and 1250 are the same. */
const amount = (s: string) => String(Number(s.replace(/[^\d.,]/g, '').replace(/,(?=\d{3}\b)/g, '').replace(',', '.').replace(/\.$/, '')));

function facts(t: string, known: string): string[] {
  const odd: string[] = [], low = known.toLowerCase(), had = new Set([...known.matchAll(/\d[\d.,]*/g)].map(m => amount(m[0]))), digits = known.replace(/\D+/g, ' '), run = known.replace(/\D/g, '');
  for (const m of t.matchAll(/https?:\/\/[^\s<>")]+/gi)) if (!low.includes(m[0].replace(/[.,;:!?]+$/, '').toLowerCase())) odd.push(m[0]);
  for (const m of t.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)) if (!low.includes(m[0].toLowerCase())) odd.push(m[0]);
  for (const m of t.matchAll(/\+?\(?\d[\d ().-]{6,18}\d\b/g)) { const d = m[0].replace(/\D/g, ''); if (d.length >= 7 && d.length <= 15 && !/^\d{4}-\d{2}-\d{2}/.test(m[0]) && !run.includes(d.slice(-7))) odd.push(m[0]); }
  for (const m of t.matchAll(/(?:[$€£]\s?\d[\d.,]*\d|[$€£]\s?\d|\b\d[\d.,]*\s?(?:%|dollars?|euros?|pounds?|usd|eur)(?!\w))/gi)) if (!had.has(amount(m[0]))) odd.push(m[0]);
  const at = times(known); for (const [k, w] of times(t)) if (!at.has(k) && !(at.has(k + 720) || at.has(k - 720)) && !new RegExp(`\\b${Math.floor(k / 60) % 12 || 12}\\b`).test(digits)) odd.push(w);
  return odd;
}

/** "Tuesday, January 5": is that day really a Tuesday, this year or the next? */
function wrongDays(t: string, now: number): string[] {
  const out: string[] = [], day = `(${DAYS.map(d => d.slice(0, 3) + `(?:${d.slice(3)})?`).join('|')})`, month = `(${MONTHS.map(m => m.slice(0, 3) + (m.length > 3 ? `(?:${m.slice(3)})?` : '')).join('|')})`;
  const look = (words: string, d: string, m: string, n: string, y?: string) => {
    const mi = MONTHS.findIndex(x => x.startsWith(m.slice(0, 3).toLowerCase())), di = DAYS.findIndex(x => x.startsWith(d.slice(0, 3).toLowerCase())), num = Number(n), today = new Date(now);
    if (mi < 0 || di < 0 || num < 1 || num > 31) return;
    let year = y ? Number(y) : today.getFullYear();
    // Without a year, the date nearest to today is meant.
    if (!y) { const far = (k: number) => Math.abs(new Date(k, mi, num).getTime() - now); year = [year - 1, year, year + 1].sort((a, b) => far(a) - far(b))[0]; }
    const real = new Date(year, mi, num); if (real.getMonth() !== mi) { out.push(`"${short(words)}" is not a day that exists`); return; }
    if (real.getDay() !== di) out.push(`"${short(words)}" is wrong: ${MONTHS[mi][0].toUpperCase() + MONTHS[mi].slice(1)} ${num}, ${year} is a ${DAYS[real.getDay()][0].toUpperCase() + DAYS[real.getDay()].slice(1)}`);
  };
  for (const m of t.matchAll(new RegExp(`\\b${day}\\.?,?\\s+(?:the\\s+)?${month}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(20\\d{2}))?`, 'gi'))) look(m[0], m[1], m[2], m[3], m[4]);
  for (const m of t.matchAll(new RegExp(`\\b${day}\\.?,?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th|\\.)?\\s+(?:of\\s+)?${month}\\b(?:,?\\s+(20\\d{2}))?`, 'gi'))) look(m[0], m[1], m[3], m[2], m[4]);
  return out;
}

/** Questions somebody asks in an email, so that an answer can be held against them. */
export function questionsIn(text: string): string[] {
  return [...new Set((text.replace(/https?:\/\/\S+/g, '').match(/[^.!?\n]{6,300}\?(?=\s|$|["')])/g) ?? []).map(q => short(q, 200)))].slice(0, 8);
}

export function checkDraft(d: Draft, a: About): Findings {
  const must: string[] = [], look: string[] = [], t = d.text, all = `${d.subject}\n${t}`, lines = t.split('\n').map(x => x.trim()).filter(Boolean);
  if (!t) must.push('The email is empty.');
  if (!d.subject.trim()) must.push('It has no subject.');
  const gaps = [...all.matchAll(/\[(?!\d{1,3}\]|x\]|picture)[^[\]\n]{1,60}\](?!\()|\{\{?[^{}\n]{1,60}\}?\}|<(?:insert|your|name|date|time|company|recipient)[^<>\n]{0,40}>|\b(?:your name|your company|recipient'?s name|insert [a-z]+ here|xx+|lorem ipsum|tbd)\b/gi)]
    .map(m => m[0]).filter(g => !a.known.includes(g));
  if (gaps.length) must.push(`These gaps are not filled in: ${list(gaps)}. Put in the real words, or write the sentence so that it needs none. If only the person knows, ask them.`);
  const aside = lines.filter(l => /^(?:here(?:'s| is) (?:a|the|your|my) (?:\w+ )?(?:draft|email|reply|version)|let me know if you(?:'d| would) like (?:me to|any) (?:change|adjust|edit|revis|tweak)|feel free to (?:adjust|edit|personali[sz]e)|as an ai\b|i(?:'ve| have) (?:drafted|written) (?:a|the|this) (?:reply|email|draft)|note:? (?:this|the) (?:email|draft))/i.test(l));
  if (aside.length) must.push(`These words are for the person you work for, not for the one who gets the email: ${list(aside)}. Take them out.`);
  const claims = [...t.matchAll(/[^.!?\n]*\b(?:attached|attachment|enclosed)\b[^.!?\n]*/gi)].map(m => m[0].trim()).filter(s => !/\b(?:not|no|without|forgot|missing|your|you)\b/i.test(s));
  if (claims.length) must.push(`Nothing is attached, and Atlas cannot attach files yet, but the email says ${list(claims)}. Say it another way.`);
  for (const w of wrongDays(all, a.now ?? Date.now())) must.push(`${w}.`);
  const firstOf = (n?: string) => (n ?? '').trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}'-]/gu, '').toLowerCase();
  const me = firstOf(a.me), them = firstOf(a.them), last = firstOf(lines.at(-1)), short2 = (lines.at(-1) ?? '').split(/\s+/).length <= 4;
  if (them && them !== me && last === them && short2 && lines.length > 1 && !/^(?:hi|hello|dear|thanks|thank)/i.test(lines.at(-1)!)) must.push(`It is signed "${short(lines.at(-1)!)}", the name of the person who gets it.${a.me ? ` Sign it as ${a.me}.` : ''}`);
  if (lines.length && ((lines[0].length > 60) || (/[.?]$/.test(lines[0]) && lines[0].split(/\s+/).length > 3))) look.push('It begins without a greeting. Put one in a line of its own first.');
  const hello = /^(?:hi|hello|hey|dear|good (?:morning|afternoon|evening))[ ,]+(?:(?:mr|mrs|ms|dr)\.? +)?([\p{Lu}][\p{L}'-]+)/iu.exec(lines[0] ?? '')?.[1]?.toLowerCase();
  if (hello && !['there', 'all', 'everyone', 'team', 'both', 'sir', 'madam', 'folks', 'again'].includes(hello)) {
    if (hello === me && hello !== them) must.push(`It greets "${hello}", the person you write for, instead of the one who gets it.`);
    else if (!a.known.toLowerCase().includes(hello) && !(a.them ?? '').toLowerCase().includes(hello) && !d.to.some(x => x.includes(hello))) look.push(`It greets "${hello}", a name that stands nowhere in the emails or the request.`);
  }
  const odd = facts(t, `${a.known}\n${d.to.join(' ')}`);
  if (odd.length) look.push(`These stand neither in the emails before nor in the request, so check where they come from: ${list(odd)}.`);
  const more = added(t, a.known);
  if (more.length) look.push(`The person did not say this: ${list(more)}. Take it out, unless it only says in other words what they asked for.`);
  if (/\b(?:password|passcode|pin code|social security|credit card|card number|cvv|routing number|one-time code|verification code)\b/i.test(t)) look.push('It speaks of a password, a code or a card. Such things do not belong in an email.');
  if (d.subject === d.subject.toUpperCase() && /[A-Z]{6}/.test(d.subject)) look.push('The subject is all in capitals, which mail filters take for spam.');
  return { must, look };
}
