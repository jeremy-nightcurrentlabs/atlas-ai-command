// Web addresses that were said aloud. What writes down speech hears words, so "atlas A I command dot com" comes as three words and an ending, and
// a name that is spelled comes as letters with lines between them. Here they are put together again. When more than one address may be meant,
// all of them are given back, and the person chooses before anything is opened. Nothing here knows a screen or a network.

/** Endings of addresses. Those that are more often the ending of a file, such as .md, .py or .sh, are left out. */
const ENDINGS = new Set('com org net co io ai dev app info biz me tv xyz online shop store site blog cloud tech news edu gov mil int eu us uk ca au nz ie de at ch fr es it pt nl be dk se no fi pl cz sk hu ro bg gr tr ua ru jp kr cn tw hk in id vn th br mx ar cl za il ae live page wiki gg fm to ly link space world today life art design games'.split(' '));
/** After one of these a new name begins. */
const BEFORE = new Set(('um uh er to open visit site website page address webpage homepage url link on from of for is its it\'s was be called named spelled spelt says say said see show me check read about find search browse load reload and or with into in by the this that using use via like than then meant mean means try get go out not no know yes okay ok please now www compare download fetch look summarize watch follow'
  + ' instead actually just again atlas\'s domain host server against between off buy order sell price prices does do did is are what where how why when if can could would should will').split(' '));
/** Sites that many people name. A name that sounds almost like one of them is asked about. */
const COMMON = 'atlasaicommand.com google.com youtube.com wikipedia.org amazon.com ebay.com reddit.com github.com gitlab.com facebook.com instagram.com linkedin.com netflix.com openai.com huggingface.co stackoverflow.com microsoft.com apple.com nytimes.com bbc.com cnn.com weather.com craigslist.org walmart.com target.com bestbuy.com newegg.com homedepot.com lowes.com etsy.com autotrader.com cars.com cargurus.com carvana.com zillow.com realtor.com paypal.com espn.com imdb.com spotify.com twitch.tv npmjs.com cloudflare.com ollama.com anthropic.com claude.ai yahoo.com bing.com duckduckgo.com expedia.com booking.com airbnb.com tripadvisor.com costco.com'.split(' ');
const WRONG = /\b(?:wrong|not (?:that|the right|it)|spell(?:ed|ing|s)?|spelt|meant|misheard|incorrect|website|web ?site|web address)\b/i;
const MOST = 4;

const single = w => /^[a-z\d]$/i.test(w), spelled = w => /^(?:[a-z\d]-)+[a-z\d]*$/i.test(w) || /^[a-z\d]+(?:-[a-z\d]){2,}(?:-[a-z\d]+)?$/i.test(w);
const clean = w => w.toLowerCase().replace(/^[^a-z\d]+|[^a-z\d]+$/g, '');
/** How many letters have to be changed, put in or left out. */
export function apart(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length];
}
const nameOf = host => host.slice(0, host.lastIndexOf('.'));
/** Those that sound like this one. */
function near(host, known, far = 0) { const n = nameOf(host).replaceAll('.', ''); return known.map(k => [k, apart(n, nameOf(k).replaceAll('.', ''))]).filter(([k, d]) => d <= Math.max(far, Math.floor(Math.min(n.length, nameOf(k).length) / 5)) && d < n.length / 2).sort((a, b) => a[1] - b[1]).map(([k]) => k); }

/** "dot com", "slash guides", "w w w" and "M as in Mary", as they are written. */
function written(text) {
  return text.replaceAll(/\s*\bdot\s+([a-z]{2,10})\b/gi, (all, e) => (ENDINGS.has(e.toLowerCase()) ? `.${e}` : all)).replaceAll(/\bw[\s-]*w[\s-]*w[\s.]+/gi, 'www.').replaceAll(/\b([a-z]),? as in [a-z]+\b,?/gi, '$1')
    .replaceAll(/\s+dash\s+(?=\S*(?:\s+\S+)?\.[a-z]{2})/gi, '-');
}

