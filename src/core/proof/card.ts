// Atlas Proof: the card that goes with finished work, and checking one that somebody else sent.
//
// The signature says which Atlas made the card and that nothing in it was changed since. It does not say that the PC it was made on
// was honest: that is why anyone can run the same checks again. A proof file from somebody else is hostile until read: every
// field is rebuilt from the known ones inside fixed limits, and anything that is not as Atlas writes it is refused.
import crypto from 'node:crypto';
import fs from '../rooms/fs.ts';
import { writeFileAtomic } from '../paths.ts';
import { canonical, cleanExam, cleanPlan, print, untouched } from './exam.ts';
import { tally, tidy } from './run.ts';
import { BASICS, LIMITS, STRENGTH, type By, type Card, type Check, type Exam, type Marked, type Marker, type ProofFile, type Report, type Strength, type Work } from './types.ts';

// ---------- the key of this Atlas

export type Signer = { key: string; sign(text: string): string };
const RAW = /^[A-Za-z0-9_-]{43}$/;
const publicKey = (raw: string) => crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw }, format: 'jwk' });
/** This Atlas's own key, in a private file, made when it is first needed. A damaged file gives a new key, and with it another name. */
export function ownSigner(file: string): Signer {
  let secret: crypto.KeyObject | undefined;
  try { const k = crypto.createPrivateKey(fs.readFileSync(file, 'utf8')); if (k.asymmetricKeyType === 'ed25519') secret = k; } catch { /* first use */ }
  if (!secret) { secret = crypto.generateKeyPairSync('ed25519').privateKey; writeFileAtomic(file, secret.export({ type: 'pkcs8', format: 'pem' }) as string); }
  const k = secret, key = crypto.createPublicKey(k).export({ format: 'jwk' }).x as string;
  return { key, sign: text => crypto.sign(null, Buffer.from(text), k).toString('base64url') };
}

// ---------- reading, strictly

class FileError extends Error { status = 400; }
const no = (what: string): never => { throw new FileError(`This is not a proof file that Atlas can read: ${what}.`); };
const obj = (v: unknown, what: string): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : no(`${what} is missing`));
/** Words exactly as they are, or not at all: nothing is cut or changed, because the signature covers it. */
const words = (v: unknown, max: number, what: string, empty = false): string => (typeof v === 'string' && v.length <= max && (empty || v.trim()) && v.isWellFormed() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/.test(v) ? v : no(`${what} is not right`));
const time = (v: unknown, what: string): number => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 8.64e15 ? v as number : no(`${what} is not right`));
const some = (v: unknown, lo: number, hi: number, what: string): unknown[] => (Array.isArray(v) && v.length >= lo && v.length <= hi ? v : no(`${what} is not right`));
const hash = (v: unknown, what: string): string => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : no(`${what} is not right`));
const by = (v: unknown): By => { const b = obj(v, 'who did the work'); return { model: words(b.model, 200, 'the name of a model'), family: words(b.family, 100, 'the name of a model', true), place: words(b.place, 200, 'the name of a PC') }; };
const marked = (v: unknown): Marked => { const m = obj(v, 'a result'); return typeof m.ok === 'boolean' ? { id: words(m.id, 20, 'a result'), ok: m.ok, ...(m.why === undefined ? {} : { why: words(m.why, 600, 'a result', true) }) } : no('a result is not right'); };
const strength = (v: unknown): Strength => {
  const s = obj(v, 'how much the exam notices'), whole = (n: unknown, lo: number, hi: number): number => (Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi ? n as number : no('how much the exam notices is not right'));
  const made = whole(s.made, STRENGTH.fewest, STRENGTH.most); return { made, noticed: whole(s.noticed, 0, made) };
};
export const dropWords = (c: Card) => new Set(c.dropped.map(d => d.says));
/** The checks that count: the exam without what the owner took out. */
export const counting = (exam: Exam, dropped: Set<string>): Check[] => exam.checks.filter(c => !dropped.has(c.says));

