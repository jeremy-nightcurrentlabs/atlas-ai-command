// What is said about things that were found: the best prices, then the lists, cheapest first. And reading several searches in one line.
import { findLine, type News, type Saved } from './finds.ts';
import { HomeError, sayWords, SERVICES, type Find, type Kind, type Looked, type Spec } from './search.ts';

const usd = (n: number) => `$${n.toLocaleString('en-US')}`;
export const MOST_AT_ONCE = 4;
/** "desk under 200, floor lamp, on ikea.com" is two things. A number, a list of shops, or only a limit after a comma belongs to what stands before it. */
export function severalThings(input: string): string[] {
  if (input.length > 600) throw new HomeError(400, 'That is too long. Use up to 600 letters.');
  const out: string[] = [];
  for (const raw of input.split(/,(?!\d{3}(?!\d))/)) {
    const x = raw.replace(/\s+/g, ' ').trim(); if (!x) continue;
    const more = /^(?:(?:or|and) )?(?:[a-z0-9-]+\.)+[a-z]{2,}(?= |$)/i.test(x) || /^(?:used|new|brand new|refurbished|nearby|(?:for )?local pickup|within \d.*|near (?:me|home|here|\d{5}).*|(?:under|below|less than|up to|max|over|above|more than|at least|min|between|from) \$?\d.*|\$\d.*|(?:on|at) (?:[a-z0-9-]+\.)+[a-z]{2,}.*)$/i.test(x);
    if (more && out.length) out[out.length - 1] += `${/^(?:(?:or|and) )?(?:[a-z0-9-]+\.)+[a-z]{2,}/i.test(x) ? ', ' : ' '}${x.replace(/^(?:or|and) /i, '')}`; else out.push(x);
  }
  if (out.length > MOST_AT_ONCE) throw new HomeError(400, `I can look for up to ${MOST_AT_ONCE} things at once.`);
  return out;
}

/** Listings of eBay stand in a part of their own, as its rules want. */
export function parts(kind: Kind, finds: Find[]): { name: string; finds: Find[] }[] {
  return [{ name: kind === 'car' ? 'At dealers' : 'In shops', finds: finds.filter(f => !f.from) }, { name: 'From sellers on eBay', finds: finds.filter(f => f.from === 'ebay') }, { name: 'On Facebook Marketplace', finds: finds.filter(f => f.from === 'facebook') }].filter(x => x.finds.length);
}
/** extra: more lines about one find, by its key. */
const listing = (f: Find, was: number | null, extra: Map<string, string[]>) => [findLine(f, was), ...(extra.get(f.key) ?? [])].join('\n');
export function sayLooked(kind: 'item' | 'car', spec: Spec, l: Looked, most: number, extra = new Map<string, string[]>()): string {
  const words = sayWords(kind, spec), all = parts(kind, l.finds), out: string[] = [];
  if (l.finds.length) {
    out.push(`${l.finds.length === 1 ? 'One thing' : `${l.finds.length} things`} for "${words}", cheapest first:`);
    if (kind === 'item' && l.finds.length > 1) {
      // What cannot be had by post says so in its own line, and never stands as the best price without it.
      const best = (c: 'new' | 'used') => l.finds.find(f => (c === 'used' ? f.cond === 'used' : f.cond !== 'used') && f.way !== 'pickup'), n = best('new'), u = best('used'), at = (f: Find) => `${usd(f.price!)} at ${f.where}${f.from ? `, ${f.note}` : ''}`;
      const lines = [n ? `Best new price: ${at(n)}${n.cond ? '' : ' (the shop does not say if it is new)'}` : '', u ? `Best used price: ${at(u)}` : ''].filter(Boolean); if (lines.length) out.push(lines.join('\n'));
    }
    for (const p of all) out.push(...(all.length > 1 || p.finds[0].from ? [`${p.name}:`] : []), ...p.finds.slice(0, all.length > 1 ? Math.max(2, Math.ceil(most / 2)) : most).map(f => listing(f, null, extra)));
  } else out.push(l.trouble?.length ? `I found nothing for "${words}", but I could not look everywhere.` : `I found nothing for "${words}" with a price I could check.`);
  if (l.near.length && (kind === 'car' || !l.finds.length)) out.push(kind === 'car' ? `Worth a look, though not quite what you asked for:` : 'Just over your price:', ...l.near.slice(0, 3).map(f => (f.off ? `${f.off[0].toUpperCase()}${f.off.slice(1)}:\n` : '') + listing(f, null, extra)));
  if (l.trouble?.length) out.push(`Not everything worked: ${l.trouble.join(' ')}`);
  if (l.note) out.push(l.note);
  return out.join('\n\n');
}

