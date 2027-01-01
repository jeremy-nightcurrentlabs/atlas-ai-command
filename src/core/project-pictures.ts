// Pictures for a project: what a model may ask for, which picture model makes them, and how long that is likely to take.
// The work itself is in parts/project-pictures.ts. Nothing here touches a file or a model.
import zlib from 'node:zlib';

/** Who is in a picture. made_up: nobody real. real: somebody real, whose picture is never made up. */
export type People = 'none' | 'made_up' | 'real';
/** One picture as it was asked for. shows and style are words for the picture model, place is for the person. */
export type Want = { path: string; shows: string; style: string; place: string; people: People; width: number; height: number };
export type ItemState = 'waiting' | 'making' | 'done' | 'failed' | 'photo';
/** photo: a plain picture that keeps the place for a photo of the person's own. */
export type Item = Want & { state: ItemState; why?: string; step?: number; of?: number; at?: number };
/** later: work that is built in parts (parts/conduct.ts) gets all its pictures in one go at the end. */
export type Phase = 'later' | 'download' | 'load' | 'make' | 'back' | 'done' | 'stopped' | 'failed';
/** What was made. kept: the version before it, under "Kept versions", and was: what belonged to that one. own: the person put a picture of their own there. due: a plain picture is there, and the real one was not made yet. */
type Version = { seed?: number; model?: string; photo?: true; own?: true; due?: true };
export type Made = Want & Version & { answer?: string; at: number; kept?: string; was?: Version & Pick<Want, 'shows' | 'people'> };

export const MOST = 12;
const LEAST_SIDE = 256,
  MOST_SIDE = 2048,
  MOST_DOTS = 1_600_000,
  STEP = 16,
  LONGEST = 3;

/** A size a picture model can make: the shape that was asked for, in steps of 16, and never so large that the card runs out of room. */
export function sizeOf(width: unknown, height: unknown): { width: number; height: number } {
  const side = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 1024);
  let w = side(width),
    h = side(height);
  if (w / h > LONGEST) h = w / LONGEST;
  if (h / w > LONGEST) w = h / LONGEST;
  const grow = Math.max(1, LEAST_SIDE / Math.min(w, h));
  const shrink = Math.min(1, MOST_SIDE / (Math.max(w, h) * grow), Math.sqrt(MOST_DOTS / (w * h)) / grow);
  const fit = (n: number) => Math.min(MOST_SIDE, Math.max(LEAST_SIDE, Math.round((n * grow * shrink) / STEP) * STEP));
  return { width: fit(w), height: fit(h) };
}

const flat = (v: unknown, n: number) => (typeof v === 'string' ? v.replaceAll(/[\p{Cc}\p{Cf}]+/gu, ' ').replaceAll(/\s+/g, ' ').trim().slice(0, n) : '');

/** Where it is saved: always a PNG, because that is what the picture models make. */
export function pathOf(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.length > 150) return '';
  const p = v.trim().replaceAll('\\', '/').replace(/^(?:\.?\/)+/, '').replace(/\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i, '');
  return p && !p.endsWith('/') ? `${p}.png` : '';
}

/** What a model asked for, checked. Throws in words the model can act on. */
export function wantsFrom(v: unknown): Want[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error('"pictures" must be a list with at least one picture, each with a path, what it shows and people.');
  if (v.length > MOST) throw new Error(`At most ${MOST} pictures can be made in one go. Ask for the most important ones.`);
  const taken = new Set<string>();
  return v.map((x: any, i): Want => {
    const n = `Picture ${i + 1}`,
      path = pathOf(x?.path),
      shows = flat(x?.shows, 2000);
    if (!path) throw new Error(`${n} needs a path, such as "assets/images/stage.png".`);
    if (shows.length < 15) throw new Error(`${n} needs "shows": what exactly is in the picture, in one to three full sentences. The picture model knows nothing of this project.`);
    if (!['none', 'made_up', 'real'].includes(x?.people)) throw new Error(`${n} needs "people": "none", "made_up" or "real".`);
    if (taken.has(path.toLowerCase())) throw new Error(`Two pictures cannot both be saved as ${path}.`);
    taken.add(path.toLowerCase());
    return { path, shows, style: flat(x.style, 400), place: flat(x.place, 160), people: x.people, ...sizeOf(x.width, x.height) };
  });
}