/**
 * The address in these words. null: there is none. { sure, options, put(host) }: options has the likeliest first, and put() gives the words with
 * the chosen one in its place. last: the address before, for a correction that leaves out the ending. known: others the person has used.
 */
export function addressIn(said, { known = [], last = '', english = true } = {}) {
  if (String(said ?? '').length > 2000) return null; const text = written(String(said ?? '')), all = [...new Set([...known, ...COMMON])];
  if (/\be-?mail\b|\S@\S/i.test(text)) return null;
  const m = /((?:https?:\/\/)?[^\s/]*[a-z\d])\.([a-z]{2,10})(?![a-z\d])((?:\/[^\s?!,]*)?(?:(?:\s+(?:forward\s+)?slash\s+|\/)[\w.-]+)*)/gi; let hit = null;
  for (const x of text.matchAll(m)) if (ENDINGS.has(x[2].toLowerCase()) && /[a-z]/i.test(x[1])) { hit = x; break; }
  if (!hit) return correction(text, all, last);
  const head = text.slice(0, hit.index), words = head.split(/\s+/).filter(Boolean), ending = '.' + hit[2].toLowerCase(), path = hit[3].replaceAll(/\s+(?:forward\s+)?slash\s+/gi, '/').replaceAll(/\s/g, '').replace(/[.,;:/]+$/, '').toLowerCase();
  let own = hit[1].replace(/^[("'“‘]+/, ''); const scheme = /^https?:\/\//i.test(own) || /^www\./i.test(own); own = own.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replaceAll(/['’]/g, '');
  // Which words before it may belong to it? Letters always do, other words as far back as a word that begins something new.
  const parts = []; let at = words.length;
  while (at > 0 && parts.length < 16 && !scheme) {
    const raw = words[at - 1], w = clean(raw), letter = single(w) || spelled(raw.replace(/[,.]$/, ''));
    if (!w || /[.?!:;]$/.test(raw) || (/,$/.test(raw) && !letter)) break;
    // "at" belongs to "look at", but after a name it may be a misheard piece of it.
    const begins = BEFORE.has(w) || (w === 'at' && (at < 2 || /^(?:look|looking|looks|me|it|them|page|is|are|find|found|see|sold|shop|prices?)$/.test(clean(words[at - 2]))));
    if (!letter && (begins || !english || parts.filter(p => !p.letter).length >= 4)) break;
    parts.unshift({ text: w.replaceAll('-', ''), letter, raw: words[at - 1] }); at--;
  }
  const odd = spelled(own) || /[a-z][A-Z]/.test(own) || /[a-z]-[a-z]$/i.test(own), me = (spelled(own) ? own.replaceAll('-', '') : own).toLowerCase(), options = [];
  const add = host => { if (nameOf(host).length > 1 && /^[a-z\d](?:[a-z\d.-]*[a-z\d])?$/.test(nameOf(host)) && !options.includes(host)) options.push(host); };
  const from = Array.from({ length: parts.length + 1 }, (_, i) => parts.slice(i).map(p => p.text).join('') + me + ending), exact = from.find(x => all.includes(x));
  const letters = parts.findIndex(p => p.letter), sure = exact ? true : !parts.length && !odd && (scheme || !near(from[0], all).length);
  if (exact) add(exact); else { for (const x of from) for (const n of near(x, all, odd || letters >= 0 ? 2 : 0).slice(0, 2)) add(n); if (letters >= 0) add(from[letters]); if (parts.some(p => p.text === 'at')) add(parts.map(p => (p.text === 'at' ? 'a' : p.text)).join('') + me + ending); for (const x of from) add(x); if (spelled(own)) add(own.toLowerCase() + ending); }
  const list = (sure ? options.slice(0, 1) : options.slice(0, MOST)).map(x => x + path);
  return list.length ? { sure, options: list, put: host => put(words, parts.length, at, host, text.slice(hit.index + hit[0].length)) } : null;
}
function put(words, n, at, host, rest) { return [...words.slice(0, at), host].join(' ') + rest; }

/** "No, it's spelled A I atlas assistant": the ending is that of the address before. */
function correction(text, all, last) {
  if (!last) return null; const words = text.split(/\s+/).filter(Boolean), isLetter = w => single(clean(w)) || spelled(w.replace(/[,.?!]$/, ''));
  let from = words.findLastIndex(w => /^(?:it's|its|is|spelled|spelt|meant|mean|means|said|called|no)[,:.]?$/i.test(w)) + 1; const n = words.slice(from).filter(isLetter).reduce((sum, w) => sum + clean(w).replaceAll('-', '').length, 0);
  if (!from && n >= words.length - 1) from = 0; else if (!from) return null;
  const rest = words.slice(from); if (!rest.length || rest.length > 24 || (!WRONG.test(text) && n < 2)) return null;
  const name = rest.map(w => clean(w).replaceAll('-', '')).join(''), ending = '.' + last.split('/')[0].split('.').at(-1); if (name.length < 3 || name.length > 40) return null;
  const host = name + ending, options = [...new Set([...near(host, all, 2), host])].filter(x => x !== last).slice(0, MOST); if (!options.length || (n < 2 && rest.length > 5)) return null;
  return { sure: false, options, put: x => [...words.slice(0, from), x].join(' ') + '.' };
}

/** An answer to "which one did you mean?": the place of an option, 'no' for none of them, or null for something else. */
export function which(said, many) {
  const t = String(said ?? '').toLowerCase().replaceAll(/[^a-z\d\s]/g, '').replaceAll(/\b(?:the|one|please|it is|its|i meant|i mean|take|number|option|uh|um|atlas|open|use)\b/g, ' ').replaceAll(/\s+/g, ' ').trim(), raw = String(said ?? '').toLowerCase();
  const names = [['first', '1', '1st', 'top'], ['second', '2', 'two', '2nd', 'middle'], ['third', '3', 'three', '3rd'], ['fourth', '4', 'four', '4th']], i = names.findIndex(l => l.includes(t));
  if (i >= 0) return i < many ? i : 'no'; if (t === 'last' || t === 'bottom') return many - 1; if (!t && /\bone\b/.test(raw)) return 0;
  if (/^(?:yes|yeah|yep|yup|correct|right|thats right|thats it|thats|exactly|sure|ok|okay|yes (?:thats )?(?:right|correct|it)|yes thats)$/.test(t)) return 0;
  if (/^(?:no|nope|none|neither|none of (?:them|those|these)|wrong|no none of (?:them|those|these))$/.test(t)) return 'no'; return null;
}

// ---------- not finished yet

const HANGS = new Set('um uh er erm hmm uhm äh ähm euh este and or but the a an to of for with from in on at by my your is are was it\'s its that which who so because if then than as like about into dot slash dash comma und oder der die das mit für von zu et ou le la les de du avec pour y o el con para e il di per het een en met och eller att'.split(' '));
/** Do these words stop in the middle: after "um" or "and", or while something is spelled? */
export function hangs(t) {
  const words = String(t ?? '').trim().split(/\s+/); if (!words[0]) return false; const last = words.at(-1), w = last.toLowerCase().replace(/[.,;:!?…]+$/, '');
  if (/(?:\.\.|…|,|-)$/.test(last) || /^(?:um+|uh+|er+m?|h?m+|uhm)$/.test(w)) return true; if (/[?!]$/.test(last)) return false;
  if (HANGS.has(w) && !/\.$/.test(last)) return true;
  const letter = x => x !== undefined && (/^[a-z\d][.,]?$/i.test(x) || spelled(x.replace(/[.,]$/, ''))); return letter(last) && (spelled(last.replace(/[.,]$/, '')) || letter(words.at(-2)));
}
