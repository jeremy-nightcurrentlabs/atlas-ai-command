// "Make that a file": an answer, or a part of one, as a file that is sent into the room. Built in memory; nothing is put on the disk here.
import { toHtml } from './html.ts';

export type Ext = 'md' | 'txt' | 'html' | 'csv' | 'json';
export type Made = { name: string; type: string; data: Buffer };
export type Kept = { about: string; text: string };
export const MOST_FILE = 512 * 1024;
const TYPES: Record<Ext, string> = { md: 'text/markdown', txt: 'text/plain', html: 'text/html', csv: 'text/csv', json: 'application/json' };
const EXTS: Record<string, Ext> = { md: 'md', markdown: 'md', txt: 'txt', text: 'txt', plain: 'txt', html: 'html', htm: 'html', web: 'html', csv: 'csv', spreadsheet: 'csv', json: 'json' };
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** What ".file ..." asks for: a name, and which kind of file. */
export function readFileWords(rest: string): { words: string; ext: Ext | null } {
  let s = rest.replace(/\s+/g, ' ').trim().slice(0, 200), ext: Ext | null = null; const kind = (w: string) => (Object.hasOwn(EXTS, w.toLowerCase()) ? EXTS[w.toLowerCase()] : null);
  const dot = /\.([a-z]{2,8})$/i.exec(s), as = /(?:^| )(?:as|in) (?:an? )?([a-z]+)(?: file)?$/i.exec(s);
  if (dot) { ext = kind(dot[1]); if (!ext) throw bad('I can make .md, .txt, .html, .csv and .json files.'); s = s.slice(0, dot.index); }
  else if (as && (ext = kind(as[1]))) s = s.slice(0, as.index);
  else if ((ext = kind(s))) s = '';
  s = s.replace(/^(?:the|my|our|that|this|it|last answer|the last answer)(?: |$)/i, '').trim();
  return { words: /^(?:last )?answer$/i.test(s) ? '' : s, ext };
}
/** "Make that a file", "send me that as a csv file called shopping": the same in plain words. null: something else was meant. */
export function readFileAsk(text: string): { words: string; ext: Ext | null } | null {
  if (text.length > 160) return null;
  const m = /^(?:please )?(?:(?:can|could|would|will) you (?:please )?)?(?:make|turn|send|save|give|put|export)(?: me| us)? (?:that|this|it|your (?:last )?answer|the last answer)(?: to (?:me|us))? ?(?:in ?to |as |in |to )?(?:an? |the )?(?:(markdown|md|text|txt|plain text|html|web|csv|json) ?)?(?:file|download|attachment)(?: (?:called|named) ["']?([^"'?!]{1,80})["']?)?(?: please)?[?!. ]*$/i.exec(text.trim());
  if (!m) return null;
  const named = m[2] ? readFileWords(m[2]) : { words: '', ext: null };
  return { words: named.words, ext: named.ext ?? (m[1] ? EXTS[m[1].toLowerCase().split(' ')[0]] : null) };
}

/** A name every computer takes: letters, digits, spaces and dashes. */
export function safeName(words: string, ext: Ext, now: number): string {
  const d = new Date(now), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const s = words.normalize('NFC').slice(0, 200).replace(/[^\p{L}\p{M}\p{N}_-]+/gu, ' ').trim().slice(0, 60).replace(/ +/g, '-').replace(/^[-_]+|[-_]+$/g, '');
  return `${!s || /^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? `atlas-answer-${day}` : s}.${ext}`;
}

/** A whole web page inside an answer, and the words around it. */
export function webPage(text: string): { page: string; rest: string } | null {
  const low = text.toLowerCase(); let from = low.indexOf('<!doctype html'); if (from < 0) { const m = /<html[\s>]/.exec(low); from = m ? m.index : -1; }
  const end = low.lastIndexOf('</html>'); if (from < 0 || end < from) return null;
  const before = text.slice(0, from).replace(/```[a-z]*[ \t]*\n?$/i, ''), after = text.slice(end + 7).replace(/^\s*```/, '');
  return { page: text.slice(from, end + 7) + '\n', rest: `${before.trim()}\n\n${after.trim()}`.trim() };
}

