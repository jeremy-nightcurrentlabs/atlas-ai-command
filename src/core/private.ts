// What is taken out of a text before Atlas keeps it (see solutions.ts): keys and passwords, and what can be told from its shape to be
// about a person. A name, a street or a business secret has no shape, so it is not found here: that is why the owner can look first.
import os from 'node:os';
import { mask } from './log.ts';

/** Counts up when more is found than before: what was kept under an older number is gone through again. */
export const FILTER = 1;
const GONE = '[hidden]';

const NAMES = 'api[_-]?key|access[_-]?key|secret|token|passw(?:or)?d|passphrase|pwd|private[_-]?key|credentials?';
const BARE = '[^\\s"\'`,;(){}[\\]<>]';
const KEYS: [RegExp, string][] = [
  [/-----BEGIN [^-\n]+-----[\s\S]*?(?:-----END [^-\n]+-----|$)/g, GONE],
  // Lines of a key whose first line is not here.
  [/^([ +-]?\s*)[A-Za-z\d+/]{60,}={0,2}$/gm, `$1${GONE}`],
  // Keys that well-known services give out, and signed tokens.
  [/\b(?:gh[pousr]_\w{16,}|github_pat_\w{16,}|glpat-[\w-]{16,}|xox[a-z]-[\w-]{10,}|(?:AKIA|ASIA)[A-Z\d]{16}|AIza[\w-]{30,}|(?:sk|pk|rk)_(?:live|test)_\w{10,}|npm_\w{30,}|hf_\w{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g, GONE],
  // The password in an address: https://name:password@place
  [/(\b[a-z][a-z\d+.-]{1,20}:\/\/)[^\s/@:"'`]{0,100}:[^\s/@"'`]{1,200}@/gi, `$1${GONE}@`],
  [new RegExp(`((?:${NAMES})\\w{0,20}["']?\\s{0,4}[:=]\\s{0,4}["'\`])[^"'\`\\n]{4,}(["'\`])`, 'gi'), `$1${GONE}$2`],
  // Without quotation marks, as in a settings file or a sentence. "token = next" and "maxToken = 4096" are code, so letters and digits have to be in it.
  [new RegExp(`((?:${NAMES})(?:\\s{0,4}[:=]\\s{0,4}|\\s+is:?\\s+))(?=${BARE}{0,60}\\d)(?=${BARE}{0,60}[a-z])${BARE}{4,}(?![(\\w[])`, 'gi'), `$1${GONE}`],
  [new RegExp(`(\\b(?:password|passcode|pin)(?:\\s{0,4}[:=]\\s{0,4}|\\s+is:?\\s+))(?=${BARE}{0,60}\\d)${BARE}{4,}(?![(\\w[])`, 'gi'), `$1${GONE}`],
  // A long mix of small letters, capitals and digits in quotation marks.
  [/(["'`])(?=(?:[^"'`\n\d]{0,200}\d){3})(?=[^"'`\n]{0,200}[a-z])(?=[^"'`\n]{0,200}[A-Z])[\w+/=-]{28,}\1/g, `$1${GONE}$1`],
];

/** Card numbers have a check digit, so another long number is seldom taken for one. */
function isCard(s: string): boolean {
  const d = s.replace(/\D/g, ''); if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return false;
  let sum = 0; for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
}
/** So do bank account numbers (IBAN). */
function isAccount(s: string): boolean {
  const t = s.replace(/ /g, ''), turned = t.slice(4) + t.slice(0, 4); let r = 0;
  for (const c of turned) for (const n of String(Number.parseInt(c, 36))) r = (r * 10 + Number(n)) % 97;
  return r === 1;
}
const me = (() => { try { return os.userInfo().username; } catch { return ''; } })();

/** Only keys and passwords, for code that is about to leave this PC (see review.ts). Everything else stays, or whoever reads the code would find faults that are not in it. */
export function withoutKeys(text: string): { text: string; found: number } {
  let s = text; for (const [what, by] of KEYS) s = s.replace(what, by);
  s = mask(s);
  const n = (t: string) => t.match(/\[hidden\]/g)?.length ?? 0;
  return { text: s, found: Math.max(0, n(s) - n(text)) };
}

/** The text without keys, passwords, mail addresses, phone, card, bank and social security numbers, internet addresses of computers, and names of user folders. */
export function clean(text: string): string {
  let s = text; for (const [what, by] of KEYS) s = s.replace(what, by);
  s = mask(s)
    .replace(/[\w.+-]{1,64}@(?:[a-z\d-]{1,63}\.){1,5}[a-z]{2,24}\b/gi, m => (/^git@|@(?:[\w-]+\.)*example\.\w+$/i.test(m) ? m : '[email]'))
    .replace(/\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,3})?\b/g, m => (isAccount(m) ? '[account]' : m))
    .replace(/(?<![\w.])[2-6](?:[ -]?\d){12,18}(?!\w|\.\d)/g, m => (isCard(m) ? '[card]' : m))
    .replace(/(?<![\w.-])\d{3}-\d{2}-\d{4}(?![\w-])/g, '[number]')
    .replace(/(?<![\w.+-])\+[1-9]\d{0,2}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d{2,4}(?:[ .-]?\d{2,4}){1,4}(?![\w-])/g, (m, at: number, all: string) => (m.replace(/\D/g, '').length < 8 || (/^$|\n/.test(all.slice(Math.max(0, at - 1), at)) && !/[ .-]/.test(m)) ? m : '[phone]')) // a new line of a change starts with "+"
   
    .replace(/(?<![\w.-])(?:\(\d{3}\) ?|\d{3}[-.])\d{3}[-.]\d{4}(?![\w-])/g, '[phone]')
    .replace(/(?<![\w.-])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w-]|\.\w)/g, m => (/^(?:127\.|0\.0\.0\.0$|255\.)/.test(m) ? m : '[address]'))
    .replace(/((?:\b[A-Za-z]:[\\/]{1,2}[Uu]sers|(?<![\w.}])\/(?:Users|home))[\\/]{1,2})(?!\[|Public\b|Shared\b)[^\\/\s"'`:*?<>|]+/g, '$1[name]');
  // The name of the owner's own account on this PC, wherever it stands.
  if (me.length > 3 && !/^(?:root|admin|administrator|user|owner|guest|test|runner)$/i.test(me)) s = s.replace(new RegExp(`(?<![\\w])${me.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}(?!\\w)`, 'gi'), '[name]');
  return s;
}