/** What follows from who did it. A card from somebody else that says something different here is refused: these are Atlas's words, not theirs. */
const sameModel = (w: By, x: By) => w.model === x.model || (!!w.family && w.family === x.family);
function notChecked(c: Pick<Card, 'worker' | 'examiner' | 'dropped' | 'plan' | 'exam'>): string[] {
  const out = [NOT_CHECKED.looks, NOT_CHECKED.rest, sameModel(c.worker, c.examiner) ? NOT_CHECKED.same : NOT_CHECKED.other, NOT_CHECKED.code];
  if (c.dropped.length) out.push(`The owner took out ${c.dropped.length === 1 ? 'one check' : `${c.dropped.length} checks`} as wrong. What ${c.dropped.length === 1 ? 'it' : 'they'} asked for was not checked`);
  // Only the numbers: the sentences are the sender's words, and this list is Atlas's.
  const none = untouched(c.plan, counting(c.exam, new Set(c.dropped.map(d => d.says))));
  if (none.length) out.push(`The examiner named no check for ${none.length === 1 ? 'point' : 'points'} ${none.length === 1 ? none[0] : `${none.slice(0, -1).join(', ')} and ${none.at(-1)}`} of the agreed list`);
  if ([c.worker, c.examiner].some(b => b.place !== 'this PC')) out.push(NOT_CHECKED.pcs);
  return out;
}
/** Nothing Atlas writes goes this deep. */
const deep = (v: unknown, left = 30): boolean => !!v && typeof v === 'object' && (left < 1 || Object.values(v).some(x => deep(x, left - 1)));

function readCard(v: unknown): Card {
  const c = obj(v, 'the card');
  if (c.v !== 1) no('it was made by a newer version of Atlas');
  const given = obj(c.plan, 'the plan'); let plan; try { plan = cleanPlan(given); } catch { return no('the plan is not right'); }
  // Read back leniently for a model, compared strictly here: a plan or an exam that would be changed by reading is refused.
  if (canonical(plan) !== canonical(given)) no('the plan is not as Atlas writes it');
  const exam = cleanExam(c.exam, plan) ?? no('the exam is not right');
  if (canonical(exam) !== canonical(c.exam)) no('the exam is not as Atlas writes it');
  const r = obj(c.results, 'the results');
  const dropped = some(c.dropped, 0, LIMITS.checks, 'the list of dropped checks').map(x => { const d = obj(x, 'a dropped check'); return { says: words(d.says, LIMITS.text, 'a dropped check'), by: d.by === 'owner' ? 'owner' as const : no('a dropped check is not right'), at: time(d.at, 'a time') }; });
  const card: Card = {
    v: 1, id: words(c.id, 40, 'the id'), app: words(c.app, 80, 'the version'), madeAt: time(c.madeAt, 'the time'),
    ask: words(c.ask, 8000, 'what was asked'), plan, exam, examPrint: hash(c.examPrint, 'the fingerprint of the exam'), examSealedAt: time(c.examSealedAt, 'a time'), firstTryAt: time(c.firstTryAt, 'a time'),
    workPrint: hash(c.workPrint, 'the fingerprint of the work'), tries: time(c.tries, 'the number of tries'), wonAt: time(c.wonAt, 'the number of the try'),
    worker: by(c.worker), examiner: by(c.examiner), sameModel: typeof c.sameModel === 'boolean' ? c.sameModel : no('who did the work is not right'),
    results: { basics: some(r.basics, 1, 10, 'the results').map(marked), checks: some(r.checks, 1, LIMITS.checks, 'the results').map(marked), room: words(r.room, 200, 'the name of the test room') },
    dropped, notChecked: some(c.notChecked, 1, 20, 'the list of what was not checked').map(x => words(x, 600, 'the list of what was not checked')),
    ...(c.strength === undefined ? {} : { strength: strength(c.strength) }),
    key: typeof c.key === 'string' && RAW.test(c.key) ? c.key : no('the key is not right'), sig: typeof c.sig === 'string' && /^[A-Za-z0-9_-]{86}$/.test(c.sig) ? c.sig : no('the signature is not right'),
  };
  if (dropWords(card).size !== dropped.length || dropped.some(d => !exam.checks.some(x => x.says === d.says))) no('a dropped check is not in the exam');
  if (card.results.basics.some(b => !Object.hasOwn(BASICS, b.id))) no('the results are not right');
  const want = counting(exam, dropWords(card)).map(x => x.id).sort().join(), have = card.results.checks.map(x => x.id).sort().join();
  if (want !== have) no('the results do not belong to the exam');
  if (card.sameModel !== sameModel(card.worker, card.examiner) || canonical(card.notChecked) !== canonical(notChecked(card))) no('it does not say what was not checked the way Atlas does');
  if (card.wonAt > card.tries) no('the number of the try is not right');
  return card;
}
/** Rebuilds a proof file from somebody. Throws in plain words when it is not one. */
export function readProofFile(v: unknown): ProofFile {
  const f = obj(v, 'its content');
  if (deep(f)) no('it is nested too deeply');
  if (f.atlasProof !== 1) no(typeof f.atlasProof === 'number' ? 'it was made by a newer version of Atlas' : 'it is another kind of file');
  const card = readCard(f.card), w = obj(f.work, 'the work');
  if (w.kind !== card.plan.kind || typeof w.content !== 'string' || !w.content.trim() || Buffer.byteLength(w.content) > LIMITS.fileBytes) no('the work is missing or too large');
  return { atlasProof: 1, card, work: { kind: card.plan.kind, content: w.content as string } };
}

