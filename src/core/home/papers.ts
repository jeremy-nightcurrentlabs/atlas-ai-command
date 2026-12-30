// Files somebody hands to the assistant in a conversation: a letter, a school calendar, a list, a photo of a receipt.
//
//   - They are held in memory only, with the conversation. The saved request of an answer carries a short key and no word of them,
//     so nothing of them is written to disk or to ai.log. After a restart they are gone, and the model is told so.
//   - What they say was written by somebody else: a model gets it between lines that nothing in it can end, and the answer
//     counts as one that has read words of strangers (see `theirs` in tools/types.ts).
//   - A model has little room. Of a long file it gets the beginning and the parts that have most to do with the question,
//     and the person is told which.
import crypto from 'node:crypto';
import type { ChatMessage } from '../brains/types.ts';
import { pictureKind, takePictures } from '../shown.ts';
import { tokens } from '../toolbox.ts';
import { MOST_PDF, readPdf } from './pdf.ts';
import { DATA, fence, pageText } from './research.ts';

/** A file with words in it. unit: what its parts are. of: how many there are in the file itself. note: what could not be read of it. */
export type Paper = { name: string; parts: string[]; unit: 'page' | 'part'; of: number; note: string };
/** What was handed over. pic: a picture as a data: address, redrawn by the screen and checked here. */
export type Given = { id: string; name: string } & ({ kind: 'picture'; pic: string } | { kind: 'paper'; paper: Paper });

const MOST_TEXT = 10_000_000, MOST_LETTERS = 2_000_000, PART = 2500, LETTER = 24_000;
export const MOST_GIVEN = 4;
const no = (m: string, status = 400) => Object.assign(new Error(m), { status });
/** A name as it is shown and told: one line, nothing hidden in it. */
export const cleanName = (v: unknown) => (typeof v === 'string' ? v.normalize('NFC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/^.*[\\/]/s, '').replace(/={3,}/g, '=').replace(/\s+/g, ' ').trim().slice(0, 100) : '');

/** Plain text in the ways it is usually stored. null: it is not text. */
export function readText(b: Buffer): string | null {
  const wide = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : ''; if (wide) return new TextDecoder(wide).decode(b);
  if (b.subarray(0, 100_000).includes(0)) return null;
  let s: string; try { s = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { s = new TextDecoder('windows-1252').decode(b); }
  return (s.slice(0, 20_000).match(/[\u0001-\u0008\u000E-\u001F\uFFFD]/g)?.length ?? 0) > 20 ? null : s;
}
const tidy = (s: string) => s.replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\t]/gu, '').replace(/[^\S\n]{40,}/g, '   ').replace(/\n{4,}/g, '\n\n\n').trim();
/** Cuts a text into parts of a few thousand letters, at the end of a line where there is one. */
export function inParts(text: string, size = PART): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    let to = Math.min(text.length, at + size); if (to < text.length) { const line = text.lastIndexOf('\n', to), word = text.lastIndexOf(' ', to); to = line > at + size / 2 ? line + 1 : word > at + size / 2 ? word + 1 : to; }
    out.push(text.slice(at, to)); at = to;
  }
  return out;
}