/** The words for the picture model. */
export const promptOf = (w: Pick<Want, 'shows' | 'style'>) => (w.style ? `${w.shows}${/[.!?]$/.test(w.shows) ? '' : '.'} ${w.style}` : w.shows);

// ---------- which model

/** Licences that let anybody use the model and its pictures for anything. */
const OPEN = /^(?:apache-2\.0|mit|bsd(?:-\d-clause)?|cc0-1\.0|cc-by-4\.0|unlicense)$/i;
export const isOpen = (licence?: string) => !!licence && OPEN.test(licence);
export type Painter = { id: string; name: string; open: boolean; terms?: string; tried: boolean };

/** The one the person chose, else one with an open licence, those tried on a real card first. */
export function pickPainter<T extends Painter>(all: T[], chosen?: string): T | undefined {
  const rank = (p: T) => (p.open ? 2 : 0) + (p.tried ? 1 : 0);
  return all.find(p => p.id === chosen) ?? all.toSorted((a, b) => rank(b) - rank(a))[0];
}

// ---------- how long

/** The middle one of some times. undefined: nothing was measured yet. */
export function middle(l: number[]): number | undefined {
  const s = l.filter(n => n > 0).toSorted((a, b) => a - b);
  return s.length > 0 ? s[Math.floor(s.length / 2)] : undefined;
}
/** each: for one picture. load: until the picture model is ready, back: until the other one is again. undefined: it cannot be told yet. */
export const timeFor = (n: number, each?: number, load = 0, back = 0) => (each === undefined ? undefined : Math.round(n * each + load + back));

// ---------- the place for a photo

const crcChunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]),
    out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body), body.length + 4);
  return out;
};

/** A plain grey PNG with the outline of a head and shoulders: it says "a photo goes here" in every language, and nobody takes it for a person. */
export const photoPlace = (width: number, height: number): Buffer => greyPlace(width, height, true);
/** A plain grey picture of the right size. person: with head and shoulders on it. */
export function greyPlace(width: number, height: number, person = false): Buffer {
  const raw = Buffer.alloc((width + 1) * height),
    r = Math.min(width, height) * 0.17,
    cx = width / 2,
    cy = height * 0.4,
    top = cy + r * 1.35,
    wide = r * 2.1,
    tall = r * 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const head = (x - cx) ** 2 + (y - cy) ** 2 <= r * r,
        body = y >= top && y <= top + tall && ((x - cx) / wide) ** 2 + ((y - top - tall) / tall) ** 2 <= 1;
      raw[y * (width + 1) + 1 + x] = person && (head || body) ? 158 : 214;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // 8 bits, grey
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crcChunk('IHDR', head), crcChunk('IDAT', zlib.deflateSync(raw)), crcChunk('IEND', Buffer.alloc(0))]);
}
export const isPng = (b: Buffer) => b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

/** What every model hears that works on an answer whose pictures the person stopped. Told to draw instead, one wrote a program for it and worked 25 minutes longer. (Jan 1, 2027) */
export const haltWords = (files: string[]) =>
  `The person stopped the making of these pictures, so they are missing on purpose:\n${files.map(f => `- ${f}`).join('\n')}\nWhat is at each of these paths now, a plain grey picture or the earlier one, stays there, so use the paths as they are. Do not make anything in their place: no SVG files, no drawings, and no script or program that makes pictures. Do not ask for them again. That they are missing is no fault to repair. Finish only the rest of the work. In your answer, say which pictures are missing because the person stopped them, and that they can have them made under "Pictures" at the top of the workspace.`;
