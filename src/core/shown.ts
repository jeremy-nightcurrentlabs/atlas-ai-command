// Pictures a person puts in a request: a screenshot, a photo, a sketch ("make it look like this").
//
//   - They are held in memory only, for as long as the request is worked on. Nothing of them is written to disk or
//     to ai.log: the saved request carries a short key (ChatMessage.pics) and no picture.
//   - They go only to a model on this PC that can see. They never travel to another PC: a request with pictures stays here.
//   - After a restart they are gone. The model is then told in words that a picture was there.
//   - A small model has little room, so only the newest few are shown and the model is told about the others.
import crypto from 'node:crypto';
import type { Brain, ChatMessage } from './brains/types.ts';

export const MOST_SHOWN = 4;                    // pictures in one request, counting the ones of earlier questions that come along
const MOST_BYTES = 1_500_000;                   // one picture, as a file. The screens make them smaller before they send them
export const SHOWN_TOKENS = 1500;               // about how much room one takes in a model's memory
const no = (m: string) => Object.assign(new Error(m), { status: 400 });

/** What kind of picture these bytes are, by how they begin. Never by a name or by what the sender says. */
export function pictureKind(b: Buffer): 'png' | 'jpeg' | 'webp' | 'gif' | null {
  if (b.length < 16) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
  return null;
}

/** The pictures of one turn as a screen sent them, checked: real pictures, not too many, not too big. Throws a plain sentence. */
export function takePictures(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw no('The pictures did not arrive in a form Atlas knows');
  if (v.length > MOST_SHOWN) throw no(`At most ${MOST_SHOWN} pictures go with one request. Take some off and send again.`);
  return v.map(x => {
    const m = typeof x === 'string' && x.length < MOST_BYTES * 1.4 ? /^data:image\/[a-z]{3,4};base64,([A-Za-z0-9+/]+={0,2})$/.exec(x) : null;
    if (!m) throw no('A picture is too big or did not arrive whole. Try a smaller one.');
    const bytes = Buffer.from(m[1], 'base64'), kind = pictureKind(bytes);
    if (!kind) throw no('Only PNG, JPEG, WebP and GIF pictures can be sent. One of the files is something else.');
    if (bytes.length > MOST_BYTES) throw no('A picture is too big. Try a smaller one.');
    return `data:image/${kind};base64,${bytes.toString('base64')}`;
  });
}

/** Can this brain look at a picture? A model on this PC that has its picture-reading file, or one on the internet whose company says so. */
export const canSee = (b: Brain | undefined): boolean => !!b && !b.pool && ((b.row.kind === 'builtin-text' && !!b.row.config.mmprojPath && b.caps.sees !== false) || (b.row.kind === 'online' && b.row.config.knows?.sees === true));

/** How many pictures a model with this much memory is shown at once. */
export const roomFor = (memory: number) => Math.max(1, Math.min(MOST_SHOWN, Math.floor(memory * 0.3 / SHOWN_TOKENS)));

const GONE = (n: number) => `[The person attached ${n > 1 ? `${n} pictures` : 'a picture'} here. ${n > 1 ? 'They are' : 'It is'} no longer there, so go by the words, and say that you cannot see ${n > 1 ? 'them' : 'it'} any more if it matters.]`;
const BLIND = (n: number) => `[The person attached ${n > 1 ? `${n} pictures` : 'a picture'} here, but you cannot see pictures. Say so plainly in your answer, and go by the words alone.]`;
const OLDER = (n: number) => `[The person attached ${n > 1 ? `${n} pictures` : 'a picture'} here earlier. To save room you no longer see ${n > 1 ? 'them' : 'it'}: go by what was said about ${n > 1 ? 'them' : 'it'}.]`;
const HERE = (n: number) => `[The person attached ${n > 1 ? `${n} pictures` : 'a picture'} to this. Look closely before you answer.]`;

export class Shown {
  private held = new Map<string, { job: string; pics: string[] }>();
  private waiting = new Map<string, Map<string, string>>();       // what was added while an answer is written: job, then the words, then the key

  /** Keeps the pictures of one turn of one job and gives back the key the turn carries. */
  keep(job: string, pics: string[]): string {
    const key = crypto.randomBytes(9).toString('base64url');
    this.held.set(key, { job, pics });
    return key;
  }
  /** Takes the pictures out of the turns of a new request: each turn keeps only a key. The newest come first when there are too many. */
  takeIn(job: string, msgs: ChatMessage[]): number {
    let left = MOST_SHOWN, n = 0;
    for (const m of [...msgs].reverse()) {
      const pics = m.images; delete m.images; delete m.pics;
      if (m.role !== 'user' || !pics?.length) continue;
      const now = pics.slice(0, left); left -= now.length; n += now.length;
      m.pics = this.keep(job, now);       // a turn whose pictures did not fit keeps a key to none: the model is told one was there
    }
    return n;
  }
  /** Pictures that came with words added while an answer is written, until the model reads those words. */
  wait(job: string, words: string, pics: string[]) { let w = this.waiting.get(job); if (!w) this.waiting.set(job, w = new Map()); w.set(words, this.keep(job, pics)); }
  waited(job: string, words: string): string | undefined { const k = this.waiting.get(job)?.get(words); this.waiting.get(job)?.delete(words); return k; }
  /** Does this job hold a picture? Such a job is not handed to another PC. */
  has(job: string): boolean { for (const v of this.held.values()) if (v.job === job && v.pics.length) return true; return false; }
  /** How many pictures the model would be shown with these turns. */
  count(msgs: ChatMessage[], most: number): number { return Math.min(most, msgs.reduce((n, m) => n + (m.pics ? this.held.get(m.pics)?.pics.length ?? 0 : 0), 0)); }
  end(job: string) { for (const [k, v] of this.held) if (v.job === job) this.held.delete(k); this.waiting.delete(job); }

  /**
   * The turns as a model gets them. sees: the newest pictures, at most `most`, go along with their turn. Every other
   * turn that had one says so in words. The keys are taken out, and the list handed in is never changed.
   * shown: pictures that go along. blind: the model cannot see the ones that are there. gone: some are no longer held.
   */
  into(msgs: ChatMessage[], sees: boolean, most = MOST_SHOWN): { messages: ChatMessage[]; shown: number; blind: number; gone: boolean } {
    if (!msgs.some(m => m.pics)) return { messages: msgs, shown: 0, blind: 0, gone: false };
    let left = most, shown = 0, blind = 0, gone = false;
    const out = [...msgs];
    for (let i = out.length - 1; i >= 0; i--) {
      const { pics: key, ...m } = out[i];
      if (!key) continue;
      const pics = this.held.get(key)?.pics ?? [];
      const say = (words: string): ChatMessage => ({ ...m, content: `${m.content}\n\n${words}` });
      if (!pics.length) { gone = true; out[i] = say(GONE(1)); }
      else if (!sees) { blind += pics.length; out[i] = say(BLIND(pics.length)); }
      else if (left < pics.length && !shown) { out[i] = { ...say(HERE(left)), images: pics.slice(0, left) }; shown += left; left = 0; }
      else if (left < pics.length) out[i] = say(OLDER(pics.length));
      else { left -= pics.length; shown += pics.length; out[i] = { ...say(HERE(pics.length)), images: pics }; }
    }
    return { messages: out, shown, blind, gone };
  }
}
