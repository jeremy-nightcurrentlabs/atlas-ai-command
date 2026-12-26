// What is on its way to the owner, read from the emails of shops and carriers.
//
// The searches are written here, a number counts only when it is built the way its carrier builds them, and the newest
// email that says something about a parcel decides. No model takes part. What an email says was written by others, and
// false parcel emails are common: so no link of an email is ever passed on. The link to follow a parcel is made here.
import type { Email } from '../mail/message.ts';

export type Letter = { at: number; email: Email };
export type State = 'delivered' | 'out' | 'moving' | 'soon' | 'trouble';
export type Parcel = { carrier: string; number: string; link: string; shop: string; state: State | ''; at: number; due: string; dueAt: number };
export const DAYS = 21, MOST = 80;
/** Any of these makes an email worth a look. */
export const SEARCHES: [string, string][] = [...['ups.com', 'usps.com', 'fedex.com', 'dhl.com', 'ontrac.com', 'shipment-tracking@amazon', 'order-update@amazon', 'shippo', 'shopify'].map((x): [string, string] => ['FROM', x]), ...['shipped', 'shipment', 'delivery', 'delivered', 'package', 'parcel', 'tracking', 'on its way', 'on the way'].map((x): [string, string] => ['SUBJECT', x])];

const digits = (s: string) => s.replace(/\D/g, '');
const mod10 = (n: string) => { let sum = 0; for (let i = n.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(n[i]) * w; return (10 - (sum % 10)) % 10 === Number(n.at(-1)); };
export function upsOk(n: string): boolean { let sum = 0; [...n.slice(2, 17)].forEach((c, i) => { const v = /\d/.test(c) ? Number(c) : (c.charCodeAt(0) - 63) % 10; sum += i % 2 ? v * 2 : v; }); return /^1Z[0-9A-Z]{15}\d$/.test(n) && (10 - (sum % 10)) % 10 === Number(n[17]); }
export const uspsOk = (n: string) => /^9[1-5]\d{18}(?:\d\d)?$/.test(n) && mod10(n);
export function postOk(n: string): boolean { const m = /^[A-Z]{2}(\d{8})(\d)[A-Z]{2}$/.exec(n); if (!m) return false; const r = 11 - ([...m[1]].reduce((s, c, i) => s + Number(c) * [8, 6, 4, 2, 3, 5, 9, 7][i], 0) % 11); return (r === 10 ? 0 : r === 11 ? 5 : r) === Number(m[2]); }
export function fedexOk(n: string): boolean { if (/^\d{12}$/.test(n)) return ([...n.slice(0, 11)].reduce((s, c, i) => s + Number(c) * [3, 1, 7][i % 3], 0) % 11) % 10 === Number(n[11]) && !/^(\d)\1+$/.test(n); return /^\d{15}$/.test(n) && mod10(n) && !/^0+$/.test(n); }
export const dhlOk = (n: string) => /^[1-9]\d{9}$/.test(n) && Number(n.slice(0, 9)) % 7 === Number(n[9]);

/** The parcel numbers in a text. FedEx and DHL numbers look like any other number, so those count only next to the word tracking in an email about that carrier. */
export function numbers(input: string, from = ''): { carrier: string; number: string; link: string }[] {
  const text = input.slice(0, 60_000), out = new Map<string, { carrier: string; number: string; link: string }>(), add = (carrier: string, number: string, link: string) => { if (out.size < 30) out.set(number, { carrier, number, link }); };
  for (const m of text.matchAll(/(?<![A-Za-z0-9])1Z(?: ?[0-9A-Za-z]){16}(?![A-Za-z0-9])/gi)) { const n = m[0].replace(/ /g, '').toUpperCase(); if (upsOk(n)) add('UPS', n, `https://www.ups.com/track?tracknum=${n}`); }
  for (const m of text.matchAll(/(?<!\d)9[1-5](?:[ -]?\d){18,20}(?!\d)/g)) { const n = digits(m[0]); if (uspsOk(n)) add('USPS', n, `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`); }
  for (const m of text.matchAll(/(?<![A-Za-z0-9])[A-Z]{2}\d{9}[A-Z]{2}(?![A-Za-z0-9])/g)) if (postOk(m[0])) add(m[0].endsWith('US') ? 'USPS' : 'Post', m[0], `https://tools.usps.com/go/TrackConfirmAction?tLabels=${m[0]}`);
  for (const m of text.matchAll(/(?<![A-Za-z0-9])TBA\d{12}(?!\d)/g)) add('Amazon', m[0], '');
  if (/amazon/i.test(from)) for (const m of text.matchAll(/(?<![\d-])\d{3}-\d{7}-\d{7}(?![\d-])/g)) add('Amazon order', m[0], '');
  const fedex = /fedex/i.test(from + text), dhl = /\bdhl\b/i.test(from + ' ' + text);
  if (fedex || dhl) for (const m of text.matchAll(/(?<!\d)(?:\d{4} \d{4} \d{4}|\d{15}|\d{12}|\d{10})(?!\d)/g)) {
    const n = digits(m[0]); if (!/track|waybill|shipment/i.test(text.slice(Math.max(0, m.index - 80), m.index))) continue;
    if (fedex && fedexOk(n)) add('FedEx', n, `https://www.fedex.com/fedextrack/?trknbr=${n}`); else if (dhl && dhlOk(n)) add('DHL', n, `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${n}`);
  }
  return [...out.values()];
}

/** What a sentence says about a parcel, or ''. "Will be delivered" is not "delivered". */
export function stateOf(s: string): State | '' {
  const t = s.toLowerCase().replace(/\s+/g, ' ').slice(0, 3000);
  if (/\b(?:delivery attempt(?:ed)?|(?:could|can)(?: ?not|n['’]t) (?:be )?deliver(?:ed)?|unable to deliver|undeliverable|delivery (?:exception|problem|failed)|(?:has been |is |was )?delayed|returned to sender|not delivered|(?:was|has)n['’]t (?:been )?delivered)\b/.test(t)) return 'trouble';
  if (/\bout for delivery\b/.test(t)) return 'out';
  for (const m of t.matchAll(/\bdelivered\b/g)) if (!/^[^.!?]{0,80}\?/.test(t.slice(m.index, m.index + 100)) && !/\b(?:be|get|gets|getting|being|when|once|until|if|not|yet|after|expected|scheduled|estimated)(?: \w+)?[ :]*$/.test(t.slice(Math.max(0, m.index - 30), m.index)) && !/^ (?:by|on or before|between|within|tomorrow|soon|in \d)\b/.test(t.slice(m.index + 9, m.index + 30))) return 'delivered';
  if (/\b(?:has |have |was |were |just |is |are |been )*shipped\b(?! (?:by|when|once|separately|soon))|\b(?:on (?:its|the|their) way|in transit|has left|dispatched|arriving|arrives|picked up by)\b/.test(t) && !/\b(?:will be|not yet|when it(?:'s| is| has)?|once it(?:'s| is| has)?|before it(?:'s| is| has)?|as soon as (?:it|your order)(?:'s| is| has)?) shipped\b/.test(t)) return 'moving';
  if (/\b(?:label (?:has been |was |is )?created|preparing (?:your|for) ship|will be shipped|getting ready to ship)\b/.test(t)) return 'soon';
  return '';
}
const DATE = '(?:today|tomorrow|(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:mon|tue|wed|thu|fri|sat|sun)\\b)?,? ?(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}\\.? \\d{1,2}|\\d{1,2}/\\d{1,2})|(?:mon|tues|wednes|thurs|fri|satur|sun)day)';
const DUE = new RegExp(`\\b(?:arriv(?:es|ing|al)|expected|estimated|scheduled|delivery (?:date|day)|deliver(?:y|ed)? by)(?: (?:for|delivery|arrival|date|day|by|on|is))*:? {0,3}(?:by |on )?(${DATE})(?![a-z])`, 'i');
const dueOf = (s: string) => (DUE.exec(s.slice(0, 6000).replace(/\s+/g, ' '))?.[1] ?? '').replace(/^,? /, '');
const CARRIERS = /(?:^|[.@])(?:ups|usps|fedex|dhl|ontrac)\.(?:com|gov)$/i;
const shown = (s: string, max: number) => s.replace(/(?:https?:\/\/|www\.)\S+/gi, '').replace(/\b[\w-]+(?:\.[\w-]+)+(?:\/\S*)?/g, x => (/^\d/.test(x) ? x : x.replace(/\./g, ' '))).replace(/\s+/g, ' ').trim().slice(0, max);

/** The parcels these emails are about, and shop emails that speak of one without a number that can be checked. */
export function readParcels(letters: Letter[]): { parcels: Parcel[]; loose: { shop: string; subject: string; state: State; at: number }[]; forged: number } {
  const all = new Map<string, Parcel>(), loose: { shop: string; subject: string; state: State; at: number }[] = []; let forged = 0;
  for (const { at, email: e } of [...letters].sort((a, b) => a.at - b.at)) {
    if (e.proven === false) { forged++; continue; }
    const host = e.from.address.split('@')[1] ?? '', shop = CARRIERS.test(host) ? '' : shown(e.from.name || host.replace(/\.\w+$/, ''), 50), body = e.text.slice(0, 40_000);
    const found = numbers([e.subject, body, ...e.links.slice(0, 200).map(l => l.url.slice(0, 1000))].join('\n'), `${host} ${e.from.name}`);
    // An email about several parcels says in its text which is where, and only a person can read that. Its subject counts for all.
    const own = found.filter(f => f.carrier !== 'Amazon order'), one = (own.length || found.length) === 1, state = stateOf(e.subject) || (one ? stateOf(body.slice(0, 1500)) : ''), due = one ? dueOf(`${e.subject}. ${body}`) : '';
    for (const f of own.length ? own : found) {
      const had = all.get(f.number), p: Parcel = had ?? { ...f, shop: '', state: '', at, due: '', dueAt: 0 };
      p.shop ||= shop; if (state) { p.state = state; p.at = at; } if (due) { p.due = due; p.dueAt = at; }
      all.set(f.number, p);
    }
    if (!found.length && stateOf(e.subject)) loose.push({ shop, subject: shown(e.subject, 100), state: stateOf(e.subject) as State, at });
  }
  return { parcels: [...all.values()].sort((a, b) => b.at - a.at), loose: loose.reverse(), forged };
}
const SAYS: Record<State | '', string> = { delivered: 'delivered', out: 'out for delivery', moving: 'on its way', soon: 'not sent yet', trouble: 'there is a problem with the delivery', '': 'no news yet' };
const ORDER: (State | '')[] = ['trouble', 'out', 'moving', 'soon', ''], day = (ms: number) => new Date(ms).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

export function sayParcels(letters: Letter[], now: number, notes: string[]): string {
  const { parcels, loose, forged } = readParcels(letters), recent = now - 3 * 86_400_000;
  const line = (p: Parcel) => `- ${p.carrier} ${p.number}${p.shop ? `, from ${p.shop}` : ''}: ${SAYS[p.state]} (email of ${day(p.at)})${p.due && p.state !== 'delivered' ? `. On ${day(p.dueAt)} the email said it comes: ${p.due}` : ''}${p.link && p.state !== 'delivered' ? `\n  ${p.link}` : ''}`;
  const coming = parcels.filter(p => p.state !== 'delivered').sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.at - a.at), there = parcels.filter(p => p.state === 'delivered' && p.at >= recent), other = loose.filter(l => l.state !== 'delivered' || l.at >= recent), out: string[] = [];
  if (coming.length) out.push(['On the way:', ...coming.slice(0, 15).map(line), ...(coming.length > 15 ? [`And ${coming.length - 15} more.`] : [])].join('\n'));
  if (there.length) out.push(['Delivered in the last three days:', ...there.slice(0, 10).map(line), ...(there.length > 10 ? [`And ${there.length - 10} more.`] : [])].join('\n'));
  if (other.length) out.push(['Emails about a parcel, without a number I could check:', ...other.slice(0, 5).map(l => `- ${l.shop || 'A carrier'}, ${day(l.at)}: "${l.subject}"`), ...(other.length > 5 ? [`And ${other.length - 5} more.`] : [])].join('\n'));
  if (!out.length) out.push(`I found no parcel on its way in the emails of the last ${DAYS} days${notes.length ? ' that I could read' : ''}.`);
  if (forged) out.push(`I left out ${forged === 1 ? 'one email' : `${forged} emails`} that did not really come from the sender it names. Do not open its links.`);
  return [...out, ...notes].join('\n\n');
}