// ---------- making

export const NOT_CHECKED = {
  looks: 'How it looks and whether you like it',
  rest: 'Anything not on the list of checks',
  code: 'Atlas did not look for hidden bad intentions in the code',
  same: 'The same model wrote the exam and the work, so a mistake of that model can be in both',
  other: 'Whether the exam asks for the right things: a model wrote it, and a model can be wrong',
  pcs: 'The names of models on other PCs are as that PC reported them',
};
export type CardIn = Omit<Card, 'v' | 'examPrint' | 'workPrint' | 'sameModel' | 'notChecked' | 'key' | 'sig'>;
/** Fills in what follows from the rest, signs it, and reads it back with the same strict eyes as a stranger's. */
export function makeCard(c: CardIn, work: Work, signer: Signer): Card {
  const all = { ...c, v: 1 as const, examPrint: print(c.exam), workPrint: print(work), sameModel: sameModel(c.worker, c.examiner), notChecked: notChecked(c), key: signer.key };
  return readCard({ ...all, sig: signer.sign(canonical(all)) });
}

/** The same card with how much the exam notices, signed again. */
export function withStrength(card: Card, s: Strength, signer: Signer): Card {
  const { sig, ...rest } = card, all = { ...rest, strength: s, key: signer.key };
  return readCard({ ...all, sig: signer.sign(canonical(all)) });
}

// ---------- checking

export type Verdict = { signed: boolean; sameWork: boolean; sameExam: boolean; why?: string };
/** Whether the card is as it was signed, the work is the work it speaks of, and the exam is the one that was sealed. */
export function verifyCard(file: ProofFile): Verdict {
  const { sig, ...rest } = file.card;
  let signed = false; try { signed = crypto.verify(null, Buffer.from(canonical(rest)), publicKey(file.card.key), Buffer.from(sig, 'base64url')); } catch { /* not a key */ }
  const sameWork = print(file.work) === file.card.workPrint;
  const sameExam = print(file.card.exam) === file.card.examPrint && print(file.card.plan) === file.card.exam.planPrint && file.card.examSealedAt <= file.card.firstTryAt;
  const why = [!signed && 'The card was changed after it was signed.', !sameWork && 'The work is not the work this card was made for.', !sameExam && 'The exam is not the one that was locked before the first try.'].filter(Boolean).join(' ');
  return { signed, sameWork, sameExam, ...(why ? { why } : {}) };
}
/** The same checks once more, in the test room of this PC. */
export async function recheck(file: ProofFile, marker: Marker, signal?: AbortSignal): Promise<Report> {
  const checks = counting(file.card.exam, dropWords(file.card));
  const r = await marker.mark({ work: file.work, names: file.card.plan.names, checks, picture: file.work.kind === 'page' }, signal);
  return { ...r, basics: r.basics.map(tidy), checks: tally(r, checks) };
}
