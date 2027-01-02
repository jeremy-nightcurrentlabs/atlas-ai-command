// How much a model can carry. A model of 4 or 9 billion numbers writes good code, and loses its way in long instructions, among many
// tools and in text it has to copy letter by letter. Atlas gives such a model less to get right (small.ts). Which models those are is
// decided here, once, from what is known of the model: its file, its name, its size. In doubt a model is a usual one, and nothing changes.
import fs from './rooms/fs.ts';
import { readGguf } from './engines/gguf.ts';
import { leaves, ownSignIn, type Brain } from './brains/types.ts';

export type Strength = 'small' | 'usual';
/** Up to so many billions of numbers a model is small, and up to so many when it is compressed below 4 bits. A little more than 12 and 15, because "12B" is often 12.2, and 13 was a size of the same kind. */
const SMALL = 13, SMALL_THIN = 15.5;
/** A file without a name that says anything: at the usual 4 to 5 bits this is about 12 billion. */
const SMALL_BYTES = 7e9;

/** What is known of a model. billions: all of its numbers, also those of experts that take turns. */
export type Known = { billions?: number; bits?: number; bytes?: number };

/** "9B", "E4B", "0.6B", "270M" and "8x7B" in a name. Of "35B-A3B" the 3 is only what works at one time, so it does not count. */
export function sizesIn(name: string): number[] {
  const out: number[] = [];
  for (const m of name.matchAll(/(?<![a-z\d.])(?:(\d{1,2})x)?e?(\d{1,4}(?:\.\d{1,2})?)(b|m)(?![a-z\d])/gi)) { const n = Number(m[2]) * Number(m[1] ?? 1) * (m[3].toLowerCase() === 'm' ? 0.001 : 1); if (n >= 0.1 && n < 3000) out.push(n); }
  return out;
}
/** "Q3_K_M", "IQ2_XXS", "Q4_0", "F16", "3bit": how many bits one number of the model takes. */
export function bitsIn(name: string): number | undefined {
  const m = /(?<![a-z\d])(?:i?q(\d)(?:_[a-z\d]+)*|b?f(16|32)|(\d)-?bits?)(?![a-z\d])/i.exec(name); return m ? Number(m[1] ?? m[2] ?? m[3]) : undefined;
}
/** From words alone. bytes: the size of the file, which decides between two sizes in one name ("70B distilled into 8B"). */
export function fromName(names: string[], bytes?: number): Known {
  let billions: number | undefined; const bits = names.map(bitsIn).find(b => b !== undefined);
  for (const n of names) { const all = sizesIn(n), fit = bytes ? all.filter(b => { const each = bytes * 8 / (b * 1e9); return each > 1.2 && each < 36; }) : all; if (fit.length) { billions = Math.max(...fit); break; } }
  return { billions, bits, bytes };
}
export function judge(k: Known): Strength {
  if (k.billions === undefined) return k.bytes && k.bytes > 1e8 && k.bytes <= SMALL_BYTES ? 'small' : 'usual';
  const thin = k.bits !== undefined ? k.bits < 4 : !!k.bytes && k.bytes * 8 / (k.billions * 1e9) < 4;
  return k.billions <= (thin ? SMALL_THIN : SMALL) ? 'small' : 'usual';
}

const files = new Map<string, { mark: string; known: Known | null }>();
/** What a model file says of itself, read once for as long as it stays the same. null: it cannot be read, or it is one of several parts and says only what is in this one. */
function ofFile(file: string): Known | null {
  let st: fs.Stats; try { st = fs.statSync(file); } catch { return null; }
  const mark = `${st.size} ${st.mtimeMs}`, had = files.get(file); if (had?.mark === mark) return had.known;
  let known: Known | null = null;
  try { const g = readGguf(file); if (g.parameters > 1e7 && !/-\d{5}-of-\d{5}\.gguf$/i.test(file)) known = { billions: g.parameters / 1e9, bits: g.compression ? bitsIn(g.compression) : undefined, bytes: g.fileBytes }; } catch { /* not a file Atlas can read */ }
  files.set(file, { mark, known }); return known;
}

const text = (...v: unknown[]) => v.filter((x): x is string => typeof x === 'string' && !!x.trim());
/** strength in the settings of a brain ("small" or "usual") overrules what Atlas works out. */
export function strengthOf(brain: Brain): Strength {
  const c = brain.row.config ?? {};
  if (brain.pool || ownSignIn(brain) || !brain.caps.text) return 'usual';
  if (c.strength === 'small' || c.strength === 'usual') return c.strength;
  if (leaves(brain)) return 'usual';
  const said = typeof c.modelPath === 'string' && !Array.isArray(c.engineCmd) ? ofFile(c.modelPath) : null; if (said) return judge(said);
  // The file's name is nearer to the truth than what the owner calls the brain. Folders say nothing.
  const parts = /-\d{5}-of-\d{5}\.gguf$/i.test(String(c.modelPath ?? ''));
  let bytes = typeof c.sizeBytes === 'number' ? c.sizeBytes : undefined; if (!bytes && !parts && typeof c.modelPath === 'string') try { bytes = fs.statSync(c.modelPath).size; } catch { /* its name has to do */ }
  return judge(fromName(text(String(c.modelPath ?? '').split(/[\\/]/).pop(), c.model, c.source, brain.row.name), bytes));
}