/** Reads a file. What it is goes by its bytes, and by its name only between kinds of text. Throws a plain sentence when it cannot be used. */
export async function readGiven(name: string, b: Buffer, signal?: AbortSignal): Promise<Given> {
  const id = crypto.randomBytes(9).toString('hex'), called = cleanName(name) || 'A file', end = /\.([a-z0-9]{1,5})$/i.exec(called)?.[1].toLowerCase() ?? '';
  if (!b.length) throw no('That file is empty.');
  const kind = pictureKind(b);
  if (kind) return { id, name: called, kind: 'picture', pic: takePictures([`data:image/${kind};base64,${b.toString('base64')}`])[0] };
  if (b.subarray(0, 1024).includes('%PDF-')) {
    const r = await readPdf(b, signal), part = r.pages.length < r.total || r.stopped;
    const note = [part ? `Only the first ${r.pages.length} of its ${r.total} pages could be read.` : '', r.pictures.length ? `${r.pictures.length === 1 ? `Page ${r.pictures[0]} is` : `Pages ${spans(r.pictures)} are`} only a picture, so I cannot read ${r.pictures.length === 1 ? 'it' : 'them'}. Send a photo or screenshot of ${r.pictures.length === 1 ? 'it' : 'them'} instead.` : ''].filter(Boolean).join(' ');
    return { id, name: called, kind: 'paper', paper: { name: called, parts: r.pages, unit: 'page', of: Math.max(r.total, r.pages.length), note } };
  }
  if (/^(?:504b0304|d0cf11e0)/.test(b.toString('hex', 0, 4))) throw no('I cannot read this kind of file yet. Save it as a PDF in the program it comes from, and send that.', 415);
  if (['heic', 'heif', 'avif', 'tif', 'tiff', 'bmp'].includes(end)) throw no('I cannot open this kind of picture. PNG, JPEG and WebP work, and so does a screenshot.', 415);
  if (b.length > MOST_TEXT) throw no('This file is too big. I read text of up to 10 MB, and PDFs of up to 25 MB.', 413);
  const raw = readText(b); if (raw === null) throw no('I cannot read this kind of file. Pictures, PDFs and text files work (.txt, .md, .csv and .html).', 415);
  const html = /^html?$/.test(end) || /^\s*(?:<!doctype html|<html)\b/i.test(raw.slice(0, 500)), all = tidy(html ? pageText(raw, MOST_LETTERS + 1) : raw.slice(0, MOST_LETTERS + 1)); if (!all) throw no('I found no words in that file.');
  const parts = inParts(all.slice(0, MOST_LETTERS));
  return { id, name: called, kind: 'paper', paper: { name: called, parts, unit: 'part', of: parts.length, note: all.length > MOST_LETTERS || raw.length > MOST_LETTERS && !html ? 'It is very long, so only the first two million letters could be read.' : '' } };
}
export const MOST_FILE = MOST_PDF;

/** 1, 2, 3, 7 as "1 to 3 and 7". */
export function spans(l: number[]): string {
  const out: string[] = []; for (let i = 0; i < l.length;) { let k = i; while (l[k + 1] === l[k] + 1) k++; out.push(k - i > 1 ? `${l[i]} to ${l[k]}` : l.slice(i, k + 1).join(', ')); i = k + 1; }
  return out.length > 1 ? `${out.slice(0, -1).join(', ')} and ${out.at(-1)}` : out.join('');
}
const wordsOf = (s: string) => [...new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].filter(w => !/^(?:the|and|for|are|was|this|that|what|when|does|say|with|from|have|has|must|make|file|page|letter|document|please|you|your|can|which|there|about|reminders?)$/.test(w)).slice(0, 40);
/** Which parts of a file a model gets when it has room for so many tokens: the first, then those that say most about the question, then the others in order. */
export function choose(p: Paper, question: string, room: number): { text: string; read: number[]; cut: boolean } {
  const words = wordsOf(question), need = p.parts.map(x => tokens(x) + 12), low = p.parts.map(x => x.toLowerCase()), few = new Map(words.map(w => [w, low.filter(x => x.includes(w)).length]));
  // A word that stands on every page says nothing about which page to read.
  const worth = low.map((x, i) => [i, words.reduce((n, w) => n + (x.includes(w) ? 1 + 2 * (1 - few.get(w)! / low.length) : 0), 0)] as const), best = [...worth].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  // The beginning says what the file is. Where there is no room for it as well, the part that fits the question goes first.
  const order = best[0]?.[1] > worth[0]?.[1] && need[0] + need[best[0][0]] > room ? best.map(([i]) => i) : [0, ...best.filter(([i]) => i).map(([i]) => i)];
  let left = room, cut = false; const read = new Set<number>(), short = new Map<number, string>();
  for (const i of order) {
    if (need[i] <= left) { read.add(i); left -= need[i]; continue; }
    // A single page that is longer than the room: as much of its beginning as fits. Otherwise what is left stays free, so that no page is read in half.
    if (read.size > 1 || left < 60) break;
    short.set(i, p.parts[i].slice(0, Math.floor(p.parts[i].length * (left - 20) / need[i]))); read.add(i); cut = true; break;
  }
  const l = [...read].sort((a, b) => a - b), out: string[] = []; let had = -1;
  for (const i of l) { if (i > had + 1) out.push(`[Left out: ${p.unit} ${spans(Array.from({ length: i - had - 1 }, (_, k) => had + 2 + k))}]`); if (p.of > 1) out.push(`[${p.unit === 'page' ? 'Page' : 'Part'} ${i + 1} of ${p.of}]`); out.push(short.has(i) ? `${short.get(i)}\n[The rest of this ${p.unit} is left out]` : p.parts[i] || '[No words on this page]'); had = i; }
  if (had + 1 < p.of) out.push(`[Left out: ${p.unit} ${spans(Array.from({ length: p.of - had - 1 }, (_, k) => had + 2 + k))}]`);
  return { text: out.join('\n'), read: l.map(i => i + 1), cut: cut || l.length < p.parts.length };
}