/** What is told in a room when a kept search found something. */
export function sayNews(s: Saved, n: News[], most: number, extra: Map<string, string[]>): { head: string; lines: string[]; more: number; text: string } {
  const what = sayWords(s.kind, s.spec), sure = n.filter(x => !x.near), near = n.filter(x => x.near), top = sure.slice(0, most), more = sure.length - top.length;
  const head = sure.length ? `${sure.length === 1 ? 'Something new' : `${sure.length} new things`} for "${what}"` : `Worth a look for "${what}"`;
  const one = (x: News) => (x.state === 'inrange' ? 'This one was not quite what you asked for, and now it is:\n' : '') + listing(x.find, x.was, extra), groups = parts(s.kind, top.map(x => x.find));
  const body: string[] = [];
  for (const g of groups) body.push(...(groups.length > 1 || g.finds[0].from ? [`${g.name}:`] : []), ...g.finds.map(f => one(top.find(x => x.find === f)!)));
  if (more) body.push(`And ${more} more on the Home screen.`);
  if (near.length) body.push(...(sure.length ? ['Worth a look, though not quite what you asked for:'] : ['Not quite what you asked for, but close:']), ...near.map(x => `${x.find.off![0].toUpperCase()}${x.find.off!.slice(1)}:\n${one(x)}`));
  return { head, more, lines: [...top, ...near].slice(0, most).map(x => `${x.near ? 'Worth a look: ' : ''}${x.find.title}: ${usd(x.find.price!)}${x.was !== null ? `, was ${usd(x.was)}` : ''}`), text: `${head}:\n\n${body.join('\n\n')}` };
}
export const serviceNames = (kind: 'item' | 'car') => `${SERVICES[kind].name}, ${kind === 'item' ? `${SERVICES.reader.name}, ` : ''}${SERVICES.ebay.name} or ${SERVICES.market.name}`;

/** The words to look for the same thing elsewhere: the name of it, without what a shop adds at the end. */
export const nameFor = (title: string) => title.split(/ [|\u2013\u2014] /)[0].replace(/[^\p{L}\p{N}.' -]+/gu, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 10).join(' ').slice(0, 110);
const signs = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(x => x.length > 1);
/** The same thing: every number of its name, and at least three of four words. */
export function sameThing(title: string, name: string): boolean { const has = new Set(signs(title)), want = [...new Set(signs(name))]; return want.length > 0 && want.every(w => !/\d/.test(w) || has.has(w)) && want.filter(w => has.has(w)).length >= want.length * 0.75; }
export function sayElsewhere(name: string, l: Looked, not: string): string {
  const other = l.finds.filter(f => (f.from || f.where !== not) && f.way !== 'pickup' && sameThing(f.title, name)), sure = other.filter(f => f.stock), unsure = other.length - sure.length, out: string[] = [];
  out.push(sure.length ? `"${name}" elsewhere, in stock, cheapest first:` : `I found no other place that says it has "${name}" in stock.`);
  const all = parts('item', sure); for (const p of all) out.push(...(all.length > 1 || p.finds[0].from ? [`${p.name}:`] : []), ...p.finds.slice(0, 4).map(f => findLine(f)));
  if (unsure) out.push(`${unsure} more ${unsure === 1 ? 'shop shows a price but does' : 'shops show a price but do'} not say whether it is in stock: ${other.filter(f => !f.stock).slice(0, 3).map(f => f.url).join(' , ')}`);
  if (l.trouble?.length) out.push(`Not everything worked: ${l.trouble.join(' ')}`);
  if (sure.length) out.push('Compare the names yourself: sizes and versions often share one.');
  return out.join('\n\n');
}
