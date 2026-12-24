// Atlas Proof: the shapes every piece of it agrees on. No logic here.
//
// The owner asks for something that can be tried out: a web page (a game, a calculator, a small tool) or a set of functions.
//   Plan   what "done" means, in plain sentences, with the names the parts must have. The owner says yes to it once.
//   Exam   checks written by a model that is not the one doing the work. Most of them are secret until the end. The exam is
//          sealed with a fingerprint before the first try, so nobody can change it afterwards.
//   Try    one attempt. It is opened in the sealed test room (src/marker) and marked.
//   Card   what is handed over: what was asked, what was checked, what was not, and who did what, signed by this Atlas.
//
// An exam is DATA, never program code: a list of steps from the short list below. So an exam written by a model on another
// PC can do nothing here but press, type and look inside the test room.

export type Kind = 'page' | 'functions';          // page: one HTML file with everything in it. functions: one JavaScript file.

/** A part the work must have, with the name everyone uses for it. On a page it is the element's id; a function is a global. */
export type Name = { name: string; is: 'button' | 'field' | 'choice' | 'output' | 'area' | 'function'; means: string };
export const NAME = /^[A-Za-z][A-Za-z0-9_-]{0,40}$/;

export type Plan = { title: string; kind: Kind; done: string[]; names: Name[] };

/** on: the name of a part (an element's id). */
export type Step =
  | { do: 'click'; on: string; times?: number; item?: number; says?: string }   // item, says: not the area itself but a thing in it, by its place from 1, by the words on it, or both
  | { do: 'type'; on: string; text: string }        // replaces what is in the field
  | { do: 'choose'; on: string; option: string }    // by the words shown or by the value
  | { do: 'press'; key: string; times?: number; holdMs?: number }   // a KeyboardEvent key: ArrowLeft, Enter, a, " "
  | { do: 'wait'; ms: number }
  | { do: 'double' | 'right'; on: string }          // a double click, a click with the right button
  | { do: 'drag'; on: string; to: string | number } // presses the mouse on one part and lets go on another. A number: that many percent of the part's own width, for sliders
  | { do: 'reopen' }                                // closes the page and opens it again. What it stored is still there, nothing else
  // within: waits up to so many ms until it is so, for what comes by itself. Without it a look waits about a second.
  | { see: 'text'; on?: string; has: string; not?: boolean; within?: number }        // the words shown (in one part, or anywhere). Upper and lower case count as the same
  | { see: 'empty'; on: string; not?: boolean; within?: number }                  // the part shows no words and has nothing in it
  | { see: 'number'; on: string; is: 'equal' | 'more' | 'less'; than: number; within?: number }   // the first number shown in the part or field. equal: within 0.005
  | { see: 'changed'; on: string; not?: boolean }   // what the part shows (words, value or pixels) differs from when the check last looked at it, or began.
                                                    // Right after "reopen": from right before the page was closed. When something was done since, waiting too, from when it was opened again
  | { see: 'moved'; on: string; way?: 'left' | 'right' | 'up' | 'down'; not?: boolean }   // the part is at another place than then, at least 2 pixels further that way. Measured from the same moment as "changed"
  | { see: 'count'; on: string; is: 'equal' | 'more' | 'less'; than: number; within?: number }     // how many children the part has
  | { call: string; with: unknown[]; gives: unknown };              // functions: called with these, the answer must be this (JSON). Numbers within 1e-9 relative
export type Check = { id: string; says: string; steps: Step[]; of?: number[] };    // says: one plain sentence, for the owner. of: which sentences of the plan it is about, from 1, as the examiner says
export const LIMITS = { done: 12, names: 24, checks: 24, steps: 16, text: 400, waitMs: 5000, withinMs: 30_000, holdMs: 3000, times: 60, fileBytes: 2_000_000 } as const;

/** seal: random, so the fingerprint gives nothing away. planPrint: the fingerprint of the plan it belongs to. */
export type Exam = { v: 1; planPrint: string; seal: string; checks: Check[]; open: string[] };   // open: ids of the checks the worker is shown

export type Work = { kind: Kind; content: string };

// ---------- the test room

export type Marked = { id: string; ok: boolean; why?: string; at?: number; saw?: string };     // why: one plain sentence when it is not ok. at, saw: the step it stopped at, from 0, and what was seen there, without what was expected
/** The checks every piece of work gets, whatever the exam says. No model is needed for them. */
export const BASICS = {
  opens: 'It opens without errors',
  shows: 'Something can be seen',                 // page only
  answers: 'It does not freeze',
  alone: 'It needs nothing from the internet',
  named: 'Every agreed part is there',
} as const;
export type BasicId = keyof typeof BASICS;
export type Report = {
  basics: Marked[]; checks: Marked[];
  errors: string[];                               // errors the work itself reported, at most 20, each at most 300 letters
  picture?: string;                               // PNG as base64, when asked for
  ms: number; room: string;                       // which test room, for example "Atlas test room 1, Chromium 142"
};
export type MarkRequest = { work: Work; names: Name[]; checks: Check[]; picture?: boolean; firstFail?: boolean };   // firstFail: stops at the first thing that is not ok. What was not tried then is not ok either
/** Each check starts with the work freshly opened. Rejects only when the test room itself could not be used. */
export type Marker = { can(): Promise<{ can: boolean; why?: string }>; mark(r: MarkRequest, signal?: AbortSignal): Promise<Report>; close(): Promise<void> };

// ---------- the run

/** Who did a piece of work. place: "this PC", or the name of the other PC. */
export type By = { model: string; family: string; place: string };
export type AskOpts = { maxTokens?: number; temperature?: number; signal?: AbortSignal };
/** Asks a model. The pure parts of Proof only ever reach a model through this. */
export type Ask = (messages: { role: 'system' | 'user' | 'assistant'; content: string }[], o?: AskOpts) => Promise<{ text: string; cut: boolean }>;   // cut: it ran out of room

export type TryNote = { n: number; at: number; ms: number; mended: number; basics: number; basicsOf: number; open: number; openOf: number; secret: number; secretOf: number; passed: boolean; trouble?: string };
export type State = 'planning' | 'agree' | 'exam' | 'trying' | 'done' | 'almost' | 'stopped' | 'failed';
// agree: waiting for the owner's yes. almost: the tries or the time ran out and no try passed everything.

/** Atlas made so many small faults in copies of the finished work, and the exam noticed so many. A rough sign, not a share of the truth: some faults change nothing anybody could see. */
export type Strength = { made: number; noticed: number };
export const STRENGTH = { fewest: 5, most: 20 } as const;             // from fewer than that nothing can be said

export type Card = {
  v: 1; id: string; app: string; madeAt: number;
  ask: string; plan: Plan; exam: Exam; examPrint: string; examSealedAt: number; firstTryAt: number;
  workPrint: string; tries: number; wonAt: number;                 // wonAt: which try is handed over
  worker: By; examiner: By; sameModel: boolean;
  results: { basics: Marked[]; checks: Marked[]; room: string };
  dropped: { says: string; by: 'owner'; at: number }[];             // checks the owner took out as wrong, after the seal
  notChecked: string[];                                             // plain sentences, always at least one
  strength?: Strength;                                              // not there: it was not measured
  key: string; sig: string;                                         // ed25519, over the canonical form of all the rest
};
/** The file a person can send to somebody else. */
export type ProofFile = { atlasProof: 1; card: Card; work: Work };