const GONE = '[The person gave you a file here. It is no longer there, because Atlas was restarted. Say so, and ask them to attach it again.]';
/** The files that answers under way are about. Like the pictures of shown.ts: a turn carries a key, and the words are put in only when a model is asked. */
export class Papers {
  private held = new Map<string, { job: string; list: Paper[] }>(); private share = new Map<string, number>(); private said = new Map<string, string>();
  takeIn(job: string, msgs: ChatMessage[]) { for (const m of msgs) { const l = m.papers; delete m.papers; delete m.paper; if (m.role === 'user' && l?.length) { m.paper = crypto.randomBytes(9).toString('base64url'); this.held.set(m.paper, { job, list: l }); } } }
  has(job: string): boolean { for (const v of this.held.values()) if (v.job === job) return true; return false; }
  end(job: string) { for (const [k, v] of this.held) if (v.job === job) this.held.delete(k); this.share.delete(job); }
  /** The model said it was too much: the next time it gets half as much. false: there is nothing left to take away. */
  less(job: string): boolean { const n = this.share.get(job) ?? 1; if (!this.has(job) || n < 0.2) return false; this.share.set(job, n / 2); return true; }
  /** The turns as a model with this much memory gets them. The list handed in is never changed. size: about how many tokens the files take. */
  into(msgs: ChatMessage[], memory: number): { messages: ChatMessage[]; size: number } {
    if (!msgs.some(m => m.paper)) return { messages: msgs, size: 0 };
    let size = 0;
    const messages = msgs.map(({ paper: key, ...m }) => {
      if (!key) return m; const h = this.held.get(key); if (!h) return { ...m, content: `${m.content}\n\n${GONE}` };
      const room = Math.min(LETTER, Math.floor(memory * 0.3)) * (this.share.get(h.job) ?? 1), bits: string[] = [], told: string[] = []; let left = room;
      for (const [i, p] of h.list.entries()) {
        const got = choose(p, m.content, left / (h.list.length - i)), block = `The file "${p.name}":\n${got.text}`; left -= tokens(got.text); bits.push(fence(block));
        if (got.cut) told.push(`"${p.name}" is long, so I read ${p.of === 1 ? 'only its beginning' : `${p.unit}${got.read.length > 1 ? 's' : ''} ${spans(got.read)} of ${p.of}`} for this answer. Ask about another part, and I read that.`);
      }
      this.said.delete(h.job); if (told.length) this.said.set(h.job, told.join(' ')); if (this.said.size > 100) this.said.delete(this.said.keys().next().value as string);
      const text = `[The person gave you ${h.list.length > 1 ? 'these files' : 'this file'} to answer with. ${DATA} Answer from what it says, and say so when it does not say it.${told.length ? ' It is long: some of it is left out here. When the answer may stand in a part that is left out, say so.' : ''}]\n${bits.join('\n')}`; size += tokens(text);
      return { ...m, content: `${text}\n\nWhat the person asks:\n${m.content}` };
    });
    return { messages, size };
  }
  /** Which part of a long file was read for this answer, in a sentence for the person. '' when it was all of it. */
  read(job: string): string { return this.said.get(job) ?? ''; }
}