const isHead = (l: string) => /^#{1,6} \S/.test(l) || /^\*\*[^*]{1,80}\*\*:?$/.test(l) || (l.length <= 80 && /^[^-*\d|>`].*:$/.test(l));
const wordsOf = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1 && !['the', 'of', 'for', 'and', 'my', 'our'].includes(w));
/** The answer or the part of it that is meant. The newest one counts. found: false when nothing is about these words. */
export function pick(kept: Kept[], words: string): { text: string; found: boolean } | null {
  const last = kept.at(-1); if (!last) return null;
  const want = wordsOf(words); if (!want.length) return { text: last.text, found: true };
  const has = (s: string) => { const low = s.toLowerCase(); return want.every(w => low.includes(w)); };
  for (const k of [...kept].reverse()) {
    const lines = k.text.split('\n'), at = lines.findIndex(l => isHead(l.trim()) && has(l));
    if (at < 0) continue;
    const next = lines.findIndex((l, i) => i > at && isHead(l.trim()));
    const part = lines.slice(at, next < 0 ? undefined : next).join('\n').trim(); if (part.split('\n').length > 1) return { text: part, found: true };
  }
  const hit = [...kept].reverse().find(k => has(k.about)) ?? [...kept].reverse().find(k => has(k.text));
  return { text: (hit ?? last).text, found: !!hit };
}

/** The one block of code of a certain kind in an answer. */
const block = (text: string, lang: string) => { const low = text.toLowerCase(), a = low.indexOf('```' + lang); if (a < 0) return null; const s = text.indexOf('\n', a), e = s < 0 ? -1 : text.indexOf('```', s); return e < 0 ? null : text.slice(s + 1, e).trim(); };
const bare = (s: string) => s.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1').trim();
/** The first table in an answer, or its lists, as rows. The first row holds the names of the columns. */
function rowsOf(text: string): string[][] | null {
  const lines = text.split('\n').map(l => l.trim()), cells = (l: string) => l.replace(/^\||\|$/g, '').split('|').map(bare);
  const at = lines.findIndex((l, i) => l.includes('|') && /^[|:\s-]+$/.test(lines[i + 1] ?? '') && (lines[i + 1] ?? '').includes('-') && lines[i + 1].includes('|'));
  if (at >= 0) { const out = [cells(lines[at])]; for (let i = at + 2; i < lines.length && lines[i].includes('|'); i++) out.push(cells(lines[i])); return out; }
  const items = lines.map(l => /^(?:[-*]|\d{1,3}[.)])\s+(.*)$/.exec(l)?.[1]).filter((x): x is string => !!x).map(x => bare(x.replace(/^\[[ x]\]\s*/i, '')));
  return items.length ? [['Item'], ...items.map(x => [x])] : null;
}
/** A cell a spreadsheet would run as a formula is made plain text. */
const cell = (v: string) => { const s = /^[=+@\t\r-]/.test(v) && !/^[+-]?[\d.,]+%?$/.test(v) ? "'" + v : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const plainText = (text: string) => text.split('\n').filter(l => !/^\s*```/.test(l)).map(l => l.replace(/^#{1,6} /, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/`([^`\n]+)`/g, '$1')).join('\n');

export function makeFile(text: string, words: string, want: Ext | null, now: number): Made {
  const page = webPage(text), json = block(text, 'json'), csv = block(text, 'csv');
  const ext: Ext = want ?? (page ? 'html' : csv ? 'csv' : json ? 'json' : 'md'); let body: string;
  if (ext === 'html') {
    const title = (words || 'From Atlas').replace(/[<>&"]/g, ' ');
    body = page ? page.page : `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head>\n<body>\n${toHtml(text)}\n</body>\n</html>\n`;
  } else if (ext === 'csv') {
    const rows = csv ? null : rowsOf(text); if (!csv && !rows) throw bad('There is no table or list in that answer, so there is nothing to put into a .csv file. Try .file, or .file and a name ending in .txt.');
    body = '\ufeff' + (csv ?? rows!.map(r => r.map(cell).join(',')).join('\r\n')) + '\r\n';
  } else if (ext === 'json') {
    let v: unknown; try { v = JSON.parse(json ?? text.trim()); } catch { v = undefined; }
    if (v === undefined || v === null || typeof v !== 'object') { const rows = rowsOf(text); if (!rows) throw bad('There is no table or list in that answer, so there is nothing to put into a .json file. Try .file, or .file and a name ending in .txt.');
      v = rows[0].length === 1 ? rows.slice(1).map(r => r[0]) : rows.slice(1).map(r => Object.fromEntries(rows[0].map((h, i) => [h || `column ${i + 1}`, r[i] ?? '']))); }
    body = JSON.stringify(v, null, 2) + '\n';
  } else body = (ext === 'txt' ? plainText(text) : text).trim() + '\n';
  const data = Buffer.from(body, 'utf8'); if (data.length > MOST_FILE) throw bad('That is too large for one file. A file may be up to 512 KB.');
  return { name: safeName(words, ext, now), type: TYPES[ext], data };
}
